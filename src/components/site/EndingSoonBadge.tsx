// Pulsing "Ending soon" chip shown on auction cards when the remaining time
// drops below 60 minutes. Uses the same live-red tone as the urgent
// Countdown state so the visual signals reinforce each other.
import { useEffect, useState } from "react";
import { timeLeft } from "@/lib/format";

export function EndingSoonBadge({
  endsAt,
  thresholdMs = 60 * 60 * 1000,
  className = "",
}: {
  endsAt: string;
  thresholdMs?: number;
  className?: string;
}) {
  const [tick, setTick] = useState(() => timeLeft(endsAt));
  useEffect(() => {
    const t = setInterval(() => setTick(timeLeft(endsAt)), 1000);
    return () => clearInterval(t);
  }, [endsAt]);

  if (tick.done) return null;
  if (tick.total > thresholdMs) return null;

  return (
    <span
      role="status"
      aria-label="Auction ending soon"
      className={`inline-flex items-center gap-1 rounded-full border border-live/40 bg-live/10 px-1.5 py-0.5 font-mono text-[9px] uppercase leading-none tracking-[0.18em] text-live ${className}`}
    >
      <span
        aria-hidden="true"
        className="relative inline-flex h-1.5 w-1.5"
      >
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-live opacity-70" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-live" />
      </span>
      Ending soon
    </span>
  );
}
