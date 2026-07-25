// Client-side scrubber for the Auth health card. Any http(s):// substring
// found in a health-response field is redacted before it reaches the UI,
// unless the VITE_ENABLE_AUTH_HEALTH_URLS flag is set to "true".
//
// The env flag is read at call time (not module load) so tests can toggle
// it via vi.stubEnv without needing a module reset.

export const URL_RE = /https?:\/\/[^\s"'`)]+/gi;
const REDACTED = "[redacted-url]";

export function isClientUrlExposureEnabled(): boolean {
  try {
    return (
      String(import.meta.env?.VITE_ENABLE_AUTH_HEALTH_URLS ?? "").toLowerCase() ===
      "true"
    );
  } catch {
    return false;
  }
}

// Direct import is safe: metrics only imports isClientUrlExposureEnabled
// from this file, so no cycle at evaluation time.
import { recordScrub } from "@/lib/auth-health-scrub-metrics";

function report(source: "deepScrub" | "safeText", matches: number, chars: number, path?: string) {
  if (matches <= 0) return;
  recordScrub(source, matches, chars, path);
}

function scrubString(input: string): { out: string; matches: number; chars: number } {
  URL_RE.lastIndex = 0;
  const hits = input.match(URL_RE);
  if (!hits || hits.length === 0) return { out: input, matches: 0, chars: 0 };
  const chars = hits.reduce((s, h) => s + h.length, 0);
  return { out: input.replace(URL_RE, REDACTED), matches: hits.length, chars };
}

export function safeText(input: string | undefined | null): string | undefined {
  if (input == null) return undefined;
  if (isClientUrlExposureEnabled()) return input;
  const { out, matches, chars } = scrubString(String(input));
  report("safeText", matches, chars);
  return out;
}

// Recursively walks any value and replaces URL-shaped substrings in every
// string it encounters. Objects/arrays are cloned so ingress data stays
// immutable. Non-string primitives pass through unchanged.
export function deepScrub<T>(value: T): T {
  if (isClientUrlExposureEnabled()) return value;
  const acc = { matches: 0, chars: 0, sample: undefined as string | undefined };
  const out = scrubValue(value, "", acc) as T;
  report("deepScrub", acc.matches, acc.chars, acc.sample);
  return out;
}

function scrubValue(
  value: unknown,
  path: string,
  acc: { matches: number; chars: number; sample: string | undefined },
): unknown {
  if (value == null) return value;
  if (typeof value === "string") {
    const { out, matches, chars } = scrubString(value);
    if (matches > 0) {
      acc.matches += matches;
      acc.chars += chars;
      if (!acc.sample) acc.sample = path || "(root)";
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((v, i) => scrubValue(v, `${path}[${i}]`, acc));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubValue(v, path ? `${path}.${k}` : k, acc);
    }
    return out;
  }
  return value;
}
