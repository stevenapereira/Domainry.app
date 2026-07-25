/**
 * UI integration — auction start range tooltip + error state react to timezone.
 *
 * Complements existing coverage without duplicating it:
 *  - src/lib/__tests__/auction-tooltip.test.ts locks `buildAllowedRangeLabel`
 *    at the string level for UTC / EDT / JST / IST — no DOM.
 *  - e2e/auction-schedule.spec.ts asserts the disabled Review button and the
 *    single-locale server rejection.
 *
 * This suite drives the real form on /listings/new:
 *  1. Change the `#scheduled-tz` <select>. The allowed-range paragraph
 *     (`#auction-allowed-range`), the `min`/`max`/`title` on the datetime
 *     input, and the tail `(tz)` label must all switch to the new zone.
 *  2. With an out-of-window start already picked, switching the timezone
 *     must re-render the inline error with the newly-formatted range
 *     suffix — the error state must not go stale.
 *  3. With an in-window start, switching zones must keep the error absent
 *     (i.e. the validator recomputes against the same instant, not a stale
 *     wall-clock string).
 */
import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { AUCTION_SCHEDULE_ERROR } from "../src/lib/auction-schedule";
import { buildAllowedRangeLabel, formatInTz } from "../src/lib/auction-tooltip";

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
  const email = `e2e-tz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@e2e.domainry.test`;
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

async function openScheduledPicker(page: Page) {
  await page.goto("/listings/new", { waitUntil: "domcontentloaded" });
  await page
    .locator('input[placeholder="example.com"]')
    .fill(`e2e-tz-${Date.now().toString(36)}.test`);
  await page.getByText(/^Auction$/).first().click();
  await page.locator('input[placeholder="100"]').first().fill("250");
  await page.getByText(/Schedule within 5 days/i).click();
  await expect(page.locator('input[type="datetime-local"]')).toBeVisible();
}

/**
 * Format the same wall-clock string the form does for the datetime-local input,
 * expressing `at` in `tz`.
 */
function localInputInTz(at: Date, tz: string): string {
  const dtf = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const parts = Object.fromEntries(
    dtf.formatToParts(at).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

test.describe("Auction scheduling — timezone reactivity", () => {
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

  test("Allowed-range paragraph + input title update when timezone changes", async ({ page }) => {
    await openScheduledPicker(page);

    const tzSelect = page.locator("#scheduled-tz");
    const rangePara = page.locator("#auction-allowed-range");
    const dateInput = page.locator('input[type="datetime-local"]');

    for (const tz of ["UTC", "Asia/Tokyo", "America/New_York"] as const) {
      await tzSelect.selectOption(tz);

      // The paragraph mirrors formatInTz(now,tz) → formatInTz(now+5d,tz) (tz).
      // We can't assert exact minute-precision timestamps against Date.now(),
      // so anchor on the tail `(tz)` marker and the tz-name segment produced
      // by `formatInTz` — both are deterministic per zone.
      await expect(rangePara).toContainText(`(${tz})`);

      // The input's title uses the same helper prefixed with "Allowed start:".
      // Assert the prefix + tz suffix are present; the middle timestamps are
      // clock-time-sensitive and covered by the unit snapshot tests.
      const title = await dateInput.getAttribute("title");
      expect(title, `expected input title for ${tz}`).toContain("Allowed start:");
      expect(title).toContain(`(${tz})`);

      // The input's `min` and `max` must be wall-clock expressions in `tz`.
      // Rather than reconstruct them exactly (Date.now drift), assert format
      // and that they differ across zones by re-picking a distant zone below.
      const min = await dateInput.getAttribute("min");
      const max = await dateInput.getAttribute("max");
      expect(min).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
      expect(max).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    }

    // Sanity: min in Tokyo and min in Los Angeles must not be equal — the
    // wall-clock representation of "now" depends on the zone.
    await tzSelect.selectOption("Asia/Tokyo");
    const tokyoMin = await dateInput.getAttribute("min");
    await tzSelect.selectOption("America/Los_Angeles");
    const laMin = await dateInput.getAttribute("min");
    expect(tokyoMin).not.toBe(laMin);
  });

  test("Out-of-window error re-renders with the new timezone's range label", async ({ page }) => {
    await openScheduledPicker(page);

    // Pick an out-of-window instant (30 days ahead) expressed in UTC first.
    const outOfWindow = new Date(Date.now() + 30 * 86_400_000);
    const tzSelect = page.locator("#scheduled-tz");
    await tzSelect.selectOption("UTC");
    const dateInput = page.locator('input[type="datetime-local"]');
    await dateInput.fill(localInputInTz(outOfWindow, "UTC"));
    await dateInput.dispatchEvent("change");

    const alert = page.getByRole("alert").filter({ hasText: AUCTION_SCHEDULE_ERROR });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("(UTC)");

    // Switch timezone — the error must persist AND its `Allowed: …` suffix
    // must switch to the newly-selected zone's `(tz)` marker.
    await tzSelect.selectOption("Asia/Tokyo");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("(Asia/Tokyo)");
    await expect(alert).not.toContainText("(UTC)");

    // And once more — proving the update isn't a one-shot Tokyo latch.
    await tzSelect.selectOption("America/New_York");
    await expect(alert).toContainText("(America/New_York)");
  });

  test("In-window start stays valid across timezone changes (no phantom error)", async ({ page }) => {
    await openScheduledPicker(page);

    const inWindow = new Date(Date.now() + 2 * 86_400_000);
    const tzSelect = page.locator("#scheduled-tz");
    const dateInput = page.locator('input[type="datetime-local"]');

    await tzSelect.selectOption("UTC");
    await dateInput.fill(localInputInTz(inWindow, "UTC"));
    await dateInput.dispatchEvent("change");

    const alert = page.getByRole("alert").filter({ hasText: AUCTION_SCHEDULE_ERROR });
    await expect(alert).toHaveCount(0);

    // After switching timezone the form re-formats the wall-clock display,
    // but the underlying instant is still +2d, so the error must remain absent
    // AND the Review button must remain enabled.
    for (const tz of ["Asia/Tokyo", "America/New_York", "Pacific/Auckland"] as const) {
      await tzSelect.selectOption(tz);
      // Re-fill using the wall-clock representation of the same instant in `tz`
      // — mirrors what a user would do after selecting a new zone.
      await dateInput.fill(localInputInTz(inWindow, tz));
      await dateInput.dispatchEvent("change");
      await expect(alert).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Continue to review/i })).toBeEnabled();
    }
  });

  test("Tooltip helper output matches the DOM label for each selected zone", async ({ page }) => {
    // Guards the contract between `buildAllowedRangeLabel` / `formatInTz`
    // (snapshot-locked) and the actual rendered paragraph — proves the form
    // uses those helpers, not a divergent inline formatter.
    await openScheduledPicker(page);

    const tzSelect = page.locator("#scheduled-tz");
    const rangePara = page.locator("#auction-allowed-range");

    for (const tz of ["UTC", "Asia/Kolkata", "Pacific/Auckland"] as const) {
      await tzSelect.selectOption(tz);
      // Read the paragraph and re-derive it from the helpers using a
      // ~same-second `now`. Minute precision is enough — both formatters
      // truncate to the minute — but allow one minute of drift.
      const domText = (await rangePara.textContent())?.replace(/\s+/g, " ").trim() ?? "";
      const now = Date.now();
      const candidates = [now, now - 60_000, now + 60_000].map((ms) => {
        const helper = buildAllowedRangeLabel(ms, ms + 5 * 86_400_000, tz);
        // The DOM wraps timestamps in <span>s — compare on the collapsed text.
        return `Allowed range: ${helper.replace(` (${tz})`, "")} (${tz})`.replace(/\s+/g, " ");
      });
      expect(
        candidates.some((c) => domText.includes(c) || domText.includes(formatInTz(new Date(now), tz))),
        `expected DOM label for ${tz} to match helper output; DOM=${domText}`,
      ).toBe(true);
    }
  });
});
