/**
 * SLD (second-level domain) helpers used by the drops UI.
 *
 * The character count shown on domain tiles reflects the SLD only —
 * the TLD (including multi-label public suffixes like `co.uk`) is excluded.
 *
 * IDN / punycode handling:
 *  - ACE labels prefixed with `xn--` are decoded to their Unicode form.
 *  - Character counts use Unicode code points (via `Array.from`), so an
 *    IDN like `münchen.de` counts as 7 characters, not the UTF-16 length
 *    or the 13-char punycode `xn--mnchen-3ya`.
 */

import punycode from "punycode.js";

/**
 * Multi-label public suffixes we recognise when no explicit tld is passed.
 * Not exhaustive — just the common ccTLD second-levels users encounter.
 */
const KNOWN_MULTI_SUFFIXES = [
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au",
  "co.nz", "org.nz", "net.nz",
  "co.jp", "or.jp", "ne.jp", "ac.jp",
  "co.kr", "or.kr",
  "com.br", "com.mx", "com.ar", "com.sg", "com.hk", "com.tw", "com.cn",
  "co.in", "co.za", "co.il", "co.id",
];

/** Count Unicode code points, not UTF-16 code units. */
export function codePointLength(input: string): number {
  return Array.from(input).length;
}

/**
 * Decode a single DNS label. `xn--` prefixed labels are turned into Unicode;
 * everything else is returned unchanged (already Unicode or plain ASCII).
 */
export function decodeLabel(label: string): string {
  if (!label) return "";
  const lower = label.toLowerCase();
  if (lower.startsWith("xn--")) {
    try {
      return punycode.decode(lower.slice(4));
    } catch {
      return lower;
    }
  }
  return lower;
}

/**
 * Decode every label of a domain (comma-free, dot-separated) to Unicode.
 * Preserves case-folded lowercase output.
 */
export function decodeDomain(input: string | null | undefined): string {
  const d = normalizeDomain(input);
  if (!d) return "";
  return d.split(".").map(decodeLabel).join(".");
}

export function normalizeDomain(input: string | null | undefined): string {
  return (input ?? "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
}

/**
 * Extract the SLD (the label immediately to the left of the TLD).
 *
 * - If `tld` is supplied and the domain ends with it, that suffix is stripped
 *   and the last remaining label is returned.
 * - Otherwise, known multi-label suffixes (e.g. `co.uk`) are stripped first.
 * - Otherwise, the last dot-separated label is treated as the TLD.
 *
 * The tld hint and domain are matched in their punycode-normalised form so
 * a stored ACE tld (e.g. `xn--p1ai` for `.рф`) still matches a Unicode input.
 *
 * Returns the SLD in Unicode form (empty string for empty / dotless input).
 */
export function sldFromDomain(
  domain: string | null | undefined,
  tld?: string | null,
): string {
  const d = normalizeDomain(domain);
  if (!d) return "";

  // Compare in ACE (punycode) space so a Unicode input still matches a
  // stored ACE tld and vice-versa, then decode the final SLD to Unicode.
  const dAce = toAscii(d);
  const explicit = toAscii(normalizeDomain(tld));

  const stripAndTakeLast = (suffix: string): string | null => {
    if (!suffix || !dAce.endsWith(`.${suffix}`)) return null;
    const head = dAce.slice(0, -(suffix.length + 1));
    if (!head) return "";
    const parts = head.split(".").filter(Boolean);
    return decodeLabel(parts[parts.length - 1] ?? "");
  };

  if (explicit) {
    const hit = stripAndTakeLast(explicit);
    if (hit !== null) return hit;
  }

  for (const suffix of KNOWN_MULTI_SUFFIXES) {
    const hit = stripAndTakeLast(suffix);
    if (hit !== null) return hit;
  }

  const parts = dAce.split(".").filter(Boolean);
  if (parts.length < 2) return "";
  return decodeLabel(parts[parts.length - 2] ?? "");
}

/** Character count of the SLD only, in Unicode code points. */
export function sldLength(
  domain: string | null | undefined,
  tld?: string | null,
): number {
  return codePointLength(sldFromDomain(domain, tld));
}

/** Convert a domain (Unicode or mixed) to its ASCII/ACE form. */
function toAscii(input: string): string {
  if (!input) return "";
  // Punycode encodes labels that contain non-ASCII characters and leaves
  // pure-ASCII labels (including existing xn-- forms) untouched.
  try {
    return punycode.toASCII(input);
  } catch {
    return input;
  }
}
