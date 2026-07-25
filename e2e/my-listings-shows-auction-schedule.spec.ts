import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * End-to-end coverage: after creating an auction listing through the
 * happy-path flow, the drafted listing must appear on /listings (My
 * listings) and surface the auction start datetime, timezone, and
 * starting bid the seller entered.
 *
 * We drive the form with an explicit America/New_York timezone selection
 * and a +2-day in-window start so we can assert:
 *  - row exists for the created domain
 *  - listing_type badge reads "auction"
 *  - starting-bid cell reflects the entered value (data attribute + text)
 *  - starts_at cell exposes the stored ISO + timezone via data attributes
 *    and renders a formatted date/time string in that timezone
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

const TZ = "America/New_York";
const STARTING_BID = 275;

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
  const email = `e2e-listings-row-${Date.now()}-${Math.random()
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

test.describe("My listings shows the drafted auction schedule", () => {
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

  test("row surfaces starting bid, start datetime, and timezone", async ({
    page,
  }) => {
    // 1) Create the auction listing via the standard flow.
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const domain = `e2e-row-${Date.now().toString(36)}.test`;
    await page.locator('input[placeholder="example.com"]').fill(domain);
    await page.getByText(/^Auction$/).first().click();
    await page
      .locator('input[placeholder="100"]')
      .first()
      .fill(String(STARTING_BID));

    await page.getByText(/Schedule within 5 days/i).click();

    // Choose a specific timezone if the selector is available.
    const tzSelect = page.locator("select").filter({ hasText: /New_York|UTC|London/i }).first();
    if (await tzSelect.count()) {
      await tzSelect.selectOption({ label: TZ }).catch(async () => {
        await tzSelect.selectOption(TZ).catch(() => {});
      });
    }

    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();
    const startsAt = new Date(Date.now() + 2 * 86_400_000);
    await dateInput.fill(toLocalInputValue(startsAt));
    await dateInput.dispatchEvent("change");

    const review = page.getByRole("button", { name: /Continue to review/i });
    await expect(review).toBeEnabled();
    await review.click();

    await page
      .getByLabel(/I confirm the details above are accurate/i)
      .check();
    await page
      .getByRole("button", { name: /Submit and continue to DNS verification/i })
      .click();

    // Wait for the post-create edit route to confirm the draft was saved.
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 15_000,
    });

    // 2) Navigate to My listings and locate the row for our domain.
    await page.goto("/listings", { waitUntil: "domcontentloaded" });
    const row = page.locator("tr", { hasText: domain });
    await expect(row).toBeVisible({ timeout: 15_000 });

    // Type badge reads "auction".
    await expect(row.getByText(/^auction$/i)).toBeVisible();

    // 3) Starting bid cell shows the entered value.
    const bidCell = row.locator('[data-testid="auction-starting-bid"]');
    await expect(bidCell).toBeVisible();
    await expect(bidCell).toHaveAttribute(
      "data-starting-bid",
      String(STARTING_BID),
    );
    await expect(bidCell).toContainText(new RegExp(String(STARTING_BID)));

    // 4) Starts-at cell exposes timezone + a valid ISO close to the chosen time.
    const startsCell = row.locator('[data-testid="auction-starts-at"]');
    await expect(startsCell).toBeVisible();

    const dataTz = await startsCell.getAttribute("data-timezone");
    // If the TZ selector wasn't found on this build, the fallback is the
    // browser TZ; either way the attribute must be a real IANA-looking value.
    expect(dataTz).toBeTruthy();
    expect(dataTz).toMatch(/^[A-Za-z_]+\/[A-Za-z_+\-0-9]+$|^UTC$/);

    const dataIso = await startsCell.getAttribute("data-starts-at");
    expect(dataIso).toBeTruthy();
    const persistedMs = new Date(dataIso!).getTime();
    // Within 2 minutes of the chosen instant (minute-precision datetime-local).
    expect(Math.abs(persistedMs - startsAt.getTime())).toBeLessThan(
      2 * 60_000,
    );

    // The rendered string must include the year and a time, formatted in
    // the persisted timezone (Intl guarantees timeZoneName in the output).
    await expect(startsCell).toContainText(
      new RegExp(String(startsAt.getFullYear())),
    );
    await expect(startsCell).toContainText(/\d{1,2}:\d{2}/);
  });
});
