import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell, Legend,
} from "recharts";
import { Globe2, MousePointerClick, Eye, Heart, Users, Activity } from "lucide-react";

import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { getDomainInsightDetail } from "@/lib/analytics.functions";

const PALETTE = [
  "hsl(282 62% 55%)", "hsl(322 78% 60%)", "hsl(152 60% 45%)", "hsl(182 60% 44%)",
  "hsl(38 90% 55%)", "hsl(248 60% 60%)", "hsl(12 82% 60%)", "hsl(198 70% 52%)",
];
const TOOLTIP_STYLE = { background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 } as const;

function fmt(n: number | null | undefined) { return (n ?? 0).toLocaleString(); }

export function DomainInsightDrilldown({
  domain, from, to, onClose,
}: {
  domain: string | null;
  from: string;
  to: string;
  onClose: () => void;
}) {
  const fetchFn = useServerFn(getDomainInsightDetail);
  const query = useQuery({
    queryKey: ["ins-domain-detail", domain, from, to],
    queryFn: () => fetchFn({ data: { domain: domain!, from, to } }),
    enabled: !!domain,
    staleTime: 30_000,
  });

  const d = query.data;
  const maxDayVal = useMemo(
    () => Math.max(1, ...(d?.byDay ?? []).map((x) => Math.max(x.views, x.clicks, x.favorites))),
    [d]
  );

  return (
    <Sheet open={!!domain} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full sm:max-w-3xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2 font-serif text-2xl">
            <Globe2 className="h-5 w-5 text-brass" />
            <span className="font-mono">{domain}</span>
          </SheetTitle>
          <SheetDescription>Performance detail for the selected date range.</SheetDescription>
        </SheetHeader>

        {query.isLoading && <p className="py-6 text-sm text-muted-foreground">Loading…</p>}
        {query.error && <p className="py-6 text-sm text-destructive">{(query.error as Error).message}</p>}

        {d && (
          <div className="mt-6 space-y-6">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <Stat icon={Eye} label="Views" value={fmt(d.totals.views)} tint={PALETTE[0]} />
              <Stat icon={MousePointerClick} label="Clicks" value={fmt(d.totals.clicks)} tint={PALETTE[1]} />
              <Stat icon={Activity} label="Quickviews" value={fmt(d.totals.quickviews)} tint={PALETTE[3]} />
              <Stat icon={Heart} label="Favorites" value={fmt(d.totals.favorites)} tint={PALETTE[4]} />
              <Stat icon={Users} label="Sessions" value={fmt(d.totals.sessions)} tint={PALETTE[2]} />
            </div>

            <Section title="Daily timeline">
              {d.byDay.length === 0 ? <Empty /> : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={d.byDay}>
                      <defs>
                        <linearGradient id="ddv" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={PALETTE[0]} stopOpacity={0.55}/>
                          <stop offset="100%" stopColor={PALETTE[0]} stopOpacity={0}/>
                        </linearGradient>
                        <linearGradient id="ddc" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={PALETTE[1]} stopOpacity={0.5}/>
                          <stop offset="100%" stopColor={PALETTE[1]} stopOpacity={0}/>
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.15}/>
                      <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area type="monotone" dataKey="views" name="Views" stroke={PALETTE[0]} strokeWidth={2} fill="url(#ddv)" />
                      <Area type="monotone" dataKey="clicks" name="Clicks" stroke={PALETTE[1]} strokeWidth={2} fill="url(#ddc)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
              {d.byDay.length > 0 && (
                <p className="mt-1 text-[10px] text-muted-foreground">Peak day: {fmt(maxDayVal)} events</p>
              )}
            </Section>

            <div className="grid gap-4 md:grid-cols-2">
              <Section title="Event mix">
                {d.byEvent.length === 0 ? <Empty /> : (
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={d.byEvent} dataKey="total" nameKey="event_name" innerRadius={40} outerRadius={80} paddingAngle={2}>
                          {d.byEvent.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                        </Pie>
                        <Tooltip contentStyle={TOOLTIP_STYLE}/>
                        <Legend wrapperStyle={{ fontSize: 11 }}/>
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Section>

              <Section title="Top pages">
                {d.byPath.length === 0 ? <Empty /> : (
                  <ul className="space-y-1 text-xs">
                    {d.byPath.map((p) => (
                      <li key={p.path} className="flex items-center justify-between gap-3 rounded border border-hairline bg-surface px-2 py-1.5">
                        <span className="truncate font-mono">{p.path}</span>
                        <span className="tabular-nums text-muted-foreground">{fmt(p.hits)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Section title="Top referrers">
                {d.byReferrer.length === 0 ? <Empty /> : (
                  <ul className="space-y-1 text-xs">
                    {d.byReferrer.map((r) => (
                      <li key={r.referrer} className="flex items-center justify-between gap-3 rounded border border-hairline bg-surface px-2 py-1.5">
                        <span className="truncate">{r.referrer}</span>
                        <span className="tabular-nums text-muted-foreground">{fmt(r.visits)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="Devices">
                {d.byDevice.length === 0 ? <Empty /> : (
                  <ul className="space-y-1 text-xs">
                    {d.byDevice.map((r) => (
                      <li key={r.device} className="flex items-center justify-between gap-3 rounded border border-hairline bg-surface px-2 py-1.5">
                        <span className="truncate">{r.device}</span>
                        <span className="tabular-nums text-muted-foreground">{fmt(r.sessions)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>

            <div className="flex flex-wrap gap-2 border-t border-hairline pt-4">
              <a href={`/seo/${encodeURIComponent(d.domain)}`}
                className="rounded-full border border-hairline bg-surface px-3 py-1.5 text-xs hover:bg-muted">
                SEO report →
              </a>
              <a href={`/search?q=${encodeURIComponent(d.domain)}`}
                className="rounded-full border border-hairline bg-surface px-3 py-1.5 text-xs hover:bg-muted">
                Public listing →
              </a>
              <a href={`/admin/sales?domain=${encodeURIComponent(d.domain)}`}
                className="rounded-full border border-hairline bg-surface px-3 py-1.5 text-xs hover:bg-muted">
                Sales attribution →
              </a>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Stat({ icon: Icon, label, value, tint }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; tint: string }) {
  return (
    <div className="rounded border border-hairline bg-surface p-3">
      <div className="flex items-center gap-1.5 text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground" style={{ color: tint }}>
        <Icon className="h-3 w-3" />
        {label}
      </div>
      <p className="mt-1 font-serif text-lg tabular-nums" style={{ color: tint }}>{value}</p>
    </div>
  );
}
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 font-serif text-base">{title}</h3>
      {children}
    </section>
  );
}
function Empty() {
  return <p className="rounded border border-dashed border-hairline p-3 text-xs text-muted-foreground">No events in range.</p>;
}
