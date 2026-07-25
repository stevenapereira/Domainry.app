import { useCallback, useRef } from "react";

/**
 * Prevents rapid taps from creating multiple checkout sessions.
 *
 * Returns a `guard` wrapper: within `windowMs` of the last accepted call,
 * subsequent invocations are dropped. React state flips (e.g. `checkoutOpen`)
 * eventually re-disable the button, but a ref-based lock catches the window
 * between the first click and the next render — the exact gap where a
 * double-tap could fire two Stripe sessions.
 *
 * const guard = useCheckoutDebounce();
 * onClick={guard(() => startCheckout("buy"))}
 */
export function useCheckoutDebounce(windowMs = 800) {
  const lastRef = useRef(0);
  return useCallback(
    <A extends unknown[]>(fn: (...args: A) => void) =>
      (...args: A) => {
        const now = Date.now();
        if (now - lastRef.current < windowMs) return;
        lastRef.current = now;
        fn(...args);
      },
    [windowMs],
  );
}
