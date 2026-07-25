import { describe, it, expect } from "vitest";
import { buildAllowedRangeLabel, formatInTz } from "@/lib/auction-tooltip";

/**
 * DST boundary snapshot tests for the `now → now+5d (tz)` tooltip label.
 *
 * Each case picks a `now` instant so that `now + 5 days` crosses a DST
 * transition in the selected timezone. The wall-clock hour and the
 * timeZoneName abbreviation on the max side MUST differ from the now side
 * — locking that the label always reflects the timezone's current offset
 * at each endpoint rather than a single frozen offset applied to both.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

describe("auction tooltip DST boundary handling", () => {
  it("America/New_York — spring forward (EST → EDT) within the 5d window", () => {
    // 2026-03-06 12:00 UTC → 2026-03-11 12:00 UTC (crosses 2026-03-08 spring-forward)
    const now = Date.UTC(2026, 2, 6, 12, 0, 0);
    const max = now + 5 * DAY_MS;
    expect(buildAllowedRangeLabel(now, max, "America/New_York")).toMatchInlineSnapshot(
      `"Fri, Mar 6, 7:00 AM EST → Wed, Mar 11, 8:00 AM EDT (America/New_York)"`,
    );
    // Endpoints must use different tz abbreviations across the transition.
    expect(formatInTz(new Date(now), "America/New_York")).toContain("EST");
    expect(formatInTz(new Date(max), "America/New_York")).toContain("EDT");
  });

  it("America/New_York — fall back (EDT → EST) within the 5d window", () => {
    // 2026-10-30 12:00 UTC → 2026-11-04 12:00 UTC (crosses 2026-11-01 fall-back)
    const now = Date.UTC(2026, 9, 30, 12, 0, 0);
    const max = now + 5 * DAY_MS;
    expect(buildAllowedRangeLabel(now, max, "America/New_York")).toMatchInlineSnapshot(
      `"Fri, Oct 30, 8:00 AM EDT → Wed, Nov 4, 7:00 AM EST (America/New_York)"`,
    );
    expect(formatInTz(new Date(now), "America/New_York")).toContain("EDT");
    expect(formatInTz(new Date(max), "America/New_York")).toContain("EST");
  });

  it("Europe/London — spring forward (GMT → BST/GMT+1) within the 5d window", () => {
    // 2026-03-27 12:00 UTC → 2026-04-01 12:00 UTC (crosses 2026-03-29 spring-forward)
    const now = Date.UTC(2026, 2, 27, 12, 0, 0);
    const max = now + 5 * DAY_MS;
    expect(buildAllowedRangeLabel(now, max, "Europe/London")).toMatchInlineSnapshot(
      `"Fri, Mar 27, 12:00 PM GMT → Wed, Apr 1, 1:00 PM GMT+1 (Europe/London)"`,
    );
    expect(formatInTz(new Date(now), "Europe/London")).toContain("GMT");
    expect(formatInTz(new Date(max), "Europe/London")).toContain("GMT+1");
  });

  it("Europe/London — fall back (BST/GMT+1 → GMT) within the 5d window", () => {
    // 2026-10-23 12:00 UTC → 2026-10-28 12:00 UTC (crosses 2026-10-25 fall-back)
    const now = Date.UTC(2026, 9, 23, 12, 0, 0);
    const max = now + 5 * DAY_MS;
    expect(buildAllowedRangeLabel(now, max, "Europe/London")).toMatchInlineSnapshot(
      `"Fri, Oct 23, 1:00 PM GMT+1 → Wed, Oct 28, 12:00 PM GMT (Europe/London)"`,
    );
  });

  it("Australia/Sydney — southern-hemisphere fall back (AEDT → AEST) within the 5d window", () => {
    // 2026-04-03 12:00 UTC → 2026-04-08 12:00 UTC (crosses 2026-04-05 fall-back in AU)
    const now = Date.UTC(2026, 3, 3, 12, 0, 0);
    const max = now + 5 * DAY_MS;
    expect(buildAllowedRangeLabel(now, max, "Australia/Sydney")).toMatchInlineSnapshot(
      `"Fri, Apr 3, 11:00 PM GMT+11 → Wed, Apr 8, 10:00 PM GMT+10 (Australia/Sydney)"`,
    );
    expect(formatInTz(new Date(now), "Australia/Sydney")).toContain("GMT+11");
    expect(formatInTz(new Date(max), "Australia/Sydney")).toContain("GMT+10");
  });

  it("Australia/Sydney — southern-hemisphere spring forward (AEST → AEDT) within the 5d window", () => {
    // 2026-10-02 12:00 UTC → 2026-10-07 12:00 UTC (crosses 2026-10-04 spring-forward in AU)
    const now = Date.UTC(2026, 9, 2, 12, 0, 0);
    const max = now + 5 * DAY_MS;
    expect(buildAllowedRangeLabel(now, max, "Australia/Sydney")).toMatchInlineSnapshot(
      `"Fri, Oct 2, 10:00 PM GMT+10 → Wed, Oct 7, 11:00 PM GMT+11 (Australia/Sydney)"`,
    );
  });

  it("non-DST timezones keep an identical abbreviation on both endpoints even across a DST transition elsewhere", () => {
    // Same instants as the NY spring-forward case, but rendered in UTC and Asia/Tokyo (no DST).
    const now = Date.UTC(2026, 2, 6, 12, 0, 0);
    const max = now + 5 * DAY_MS;
    for (const tz of ["UTC", "Asia/Tokyo", "Asia/Kolkata"]) {
      const nowLabel = formatInTz(new Date(now), tz);
      const maxLabel = formatInTz(new Date(max), tz);
      // Strip the leading "Weekday, Mon D, " so we compare just "H:MM AM/PM TZ".
      const nowTail = nowLabel.replace(/^[^,]+,\s[^,]+,\s/, "");
      const maxTail = maxLabel.replace(/^[^,]+,\s[^,]+,\s/, "");
      expect(nowTail).toBe(maxTail);
    }
  });

  it("wall-clock hour shifts by exactly 1h across every DST transition (spring or fall)", () => {
    const cases: Array<{ now: number; tz: string; deltaHours: number }> = [
      { now: Date.UTC(2026, 2, 6, 12, 0, 0), tz: "America/New_York", deltaHours: 1 }, // spring fwd
      { now: Date.UTC(2026, 9, 30, 12, 0, 0), tz: "America/New_York", deltaHours: -1 }, // fall back
      { now: Date.UTC(2026, 2, 27, 12, 0, 0), tz: "Europe/London", deltaHours: 1 },
      { now: Date.UTC(2026, 9, 23, 12, 0, 0), tz: "Europe/London", deltaHours: -1 },
      { now: Date.UTC(2026, 3, 3, 12, 0, 0), tz: "Australia/Sydney", deltaHours: -1 },
      { now: Date.UTC(2026, 9, 2, 12, 0, 0), tz: "Australia/Sydney", deltaHours: 1 },
    ];
    for (const { now, tz, deltaHours } of cases) {
      const max = now + 5 * DAY_MS;
      const hourOf = (ms: number) =>
        Number(
          new Intl.DateTimeFormat("en-US", {
            timeZone: tz,
            hour: "numeric",
            hour12: false,
          }).format(new Date(ms)),
        );
      expect(hourOf(max) - hourOf(now)).toBe(deltaHours);
    }
  });
});
