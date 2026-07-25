import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Label as AxisLabel,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { stevieInk } from "@/components/site/StevieHeading";
const STEVIE_PURPLE = stevieInk(0);
const STEVIE_PINK = stevieInk(1);
const STEVIE_GREEN = stevieInk(2);
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  adminArchiveExpiredBannerSlots,
  adminListBannerSlotHistory,
  adminListBannerSlotMetrics,
  type BannerSlotHistoryRow,
  type BannerSlotMetrics,
} from "@/lib/homepage-banner.functions";
import { PageHelp } from "@/components/admin/HelpTip";

function fmtSeconds(s: number): string {
  if (!s) return "0s";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${sec}s`;
  return `${sec}s`;
}

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

type LiveChartDatum = {
  name: string;
  impressions: number;
  clicks: number;
  perHour: number;
  color: string;
  clickColor: string;
};

function LiveSlotTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: LiveChartDatum }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  const ctr = d.impressions > 0 ? (d.clicks / d.impressions) * 100 : 0;
  return (
    <div className="rounded-md border bg-background/95 px-3 py-2 text-xs shadow-md backdrop-blur">
      <div className="mb-1.5 flex items-center gap-2">
        <span
          aria-hidden
          className="inline-block h-3 w-3 rounded-sm ring-1 ring-border"
          style={{ backgroundColor: d.color }}
        />
        <span className="font-mono text-sm text-foreground">{d.name}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular-nums">
        <dt className="text-muted-foreground">Impressions</dt>
        <dd className="text-right text-foreground">{d.impressions.toLocaleString()}</dd>
        <dt className="text-muted-foreground">Clicks</dt>
        <dd className="text-right text-foreground">{d.clicks.toLocaleString()}</dd>
        <dt className="text-muted-foreground">CTR</dt>
        <dd className="text-right text-foreground">{ctr.toFixed(2)}%</dd>
        <dt className="text-muted-foreground">Imp/hr</dt>
        <dd className="text-right text-foreground">{d.perHour.toLocaleString()}</dd>
      </dl>
    </div>
  );
}

/** Live-slot analytics chart + history table with x/y axis legends. */
export function BannerSlotAnalyticsPanel() {
  const qc = useQueryClient();
  const [days, setDays] = useState<number>(30);
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const live = useQuery({
    queryKey: ["admin", "banner-slot-metrics"],
    queryFn: () => adminListBannerSlotMetrics(),
    refetchInterval: 60_000,
  });

  const history = useQuery({
    queryKey: ["admin", "banner-slot-history", days],
    queryFn: () => adminListBannerSlotHistory({ data: { days, limit: 200 } }),
  });

  const archive = useMutation({
    mutationFn: () => adminArchiveExpiredBannerSlots(),
    onSuccess: ({ archived }) => {
      toast.success(`Archived ${archived} expired slot${archived === 1 ? "" : "s"}`);
      qc.invalidateQueries({ queryKey: ["admin", "banner-slot-metrics"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-slot-history"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Archive failed"),
  });

  // Rotate through Stevie palette as a fallback when a slot has no brand color.
  const paletteFallback = [STEVIE_PURPLE, STEVIE_PINK, STEVIE_GREEN];

  const allLiveChart = useMemo(
    () =>
      (live.data ?? []).slice(0, 15).map((r: BannerSlotMetrics, i) => {
        const color =
          r.brand_color && /^#[0-9a-fA-F]{6}$/.test(r.brand_color)
            ? r.brand_color
            : paletteFallback[i % paletteFallback.length];
        return {
          name: r.domain,
          impressions: r.impressions,
          clicks: r.clicks,
          perHour: Math.round(r.impressions_per_hour * 10) / 10,
          color,
          clickColor: color,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [live.data],
  );

  const liveChart = useMemo(
    () => allLiveChart.filter((d) => !hidden.has(d.name)),
    [allLiveChart, hidden],
  );

  const toggleDomain = (name: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };
  const showAll = () => setHidden(new Set());

  const historyDaily = useMemo(() => {
    const map = new Map<string, { day: string; impressions: number; clicks: number }>();
    for (const r of history.data ?? []) {
      const day = r.archived_at.slice(0, 10);
      const cur = map.get(day) ?? { day, impressions: 0, clicks: 0 };
      cur.impressions += r.impressions;
      cur.clicks += r.clicks;
      map.set(day, cur);
    }
    return Array.from(map.values()).sort((a, b) => (a.day < b.day ? -1 : 1));
  }, [history.data]);

  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-serif text-lg">Slot analytics</h2>
          <PageHelp>
            Per-slot exposure and click data for currently-running banner slots. When a slot's end
            time passes, it is archived into the history table below (hourly job) so you can review
            long-term performance.
          </PageHelp>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => archive.mutate()}
            disabled={archive.isPending}
            title="Move any slots whose end date has passed into the history table"
          >
            {archive.isPending ? "Archiving…" : "Archive expired now"}
          </Button>
        </div>
      </div>

      {/* Live slots: table */}
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Domain</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="text-right">Impressions</TableHead>
              <TableHead className="text-right">Clicks</TableHead>
              <TableHead className="text-right">CTR</TableHead>
              <TableHead className="text-right">Shown</TableHead>
              <TableHead className="text-right">Imp/hr</TableHead>
              <TableHead>Ends</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {live.isLoading && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                  Loading…
                </TableCell>
              </TableRow>
            )}
            {!live.isLoading && (live.data ?? []).length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                  No active slots.
                </TableCell>
              </TableRow>
            )}
            {(live.data ?? []).map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-mono text-sm">{r.domain}</TableCell>
                <TableCell className="text-xs uppercase tracking-wider text-muted-foreground">
                  {r.is_paid ? "Paid" : r.source}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.impressions.toLocaleString()}</TableCell>
                <TableCell className="text-right tabular-nums">{r.clicks.toLocaleString()}</TableCell>
                <TableCell className="text-right tabular-nums">{(r.ctr * 100).toFixed(2)}%</TableCell>
                <TableCell className="text-right tabular-nums">{fmtSeconds(r.seconds_shown)}</TableCell>
                <TableCell className="text-right tabular-nums">{r.impressions_per_hour.toFixed(1)}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{fmtDate(r.ends_at)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {allLiveChart.length > 0 && (
        <div className="mt-6 w-full">
          <div className="h-72 w-full">
            {liveChart.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={liveChart} margin={{ top: 8, right: 16, left: 8, bottom: 42 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                  <XAxis dataKey="name" angle={-25} textAnchor="end" height={60} interval={0} tick={{ fontSize: 11 }}>
                    <AxisLabel value="Slot (domain)" position="insideBottom" offset={-32} />
                  </XAxis>
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }}>
                    <AxisLabel value="Events (count)" angle={-90} position="insideLeft" offset={10} />
                  </YAxis>
                  <Tooltip content={<LiveSlotTooltip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.25 }} />
                  <Legend verticalAlign="top" height={28} />
                  <Bar dataKey="impressions" name="Impressions" radius={[4, 4, 0, 0]}>
                    {liveChart.map((d, i) => (
                      <Cell key={`imp-${i}`} fill={d.color} fillOpacity={0.9} />
                    ))}
                  </Bar>
                  <Bar dataKey="clicks" name="Clicks" radius={[4, 4, 0, 0]}>
                    {liveChart.map((d, i) => (
                      <Cell key={`clk-${i}`} fill={d.clickColor} fillOpacity={0.55} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground">
                All domains hidden. Click a chip below to bring one back.
              </div>
            )}
          </div>
          {/* Per-domain color legend — click a chip to toggle that domain in the chart. */}
          <div
            className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground"
            role="group"
            aria-label="Toggle domain visibility"
          >
            <span className="text-[10px] uppercase tracking-widest">Domains</span>
            {allLiveChart.map((d) => {
              const isHidden = hidden.has(d.name);
              return (
                <button
                  key={d.name}
                  type="button"
                  onClick={() => toggleDomain(d.name)}
                  aria-pressed={!isHidden}
                  title={isHidden ? `Show ${d.name}` : `Hide ${d.name}`}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isHidden ? "border-dashed opacity-50" : "border-border"
                  }`}
                >
                  <span
                    aria-hidden
                    className="inline-block h-3 w-3 rounded-sm ring-1 ring-border"
                    style={{ backgroundColor: isHidden ? "transparent" : d.color, borderColor: d.color }}
                  />
                  <span
                    className={`font-mono text-[11px] ${isHidden ? "text-muted-foreground line-through" : "text-foreground"}`}
                  >
                    {d.name}
                  </span>
                </button>
              );
            })}
            {hidden.size > 0 && (
              <button
                type="button"
                onClick={showAll}
                className="ml-1 rounded-full border border-hairline px-2 py-0.5 text-[11px] uppercase tracking-widest hover:bg-muted"
              >
                Show all
              </button>
            )}
          </div>
        </div>
      )}

      {/* History */}
      <div className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-serif text-base">Previous slots (history)</h3>
            <p className="text-xs text-muted-foreground">
              Archived when a slot's end date passes. Shows lifetime totals for that slot.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-muted-foreground">Range</label>
            <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
              <SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="7">Last 7 days</SelectItem>
                <SelectItem value="30">Last 30 days</SelectItem>
                <SelectItem value="90">Last 90 days</SelectItem>
                <SelectItem value="365">Last 365 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {historyDaily.length > 0 && (
          <div className="mb-6 h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={historyDaily} margin={{ top: 8, right: 16, left: 8, bottom: 42 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis dataKey="day" tick={{ fontSize: 11 }}>
                  <AxisLabel value="Date archived" position="insideBottom" offset={-16} />
                </XAxis>
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }}>
                  <AxisLabel value="Events (count)" angle={-90} position="insideLeft" offset={10} />
                </YAxis>
                <Tooltip />
                <Legend verticalAlign="top" height={28} />
                <Bar dataKey="impressions" name="Impressions" fill={STEVIE_PURPLE} radius={[4, 4, 0, 0]} />
                <Bar dataKey="clicks" name="Clicks" fill={STEVIE_GREEN} radius={[4, 4, 0, 0]} />

              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Archived</TableHead>
                <TableHead>Domain</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Window</TableHead>
                <TableHead className="text-right">Impressions</TableHead>
                <TableHead className="text-right">Clicks</TableHead>
                <TableHead className="text-right">CTR</TableHead>
                <TableHead className="text-right">Shown</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.isLoading && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                    Loading…
                  </TableCell>
                </TableRow>
              )}
              {!history.isLoading && (history.data ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                    No archived slots yet.
                  </TableCell>
                </TableRow>
              )}
              {(history.data ?? []).map((r: BannerSlotHistoryRow) => (
                <TableRow key={r.id}>
                  <TableCell className="text-xs text-muted-foreground">{fmtDate(r.archived_at)}</TableCell>
                  <TableCell className="font-mono text-sm">{r.domain}</TableCell>
                  <TableCell className="text-xs uppercase tracking-wider text-muted-foreground">
                    {r.is_paid ? "Paid" : r.source}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {fmtDate(r.starts_at)} → {fmtDate(r.ends_at)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.impressions.toLocaleString()}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.clicks.toLocaleString()}</TableCell>
                  <TableCell className="text-right tabular-nums">{(Number(r.ctr) * 100).toFixed(2)}%</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtSeconds(r.seconds_shown)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </section>
  );
}
