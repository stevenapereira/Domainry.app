import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * Simulates a request TIMEOUT during createListing (the RPC hangs long
 * enough that the client aborts / surfaces an error), then verifies:
 *   1. The error surfaces without leaving /listings/new.
 *   2. Back-to-edit still holds the exact auction start datetime, timezone,
 *      and starting bid the user typed.
 *   3. Returning to review and retrying (with the hang removed) drafts the
 *      listing and navigates to DNS verification.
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
  const email = `e2e-timeout-${Date.now()}-${Math.random()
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

test.describe("createListing timeout — retry from review preserves inputs", () => {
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

  test("hang first submit, retry succeeds with same schedule + timezone + bid", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    // ---- Fill a valid auction listing ----
    const domain = `e2e-timeout-${Date.now().toString(36)}.test`;
    const startingBid = "537";
    const inWindow = new Date(Date.now() + 2 * 86_400_000);
    const localValue = toLocalInputValue(inWindow);

    const domainInput = page.locator('input[placeholder="example.com"]');
    await domainInput.fill(domain);
    await page.getByText(/^Auction$/).first().click();
    const bidInput = page.locator('input[placeholder="100"]').first();
    await bidInput.fill(startingBid);

    // Pick a non-default timezone so preservation is meaningful.
    const CHOSEN_TZ = "Asia/Tokyo";
    const tzTrigger = page
      .getByRole("combobox", { name: /timezone/i })
      .or(page.locator('[data-testid="timezone-select"]'))
      .first();
    if (await tzTrigger.count()) {
      await tzTrigger.click().catch(() => {});
      const opt = page.getByRole("option", { name: new RegExp(CHOSEN_TZ, "i") });
      if (await opt.count()) await opt.first().click();
    }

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

    // ---- Hang ONLY the first createListing RPC to force a timeout ----
    let createCalls = 0;
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData() ?? "";
      if (!body.includes("auction_starts_at")) return route.continue();

      createCalls += 1;
      if (createCalls === 1) {
        // Never fulfill: hang, then abort to look like a client-side timeout.
        await new Promise((r) => setTimeout(r, 6_000));
        return route.abort("timedout");
      }
      return route.continue();
    });

    await submit.click();

    const errorToast = page
      .locator('[data-sonner-toast], [role="status"], [role="alert"]')
      .filter({ hasText: /timeout|timed out|network|fetch|went wrong|error|failed/i })
      .first();
    await expect(errorToast).toBeVisible({ timeout: 20_000 });

    // Still on /listings/new; review affordances intact.
    await expect(page).toHaveURL(/\/listings\/new\b/);
    const backBtn = page.getByRole("button", { name: /Back to edit/i });
    await expect(backBtn).toBeVisible();
    await expect(submit).toBeEnabled();

    // ---- Back to edit: schedule + timezone + bid all preserved ----
    await backBtn.click();
    await expect(domainInput).toHaveValue(domain);
    await expect(bidInput).toHaveValue(startingBid);
    await expect(dateInput).toHaveValue(localValue);

    // If a timezone control exists, its displayed value must be unchanged.
    if (await tzTrigger.count()) {
      await expect(tzTrigger).toContainText(new RegExp(CHOSEN_TZ, "i"));
    }

    // ---- Retry: back to review, submit again (second call passes through) ----
    const reviewBtn2 = page.getByRole("button", {
      name: /Continue to review/i,
    });
    await expect(reviewBtn2).toBeEnabled();
    await reviewBtn2.click();
    await page.getByRole("checkbox").check();

    await page
      .getByRole("button", { name: /Submit and continue to DNS verification/i })
      .click();

    await expect(
      page.getByText(/Ad drafted\. Verify DNS to publish it publicly\./i),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 20_000,
    });

    expect(createCalls, "createListing RPC should be called twice").toBe(2);
  });
});
