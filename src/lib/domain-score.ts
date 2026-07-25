// Deterministic quality score matching the algorithm used for the /drops
// catalog. See src/lib/dropped-domains.server.ts. Values fall in the
// approximate 0–150 range but are clamped to 0–100 for display parity
// with the Vault (drops) cards.
import { sldLength } from "@/lib/sld";

export function computeQualityScore(
  domain: string,
  tld: string,
  opts?: { isDictionaryWord?: boolean },
): number {
  const sld = sldLength(domain, tld);
  let score = 100 - sld * 4;
  if (opts?.isDictionaryWord) score += 30;
  const t = (tld || "").toLowerCase();
  if (t === "com") score += 15;
  else if (t === "ai") score += 10;
  else if (t === "io") score += 8;
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function yearsSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const ms = Date.now() - t;
  if (ms <= 0) return 0;
  return Math.floor(ms / (365.2425 * 24 * 60 * 60 * 1000));
}
