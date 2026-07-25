// Tiny cross-component signal used to move keyboard/screen-reader focus
// back to the domain grid after a successful retry from
// `DomainCardGridError`. The error boundary sets the flag when the user
// clicks Retry; the grid container consumes it on mount and focuses the
// first focusable descendant (typically the first card's link).
import { useEffect, type RefObject } from "react";

let pending = false;

/** Called from the error boundary right before the loader is invalidated
 *  and the boundary is reset. The next grid mount will honour this. */
export function requestGridFocusAfterRetry(): void {
  pending = true;
}

/** Read + clear helper — exported for tests. */
export function consumeGridFocusRequest(): boolean {
  if (!pending) return false;
  pending = false;
  return true;
}

/** Hook: on mount, if a retry-focus request is pending, focus the first
 *  focusable element inside `ref` (or the container itself as a fallback).
 *  Safe to attach to any grid container — a no-op when no retry happened. */
export function useFocusGridOnRetry(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!consumeGridFocusRequest()) return;
    const el = ref.current;
    if (!el) return;
    // Prefer the first natively-focusable descendant so keyboard flow
    // continues into the grid content, not just its container.
    const focusable = el.querySelector<HTMLElement>(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    const target = focusable ?? el;
    // Ensure container is focusable as a fallback landing spot.
    if (target === el && !el.hasAttribute("tabindex")) {
      el.setAttribute("tabindex", "-1");
    }
    // Defer to the next frame so any layout/animation settles first.
    requestAnimationFrame(() => {
      target.focus({ preventScroll: false });
    });
  }, [ref]);
}
