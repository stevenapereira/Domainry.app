/**
 * Shared formatters for the auction scheduling tooltip / inline error range hint.
 * Extracted so unit / snapshot tests can lock the exact user-facing string.
 */

export function formatInTz(d: Date, tz: string): string {
  return d.toLocaleString(undefined, {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/**
 * The `now → now+5d (tz)` label rendered in the inline validation tooltip
 * and appended to the schedule error message.
 */
export function buildAllowedRangeLabel(nowMs: number, maxMs: number, tz: string): string {
  return `${formatInTz(new Date(nowMs), tz)} → ${formatInTz(new Date(maxMs), tz)} (${tz})`;
}
