import { describe, it, expect } from "vitest";
import { buildAllowedRangeLabel, formatInTz } from "@/lib/auction-tooltip";

// Fixed instants so snapshots are deterministic regardless of wall-clock.
// now = 2026-07-17T12:00:00Z, max = now + 5 days
const NOW_MS = Date.UTC(2026, 6, 17, 12, 0, 0);
const MAX_MS = NOW_MS + 5 * 24 * 60 * 60 * 1000;

describe("auction tooltip allowed range label", () => {
  it("formats a single instant in UTC with weekday/month/day/hour/minute/tz", () => {
    expect(formatInTz(new Date(NOW_MS), "UTC")).toMatchInlineSnapshot(
      `"Fri, Jul 17, 12:00 PM UTC"`,
    );
  });

  it("renders the now → now+5d range in UTC", () => {
    expect(buildAllowedRangeLabel(NOW_MS, MAX_MS, "UTC")).toMatchInlineSnapshot(
      `"Fri, Jul 17, 12:00 PM UTC → Wed, Jul 22, 12:00 PM UTC (UTC)"`,
    );
  });

  it("renders the range in America/New_York (EDT, -04:00)", () => {
    expect(buildAllowedRangeLabel(NOW_MS, MAX_MS, "America/New_York")).toMatchInlineSnapshot(
      `"Fri, Jul 17, 8:00 AM EDT → Wed, Jul 22, 8:00 AM EDT (America/New_York)"`,
    );
  });

  it("renders the range in Asia/Tokyo (JST, +09:00)", () => {
    expect(buildAllowedRangeLabel(NOW_MS, MAX_MS, "Asia/Tokyo")).toMatchInlineSnapshot(
      `"Fri, Jul 17, 9:00 PM GMT+9 → Wed, Jul 22, 9:00 PM GMT+9 (Asia/Tokyo)"`,
    );
  });

  it("renders the range in Asia/Kolkata (half-hour offset, +05:30)", () => {
    expect(buildAllowedRangeLabel(NOW_MS, MAX_MS, "Asia/Kolkata")).toMatchInlineSnapshot(
      `"Fri, Jul 17, 5:30 PM GMT+5:30 → Wed, Jul 22, 5:30 PM GMT+5:30 (Asia/Kolkata)"`,
    );
  });

  it("always ends with the timezone identifier in parentheses", () => {
    for (const tz of ["UTC", "Europe/London", "Pacific/Auckland", "Asia/Kolkata"]) {
      expect(buildAllowedRangeLabel(NOW_MS, MAX_MS, tz)).toMatch(
        new RegExp(`\\(${tz.replace("/", "\\/")}\\)$`),
      );
    }
  });
});
