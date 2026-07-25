import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * End-to-end coverage for the happy-path auction creation flow.
 *
 * Fills the /listings/new form with an in-window `auction_starts_at`,
 * advances through the Review step, confirms the accuracy checkbox,
 * submits, and verifies the app reaches the "listing created" confirmation
 * state — namely the success toast copy plus navigation to
 * /listings/:id/edit which is only reachable after createListing resolves.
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
  const email = `e2e-auction-happy-${Date.now()}-${Math.random()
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

test.describe("Auction happy-path: submit reaches confirmation state", () => {
  let session: Session | null = null;

  test.beforeAll(async () => {
    session = await provisionUser();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(
      !session,
      "Skipped: could not provision an ephemeral Supabase user (email confirmation likely enabled).",
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ([key, value]) => window.localStorage.setItem(key, value),
      [STORAGE_KEY, JSON.stringify(session)] as const,
    );
  });

  test("completes review and shows created-listing confirmation", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const domain = `e2e-created-${Date.now().toString(36)}.test`;
    await page.locator('input[placeholder="example.com"]').fill(domain);

    // Auction path.
    await page.getByText(/^Auction$/).first().click();

    // Starting bid.
    await page.locator('input[placeholder="100"]').first().fill("250");

    // Schedule +2 days — safely inside the 5-day window.
    await page.getByText(/Schedule within 5 days/i).click();
    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();
    const inWindow = new Date(Date.now() + 2 * 86_400_000);
    await dateInput.fill(toLocalInputValue(inWindow));
    await dateInput.dispatchEvent("change");

    // Advance to review.
    const review = page.getByRole("button", { name: /Continue to review/i });
    await expect(review).toBeEnabled();
    await review.click();

    // Review step visible.
    await expect(
      page.getByText(/How buyers will see your listing/i),
    ).toBeVisible();

    // Confirm accuracy — the submit button is gated on this checkbox.
    await page
      .getByLabel(/I confirm the details above are accurate/i)
      .check();

    const submit = page.getByRole("button", {
      name: /Submit and continue to DNS verification/i,
    });
    await expect(submit).toBeEnabled();
    await submit.click();

    // Confirmation state #1: success toast copy from onSuccess.
    await expect(
      page.getByText(/Ad drafted\. Verify DNS to publish it publicly\./i),
    ).toBeVisible({ timeout: 15_000 });

    // Confirmation state #2: navigation to the post-create edit route,
    // which is only reachable after createListing resolves with a listing id.
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 15_000,
    });
  });
});
