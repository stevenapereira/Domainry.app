// Shared availability chip used on both the marketplace DomainCard and the
// /drops DropCard so the “Available / Rented / Pending” status reads the
// same everywhere. Styling mirrors the existing green “Available” pill on
// /drops (h-6 rounded-full border, font-mono uppercase 11px, colored dot)
// and adds amber (Rented) and slate (Pending) variants for parity.
//
// Presentational only — callers wrap in a button/tooltip when they need
// interactivity. The chip is inert (aria-hidden dot, plain span label)
// with an aria-label describing the state for assistive tech.
import { cn } from "@/lib/utils";

export type AvailabilityState =
  | "available"
  | "rented"
  | "taken"
  | "pending"
  | "ended"
  | "sold";


const VARIANTS: Record<
  AvailabilityState,
  { label: string; ring: string; dot: string; pulse: boolean; aria: string }
> = {
  available: {
    label: "Available",
    ring: "border-emerald-500/40 bg-emerald-500/10 text-emerald-500 focus-visible:ring-emerald-500",
    dot: "bg-emerald-500",
    pulse: true,
    aria: "Listing status: Available",
  },
  rented: {
    label: "Rented",
    ring: "border-amber-500/40 bg-amber-500/10 text-amber-500 focus-visible:ring-amber-500",
    dot: "bg-amber-500",
    pulse: false,
    aria: "Listing status: Currently rented",
  },
  // "Taken" — a dropped domain that's already been registered by someone else
  // (i.e. we missed it). Muted slate so it reads as a neutral terminal state,
  // distinct from the amber "Rented" state which implies an active lease.
  taken: {
    label: "Taken",
    ring: "border-slate-500/40 bg-slate-500/10 text-slate-500 focus-visible:ring-slate-500",
    dot: "bg-slate-500",
    pulse: false,
    aria: "Listing status: Already registered",
  },
  pending: {
    label: "Pending",
    ring: "border-muted-foreground/30 bg-muted/40 text-muted-foreground focus-visible:ring-muted-foreground",
    dot: "bg-muted-foreground",
    pulse: false,
    aria: "Listing status: Pending",
  },

  // Auction concluded WITH a winning sale. Distinct celebratory violet so it
  // reads as a positive terminal outcome, not a failure.
  sold: {
    label: "Sold",
    ring: "border-violet-500/70 bg-violet-500/15 text-violet-700 dark:border-violet-400/70 dark:bg-violet-500/25 dark:text-violet-200 focus-visible:ring-violet-500",
    dot: "bg-violet-600 dark:bg-violet-400",
    pulse: false,
    aria: "Listing status: Sold at auction",
  },
  // Auction reached ends_at without a qualifying sale (no bids, reserve not
  // met, or explicit unsold status). Muted red so it clearly separates from
  // the celebratory Sold chip while remaining high-contrast on all themes.
  ended: {
    label: "Ended · Unsold",
    ring: "border-red-500/70 bg-red-500/15 text-red-700 dark:border-red-400/70 dark:bg-red-500/25 dark:text-red-200 focus-visible:ring-red-500",
    dot: "bg-red-600 dark:bg-red-400",
    pulse: false,
    aria: "Listing status: Auction ended without a sale",
  },
};

export function AvailabilityChip({
  state,
  className,
  compact = false,
}: {
  state: AvailabilityState;
  className?: string;
  /** Compact hides the label on very small viewports (dot only). */
  compact?: boolean;
}) {
  const v = VARIANTS[state];
  return (
    // Non-interactive status pill. `role="status"` + `aria-label` give AT a
    // full, unambiguous name ("Listing status: Available") that overrides
    // the visible dot/text. Mobile bumps to h-7 / text-xs / px-3 for a
    // comfortable read + hit-comfort minimum, collapsing to the tighter
    // h-6 / [11px] pill from sm: up so desktop density is preserved.
    <span
      role="status"
      aria-label={v.aria}
      title={v.aria}
      className={cn(
        "relative z-[2] inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 font-mono text-xs font-medium uppercase leading-none tracking-wide sm:h-6 sm:px-2.5 sm:text-[11px]",
        v.ring,
        className,
      )}
    >
      <span aria-hidden="true" className="relative flex h-1.5 w-1.5">
        {v.pulse && (
          <span
            className={cn(
              "absolute inline-flex h-full w-full animate-ping rounded-full opacity-75",
              v.dot,
            )}
          />
        )}
        <span className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", v.dot)} />
      </span>
      <span className={compact ? "hidden sm:inline" : undefined}>
        {v.label}
      </span>
    </span>
  );
}
