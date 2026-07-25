import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

beforeAll(() => {
  vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "true");
});


vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryFn }: { queryFn: () => Promise<unknown> }) => {
    try { void queryFn(); } catch {}
    return { data: { isAdmin: true } };
  },
}));
vi.mock("@/lib/admin.functions", () => ({
  checkIsAdmin: vi.fn(async () => ({ isAdmin: true })),
}));

// Two app-local + one backend label. Backend labels never have http hrefs
// on the client; server-side probe results are merged in by name.
const links = [
  { name: "App sign-in route", href: "/auth", description: "In-app route" },
  { name: "Sign-in service", href: "", description: "Backend probe (server-run)" },
];

vi.mock("@/lib/health.functions", () => ({
  runAuthHealthCheck: vi.fn(async () => ({ ok: true, checkedAt: new Date().toISOString(), checks: [] })),
  getAuthHealthLinks: vi.fn(async () => links),
  logAuthHealthOpen: vi.fn(async () => ({ ok: true })),
  logAuthHealthProbes: vi.fn(async () => ({ ok: true })),
  serverProbeAuthHealth: vi.fn(async () => ({
    probedAt: new Date().toISOString(),
    results: [{ name: "Sign-in service", ok: false, latencyMs: 120, error: "unreachable" }],
  })),
  logAuthHealthDenied: vi.fn(async () => ({ ok: true })),
}));


// Deterministic fetch for the app-local probe.
const fetchImpl = vi.fn(async () => new Response("", { status: 200 }));
vi.stubGlobal("fetch", fetchImpl);

let clock = 1000;
vi.stubGlobal("performance", { now: () => (clock += 45) } as unknown as Performance);

import { AuthHealthCard } from "@/components/AuthHealthCard";
import { logAuthHealthProbes, serverProbeAuthHealth } from "@/lib/health.functions";

describe("AuthHealthCard — admin Probe all", () => {
  beforeEach(() => {
    window.localStorage.clear();
    fetchImpl.mockClear();
    (logAuthHealthProbes as unknown as { mockClear: () => void }).mockClear();
  });

  it("merges server-side backend probe results with app-local browser probes", async () => {
    render(<AuthHealthCard />);

    const probeBtn = await screen.findByRole("button", { name: /probe all/i });
    fireEvent.click(probeBtn);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /re-probe all/i })).toBeInTheDocument(),
    );

    await waitFor(() => {
      expect(
        screen.getAllByText((_, el) => el?.tagName === "DIV" && el?.textContent === "PASS").length,
      ).toBeGreaterThan(0);
      expect(
        screen.getAllByText((_, el) => el?.tagName === "DIV" && el?.textContent === "FAIL").length,
      ).toBeGreaterThan(0);
    });

    // Backend label came from the server; no raw URL is rendered.
    expect(screen.getAllByText("Sign-in service").length).toBeGreaterThan(0);
    expect(document.body.innerHTML).not.toMatch(/auth\/v1\//);
    expect(document.body.innerHTML).not.toMatch(/backend\.example/);

    expect(screen.getByText(/probe history/i)).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getByText("100%")).toBeInTheDocument();
    expect(within(table).getByText("0%")).toBeInTheDocument();

    expect(logAuthHealthProbes).toHaveBeenCalledTimes(1);
    const call = (logAuthHealthProbes as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0] as {
      data: { results: Array<{ name: string; ok: boolean }> };
    };
    const byName = Object.fromEntries(call.data.results.map((r) => [r.name, r.ok]));
    expect(byName["App sign-in route"]).toBe(true);
    expect(byName["Sign-in service"]).toBe(false);

    expect(serverProbeAuthHealth).toHaveBeenCalledTimes(1);
  });
});
