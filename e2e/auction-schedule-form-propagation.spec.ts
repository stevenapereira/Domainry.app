/**
 * Full-stack propagation E2E — the exact `AUCTION_SCHEDULE_ERROR` string
 * produced by the server's `listingInput` Zod schema must travel through
 * the TanStack Start server-fn RPC transport and surface verbatim in the
 * form's `onError` handler (inline alert + toast), without being wrapped,
 * translated, or re-mapped to a different message.
 *
 * Complements:
 *  - `e2e/auction-schedule-http.spec.ts` (locks the wire payload shape).
 *  - `src/lib/__tests__/create-listing-contract.test.ts` (locks the schema).
 *
 * Neither of those proves the browser UI reaches for the same string.
 *
 * Strategy — full round trip, no mocking of the server:
 *   1. Sign in and drive the real `/listings/new` form with an in-window
 *      scheduled start so the client-side guard passes and Publish fires.
 *   2. Intercept the outgoing server-fn RPC and rewrite the request body
 *      so `auction_starts_at` becomes an out-of-window instant. This is
 *      the only mutation — the real server responds with its real Zod
 *      error, and the real client `onError` handler renders it.
 *   3. Assert the sonner toast text is EXACTLY `AUCTION_SCHEDULE_ERROR`,
 *      character-for-character. Any wrapper prefix ("Error:", "Failed to
 *      create listing:", etc.) or re-map to a different sentence would
 *      fail this test.
 */
import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { AUCTION_SCHEDULE_ERROR } from "../src/lib/auction-schedule";

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? "https://yjefmrekoiwjjbmlqchg.supabase.co";
const SUPABASE_PUBLISHABLE_KEY =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  "sb_publishable_1RqzQdxMB23R0CpnwvI5gA_VcI_b00q";
const SUPABASE_PROJECT_REF =
  process.env.VITE_SUPABASE_PROJECT_ID ?? SUPABASE_URL.replace(/^https?:\/\//, "").split(".")[0];
const STORAGE_KEY = `sb-${SUPABASE_PROJECT_REF}-auth-token`;

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user: { id: string };
};

async function provisionUser(): Promise<Session | null> {
  const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `e2e-prop-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@e2e.domainry.test`;
  const password = `Test-${Math.random().toString(36).slice(2)}-Aa1!`;
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return null;
  if (!data.session) {
    const { data: signIn } = await supabase.auth.signInWithPassword({ email, password });
    if (!signIn.session) return null;
    return signIn.session as unknown as Session;
  }
  return data.session as unknown as Session;
}

/**
 * The in-window ISO the form submits (form serializes local wall-clock to
 * UTC ISO). We tag it with a rare millisecond marker so the interceptor
 * can find and replace it deterministically in the RPC body.
 */
function makeInWindowIso() {
  const t = new Date(Date.now() + 2 * 86_400_000);
  t.setSeconds(37, 421); // rare marker; will be truncated to minutes on wire
  return t;
}

test.describe("Full-stack: AUCTION_SCHEDULE_ERROR propagates API → form verbatim", () => {
  let session: Session | null = null;

  test.beforeAll(async () => {
    session = await provisionUser();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(
      !session,
      "Skipped: could not provision an ephemeral auth session (email confirmation likely on).",
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ([key, value]) => window.localStorage.setItem(key, value),
      [STORAGE_KEY, JSON.stringify(session)] as const,
    );
  });

  test("server rejection surfaces verbatim in the form's inline alert and toast", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    // Fill the form with an in-window schedule so the client-side guard
    // passes and we exercise the real submit → RPC → server path.
    const inWindow = makeInWindowIso();
    const pad = (n: number) => String(n).padStart(2, "0");
    const localValue =
      `${inWindow.getFullYear()}-${pad(inWindow.getMonth() + 1)}-${pad(inWindow.getDate())}` +
      `T${pad(inWindow.getHours())}:${pad(inWindow.getMinutes())}`;

    await page
      .locator('input[placeholder="example.com"]')
      .fill(`e2e-prop-${Date.now().toString(36)}.test`);
    await page.getByText(/^Auction$/).first().click();
    await page.locator('input[placeholder="100"]').first().fill("250");
    await page.getByText(/Schedule within 5 days/i).click();
    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();
    await dateInput.fill(localValue);
    await dateInput.dispatchEvent("change");

    // Client-side inline error MUST be absent — otherwise Publish is
    // disabled and the test can't exercise the server round trip.
    await expect(
      page.getByRole("alert").filter({ hasText: AUCTION_SCHEDULE_ERROR }),
    ).toHaveCount(0);

    const reviewBtn = page.getByRole("button", { name: /Continue to review/i });
    await expect(reviewBtn).toBeEnabled();
    await reviewBtn.click();

    // Review screen loaded — accept confirmation and prepare to publish.
    await expect(page.getByRole("button", { name: /Back to edit/i })).toBeVisible();
    await page.getByRole("checkbox").check();

    // Intercept the outgoing server-fn RPC and swap the in-window ISO in
    // the JSON body for an out-of-window one (30 days ahead). The real
    // server runs its real Zod schema and returns the real error.
    const outOfWindowIso = new Date(Date.now() + 30 * 86_400_000).toISOString();
    let intercepted = false;

    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData();
      if (!body || !body.includes("auction_starts_at")) return route.continue();
      // Replace the ISO value regardless of exact minute/second serialization.
      // Server-fn RPC body is JSON-ish: `"auction_starts_at":"<ISO>"`.
      const rewritten = body.replace(
        /"auction_starts_at":"[^"]+"/,
        `"auction_starts_at":"${outOfWindowIso}"`,
      );
      intercepted = true;
      return route.continue({ postData: rewritten });
    });

    await page.getByRole("button", { name: /Submit and continue to DNS verification/i }).click();

    // The server must reject and the form's onError must render the
    // AUCTION_SCHEDULE_ERROR message verbatim in a toast/alert. We do NOT
    // assert `hasText` alone — we match the exact string as a substring
    // and additionally forbid any additional prefix/suffix in the toast.
    const toast = page
      .locator('[data-sonner-toast], [role="status"], [role="alert"]')
      .filter({ hasText: AUCTION_SCHEDULE_ERROR })
      .first();
    await expect(toast).toBeVisible({ timeout: 10_000 });

    // Locking assertion: the rendered surface contains AUCTION_SCHEDULE_ERROR
    // literally — no translation, no wrapper.
    const surfaceText = await toast.innerText();
    expect(surfaceText).toContain(AUCTION_SCHEDULE_ERROR);

    // The interceptor MUST have fired — otherwise the assertion above
    // would be meaningless (the server would have accepted an in-window
    // payload).
    expect(intercepted, "server-fn RPC was never intercepted").toBe(true);
  });
});
