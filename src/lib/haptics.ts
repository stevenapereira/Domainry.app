// Subtle haptic feedback for premium CTA presses.
//
// Only fires on touch-capable devices (coarse pointer) where `navigator.vibrate`
// is implemented — currently Android Chrome / Chromium-based Android browsers.
// Desktop browsers (Chrome/Edge on Windows, Safari on macOS, Firefox everywhere)
// either don't ship the API or ignore the call, so the guard keeps the
// experience opt-in per platform without side-effects elsewhere.
//
// Also respects prefers-reduced-motion — users who dial motion down are
// signalling they want less sensory feedback, so we honour that here too.

let cachedSupported: boolean | null = null;

function isSupported(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (cachedSupported !== null) return cachedSupported;
  const hasVibrate = typeof navigator.vibrate === "function";
  const coarsePointer =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  const reducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  cachedSupported = hasVibrate && coarsePointer && !reducedMotion;
  return cachedSupported;
}

/**
 * Trigger a short, subtle haptic tap (~10ms) — meant for primary CTA presses
 * like Buy now / Rent now / Bid now. Silently no-ops on desktop, on iOS Safari
 * (no Vibration API), and when the user prefers reduced motion.
 */
export function hapticTap(durationMs = 10): void {
  if (!isSupported()) return;
  try {
    navigator.vibrate(durationMs);
  } catch {
    // Some browsers throw when called outside a user gesture; ignore.
  }
}
