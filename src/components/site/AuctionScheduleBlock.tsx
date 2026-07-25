// Auction schedule block — a small three-cell rectangle rendered on
// auction cards summarizing the lot timeline at a glance:
//   • STARTS IN / STATUS → live countdown until the auction opens
//                          (or "Live now" / "Closed")
//   • LASTS              → total scheduled duration in days
//   • BIDS MADE          → running count of accepted bids on the lot
// The end-time countdown still lives in the right-hand column of the
// card (EndingSoonBadge + Countdown), so this cell now surfaces the
// activity signal buyers actually scan for.
import { useEffect, useState } from "react";
import { timeLeft } from "@/lib/format";

function compactParts(t: ReturnType<typeof timeLeft>): string {
  if (t.done) return "00m";
  if (t.d > 0) return `${t.d}d ${String(t.h).padStart(2, "0")}h`;
  if (t.h > 0) return `${String(t.h).padStart(2, "0")}h ${String(t.m).padStart(2, "0")}m`;
  return `${String(t.m).padStart(2, "0")}m ${String(t.s).padStart(2, "0")}s`;
}

export function AuctionScheduleBlock({
  startsAt,
  endsAt,
  bidCount = 0,
  className = "",
}: {
  startsAt?: string | null;
  endsAt: string;
  /** Total accepted bids on the auction (defaults to 0 for fresh lots). */
  bidCount?: number;
  className?: string;
}) {
  const [, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const now = Date.now();
  const startMs = startsAt ? new Date(startsAt).getTime() : null;
  const endMs = new Date(endsAt).getTime();

  const durationDays =
    startMs != null && endMs > startMs
      ? Math.max(1, Math.round((endMs - startMs) / 86_400_000))
      : null;

  const notStarted = startMs != null && now < startMs;
  const ended = now >= endMs;

  const startCell = notStarted && startsAt
    ? compactParts(timeLeft(startsAt))
    : ended
      ? "Closed"
      : "Live now";

  const bids = Math.max(0, Math.trunc(bidCount));
  const bidsCell = bids === 0 ? "No bids" : bids.toLocaleString();

  return (
    <div
      className={`grid grid-cols-3 divide-x divide-hairline overflow-hidden rounded-md border border-hairline bg-card/40 ${className}`}
      role="group"
      aria-label="Auction schedule"
    >
      <Cell
        label={notStarted ? "Starts in" : "Status"}
        value={startCell}
        tone={notStarted ? "brass" : ended ? "muted" : "live"}
      />
      <Cell
        label="Lasts"
        value={durationDays != null ? `${durationDays}d` : "—"}
        tone="muted"
      />
      <Cell
        label="Bids made"
        value={bidsCell}
        tone={bids > 0 ? "brass" : "muted"}
      />
    </div>
  );
}

function Cell({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "brass" | "live" | "muted";
}) {
  const color =
    tone === "live" ? "text-live" : tone === "brass" ? "text-brass" : "text-foreground";
  return (
    <div className="px-2 py-1.5 text-center">
      <p className="font-mono text-[9px] uppercase leading-none tracking-[0.18em] text-muted-foreground">
        {label}
      </p>
      <p className={`mt-1 font-mono text-[11px] tabular-nums leading-none ${color}`}>
        {value}
      </p>
    </div>
  );
}
