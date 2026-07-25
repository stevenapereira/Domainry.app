export function formatPrice(amount: number | null | undefined, currency = "USD") {
  if (amount == null) return "—";
  // Loader data can arrive as NaN/Infinity when a numeric column is
  // corrupted or a coercion fails upstream; Intl.NumberFormat would
  // otherwise render "$NaN" / "$∞" straight into the UI. Fall back to the
  // same em-dash placeholder used for missing values.
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  // Currency codes must be 3 ASCII letters; anything else throws inside
  // Intl.NumberFormat and would crash the whole card render.
  const safeCurrency = typeof currency === "string" && /^[A-Za-z]{3}$/.test(currency)
    ? currency.toUpperCase()
    : "USD";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: safeCurrency,
    maximumFractionDigits: n % 1 === 0 ? 0 : 2,
  }).format(n);
}

/**
 * Canonical monthly-rent price formatter.
 *
 * Always emits `<currency-formatted-amount>/month` — the "/month" suffix is
 * non-negotiable so every rent surface reads the same way. Currency mapping
 * defers to `formatPrice`, which:
 *   - coerces to Number and falls back to "—/month" when the input is
 *     null / undefined / NaN / Infinity / non-numeric (never "$NaN/month",
 *     never "$0k/month" from a corrupt loader value)
 *   - validates the ISO currency code (3 letters) and defaults to USD when
 *     the source ships something malformed, so unknown source currencies
 *     never leak a bare "undefined" or crash the render
 *   - uses two fraction digits only when the amount actually has a
 *     fractional part (avoids `$25.00/month` for integer inputs)
 *
 * When the amount is missing/invalid, the "/month" suffix is dropped
 * along with it — a lone "—" reads correctly; "—/month" does not.
 */
// Allowlist of ISO 4217 codes we're willing to render. Anything outside
// this list falls back to USD — Intl.NumberFormat accepts arbitrary
// 3-letter codes and would happily render "XYZ 75", leaking a bogus
// source currency straight into the UI.
const KNOWN_CURRENCIES: ReadonlySet<string> = new Set([
  "USD", "EUR", "GBP", "JPY", "CAD", "AUD", "NZD", "CHF", "SEK", "NOK",
  "DKK", "HKD", "SGD", "CNY", "KRW", "INR", "BRL", "MXN", "ZAR", "AED",
  "PLN", "TRY", "ILS", "RUB", "THB", "TWD", "MYR", "IDR", "PHP",
]);

export function formatRentPrice(
  amount: number | null | undefined,
  currency: string | null | undefined = "USD",
): string {
  // Reject empty strings up front — Number("") coerces to 0, which would
  // produce "$0/month" from a truly missing loader value.
  if (typeof amount === "string" && (amount as string).trim() === "") return "—";
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (n == null || !Number.isFinite(n as number)) return "—";

  const codeRaw = (currency ?? "USD").toString().trim().toUpperCase();
  const code = KNOWN_CURRENCIES.has(codeRaw) ? codeRaw : "USD";

  const formatted = formatPrice(n as number, code);
  if (formatted === "—") return "—";
  return `${formatted}/month`;
}

export function slugifyDomain(domain: string) {
  return domain.trim().toLowerCase().replace(/[^a-z0-9.-]/g, "-");
}

export function splitDomain(domain: string): { name: string; tld: string } {
  const trimmed = domain.trim().toLowerCase();
  const dot = trimmed.indexOf(".");
  if (dot === -1) return { name: trimmed, tld: "" };
  return { name: trimmed.slice(0, dot), tld: trimmed.slice(dot + 1) };
}

export function timeLeft(iso: string | Date): { d: number; h: number; m: number; s: number; done: boolean; total: number } {
  const end = typeof iso === "string" ? new Date(iso).getTime() : iso.getTime();
  const now = Date.now();
  const diff = Math.max(0, end - now);
  const done = diff === 0;
  const d = Math.floor(diff / 86400000);
  const h = Math.floor((diff % 86400000) / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  const s = Math.floor((diff % 60000) / 1000);
  return { d, h, m, s, done, total: diff };
}
