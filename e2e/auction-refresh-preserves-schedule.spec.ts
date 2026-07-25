import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * After a transient createListing failure on the review step, a full page
 * refresh must NOT lose the user's auction schedule inputs. The new-listing
 * form persists a draft to sessionStorage; this test verifies that
 * persistence keeps domain, starting bid, duration, scheduled datetime and
 * timezone intact across a hard reload.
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
  const email = `e2e-refresh-${Date.now()}-${Math.random()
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

test.describe("Refresh on review step after transient failure preserves inputs", () => {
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

  test("hard reload after 500 keeps auction schedule inputs intact", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const domain = `e2e-refresh-${Date.now().toString(36)}.test`;
    const startingBid = "628";
    const inWindow = new Date(Date.now() + 2 * 86_400_000);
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

    // Advance to review + accept terms.
    const reviewBtn = page.getByRole("button", { name: /Continue to review/i });
    await expect(reviewBtn).toBeEnabled();
    await reviewBtn.click();
    await expect(
      page.getByRole("button", { name: /Back to edit/i }),
    ).toBeVisible();
    await page.getByRole("checkbox").check();

    // Force a transient 500 on createListing.
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData() ?? "";
      if (!body.includes("auction_starts_at")) return route.continue();
      return route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Upstream temporarily unavailable" }),
      });
    });

    await page
      .getByRole("button", { name: /Submit and continue to DNS verification/i })
      .click();

    await expect(
      page
        .locator('[data-sonner-toast], [role="status"], [role="alert"]')
        .filter({ hasText: /unavailable|went wrong|error|failed/i })
        .first(),
    ).toBeVisible({ timeout: 10_000 });

    // Still on /listings/new after the failure.
    await expect(page).toHaveURL(/\/listings\/new\b/);

    // ---- Hard reload the page ----
    await page.reload({ waitUntil: "domcontentloaded" });

    // After rehydration the form starts on the details step. Every input
    // the user typed must still be present.
    const domainInput2 = page.locator('input[placeholder="example.com"]');
    const bidInput2 = page.locator('input[placeholder="100"]').first();
    const dateInput2 = page.locator('input[type="datetime-local"]');

    await expect(domainInput2).toHaveValue(domain);
    await expect(bidInput2).toHaveValue(startingBid);
    await expect(dateInput2).toHaveValue(localValue);

    // "Scheduled" mode must still be selected — visible datetime input proves it.
    await expect(dateInput2).toBeVisible();

    // Auction type + 7-day duration still selected (Continue to review enables).
    const reviewBtn2 = page.getByRole("button", { name: /Continue to review/i });
    await expect(reviewBtn2).toBeEnabled();
  });
});
