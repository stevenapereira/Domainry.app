import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { AUCTION_SCHEDULE_ERROR } from "../src/lib/auction-schedule";

/**
 * End-to-end coverage for the auction start-time 5-day window.
 *
 * Verifies two guarantees documented alongside `isValidAuctionStart`:
 *  1. Client: the "Continue to review" button on /listings/new is disabled
 *     (and shows the shared error copy) when the scheduled start falls
 *     outside the [now, now+5d] window.
 *  2. Server: `createListing` rejects an out-of-window `auction_starts_at`
 *     even when the client-side guard is bypassed. We invoke the server
 *     function directly through the Vite-served client stub to prove that
 *     the server schema — not just the form — enforces the window.
 *
 * Both tests need an authenticated user because /listings/new sits under
 * `_authenticated/` and `createListing` uses `requireSupabaseAuth`. The
 * test suite provisions an ephemeral user via the Supabase publishable
 * key and skips gracefully when email confirmation blocks sign-up.
 */

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? "https://yjefmrekoiwjjbmlqchg.supabase.co";
const SUPABASE_PUBLISHABLE_KEY =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  "sb_publishable_1RqzQdxMB23R0CpnwvI5gA_VcI_b00q";
const SUPABASE_PROJECT_REF =
  process.env.VITE_SUPABASE_PROJECT_ID ?? SUPABASE_URL.replace(/^https?:\/\//, "").split(".")[0];
const STORAGE_KEY = `sb-${SUPABASE_PROJECT_REF}-auth-token`;

type Session = { access_token: string; refresh_token: string; expires_at?: number; user: { id: string } };

async function provisionUser(): Promise<Session | null> {
  const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `e2e-auction-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@e2e.domainry.test`;
  const password = `Test-${Math.random().toString(36).slice(2)}-Aa1!`;
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return null;
  // If email confirmation is on, session will be null — we cannot proceed.
  if (!data.session) {
    const { data: signIn } = await supabase.auth.signInWithPassword({ email, password });
    if (!signIn.session) return null;
    return signIn.session as unknown as Session;
  }
  return data.session as unknown as Session;
}

test.describe("Auction scheduling window (5-day)", () => {
  let session: Session | null = null;

  test.beforeAll(async () => {
    session = await provisionUser();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(
      !session,
      "Skipped: could not provision an ephemeral Supabase user (email confirmation likely enabled).",
    );
    // Establish origin, then seed the auth session Supabase looks for.
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ([key, value]) => window.localStorage.setItem(key, value),
      [STORAGE_KEY, JSON.stringify(session)] as const,
    );
  });

  test("Client: Review button is disabled for an out-of-window start time", async ({ page }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    // Auction path — the card label is "Auction".
    await page.getByText(/^Auction$/).first().click();

    // Reveal the schedule input by choosing "Schedule within 5 days".
    await page.getByText(/Schedule within 5 days/i).click();

    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();

    // Pick a value 7 days in the future (clearly outside the 5-day window).
    const outOfWindow = new Date(Date.now() + 7 * 86_400_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const local =
      `${outOfWindow.getFullYear()}-${pad(outOfWindow.getMonth() + 1)}-${pad(outOfWindow.getDate())}` +
      `T${pad(outOfWindow.getHours())}:${pad(outOfWindow.getMinutes())}`;
    await dateInput.fill(local);
    await dateInput.dispatchEvent("change");

    // Inline alert renders with the shared error copy.
    await expect(page.getByRole("alert").filter({ hasText: AUCTION_SCHEDULE_ERROR })).toBeVisible();

    // The submit button is disabled.
    const submit = page.getByRole("button", { name: /Continue to review/i });
    await expect(submit).toBeDisabled();
  });

  test("Server: createListing rejects an out-of-window auction_starts_at", async ({ page }) => {
    // Load a page in the app so the marketplace module is served by Vite.
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const out = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const domain = `e2e-${Date.now().toString(36)}.test`;

    // Invoke the server-fn client stub directly, sidestepping the disabled
    // submit button so we can prove the server rejects the same payload.
    const result = await page.evaluate(async ([auction_starts_at, domain]) => {
      try {
        const mod = await import(
          /* @vite-ignore */ "/src/lib/marketplace.functions.ts"
        );
        await mod.createListing({
          data: {
            domain,
            listing_type: "auction",
            starting_bid: 100,
            auction_days: 3,
            auction_starts_at,
            currency: "USD",
            allow_offers: true,
          },
        });
        return { ok: true, error: null as string | null };
      } catch (e) {
        const err = e as { message?: string };
        return { ok: false, error: err?.message ?? String(e) };
      }
    }, [out, domain] as const);

    expect(result.ok, `expected server rejection, got success for ${domain}`).toBe(false);
    expect(result.error ?? "").toMatch(/within the next 5 days|Start time|auction_starts_at/i);
  });

  test("Client: an in-window start advances past 'Continue to review'", async ({ page }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    // Fill required domain field.
    await page.locator('input[placeholder="example.com"]').fill(
      `e2e-happy-${Date.now().toString(36)}.test`,
    );

    // Auction path.
    await page.getByText(/^Auction$/).first().click();

    // Starting bid.
    await page.locator('input[placeholder="100"]').first().fill("250");

    // Schedule within the allowed 5-day window: pick +2 days.
    await page.getByText(/Schedule within 5 days/i).click();
    const inWindow = new Date(Date.now() + 2 * 86_400_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const local =
      `${inWindow.getFullYear()}-${pad(inWindow.getMonth() + 1)}-${pad(inWindow.getDate())}` +
      `T${pad(inWindow.getHours())}:${pad(inWindow.getMinutes())}`;
    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();
    await dateInput.fill(local);
    await dateInput.dispatchEvent("change");

    // Inline schedule error must NOT be present for an in-window value.
    await expect(
      page.getByRole("alert").filter({ hasText: AUCTION_SCHEDULE_ERROR }),
    ).toHaveCount(0);

    // Submit is enabled and clicking it advances to the Review step.
    const submit = page.getByRole("button", { name: /Continue to review/i });
    await expect(submit).toBeEnabled();
    await submit.click();

    // Review step marker — heading only shown on the review screen.
    await expect(page.getByText(/How buyers will see your listing/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Back to edit/i })).toBeVisible();
  });
});

