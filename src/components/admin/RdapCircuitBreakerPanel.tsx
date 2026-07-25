import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Activity, Loader2, RefreshCw, RotateCcw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  listRdapEndpointHealth,
  resetRdapEndpointHealth,
  type RdapBreakerRow,
} from "@/lib/dropped-domains.functions";

function formatCountdown(ms: number) {
  if (ms <= 0) return "ready";
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return `${m}m ${r}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function stateBadge(state: RdapBreakerRow["state"]) {
  if (state === "open") {
    return (
      <Badge variant="outline" className="border-red-500/40 text-red-500">
        OPEN
      </Badge>
    );
  }
  if (state === "half-open") {
    return (
      <Badge variant="outline" className="border-amber-500/40 text-amber-500">
        HALF-OPEN
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="border-emerald-500/40 text-emerald-500">
      CLOSED
    </Badge>
  );
}

export function RdapCircuitBreakerPanel() {
  const list = useServerFn(listRdapEndpointHealth);
  const reset = useServerFn(resetRdapEndpointHealth);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin", "rdap-circuit-breaker"],
    queryFn: () => list(),
    // Poll the server every 5s to catch new failures/closures across workers
    // (the map is per-worker, so this shows whichever worker served us).
    refetchInterval: 5_000,
    staleTime: 2_000,
  });

  // Tick every second for the countdown display.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);

  const rows: RdapBreakerRow[] = data?.rows ?? [];
  const serverNow = data?.serverNow ? new Date(data.serverNow).getTime() : now;
  const clockSkew = now - serverNow;
  const openCount = rows.filter((r) => r.state === "open").length;
  const halfOpenCount = rows.filter((r) => r.state === "half-open").length;

  const doReset = async (key?: string) => {
    setBusyKey(key ?? "__all__");
    try {
      await reset({ data: key ? { key } : {} });
      toast.success(key ? `Reset breaker for ${key}` : "Reset all breakers");
      await refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Reset failed");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="mb-6 rounded-lg border border-amber-500/20 bg-amber-500/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-amber-500" />
          <h2 className="font-serif text-lg">RDAP circuit breakers</h2>
          <Badge variant="outline" className="border-amber-500/40 text-amber-500">
            {isLoading ? "…" : `${openCount} open`}
          </Badge>
          {halfOpenCount > 0 && (
            <Badge variant="outline" className="border-amber-500/40 text-amber-500">
              {halfOpenCount} probing
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => refetch()} disabled={isFetching}>
            {isFetching ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="mr-1 h-3 w-3" />
            )}
            Reload
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busyKey !== null || rows.length === 0}
            onClick={() => doReset()}
            className="border-amber-500/40 text-amber-500 hover:bg-amber-500/10"
          >
            {busyKey === "__all__" ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <RotateCcw className="mr-1 h-3 w-3" />
            )}
            Reset all
          </Button>
        </div>
      </div>

      <p className="mt-1 text-xs text-muted-foreground">
        Per-endpoint breaker with exponential backoff + jitter. Trips OPEN after
        3 consecutive failures; a single HALF-OPEN probe decides whether to
        close or back off longer. Countdown ticks in real time.
      </p>

      {rows.length === 0 ? (
        <div className="mt-3 rounded border border-dashed border-border/60 bg-background/40 px-3 py-4 text-center text-xs text-muted-foreground">
          {isLoading ? "Loading breakers…" : "No endpoint activity yet. Breakers appear after the first RDAP call."}
        </div>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr className="border-b border-border/50">
                <th className="py-2 pr-3 font-medium">Endpoint</th>
                <th className="py-2 pr-3 font-medium">State</th>
                <th className="py-2 pr-3 font-medium">Trip reason</th>
                <th className="py-2 pr-3 font-medium">Next retry</th>
                <th className="py-2 pr-3 font-medium">Fails / OK</th>
                <th className="py-2 pr-3 font-medium">Last error</th>
                <th className="py-2 pr-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const until = r.unhealthyUntil ? new Date(r.unhealthyUntil).getTime() : 0;
                // Adjust for clock skew between client and server.
                const remaining = r.state === "open" ? Math.max(0, until - (now - clockSkew)) : 0;
                const busy = busyKey === r.key;
                const nextRetryLabel = r.nextRetryAt
                  ? new Date(r.nextRetryAt).toLocaleTimeString()
                  : null;
                const tripAtLabel = r.lastTripAt
                  ? new Date(r.lastTripAt).toLocaleString()
                  : null;
                return (
                  <tr key={r.key} className="border-b border-border/30 last:border-0">
                    <td className="py-2 pr-3 font-mono">{r.key}</td>
                    <td className="py-2 pr-3">{stateBadge(r.state)}</td>
                    <td className="py-2 pr-3">
                      {r.lastTripReason ? (
                        <div className="flex flex-col gap-0.5">
                          <Badge
                            variant="outline"
                            className="w-fit border-amber-500/40 font-mono text-[10px] uppercase text-amber-500"
                          >
                            {r.lastTripReason.replace(/_/g, " ")}
                          </Badge>
                          {tripAtLabel && (
                            <span className="text-[10px] text-muted-foreground" title={r.lastTripAt ?? ""}>
                              tripped {tripAtLabel} · {r.tripCount}×
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      {r.state === "open" ? (
                        <div className="flex flex-col gap-0.5">
                          <span className="inline-flex items-center gap-1 font-mono text-amber-500">
                            <Activity className="h-3 w-3" />
                            {formatCountdown(remaining)}
                          </span>
                          {nextRetryLabel && (
                            <span className="text-[10px] text-muted-foreground" title={r.nextRetryAt ?? ""}>
                              at {nextRetryLabel}
                              {r.retryAfterAppliedMs
                                ? ` · cooldown ${Math.round(r.retryAfterAppliedMs / 1000)}s`
                                : ""}
                            </span>
                          )}
                        </div>
                      ) : r.state === "half-open" ? (
                        <span className="font-mono text-amber-500">probing…</span>
                      ) : (
                        <span className="font-mono text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      <span className="text-red-500">{r.totalFailures}</span>
                      {" / "}
                      <span className="text-emerald-500">{r.totalSuccesses}</span>
                      {r.consecutiveFailures > 0 && (
                        <span className="ml-2 text-xs text-red-500">
                          ({r.consecutiveFailures} in a row)
                        </span>
                      )}
                    </td>
                    <td
                      className="py-2 pr-3 max-w-[24rem] truncate text-muted-foreground"
                      title={r.lastError ?? ""}
                    >
                      {r.lastStatus ? `[${r.lastStatus}] ` : ""}
                      {r.lastError ?? "—"}
                    </td>
                    <td className="py-2 pr-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || busyKey !== null}
                        onClick={() => doReset(r.key)}
                      >
                        {busy ? (
                          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                        ) : (
                          <RotateCcw className="mr-1 h-3 w-3" />
                        )}
                        Reset
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>

          </table>
        </div>
      )}
    </div>
  );
}
