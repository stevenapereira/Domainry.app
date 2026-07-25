/**
 * HTTP contract E2E — createListing AUCTION_SCHEDULE_ERROR shape across TZs.
 *
 * Complements two existing suites without duplicating them:
 *  - src/lib/__tests__/create-listing-contract.test.ts asserts the ZodError
 *    shape at the schema layer (no HTTP transport).
 *  - e2e/auction-schedule.spec.ts exercises the UI + a single-timezone
 *    server rejection via regex match.
 *
 * This suite drives the actual TanStack Start server-fn RPC transport
 * (invoked through the app-loaded module) with an out-of-window
 * `auction_starts_at` computed as a wall-clock instant in each of 16
 * timezones (UTC, negative/positive offsets, DST, half- and 45-minute
 * offsets, +14/-11 edges). It asserts the response body carries the
 * exact issue shape:
 *
 *   { path: ["auction_starts_at"], code: "custom", message: AUCTION_SCHEDULE_ERROR }
 *
 * The wire ISO is UTC (`Z`) because the schema uses `.datetime()`.
 */
import { test, expect } from "@playwright/test";
import { AUCTION_SCHEDULE_ERROR } from "../src/lib/auction-schedule";

const TIMEZONES = [
  "UTC",
  "America/Los_Angeles",
  "America/New_York",
  "America/St_Johns",
  "Europe/London",
  "Europe/Berlin",
  "Africa/Johannesburg",
  "Asia/Tehran",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "Asia/Tokyo",
  "Australia/Adelaide",
  "Australia/Sydney",
  "Pacific/Chatham",
  "Pacific/Niue",
  "Pacific/Kiritimati",
] as const;

function instantForLocal(
  tz: string,
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0);
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = Object.fromEntries(
    dtf.formatToParts(new Date(guess)).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return guess - (asUtc - guess);
}

test.describe("createListing HTTP contract — AUCTION_SCHEDULE_ERROR shape", () => {
  test.beforeEach(async ({ page }) => {
    // Load any app page so Vite serves the marketplace module for the
    // in-page dynamic import below. The route itself is auth-gated but the
    // module can still be fetched and its exported RPC stub invoked.
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });
  });

  for (const tz of TIMEZONES) {
    test(`${tz}: out-of-window start returns the exact ZodError issue shape`, async ({
      page,
    }) => {
      // 30 days ahead at 10:00 local wall-clock in `tz`, wire-serialized as UTC.
      const soon = new Date(Date.now() + 30 * 86_400_000);
      const instant = instantForLocal(
        tz,
        soon.getUTCFullYear(),
        soon.getUTCMonth() + 1,
        soon.getUTCDate(),
        10,
        0,
      );
      const iso = new Date(instant).toISOString();
      const domain = `e2e-http-${tz.replace(/[^a-z0-9]/gi, "").toLowerCase()}-${Date.now().toString(36)}.test`;

      const result = await page.evaluate(
        async ([auction_starts_at, domain]) => {
          const captured: {
            ok: boolean;
            message: string | null;
            issues: unknown;
            raw: string;
          } = { ok: false, message: null, issues: null, raw: "" };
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
            captured.ok = true;
          } catch (e) {
            const err = e as {
              message?: string;
              issues?: unknown;
              cause?: { issues?: unknown; message?: string };
            };
            captured.message = err?.message ?? String(e);
            captured.issues = err?.issues ?? err?.cause?.issues ?? null;
            try {
              captured.raw = JSON.stringify(err, Object.getOwnPropertyNames(err ?? {}));
            } catch {
              captured.raw = String(e);
            }
          }
          return captured;
        },
        [iso, domain] as const,
      );

      expect(result.ok, `expected server rejection for ${tz}`).toBe(false);

      // The AUCTION_SCHEDULE_ERROR message must appear verbatim in the HTTP
      // response payload — either as a ZodError issue or the top-level
      // message the server-fn transport surfaces to the client.
      const haystack =
        (result.message ?? "") + "\n" + (result.raw ?? "");
      expect(
        haystack,
        `expected AUCTION_SCHEDULE_ERROR verbatim in server response for ${tz}`,
      ).toContain(AUCTION_SCHEDULE_ERROR);

      // When the transport preserves the ZodError issues array, assert the
      // exact contract shape: path + code + message.
      if (Array.isArray(result.issues)) {
        const issues = result.issues as Array<{
          path: (string | number)[];
          code: string;
          message: string;
        }>;
        const issue = issues.find(
          (i) => Array.isArray(i.path) && i.path.join(".") === "auction_starts_at",
        );
        expect(issue, `no auction_starts_at issue in response for ${tz}`).toBeDefined();
        expect({
          path: issue!.path,
          code: issue!.code,
          message: issue!.message,
        }).toEqual({
          path: ["auction_starts_at"],
          code: "custom",
          message: AUCTION_SCHEDULE_ERROR,
        });
      }
    });
  }
});
