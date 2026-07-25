/**
 * Valuation price formatter — the single source of truth for how
 * numeric domain valuations render on /drops and in the admin
 * surfaces.
 *
 * Grammar (any renderer must satisfy this):
 *
 *   n < 1_000        → "$" + integer                    e.g. "$500"
 *   1_000 ≤ n < 10k  → "$" + one-decimal + "k"          e.g. "$1.5k"
 *   n ≥ 10_000       → "$" + integer + "k"              e.g. "$25k"
 *
 * Invariants (enforced by unit tests):
 *   - Never returns "$NaN", "$Infinity", "$-Infinity", "$undefined",
 *     "$null" or the empty string.
 *   - Never returns "$0k" — sub-1000 values always use the plain
 *     "$<n>" form ("$0", "$1", …, "$999").
 *   - Every output matches VALID_MONEY.
 *   - Non-finite / non-numeric / negative inputs are rejected (return
 *     null via the nullable variant; throw would break render sites,
 *     so we clamp with `null` and let the caller decide the placeholder).
 */

// Whitelist of every legal fmtMoney output. Kept in sync with the
// spec above so unit tests can `.match()` against it.
//
//   $0-999           → \$\d+
//   $1.0k .. $9.9k   → \$\d+\.\dk
//   $10k, $25k, …    → \$\d+k
export const VALID_MONEY = /^\$(?:\d+|\d+\.\dk|\d+k)$/;

/**
 * Strict formatter — accepts a finite, non-negative number and always
 * returns a string that matches VALID_MONEY.
 *
 * Non-finite / negative inputs return "$0" (the safe, VALID_MONEY
 * neutral value) rather than "$NaN" / "$-…". Renderers that want a
 * placeholder for missing data should use `fmtMoneyOrNull` instead.
 */
export function fmtMoney(n: number): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "$0";
  // Values below 1 still render as "$0" (integer floor) — never "$0k".
  if (n < 1000) return `$${Math.floor(n)}`;
  const scaled = n / 1000;
  // toFixed(0) for ≥10k, toFixed(1) otherwise.
  return `$${scaled.toFixed(n >= 10000 ? 0 : 1)}k`;
}

/**
 * Nullable formatter — returns `null` when there is no value to
 * display, letting the caller render its own placeholder ("—",
 * "n/a", …). Any finite non-negative number is formatted via
 * `fmtMoney`.
 */
export function fmtMoneyOrNull(n: number | null | undefined): string | null {
  if (n == null) return null;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  return fmtMoney(n);
}
