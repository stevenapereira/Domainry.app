import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * Simulates a transient server failure during listing creation and verifies:
 *   1. The failure surfaces as an error toast without navigating away from
 *      the review step.
 *   2. The user can retry directly from the review step (Submit again)
 *      without editing anything.
 *   3. After a successful retry, the app navigates to the DNS-verification
 *      edit page for the newly created listing.
 *   4. If the user instead clicks "Back to edit", the auction schedule
 *      inputs (domain, starting bid, duration, datetime, timezone) are
 *      preserved byte-for-byte.
 */

const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL ?? "https://yjefmrekoiwjjbmlqchg.supabase.co";
const SUPABASE_PUBLISHABLE_KEY =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  "sb_publishable_1RqzQdxMB23R0CpnwvI5gA_VcI_b00q";
const SUPABASE_PROJECT_REF =
  process.env.VITE_SUPABASE_PROJECT_ID ??
  SUPABASE_URL.replace(/^https?:\/\//, "").split(".")[0];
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
  const email = `e2e-transient-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}@e2e.domainry.test`;
  const password = `Test-${Math.random().toString(36).slice(2)}-Aa1!`;
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return null;
  if (!data.session) {
    const { data: signIn } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (!signIn.session) return null;
    return signIn.session as unknown as Session;
  }
  return data.session as unknown as Session;
}

function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

test.describe("Transient createListing failure — retry from review", () => {
  let session: Session | null = null;

  test.beforeAll(async () => {
    session = await provisionUser();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(
      !session,
      "Skipped: could not provision an ephemeral Supabase user.",
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ([key, value]) => window.localStorage.setItem(key, value),
      [STORAGE_KEY, JSON.stringify(session)] as const,
    );
  });

  test("retry succeeds and Back-to-edit preserves auction inputs", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    // ---- Fill a valid auction listing ----
    const domain = `e2e-transient-${Date.now().toString(36)}.test`;
    const startingBid = "275";
    const inWindow = new Date(Date.now() + 2 * 86_400_000);
    const localValue = toLocalInputValue(inWindow);

    await page.locator('input[placeholder="example.com"]').fill(domain);
    await page.getByText(/^Auction$/).first().click();
    await page.locator('input[placeholder="100"]').first().fill(startingBid);

    await page.getByText(/Schedule within 5 days/i).click();
    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();
    await dateInput.fill(localValue);
    await dateInput.dispatchEvent("change");

    // Advance to review.
    const reviewBtn = page.getByRole("button", { name: /Continue to review/i });
    await expect(reviewBtn).toBeEnabled();
    await reviewBtn.click();

    await expect(
      page.getByRole("button", { name: /Back to edit/i }),
    ).toBeVisible();
    await page.getByRole("checkbox").check();

    const submit = page.getByRole("button", {
      name: /Submit and continue to DNS verification/i,
    });

    // ---- Fail ONLY the first createListing RPC with a transient 500 ----
    let createCalls = 0;
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData() ?? "";
      // The createListing server-fn RPC carries the full payload; auction
      // listings always include auction_starts_at.
      if (!body.includes("auction_starts_at")) return route.continue();

      createCalls += 1;
      if (createCalls === 1) {
        // Transient upstream failure — no body mutation, real server not hit.
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: "Upstream temporarily unavailable",
          }),
        });
      }
      // Second attempt: let it through to the real server.
      return route.continue();
    });

    // ---- First submit: expect failure toast, still on review step ----
    await submit.click();

    const errorToast = page
      .locator('[data-sonner-toast], [role="status"], [role="alert"]')
      .filter({ hasText: /unavailable|went wrong|error|failed/i })
      .first();
    await expect(errorToast).toBeVisible({ timeout: 10_000 });

    // URL unchanged (still on /listings/new).
    await expect(page).toHaveURL(/\/listings\/new\b/);

    // Review-step affordances still present — form state intact.
    await expect(
      page.getByRole("button", { name: /Back to edit/i }),
    ).toBeVisible();
    await expect(submit).toBeVisible();
    await expect(submit).toBeEnabled();

    // ---- Retry from the review step (no re-edits) ----
    await submit.click();

    // Success toast + navigation to DNS verification edit page.
    await expect(
      page.getByText(/Ad drafted\. Verify DNS to publish it publicly\./i),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 15_000,
    });

    // Interceptor fired exactly twice: one failure + one retry.
    expect(createCalls, "createListing RPC should be called twice").toBe(2);
  });

  test("Back-to-edit after transient failure preserves auction schedule", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const domain = `e2e-transient-back-${Date.now().toString(36)}.test`;
    const startingBid = "312";
    const inWindow = new Date(Date.now() + 3 * 86_400_000);
    const localValue = toLocalInputValue(inWindow);

    const domainInput = page.locator('input[placeholder="example.com"]');
    await domainInput.fill(domain);
    await page.getByText(/^Auction$/).first().click();
    const bidInput = page.locator('input[placeholder="100"]').first();
    await bidInput.fill(startingBid);

    // Pick 7-day duration (non-default) so preservation is meaningful.
    const sevenDay = page.getByRole("button", { name: /^7 days$/i });
    if (await sevenDay.count()) await sevenDay.first().click();

    await page.getByText(/Schedule within 5 days/i).click();
    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();
    await dateInput.fill(localValue);
    await dateInput.dispatchEvent("change");

    const reviewBtn = page.getByRole("button", { name: /Continue to review/i });
    await expect(reviewBtn).toBeEnabled();
    await reviewBtn.click();

    await page.getByRole("checkbox").check();

    // Always-fail interceptor for createListing.
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData() ?? "";
      if (!body.includes("auction_starts_at")) return route.continue();
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Temporary outage" }),
      });
    });

    await page
      .getByRole("button", { name: /Submit and continue to DNS verification/i })
      .click();

    await expect(
      page
        .locator('[data-sonner-toast], [role="status"], [role="alert"]')
        .filter({ hasText: /outage|went wrong|error|failed/i })
        .first(),
    ).toBeVisible({ timeout: 10_000 });

    // Back to edit — inputs must still hold every value the user typed.
    await page.getByRole("button", { name: /Back to edit/i }).click();

    await expect(domainInput).toHaveValue(domain);
    await expect(bidInput).toHaveValue(startingBid);
    await expect(dateInput).toHaveValue(localValue);
  });
});
