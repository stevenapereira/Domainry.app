import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * Simulates the browser going OFFLINE during auction listing creation
 * and verifies the user can retry from the review step (once back online)
 * without losing any auction schedule inputs.
 *
 * Flow:
 *   1. Fill a valid auction listing (domain, starting bid, 7-day duration,
 *      scheduled start within the allowed 5-day window).
 *   2. Advance to review, accept terms.
 *   3. Flip the browser context to OFFLINE and submit → expect an error
 *      toast, no navigation away from /listings/new, and the review-step
 *      affordances (Back to edit, Submit) still present.
 *   4. Click "Back to edit" and assert every input still holds the exact
 *      value the user typed.
 *   5. Return to review, go back ONLINE, submit again → expect the success
 *      toast + navigation to the DNS-verification edit page.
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
  const email = `e2e-offline-${Date.now()}-${Math.random()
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

test.describe("Offline during createListing — retry from review", () => {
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

  test("offline submit fails, inputs preserved, retry after reconnect succeeds", async ({
    page,
    context,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    // ---- Fill a valid auction listing ----
    const domain = `e2e-offline-${Date.now().toString(36)}.test`;
    const startingBid = "419";
    const inWindow = new Date(Date.now() + 3 * 86_400_000);
    const localValue = toLocalInputValue(inWindow);

    const domainInput = page.locator('input[placeholder="example.com"]');
    await domainInput.fill(domain);
    await page.getByText(/^Auction$/).first().click();
    const bidInput = page.locator('input[placeholder="100"]').first();
    await bidInput.fill(startingBid);

    // Non-default duration so preservation is meaningful.
    const sevenDay = page.getByRole("button", { name: /^7 days$/i });
    if (await sevenDay.count()) await sevenDay.first().click();

    await page.getByText(/Schedule within 5 days/i).click();
    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();
    await dateInput.fill(localValue);
    await dateInput.dispatchEvent("change");

    // ---- Advance to review, accept terms ----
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

    // ---- Go OFFLINE and submit ----
    await context.setOffline(true);
    await submit.click();

    const errorToast = page
      .locator('[data-sonner-toast], [role="status"], [role="alert"]')
      .filter({ hasText: /offline|network|fetch|went wrong|error|failed/i })
      .first();
    await expect(errorToast).toBeVisible({ timeout: 15_000 });

    // Still on /listings/new; review-step affordances intact.
    await expect(page).toHaveURL(/\/listings\/new\b/);
    const backBtn = page.getByRole("button", { name: /Back to edit/i });
    await expect(backBtn).toBeVisible();
    await expect(submit).toBeVisible();
    await expect(submit).toBeEnabled();

    // ---- Back to edit: every input must still hold the typed value ----
    await backBtn.click();
    await expect(domainInput).toHaveValue(domain);
    await expect(bidInput).toHaveValue(startingBid);
    await expect(dateInput).toHaveValue(localValue);

    // ---- Return to review, go back ONLINE, retry ----
    const reviewBtn2 = page.getByRole("button", {
      name: /Continue to review/i,
    });
    await expect(reviewBtn2).toBeEnabled();
    await reviewBtn2.click();
    await page.getByRole("checkbox").check();

    await context.setOffline(false);

    await page
      .getByRole("button", { name: /Submit and continue to DNS verification/i })
      .click();

    await expect(
      page.getByText(/Ad drafted\. Verify DNS to publish it publicly\./i),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 20_000,
    });
  });
});
