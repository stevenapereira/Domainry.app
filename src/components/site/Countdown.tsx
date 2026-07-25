import { useEffect, useState } from "react";
import { timeLeft } from "@/lib/format";

export function Countdown({ endsAt, compact = false }: { endsAt: string; compact?: boolean }) {
  const [tick, setTick] = useState(() => timeLeft(endsAt));
  useEffect(() => {
    const t = setInterval(() => setTick(timeLeft(endsAt)), 1000);
    return () => clearInterval(t);
  }, [endsAt]);

  if (tick.done) {
    return <span className="font-mono text-xs uppercase tracking-widest text-muted-foreground">Ended</span>;
  }

  const parts = tick.d > 0
    ? [[tick.d, "d"], [tick.h, "h"], [tick.m, "m"]]
    : [[tick.h, "h"], [tick.m, "m"], [tick.s, "s"]];

  const urgent = tick.total < 3600_000;

  if (compact) {
    return (
      <span className={`font-mono text-xs tabular-nums ${urgent ? "text-live" : "text-brass"}`}>
        {parts.map(([v, l]) => `${String(v).padStart(2, "0")}${l}`).join(" ")}
      </span>
    );
  }

  return (
    <div className={`flex items-baseline gap-1.5 font-mono tabular-nums ${urgent ? "text-live" : "text-brass"}`}>
      {parts.map(([v, l], i) => (
        <span key={i} className="text-sm">
          <span className="text-xl font-medium">{String(v).padStart(2, "0")}</span>
          <span className="text-xs opacity-70">{l}</span>
        </span>
      ))}
    </div>
  );
}
