// Shared skeleton / empty / error primitives for marketplace domain-card
// grids. Mirrors the /drops page behavior (DropCardSkeleton +
// DropsPendingSkeleton + DropsErrorPage) so browse / home / listings.new all
// share the same loading rhythm and failure UX.
import { Link, useRouter } from "@tanstack/react-router";
import { AlertTriangle, RefreshCw, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { requestGridFocusAfterRetry } from "@/lib/retry-focus";
import { trackEvent, getViewportTag } from "@/lib/analytics";

/** Single-card skeleton — matches DropCardSkeleton dimensions so grids don't
 *  jump when data arrives. */
export function DomainCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex h-full min-h-[220px] flex-col rounded-lg border border-border/60 bg-card/40 p-4"
    >
      <div className="flex items-start gap-3">
        <div className="h-14 w-14 shrink-0 animate-pulse rounded-lg bg-muted/60" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="h-5 w-3/4 animate-pulse rounded bg-muted/60" />
          <div className="flex gap-1.5">
            <div className="h-4 w-16 animate-pulse rounded bg-muted/50" />
            <div className="h-4 w-14 animate-pulse rounded bg-muted/50" />
            <div className="h-4 w-16 animate-pulse rounded bg-muted/50" />
          </div>
        </div>
      </div>
      <div className="mt-3 space-y-1.5">
        <div className="h-3 w-full animate-pulse rounded bg-muted/40" />
        <div className="h-3 w-2/3 animate-pulse rounded bg-muted/40" />
      </div>
      <div className="mt-auto flex items-end justify-between gap-2 border-t border-hairline pt-4">
        <div className="space-y-1.5">
          <div className="h-2.5 w-14 animate-pulse rounded bg-muted/50" />
          <div className="h-6 w-24 animate-pulse rounded bg-muted/60" />
        </div>
        <div className="h-5 w-5 animate-pulse rounded bg-muted/50" />
      </div>
    </div>
  );
}

/** Skeleton grid — same responsive breakpoints as the live grid so the
 *  layout doesn't reflow between pending and resolved states. */
export function DomainCardGridSkeleton({
  count = 9,
  label = "Loading domains",
}: {
  count?: number;
  label?: string;
}) {
  return (
    <div
      className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3"
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      {Array.from({ length: count }).map((_, i) => (
        <DomainCardSkeleton key={i} />
      ))}
      <span className="sr-only">{label}…</span>
    </div>
  );
}

/** Empty state — no listings matched. Mirrors drops' tone but with
 *  marketplace CTAs. `variant="filtered"` shows a "clear filters" CTA. */
export function DomainCardGridEmpty({
  variant = "filtered",
  onClearFilters,
  title,
  description,
}: {
  variant?: "filtered" | "none";
  onClearFilters?: () => void;
  title?: string;
  description?: string;
}) {
  const isFiltered = variant === "filtered";
  return (
    <div
      role="status"
      className="mt-16 flex flex-col items-center gap-4 rounded-lg border border-dashed border-hairline p-16 text-center text-muted-foreground"
    >
      <div className="grid h-12 w-12 place-items-center rounded-full bg-muted/50">
        <Search className="h-6 w-6 text-muted-foreground/70" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <p className="font-serif text-2xl text-foreground">
          {title ?? (isFiltered ? "No lots match those filters." : "The vault is empty right now.")}
        </p>
        <p className="text-sm">
          {description ?? (isFiltered
            ? "Try widening the search or clearing filters."
            : "New listings arrive daily — check back soon or list your own domain.")}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
        {isFiltered && onClearFilters && (
          <Button variant="outline" onClick={onClearFilters}>
            Clear filters
          </Button>
        )}
        <Button variant={isFiltered ? "ghost" : "outline"} asChild>
          <Link to="/auth" search={{ mode: "signup" } as never}>List a domain</Link>
        </Button>
      </div>
    </div>
  );
}

/** Error state for a marketplace listings grid. Mirrors DropsErrorPage's
 *  message + retry structure but scoped to a single section (no full-page
 *  chrome), so it can slot into either a page-level errorComponent or an
 *  inline TanStack Query error branch. */
export function DomainCardGridError({
  error,
  onRetry,
  reset,
}: {
  error?: Error | null;
  onRetry?: () => void | Promise<void>;
  /** Passed by TanStack Router when used as `errorComponent`. Clears the
   *  error boundary UI so the component can re-render after invalidate. */
  reset?: () => void;
}) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  const attemptRef = useRef(0);

  // Fire once per mount — a fresh mount means a fresh error surface (either
  // the initial failure or a retry that failed again and re-mounted the
  // boundary), so this measures unique error occurrences, not re-renders.
  useEffect(() => {
    const route = typeof window !== "undefined" ? window.location.pathname : null;
    trackEvent("loader_error_shown", {
      source: "domain_card_grid",
      properties: {
        route,
        viewport: getViewportTag(),
        error_name: error?.name ?? null,
        error_message: error?.message ? error.message.slice(0, 300) : null,
      },
    });
    // Intentionally empty deps: one event per boundary mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    attemptRef.current += 1;
    const attempt = attemptRef.current;
    const route = typeof window !== "undefined" ? window.location.pathname : null;
    const viewport = getViewportTag();
    const startedAt = performance.now();
    trackEvent("loader_error_retry_clicked", {
      source: "domain_card_grid",
      properties: { route, viewport, attempt },
    });
    // Queue focus BEFORE unmounting so the grid, on its next mount,
    // can move focus back for keyboard / screen-reader users.
    requestGridFocusAfterRetry();
    let outcome: "success" | "error" = "success";
    let retryError: unknown = null;
    try {
      // Re-run loaders first, then clear the boundary so the fresh data can
      // render. `reset()` alone would clear the UI but keep stale data;
      // `router.invalidate()` alone leaves the boundary mounted.
      if (onRetry) {
        await onRetry();
      } else {
        await router.invalidate();
      }
      reset?.();
    } catch (err) {
      outcome = "error";
      retryError = err;
      throw err;
    } finally {
      setRetrying(false);
      trackEvent("loader_error_retry_result", {
        source: "domain_card_grid",
        properties: {
          route,
          viewport,
          attempt,
          outcome,
          duration_ms: Math.round(performance.now() - startedAt),
          error_message:
            outcome === "error" && retryError instanceof Error
              ? retryError.message.slice(0, 300)
              : null,
        },
      });
    }
  };



  // A11y strategy — avoid duplicate announcements across rapid retries:
  // * The wrapper is a plain container (no role/aria-live) so re-renders
  //   caused by toggling `retrying` don't re-announce the whole card.
  // * A single inner block owns `role="alert"` with static text, so screen
  //   readers announce the error exactly once when the boundary mounts.
  //   When the user retries and a new error occurs, the boundary remounts,
  //   which correctly triggers a fresh announcement.
  // * Retry progress is announced separately via a polite `role="status"`
  //   region whose text only toggles between empty and "Retrying…". This
  //   yields at most one announcement per click and never competes with
  //   or duplicates the assertive alert.
  return (
    <div
      className="mt-10 flex flex-col items-center gap-4 rounded-2xl border border-border/60 bg-card/60 p-6 text-center backdrop-blur sm:p-10"
    >
      <div className="grid h-14 w-14 place-items-center rounded-full bg-destructive/10">
        <AlertTriangle className="h-7 w-7 text-destructive" aria-hidden="true" />
      </div>
      <div role="alert" aria-atomic="true" className="space-y-2">
        <h2 className="font-serif text-2xl text-foreground">We couldn't load these listings.</h2>
        <p className="max-w-md text-sm text-muted-foreground">
          This is usually temporary. Try again in a moment — your filters and place in the page will be kept.
        </p>
        {error?.message ? (
          <p className="break-all pt-2 font-mono text-xs text-muted-foreground/70">
            <span className="sr-only">Error details: </span>
            {error.message}
          </p>
        ) : null}
      </div>
      {/* Polite status region for retry progress. Kept out of the alert so
          repeated retries don't re-announce the error itself. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {retrying ? "Retrying, loading listings…" : ""}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          onClick={handleRetry}
          disabled={retrying}
          aria-disabled={retrying}
          aria-busy={retrying}
          aria-label={retrying ? "Retrying, please wait" : "Try loading the listings again"}
          className="cta-tap min-h-11 min-w-11"
        >
          <RefreshCw className={"mr-2 h-4 w-4 " + (retrying ? "animate-spin" : "")} aria-hidden="true" />
          <span>{retrying ? "Retrying…" : "Try again"}</span>
        </Button>
        <Button variant="outline" asChild className="min-h-11 min-w-11">
          <Link to="/">Back home</Link>
        </Button>
      </div>
    </div>
  );
}


