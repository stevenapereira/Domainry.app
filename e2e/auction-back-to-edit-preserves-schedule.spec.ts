/**
 * E2E — "Back to edit" preserves the user's previously entered auction
 * schedule after a server-side validation error.
 *
 * Regression guard for the case where a user:
 *   1. Fills a valid in-window auction schedule on /listings/new.
 *   2. Advances to the Review step.
 *   3. Hits a server-side validation error on Publish (e.g. because a
 *      moderation rule rejects the payload).
 *   4. Clicks "Back to edit" to fix the flagged field.
 *
 * When they return to the edit step, every scheduling input — datetime,
 * timezone, duration, start-mode radio, starting bid, domain — MUST still
 * hold the exact values they typed. Losing those values here forces users
 * to re-enter the whole form after every rejection, which is the bug this
 * test locks against.
 *
 * Strategy: drive the real form, intercept the outgoing RPC to force a
 * real server rejection (so we exercise the actual error → Back-to-edit
 * → rehydrated inputs path), then read the inputs on the edit step and
 * assert byte-for-byte equality with what was originally filled.
 */
import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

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
  const email = `e2e-back-edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@e2e.domainry.test`;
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

test.describe('Auction: "Back to edit" preserves schedule after server error', () => {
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

  test("scheduled start, timezone, duration, starting bid, and domain survive Back-to-edit after a server rejection", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    // --- 1. Capture the exact values we're about to type. ---
    const domain = `e2e-back-${Date.now().toString(36)}.test`;
    const startingBid = "275";

    const inWindow = new Date(Date.now() + 2 * 86_400_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const localDateTime =
      `${inWindow.getFullYear()}-${pad(inWindow.getMonth() + 1)}-${pad(inWindow.getDate())}` +
      `T${pad(inWindow.getHours())}:${pad(inWindow.getMinutes())}`;
    const timezoneChoice = "America/New_York";
    const durationChoice = "7"; // days

    // --- 2. Fill the form. ---
    await page.locator('input[placeholder="example.com"]').fill(domain);
    await page.getByText(/^Auction$/).first().click();
    await page.locator('input[placeholder="100"]').first().fill(startingBid);

    // Duration: 3 / 7 / 14 day radios — pick 7.
    await page.getByRole("radio", { name: /^7 days$/i }).check().catch(async () => {
      // Fallback selector if the radio isn't role-labelled.
      await page.getByText(/^7 days$/i).first().click();
    });

    // Scheduled start (within 5 days).
    await page.getByText(/Schedule within 5 days/i).click();

    // Explicitly change the timezone so we can verify it persists too.
    await page.locator("#scheduled-tz").selectOption(timezoneChoice);

    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();
    await dateInput.fill(localDateTime);
    await dateInput.dispatchEvent("change");

    // Guard: capture what the DOM actually holds (form may normalize).
    const filledDateTime = await dateInput.inputValue();
    const filledTz = await page.locator("#scheduled-tz").inputValue();
    const filledBid = await page.locator('input[placeholder="100"]').first().inputValue();
    const filledDomain = await page.locator('input[placeholder="example.com"]').inputValue();

    expect(filledDateTime).toBe(localDateTime);
    expect(filledTz).toBe(timezoneChoice);
    expect(filledBid).toBe(startingBid);
    expect(filledDomain).toBe(domain);

    // --- 3. Advance to Review. ---
    const reviewBtn = page.getByRole("button", { name: /Continue to review/i });
    await expect(reviewBtn).toBeEnabled();
    await reviewBtn.click();
    await expect(page.getByRole("button", { name: /Back to edit/i })).toBeVisible();

    // --- 4. Trigger a server-side validation error on Publish. ---
    // We rewrite the outgoing RPC body to include an out-of-window
    // `auction_starts_at` (30 days ahead) so the real server rejects with
    // its real Zod error. The client state, however, still holds the
    // originally-typed in-window value — that's what Back-to-edit must
    // restore.
    const outOfWindowIso = new Date(Date.now() + 30 * 86_400_000).toISOString();
    let intercepted = false;
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData();
      if (!body || !body.includes("auction_starts_at")) return route.continue();
      const rewritten = body.replace(
        /"auction_starts_at":"[^"]+"/,
        `"auction_starts_at":"${outOfWindowIso}"`,
      );
      intercepted = true;
      return route.continue({ postData: rewritten });
    });

    await page.getByRole("checkbox").check();
    await page
      .getByRole("button", { name: /Submit and continue to DNS verification/i })
      .click();

    // Wait for the server-side error to surface (toast or inline alert).
    const errorSurface = page
      .locator('[data-sonner-toast], [role="status"], [role="alert"]')
      .filter({ hasText: /within the next 5 days|Start time|auction_starts_at/i })
      .first();
    await expect(errorSurface).toBeVisible({ timeout: 10_000 });
    expect(intercepted, "server-fn RPC was never intercepted").toBe(true);

    // Stop rewriting future requests so Back-to-edit doesn't get corrupted.
    await page.unroute("**/*");

    // --- 5. Click Back to edit. ---
    await page.getByRole("button", { name: /Back to edit/i }).click();

    // We should be back on the edit step: the datetime input is present again.
    const dateInputAfter = page.locator('input[type="datetime-local"]');
    await expect(dateInputAfter).toBeVisible();

    // --- 6. Verify EVERY previously-entered value is preserved. ---
    expect(await dateInputAfter.inputValue()).toBe(filledDateTime);
    expect(await page.locator("#scheduled-tz").inputValue()).toBe(filledTz);
    expect(await page.locator('input[placeholder="100"]').first().inputValue()).toBe(filledBid);
    expect(await page.locator('input[placeholder="example.com"]').inputValue()).toBe(filledDomain);

    // Auction type still selected — the schedule controls are only rendered
    // when the auction path + "Schedule within 5 days" mode are both active,
    // so their visibility is itself a preservation assertion.
    await expect(page.getByText(/Schedule within 5 days/i)).toBeVisible();

    // Duration radio still on 7 days.
    const sevenDayRadio = page.getByRole("radio", { name: /^7 days$/i });
    if (await sevenDayRadio.count()) {
      await expect(sevenDayRadio).toBeChecked();
    }

    // And the inline schedule error must be gone — the stored value is
    // still in-window, so no error should re-appear after Back-to-edit.
    await expect(
      page.getByRole("alert").filter({ hasText: /within the next 5 days/i }),
    ).toHaveCount(0);
  });
});
