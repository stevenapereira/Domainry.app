/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { scrubNode } from "@/lib/auth-health-render-guard";

describe("render-time scrub guard", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH_URLS", "false");
  });

  it("replaces URLs in text nodes across a subtree", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <p>visit https://example.com now</p>
      <span>plain</span>
      <div><em>inner http://leak.test/x here</em></div>
    `;
    document.body.appendChild(root);
    const n = scrubNode(root);
    expect(n).toBeGreaterThanOrEqual(2);
    expect(root.textContent).not.toMatch(/https?:\/\//);
    expect(root.textContent).toContain("[redacted-url]");
  });

  it("replaces URLs inside title and aria-label attributes", () => {
    const root = document.createElement("div");
    const btn = document.createElement("button");
    btn.setAttribute("title", "open https://api.example.com/v1");
    btn.setAttribute("aria-label", "endpoint https://a.test");
    btn.textContent = "ok";
    root.appendChild(btn);
    scrubNode(root);
    expect(btn.getAttribute("title")).toBe("open [redacted-url]");
    expect(btn.getAttribute("aria-label")).toBe("endpoint [redacted-url]");
  });

  it("catches URLs inserted dynamically after mount via MutationObserver", async () => {
    const { useRenderScrubGuard } = await import("@/lib/auth-health-render-guard");
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");

    function Card() {
      const ref = useRenderScrubGuard<HTMLDivElement>();
      return React.createElement("div", { ref, "data-testid": "card" }, "safe");
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    root.render(React.createElement(Card));
    await new Promise((r) => setTimeout(r, 0));

    const card = host.querySelector('[data-testid="card"]') as HTMLDivElement;
    // Simulate a future setter that forgot deepScrub and injects a URL.
    const leaked = document.createElement("p");
    leaked.textContent = "leaked https://forgot-scrub.test/path";
    card.appendChild(leaked);

    // Allow MutationObserver microtasks to flush.
    await new Promise((r) => setTimeout(r, 10));

    expect(card.textContent).not.toMatch(/https?:\/\//);
    expect(card.textContent).toContain("[redacted-url]");
    root.unmount();
  });

  it("passes through URLs when VITE_ENABLE_AUTH_HEALTH_URLS is true", async () => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH_URLS", "true");
    const { useRenderScrubGuard } = await import("@/lib/auth-health-render-guard");
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");

    function Card() {
      const ref = useRenderScrubGuard<HTMLDivElement>();
      return React.createElement("div", { ref, "data-testid": "card2" }, "visit https://ok.example.com");
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    root.render(React.createElement(Card));
    await new Promise((r) => setTimeout(r, 10));

    const card = host.querySelector('[data-testid="card2"]') as HTMLDivElement;
    expect(card.textContent).toContain("https://ok.example.com");
    root.unmount();
  });
});
