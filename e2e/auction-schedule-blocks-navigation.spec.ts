import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { AUCTION_SCHEDULE_ERROR } from "../src/lib/auction-schedule";

/**
 * End-to-end coverage: an out-of-window auction_starts_at must
 *   1. surface the shared AUCTION_SCHEDULE_ERROR copy in the UI, and
 *   2. block navigation past the form — the Review step must never render,
 *      the URL must stay on /listings/new, and clicking / Enter-pressing the
 *      submit button must be a no-op while the value is invalid.
 *
 * Complements auction-schedule.spec.ts (which asserts the disabled state)
 * by proving the guard actually prevents step advancement even when the
 * user attempts to force it.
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
  const email = `e2e-auction-block-${Date.now()}-${Math.random()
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

test.describe("Auction out-of-window start blocks navigation past the form", () => {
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

  test("shows AUCTION_SCHEDULE_ERROR and prevents advancing to Review", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    // Fill all fields that would otherwise be the reason we cannot advance,
    // so the ONLY blocker is the out-of-window auction_starts_at.
    await page
      .locator('input[placeholder="example.com"]')
      .fill(`e2e-block-${Date.now().toString(36)}.test`);

    await page.getByText(/^Auction$/).first().click();
    await page.locator('input[placeholder="100"]').first().fill("250");

    await page.getByText(/Schedule within 5 days/i).click();

    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();

    // 9 days out — well past the 5-day allowed window.
    const outOfWindow = new Date(Date.now() + 9 * 86_400_000);
    await dateInput.fill(toLocalInputValue(outOfWindow));
    await dateInput.dispatchEvent("change");

    // 1) Shared error copy is rendered in an alert region.
    const alert = page
      .getByRole("alert")
      .filter({ hasText: AUCTION_SCHEDULE_ERROR });
    await expect(alert).toBeVisible();

    // 2) Submit is disabled while invalid.
    const submit = page.getByRole("button", { name: /Continue to review/i });
    await expect(submit).toBeDisabled();

    // 3) Force-click the disabled button — must remain a no-op.
    await submit.click({ force: true }).catch(() => {
      /* disabled clicks may throw; either outcome is fine */
    });

    // 4) Pressing Enter inside the date field must not submit either.
    await dateInput.press("Enter");

    // 5) URL stays on the form — no step advancement.
    await expect(page).toHaveURL(/\/listings\/new\b/);

    // 6) Review-step markers never appear.
    await expect(
      page.getByText(/How buyers will see your listing/i),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Back to edit/i }),
    ).toHaveCount(0);

    // 7) Error copy is still visible after the attempted force-advance.
    await expect(alert).toBeVisible();
  });
});
