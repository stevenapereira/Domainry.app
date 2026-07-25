/**
 * Deterministic per-seed animation delay for `.btn-trace-glow` (and any
 * similar CSS animation that wants stable, spread-out staggering).
 *
 * Same seed → same delay, forever. Stable across rerenders, route changes,
 * SSR/CSR hydration, and page reloads. Different seeds get well-distributed
 * delays because the seed is run through a full-string FNV-1a hash rather
 * than a length + first-char shortcut.
 *
 * Returned value is a negative CSS `<time>` string (e.g. `"-2.317s"`) so
 * each element starts partway through its cycle immediately — no initial
 * dead period before the first arc appears.
 */

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a(input: string): number {
  let hash = FNV_OFFSET;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    // Math.imul keeps this a well-defined 32-bit multiply.
    hash = Math.imul(hash, FNV_PRIME);
  }
  // Force unsigned so downstream modulo behaves consistently.
  return hash >>> 0;
}

/**
 * @param seed        Stable identity for the element (e.g. domain name).
 * @param cycleMs     Animation cycle length in ms. Must match the CSS
 *                    `animation-duration`. Defaults to 3600ms to match
 *                    `.btn-trace-glow`.
 * @param variantKey  Optional extra key to derive a distinct delay for a
 *                    second animated pseudo on the same seed
 *                    (e.g. `"outline"` vs `"halo"`).
 */
export function traceDelay(
  seed: string,
  cycleMs = 3600,
  variantKey = "",
): string {
  const composite = variantKey ? `${seed}\u0000${variantKey}` : seed;
  const offsetMs = fnv1a(composite) % cycleMs;
  // Millisecond precision is enough; keep the string short.
  return `-${(offsetMs / 1000).toFixed(3)}s`;
}
