import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Bar, BarChart, Line, LineChart, ResponsiveContainer } from "recharts";
import { LineChart as LineIcon } from "lucide-react";
import { ChartGrid, ChartXAxis, ChartYAxis, ChartTooltip } from "@/components/charts/stevie-chart";
import { STEVIE_SEMANTIC } from "@/lib/stevie-chart-palette";
import { getValuationHealthCharts } from "@/lib/valuation-health.functions";

type CacheSample = { t: number; hitRate: number | null; hits: number; misses: number };
const CACHE_HISTORY_KEY = "valuation-cache-hitrate-history-v1";
const MAX_SAMPLES = 24 * 12; // 24h at 5m spacing

function loadSamples(): CacheSample[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CACHE_HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as CacheSample[];
    if (!Array.isArray(arr)) return [];
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return arr.filter((s) => s && typeof s.t === "number" && s.t >= cutoff);
  } catch {
    return [];
  }
}
function saveSamples(list: CacheSample[]) {
  try {
    window.localStorage.setItem(CACHE_HISTORY_KEY, JSON.stringify(list.slice(-MAX_SAMPLES)));
  } catch {
    // storage may be unavailable
  }
}

export function ValuationCharts({
  cacheStats,
}: {
  cacheStats: { hitRate: number | null; hits: number; misses: number };
}) {
  const fn = useServerFn(getValuationHealthCharts);
  const { data, isLoading, isError } = useQuery({
    queryKey: ["valuation-health-charts"],
    queryFn: () => fn(),
    refetchInterval: 60_000,
    retry: false,
  });

  // Roll cache hit-rate samples into localStorage on each render — the parent
  // card polls every 30s, so this yields a natural 24h rolling window.
  const [samples, setSamples] = useState<CacheSample[]>(() => loadSamples());
  useEffect(() => {
    const now = Date.now();
    const next: CacheSample[] = [...samples];
    const last = next[next.length - 1];
    // dedupe: skip if last sample <60s old and unchanged
    if (!last || now - last.t > 60_000 || last.hits !== cacheStats.hits || last.misses !== cacheStats.misses) {
      next.push({ t: now, hitRate: cacheStats.hitRate, hits: cacheStats.hits, misses: cacheStats.misses });
      const cutoff = now - 24 * 60 * 60 * 1000;
      const trimmed = next.filter((s) => s.t >= cutoff);
      setSamples(trimmed);
      saveSamples(trimmed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheStats.hits, cacheStats.misses, cacheStats.hitRate]);

  const cacheSeries = useMemo(
    () =>
      samples.map((s) => {
        const d = new Date(s.t);
        return {
          label: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
          hitRatePct: s.hitRate === null ? 0 : Math.round(s.hitRate * 1000) / 10,
        };
      }),
    [samples],
  );

  return (
    <div className="mt-6 rounded-md border border-hairline p-4">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-mono uppercase tracking-[0.2em] text-muted-foreground">
          <LineIcon className="h-3.5 w-3.5" aria-hidden /> Trends (last 24h)
        </h3>
        {data && (
          <span className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            {data.totals.cooldownEvents} cooldowns · {data.totals.recoveries} recoveries
          </span>
        )}
      </div>

      {isError && (
        <p className="mt-3 text-xs text-red-600 dark:text-red-400">Failed to load chart data.</p>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <ChartPanel
          title="Peak consecutive failures"
          empty={!isLoading && (!data || data.hourly.every((h) => h.failures === 0))}
          loading={isLoading}
        >
          <ResponsiveContainer width="100%" height={120}>
            <BarChart data={data?.hourly ?? []} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
              <ChartGrid />
              <ChartXAxis dataKey="label" tick={{ fontSize: 10 }} interval={3} />
              <ChartYAxis allowDecimals={false} tick={{ fontSize: 10 }} width={28} />
              <ChartTooltip labelFormatter={(l) => `Hour ${l}`} />
              <Bar dataKey="failures" fill={STEVIE_SEMANTIC.warning} radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartPanel>

        <ChartPanel
          title="Cache hit rate (%)"
          empty={cacheSeries.length < 2}
          emptyText="Collecting samples… (updates every ~30s)"
          loading={false}
        >
          <ResponsiveContainer width="100%" height={120}>
            <LineChart data={cacheSeries} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
              <ChartGrid />
              <ChartXAxis dataKey="label" tick={{ fontSize: 10 }} minTickGap={24} />
              <ChartYAxis domain={[0, 100]} tick={{ fontSize: 10 }} width={28} />
              <ChartTooltip formatter={((v: number) => [`${v}%`, "Hit rate"]) as unknown as never} />
              <Line
                type="monotone"
                dataKey="hitRatePct"
                stroke={STEVIE_SEMANTIC.positive}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </ChartPanel>

        <ChartPanel
          title="Cooldown duration (s)"
          empty={!isLoading && (!data || data.cooldowns.length === 0)}
          emptyText="No cooldowns in the last 24h."
          loading={isLoading}
        >
          <ResponsiveContainer width="100%" height={120}>
            <BarChart data={data?.cooldowns ?? []} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
              <ChartGrid />
              <ChartXAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
              <ChartYAxis tick={{ fontSize: 10 }} width={28} />
              <ChartTooltip
                formatter={((v: number) => [`${v}s`, "Cooldown"]) as unknown as never}
                labelFormatter={(l: string) => `At ${l}`}
              />
              <Bar dataKey="seconds" fill={STEVIE_SEMANTIC.negative} radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartPanel>
      </div>
    </div>
  );
}

function ChartPanel({
  title,
  children,
  loading,
  empty,
  emptyText = "No data in the last 24h.",
}: {
  title: string;
  children: React.ReactNode;
  loading: boolean;
  empty: boolean;
  emptyText?: string;
}) {
  return (
    <div className="rounded-md border border-hairline bg-background/40 p-3">
      <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">{title}</p>
      <div className="mt-2 h-[120px]">
        {loading ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">Loading…</div>
        ) : empty ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">{emptyText}</div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
