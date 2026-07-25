// Locale-friendly formatters used across the Journal to show "last updated" info.
// `formatFeedDate` produces a short human date (e.g. "12 Jul 2026" / "Jul 12, 2026"
// depending on the visitor's locale). `formatFeedTimestamp` produces the exact
// timestamp with timezone (e.g. "12 July 2026 at 14:32 BST") for tooltips.

const isValid = (d: Date) => !Number.isNaN(d.getTime());

export function formatFeedDate(input: string | Date | null | undefined): string | null {
  if (!input) return null;
  const d = typeof input === "string" ? new Date(input) : input;
  if (!isValid(d)) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(d);
  } catch {
    return d.toDateString();
  }
}

export function formatFeedTimestamp(input: string | Date | null | undefined): string | null {
  if (!input) return null;
  const d = typeof input === "string" ? new Date(input) : input;
  if (!isValid(d)) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "long",
      timeStyle: "long",
    }).format(d);
  } catch {
    return d.toString();
  }
}
