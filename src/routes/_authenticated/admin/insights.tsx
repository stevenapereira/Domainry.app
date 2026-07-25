import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity, MousePointerClick, Globe2, Search as SearchIcon, Filter,
  DollarSign, Users, Radio, LayoutGrid, Smartphone, LinkIcon,
  Sparkles, Rocket, Heart, ChevronRight, AlertTriangle,
} from "lucide-react";

import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip,
  BarChart, Bar, CartesianGrid, LineChart, Line, Legend,
  PieChart, Pie, Cell, RadialBarChart, RadialBar, Treemap,
} from "recharts";

import {
  getInsightsKpis, getInsightsHourly, getInsightsSummary,
  getTopPaths, getTopCtas, getSearchTerms, getTopDomains,
  getFunnel, getDeviceBreakdown, getReferrers, getRecentEvents,
  getNotFoundReport,
} from "@/lib/analytics.functions";

import { StevieHeading, stevieInk } from "@/components/site/StevieHeading";
import { CreateRedirectButton, RedirectsPanel } from "@/components/admin/RedirectControls";
import { DomainInsightDrilldown } from "@/components/admin/DomainInsightDrilldown";

export const Route = createFileRoute("/_authenticated/admin/insights")({
  head: () => ({ meta: [{ title: "Insights — Domainry admin" }, { name: "robots", content: "noindex" }] }),
  component: InsightsPage,
});

type RangeKey = "1h" | "24h" | "7d" | "30d";
const RANGES: { key: RangeKey; label: string; ms: number }[] = [
  { key: "1h", label: "Last hour", ms: 60 * 60 * 1000 },
  { key: "24h", label: "24 hours", ms: 24 * 60 * 60 * 1000 },
  { key: "7d", label: "7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { key: "30d", label: "30 days", ms: 30 * 24 * 60 * 60 * 1000 },
];

type SectionId =
  | "overview" | "traffic" | "engagement" | "domains" | "search"
  | "commerce" | "audience" | "campaigns" | "notfound" | "live";
const SECTIONS: { id: SectionId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "overview",   label: "Overview",       icon: LayoutGrid },
  { id: "traffic",    label: "Traffic",        icon: Activity },
  { id: "engagement", label: "Engagement",     icon: MousePointerClick },
  { id: "domains",    label: "Domains",        icon: Globe2 },
  { id: "search",     label: "Search & filters", icon: SearchIcon },
  { id: "commerce",   label: "Commerce funnel", icon: DollarSign },
  { id: "audience",   label: "Audience",       icon: Users },
  { id: "campaigns",  label: "Banners & ticker", icon: Rocket },
  { id: "notfound",   label: "404 / broken links", icon: AlertTriangle },
  { id: "live",       label: "Live feed",      icon: Radio },
];

// ---------- Palette ----------
// Stevie's core purple / pink / green, widened with complementary jewel tones
// so complex charts stay legible without leaving the brand.
const PALETTE = {
  purple:   "hsl(282 62% 55%)",
  pink:     "hsl(322 78% 60%)",
  green:    "hsl(152 60% 45%)",
  teal:     "hsl(182 60% 44%)",
  cyan:     "hsl(198 70% 52%)",
  indigo:   "hsl(248 60% 60%)",
  amber:    "hsl(38 90% 55%)",   // brass-adjacent
  coral:    "hsl(12 82% 60%)",
  rose:     "hsl(342 70% 58%)",
  lime:     "hsl(88 62% 48%)",
  violet:   "hsl(262 65% 62%)",
  gold:     "hsl(48 85% 55%)",
};
const CHART = [
  PALETTE.purple, PALETTE.pink, PALETTE.green, PALETTE.teal, PALETTE.amber,
  PALETTE.indigo, PALETTE.coral, PALETTE.cyan, PALETTE.rose, PALETTE.lime,
  PALETTE.violet, PALETTE.gold,
];

// KPI card tints (label → palette color + soft surface).
const KPI_TINTS: Record<string, string> = {
  "Page views": PALETTE.purple,
  "Sessions": PALETTE.indigo,
  "Signups": PALETTE.cyan,
  "Drop clicks": PALETTE.pink,
  "Banner clicks": PALETTE.coral,
  "Ticker clicks": PALETTE.amber,
  "Favorites": PALETTE.rose,
  "Bids": PALETTE.violet,
  "Orders paid": PALETTE.green,
  "Revenue": PALETTE.gold,
  "Blog views": PALETTE.teal,
  "Banner impressions": PALETTE.lime,
  "New signups": PALETTE.cyan,
  "Active users": PALETTE.indigo,
  "404 hits": PALETTE.coral,
  "Unique paths": PALETTE.amber,
  "Sessions affected": PALETTE.rose,
  "Banner impressions ": PALETTE.lime,
};

const TOOLTIP_STYLE = {
  background: "hsl(var(--card))",
  border: "1px solid hsl(var(--border))",
  borderRadius: 8,
  fontSize: 12,
} as const;

function fmtNum(n: number | null | undefined) { return (n ?? 0).toLocaleString(); }
function fmtMoney(n: number | null | undefined) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n ?? 0);
}

function InsightsPage() {
  const [rangeKey, setRangeKey] = useState<RangeKey>("24h");
  const [section, setSection] = useState<SectionId>("overview");
  const [drilldownDomain, setDrilldownDomain] = useState<string | null>(null);

  const { from, to } = useMemo(() => {
    const now = Date.now();
    const ms = RANGES.find((r) => r.key === rangeKey)?.ms ?? RANGES[1].ms;
    return { from: new Date(now - ms).toISOString(), to: new Date(now).toISOString() };
  }, [rangeKey]);

  const args = { data: { from, to } };

  const kpisFn = useServerFn(getInsightsKpis);
  const hourlyFn = useServerFn(getInsightsHourly);
  const summaryFn = useServerFn(getInsightsSummary);
  const pathsFn = useServerFn(getTopPaths);
  const ctasFn = useServerFn(getTopCtas);
  const searchFn = useServerFn(getSearchTerms);
  const domainsFn = useServerFn(getTopDomains);
  const funnelFn = useServerFn(getFunnel);
  const devicesFn = useServerFn(getDeviceBreakdown);
  const referrersFn = useServerFn(getReferrers);
  const recentFn = useServerFn(getRecentEvents);
  const notFoundFn = useServerFn(getNotFoundReport);


  const kpis = useQuery({ queryKey: ["ins-kpis", from, to], queryFn: () => kpisFn(args) });
  const hourly = useQuery({ queryKey: ["ins-hourly", from, to], queryFn: () => hourlyFn(args) });
  const summary = useQuery({ queryKey: ["ins-summary", from, to], queryFn: () => summaryFn(args) });
  const paths = useQuery({ queryKey: ["ins-paths", from, to], queryFn: () => pathsFn({ data: { from, to, limit: 25 } }) });
  const ctas = useQuery({ queryKey: ["ins-ctas", from, to], queryFn: () => ctasFn({ data: { from, to, limit: 25 } }) });
  const searches = useQuery({ queryKey: ["ins-search", from, to], queryFn: () => searchFn({ data: { from, to, limit: 25 } }) });
  const domains = useQuery({ queryKey: ["ins-domains", from, to], queryFn: () => domainsFn({ data: { from, to, limit: 25 } }) });
  const funnel = useQuery({ queryKey: ["ins-funnel", from, to], queryFn: () => funnelFn(args) });
  const devices = useQuery({ queryKey: ["ins-devices", from, to], queryFn: () => devicesFn(args) });
  const referrers = useQuery({ queryKey: ["ins-refs", from, to], queryFn: () => referrersFn({ data: { from, to, limit: 25 } }) });
  const recent = useQuery({
    queryKey: ["ins-recent"],
    queryFn: () => recentFn({ data: { limit: 100 } }),
    refetchInterval: section === "live" ? 5000 : false,
  });
  const notFound = useQuery({
    queryKey: ["ins-404", from, to],
    queryFn: () => notFoundFn({ data: { from, to, limit: 25 } }),
    enabled: section === "notfound",
  });


  return (
    <div className="container max-w-7xl py-10">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Admin · Tracking</p>
          <StevieHeading as="h1" title="Insights hub" className="mt-3 text-3xl md:text-4xl" />
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Every visitor, click, search, domain view, and purchase — grouped for quick reading.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-full border bg-card p-1 text-xs">
          {RANGES.map((r) => (
            <button
              key={r.key}
              onClick={() => setRangeKey(r.key)}
              className={`rounded-full px-3 py-1.5 transition ${
                rangeKey === r.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav className="sticky top-4 h-fit rounded-lg border bg-card p-2">
          <ul className="space-y-0.5">
            {SECTIONS.map((s) => {
              const Icon = s.icon;
              const active = section === s.id;
              const tint = stevieInk(s.id);
              return (
                <li key={s.id}>
                  <button
                    onClick={() => setSection(s.id)}
                    className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm transition ${
                      active ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    }`}
                    style={active ? { color: tint } : undefined}
                  >
                    <span style={{ color: tint }}><Icon className="h-4 w-4" /></span>
                    <span className="flex-1 text-left">{s.label}</span>
                    {active ? <ChevronRight className="h-3.5 w-3.5" /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 border-t pt-3">
            <p className="px-3 pb-1 text-[10px] uppercase tracking-widest text-muted-foreground">Related</p>
            <Link to="/admin/metrics-overview" className="block px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">Metrics overview →</Link>
            <Link to="/admin/sales" className="block px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">Sales dashboard →</Link>
            <Link to="/admin/promotion-analytics" className="block px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">Promotion analytics →</Link>
            <Link to="/admin/cron-activity" className="block px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">Cron activity →</Link>
          </div>
        </nav>

        <div className="min-w-0 space-y-6">
          {section === "overview" && (
            <>
              <KpiGrid k={kpis.data} loading={kpis.isLoading} />
              <Card title="Activity by hour" icon={Activity} accent={PALETTE.purple}>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={(hourly.data ?? []).map((h) => ({ ...h, bucket: new Date(h.bucket).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit" }) }))}>
                      <defs>
                        <linearGradient id="gEvents" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={PALETTE.purple} stopOpacity={0.55}/>
                          <stop offset="100%" stopColor={PALETTE.purple} stopOpacity={0}/>
                        </linearGradient>
                        <linearGradient id="gSessions" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={PALETTE.teal} stopOpacity={0.5}/>
                          <stop offset="100%" stopColor={PALETTE.teal} stopOpacity={0}/>
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.15}/>
                      <XAxis dataKey="bucket" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip contentStyle={TOOLTIP_STYLE}/>
                      <Legend wrapperStyle={{ fontSize: 11 }}/>
                      <Area type="monotone" name="Events" dataKey="events" stroke={PALETTE.purple} strokeWidth={2} fill="url(#gEvents)" />
                      <Area type="monotone" name="Sessions" dataKey="sessions" stroke={PALETTE.teal} strokeWidth={2} fill="url(#gSessions)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <div className="grid gap-4 md:grid-cols-2">
                <Card title="Event mix" icon={LayoutGrid} accent={PALETTE.pink}>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={(summary.data ?? []).slice(0, 8).map((r) => ({ name: r.event_name, value: r.total }))}
                          dataKey="value" nameKey="name" innerRadius={45} outerRadius={90} paddingAngle={2}
                        >
                          {(summary.data ?? []).slice(0, 8).map((_, i) => (
                            <Cell key={i} fill={CHART[i % CHART.length]} />
                          ))}
                        </Pie>
                        <Tooltip contentStyle={TOOLTIP_STYLE}/>
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
                <Card title="Top pages" icon={Activity} accent={PALETTE.indigo}>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={(paths.data ?? []).slice(0, 8)} layout="vertical" margin={{ left: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" opacity={0.15}/>
                        <XAxis type="number" tick={{ fontSize: 11 }}/>
                        <YAxis type="category" dataKey="path" tick={{ fontSize: 11 }} width={140}/>
                        <Tooltip contentStyle={TOOLTIP_STYLE}/>
                        <Bar dataKey="views" radius={[0,4,4,0]}>
                          {(paths.data ?? []).slice(0, 8).map((_, i) => (
                            <Cell key={i} fill={CHART[i % CHART.length]} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              </div>
            </>
          )}

          {section === "traffic" && (
            <>
              <Card title="Sessions vs page views" icon={Activity} accent={PALETTE.cyan}>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={(hourly.data ?? []).map((h) => ({ ...h, bucket: new Date(h.bucket).toLocaleString([], { hour: "2-digit" }) }))}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.15}/>
                      <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip contentStyle={TOOLTIP_STYLE}/>
                      <Legend wrapperStyle={{ fontSize: 11 }}/>
                      <Line type="monotone" dataKey="events" name="Events" stroke={PALETTE.purple} strokeWidth={2.5} dot={{ r: 2, fill: PALETTE.purple }} />
                      <Line type="monotone" dataKey="sessions" name="Sessions" stroke={PALETTE.pink} strokeWidth={2.5} dot={{ r: 2, fill: PALETTE.pink }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <div className="grid gap-4 md:grid-cols-2">
                <Card title="Referrer share" icon={LinkIcon} accent={PALETTE.rose}>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={(referrers.data ?? []).slice(0, 6).map((r) => ({ name: r.referrer || "(direct)", value: r.sessions }))}
                          dataKey="value" nameKey="name" outerRadius={90}
                        >
                          {(referrers.data ?? []).slice(0, 6).map((_, i) => (
                            <Cell key={i} fill={CHART[(i + 2) % CHART.length]} />
                          ))}
                        </Pie>
                        <Tooltip contentStyle={TOOLTIP_STYLE}/>
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
                <TableCard title="Top referrers" icon={LinkIcon} headers={["Source", "Sessions", "Visits"]} loading={referrers.isLoading}
                  rows={(referrers.data ?? []).map((r) => ({ cols: [r.referrer, fmtNum(r.sessions), fmtNum(r.visits)] }))} />
              </div>
              <TableCard title="Top pages" icon={Activity} headers={["Path", "Views", "Sessions"]} loading={paths.isLoading}
                rows={(paths.data ?? []).map((r) => ({ cols: [r.path, fmtNum(r.views), fmtNum(r.sessions)] }))} />
            </>
          )}

          {section === "engagement" && (
            <>
              <Card title="Top CTAs clicked" icon={MousePointerClick} accent={PALETTE.coral}>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={(ctas.data ?? []).slice(0, 10)} layout="vertical" margin={{ left: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.15}/>
                      <XAxis type="number" tick={{ fontSize: 11 }}/>
                      <YAxis type="category" dataKey="label" tick={{ fontSize: 11 }} width={140}/>
                      <Tooltip contentStyle={TOOLTIP_STYLE}/>
                      <Bar dataKey="clicks" radius={[0,4,4,0]}>
                        {(ctas.data ?? []).slice(0, 10).map((_, i) => (
                          <Cell key={i} fill={CHART[i % CHART.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <TableCard title="Event mix" icon={LayoutGrid} headers={["Event", "Total", "Sessions", "Users"]} loading={summary.isLoading}
                rows={(summary.data ?? []).map((r) => ({ cols: [r.event_name, fmtNum(r.total), fmtNum(r.unique_sessions), fmtNum(r.unique_users)] }))} />
            </>
          )}

          {section === "domains" && (
            <>
              <Card title="Domain heat map" icon={Globe2} accent={PALETTE.violet}>
                <p className="mb-2 text-[10px] text-muted-foreground">Click any tile for full domain performance.</p>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <Treemap
                      data={(domains.data ?? []).slice(0, 20).map((d, i) => ({
                        name: d.domain || "(none)", size: Math.max(1, d.views), fill: CHART[i % CHART.length],
                      }))}
                      dataKey="size"
                      stroke="hsl(var(--card))"
                      onClick={(node: unknown) => {
                        const name = (node as { name?: string } | undefined)?.name;
                        if (name && name !== "(none)") setDrilldownDomain(name);
                      }}
                    />
                  </ResponsiveContainer>
                </div>
              </Card>
              <Card title="Top domains — views vs clicks" icon={Globe2} accent={PALETTE.green}>
                <p className="mb-2 text-[10px] text-muted-foreground">Click a bar to drill down.</p>
                <div className="h-80">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={(domains.data ?? []).slice(0, 10)}
                      layout="vertical"
                      margin={{ left: 8 }}
                      onClick={(state: unknown) => {
                        const payload = (state as { activePayload?: Array<{ payload?: { domain?: string } }> } | undefined)?.activePayload?.[0]?.payload;
                        if (payload?.domain) setDrilldownDomain(payload.domain);
                      }}
                    >
                      <CartesianGrid strokeDasharray="3 3" opacity={0.15}/>
                      <XAxis type="number" tick={{ fontSize: 11 }}/>
                      <YAxis type="category" dataKey="domain" tick={{ fontSize: 11 }} width={160}/>
                      <Tooltip contentStyle={TOOLTIP_STYLE}/>
                      <Legend wrapperStyle={{ fontSize: 11 }}/>
                      <Bar dataKey="views" name="Views" fill={PALETTE.purple} radius={[0,4,4,0]} cursor="pointer" />
                      <Bar dataKey="clicks" name="Clicks" fill={PALETTE.pink} radius={[0,4,4,0]} cursor="pointer" />
                      <Bar dataKey="favorites" name="Favorites" fill={PALETTE.amber} radius={[0,4,4,0]} cursor="pointer" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <TableCard title="All tracked domains" icon={Globe2}
                headers={["Domain", "Views", "Clicks", "Favorites"]}
                loading={domains.isLoading}
                rows={(domains.data ?? []).map((r) => ({
                  onClick: r.domain ? () => setDrilldownDomain(r.domain) : undefined,
                  cols: [r.domain || "(none)", fmtNum(r.views), fmtNum(r.clicks), fmtNum(r.favorites)],
                }))} />
            </>
          )}

          {section === "search" && (
            <>
              <Card title="Top search queries" icon={SearchIcon} accent={PALETTE.teal}>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={(searches.data ?? []).slice(0, 10)}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.15}/>
                      <XAxis dataKey="q" tick={{ fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={60}/>
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip contentStyle={TOOLTIP_STYLE}/>
                      <Legend wrapperStyle={{ fontSize: 11 }}/>
                      <Bar dataKey="searches" name="Searches" fill={PALETTE.cyan} radius={[4,4,0,0]}/>
                      <Bar dataKey="zero_results" name="Zero-result" fill={PALETTE.coral} radius={[4,4,0,0]}/>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <TableCard title="Search queries" icon={SearchIcon} headers={["Query", "Searches", "Zero results"]} loading={searches.isLoading}
                rows={(searches.data ?? []).map((r) => ({ cols: [r.q, fmtNum(r.searches), fmtNum(r.zero_results)] }))} />
              <TableCard title="Filter changes" icon={Filter} headers={["Event", "Total", "Sessions"]} loading={summary.isLoading}
                rows={(summary.data ?? []).filter((r) => r.event_name === "filter_change").map((r) => ({ cols: [r.event_name, fmtNum(r.total), fmtNum(r.unique_sessions)] }))} />
            </>
          )}

          {section === "commerce" && (
            <>
              <Card title="Purchase funnel" icon={DollarSign} accent={PALETTE.green}>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={funnel.data ?? []} layout="vertical" margin={{ left: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.15}/>
                      <XAxis type="number" tick={{ fontSize: 11 }}/>
                      <YAxis type="category" dataKey="step" tick={{ fontSize: 11 }} width={140}/>
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Bar dataKey="count" radius={[0,4,4,0]}>
                        {(funnel.data ?? []).map((_, i) => (
                          <Cell key={i} fill={CHART[i % CHART.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <div className="grid gap-3 sm:grid-cols-3">
                <Kpi label="Orders paid" value={fmtNum(kpis.data?.orders_paid)} icon={DollarSign}/>
                <Kpi label="Revenue" value={fmtMoney(kpis.data?.orders_revenue)} icon={DollarSign}/>
                <Kpi label="Bids" value={fmtNum(kpis.data?.bids)} icon={Sparkles}/>
              </div>
            </>
          )}

          {section === "audience" && (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                <Card title="Device split" icon={Smartphone} accent={PALETTE.indigo}>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={(devices.data ?? []).map((r) => ({ name: r.device, value: r.sessions }))}
                          dataKey="value" nameKey="name" innerRadius={50} outerRadius={95} paddingAngle={3}
                        >
                          {(devices.data ?? []).map((_, i) => (
                            <Cell key={i} fill={CHART[i % CHART.length]} />
                          ))}
                        </Pie>
                        <Tooltip contentStyle={TOOLTIP_STYLE}/>
                        <Legend wrapperStyle={{ fontSize: 11 }}/>
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
                <TableCard title="Devices" icon={Smartphone} headers={["Device", "Sessions", "Events"]} loading={devices.isLoading}
                  rows={(devices.data ?? []).map((r) => ({ cols: [r.device, fmtNum(r.sessions), fmtNum(r.events)] }))} />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Kpi label="New signups" value={fmtNum(kpis.data?.signups)} icon={Users}/>
                <Kpi label="Favorites" value={fmtNum(kpis.data?.favorites)} icon={Heart}/>
                <Kpi label="Active users" value={fmtNum(kpis.data?.users_active)} icon={Users}/>
              </div>
            </>
          )}

          {section === "campaigns" && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Kpi label="Banner impressions" value={fmtNum(kpis.data?.banner_impressions)} icon={Rocket}/>
                <Kpi label="Banner clicks" value={fmtNum(kpis.data?.banner_clicks)} icon={MousePointerClick}/>
                <Kpi label="Ticker clicks" value={fmtNum(kpis.data?.ticker_clicks)} icon={Radio}/>
                <Kpi label="Drop clicks" value={fmtNum(kpis.data?.drop_clicks)} icon={Sparkles}/>
              </div>
              <Card title="Campaign click share" icon={Rocket} accent={PALETTE.amber}>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadialBarChart
                      innerRadius="20%" outerRadius="95%" startAngle={90} endAngle={-270}
                      data={[
                        { name: "Banner", value: kpis.data?.banner_clicks ?? 0, fill: PALETTE.coral },
                        { name: "Ticker", value: kpis.data?.ticker_clicks ?? 0, fill: PALETTE.amber },
                        { name: "Drops",  value: kpis.data?.drop_clicks ?? 0,   fill: PALETTE.pink  },
                        { name: "Favorites", value: kpis.data?.favorites ?? 0,  fill: PALETTE.rose  },
                      ]}
                    >
                      <RadialBar background dataKey="value" cornerRadius={8} />
                      <Legend iconSize={10} wrapperStyle={{ fontSize: 11 }} verticalAlign="bottom" />
                      <Tooltip contentStyle={TOOLTIP_STYLE}/>
                    </RadialBarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </>
          )}

          {section === "notfound" && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <Kpi label="404 hits" value={fmtNum(notFound.data?.total)} icon={AlertTriangle}/>
                <Kpi label="Unique paths" value={fmtNum(notFound.data?.unique_paths)} icon={LinkIcon}/>
                <Kpi label="Sessions affected" value={fmtNum(notFound.data?.unique_sessions)} icon={Users}/>
              </div>
              <Card title="Most-hit missing paths" icon={AlertTriangle} accent={PALETTE.coral}>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={(notFound.data?.top_paths ?? []).slice(0, 10)} layout="vertical" margin={{ left: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.15}/>
                      <XAxis type="number" tick={{ fontSize: 11 }}/>
                      <YAxis type="category" dataKey="path" tick={{ fontSize: 11 }} width={180}/>
                      <Tooltip contentStyle={TOOLTIP_STYLE}/>
                      <Bar dataKey="hits" radius={[0,4,4,0]}>
                        {(notFound.data?.top_paths ?? []).slice(0, 10).map((_, i) => (
                          <Cell key={i} fill={CHART[i % CHART.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <ul className="mt-3 divide-y rounded border bg-background/40">
                  {(notFound.data?.top_paths ?? []).slice(0, 10).map((p) => (
                    <li key={p.path} className="flex items-center gap-2 px-3 py-2 text-xs">
                      <span className="font-mono truncate flex-1">{p.path}</span>
                      <span className="tabular-nums text-muted-foreground">{fmtNum(p.hits)} hits</span>
                      <CreateRedirectButton fromPath={p.path} suggestedTo="/" />
                    </li>
                  ))}
                  {(notFound.data?.top_paths ?? []).length === 0 && (
                    <li className="px-3 py-3 text-center text-muted-foreground">No missing paths recorded.</li>
                  )}
                </ul>
              </Card>
              <RedirectsPanel />
              <TableCard title="Referrers sending 404 traffic" icon={LinkIcon}
                headers={["Referrer", "Hits"]} loading={notFound.isLoading}
                rows={(notFound.data?.top_referrers ?? []).map((r) => ({ cols: [r.referrer, fmtNum(r.hits)] }))} />
              <TableCard title="Searches from the 404 page" icon={SearchIcon}
                headers={["Query", "Searches"]} loading={notFound.isLoading}
                rows={(notFound.data?.top_searches ?? []).map((r) => ({ cols: [r.q, fmtNum(r.searches)] }))} />
              <Card title="Recent 404 hits" icon={Radio} accent={PALETTE.rose}>
                <div className="max-h-[420px] overflow-auto rounded border bg-background/40 font-mono text-[11px]">
                  <table className="w-full">
                    <thead className="sticky top-0 bg-card">
                      <tr className="text-left text-muted-foreground">
                        <th className="px-2 py-1.5">Time</th>
                        <th className="px-2 py-1.5">Path</th>
                        <th className="px-2 py-1.5">Referrer</th>
                        <th className="px-2 py-1.5">?q</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(notFound.data?.recent ?? []).map((r) => (
                        <tr key={r.id} className="border-t border-border/40">
                          <td className="whitespace-nowrap px-2 py-1 text-muted-foreground">{new Date(r.created_at).toLocaleString()}</td>
                          <td className="max-w-[280px] truncate px-2 py-1">{r.path ?? ""}</td>
                          <td className="max-w-[220px] truncate px-2 py-1 text-muted-foreground">{r.referrer ?? "(direct)"}</td>
                          <td className="max-w-[160px] truncate px-2 py-1 text-muted-foreground">{r.query ?? ""}</td>
                        </tr>
                      ))}
                      {notFound.isLoading && <tr><td colSpan={4} className="px-2 py-6 text-center text-muted-foreground">Loading…</td></tr>}
                      {!notFound.isLoading && (notFound.data?.recent.length ?? 0) === 0 && (
                        <tr><td colSpan={4} className="px-2 py-6 text-center text-muted-foreground">No 404 hits in this range.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          )}

          {section === "live" && (
            <Card title="Live event feed (auto-refresh every 5s)" icon={Radio} accent={PALETTE.pink}>
              <div className="max-h-[600px] overflow-auto rounded border bg-background/40 font-mono text-[11px]">
                <table className="w-full">
                  <thead className="sticky top-0 bg-card">
                    <tr className="text-left text-muted-foreground">
                      <th className="px-2 py-1.5">Time</th>
                      <th className="px-2 py-1.5">Event</th>
                      <th className="px-2 py-1.5">Path</th>
                      <th className="px-2 py-1.5">Session</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(recent.data ?? []).map((r) => (
                      <tr key={r.id} className="border-t border-border/40">
                        <td className="whitespace-nowrap px-2 py-1 text-muted-foreground">{new Date(r.created_at).toLocaleTimeString()}</td>
                        <td className="px-2 py-1" style={{ color: eventTint(r.event_name) }}>{r.event_name}</td>
                        <td className="max-w-[280px] truncate px-2 py-1 text-muted-foreground">{r.path ?? ""}</td>
                        <td className="px-2 py-1 text-muted-foreground">{r.session_id?.slice(0, 8) ?? ""}</td>
                      </tr>
                    ))}
                    {recent.isLoading && (
                      <tr><td colSpan={4} className="px-2 py-6 text-center text-muted-foreground">Loading…</td></tr>
                    )}
                    {!recent.isLoading && (recent.data?.length ?? 0) === 0 && (
                      <tr><td colSpan={4} className="px-2 py-6 text-center text-muted-foreground">No events yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      </div>

      <DomainInsightDrilldown
        domain={drilldownDomain}
        from={from}
        to={to}
        onClose={() => setDrilldownDomain(null)}
      />
    </div>
  );
}

// Deterministic color for an event name in the live feed.
function eventTint(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return CHART[h % CHART.length];
}

// ---------- Presentational ----------
function Card({
  title, icon: Icon, children, accent,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  accent?: string;
}) {
  return (
    <section
      className="rounded-lg border bg-card"
      style={accent ? { boxShadow: `inset 3px 0 0 0 ${accent}` } : undefined}
    >
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <span style={{ color: accent ?? "hsl(var(--muted-foreground))" }}><Icon className="h-4 w-4" /></span>
        <h2 className="text-sm font-semibold" style={accent ? { color: accent } : undefined}>{title}</h2>
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

function Kpi({ label, value, icon: Icon }: { label: string; value: string; icon: React.ComponentType<{ className?: string }> }) {
  const tint = KPI_TINTS[label] ?? PALETTE.purple;
  return (
    <div
      className="flex items-center gap-3 rounded-lg border bg-card p-4"
      style={{
        background: `linear-gradient(135deg, color-mix(in oklab, ${tint} 14%, transparent), transparent 70%)`,
        borderColor: `color-mix(in oklab, ${tint} 35%, transparent)`,
      }}
    >
      <div
        className="rounded-md p-2"
        style={{
          background: `color-mix(in oklab, ${tint} 22%, transparent)`,
          color: tint,
        }}
      >
        <Icon className="h-4 w-4"/>
      </div>
      <div>
        <div className="text-[11px] uppercase tracking-widest text-muted-foreground">{label}</div>
        <div className="text-xl font-semibold tabular-nums" style={{ color: tint }}>{value}</div>
      </div>
    </div>
  );
}

function KpiGrid({ k, loading }: { k: Awaited<ReturnType<typeof getInsightsKpis>> | undefined; loading: boolean }) {
  const items: [string, string, React.ComponentType<{ className?: string }>][] = [
    ["Page views", fmtNum(k?.page_views), Activity],
    ["Sessions", fmtNum(k?.sessions), Users],
    ["Signups", fmtNum(k?.signups), Users],
    ["Drop clicks", fmtNum(k?.drop_clicks), Sparkles],
    ["Banner clicks", fmtNum(k?.banner_clicks), Rocket],
    ["Ticker clicks", fmtNum(k?.ticker_clicks), Radio],
    ["Favorites", fmtNum(k?.favorites), Heart],
    ["Bids", fmtNum(k?.bids), Sparkles],
    ["Orders paid", fmtNum(k?.orders_paid), DollarSign],
    ["Revenue", fmtMoney(k?.orders_revenue), DollarSign],
    ["Blog views", fmtNum(k?.blog_views), Activity],
    ["Banner impressions", fmtNum(k?.banner_impressions), Rocket],
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map(([label, value, Icon]) => (
        <Kpi key={label} label={label} value={loading ? "…" : value} icon={Icon}/>
      ))}
    </div>
  );
}

function TableCard({
  title, icon, headers, rows, loading,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  headers: string[];
  rows: { cols: (string | number)[]; onClick?: () => void }[];
  loading?: boolean;
}) {
  return (
    <Card title={title} icon={icon}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-widest text-muted-foreground">
              {headers.map((h) => <th key={h} className="pb-2 pr-4 font-medium">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={headers.length} className="py-6 text-center text-muted-foreground">Loading…</td></tr>}
            {!loading && rows.length === 0 && <tr><td colSpan={headers.length} className="py-6 text-center text-muted-foreground">No data in this range.</td></tr>}
            {rows.map((row, i) => (
              <tr
                key={i}
                className={`border-t border-border/50 ${row.onClick ? "cursor-pointer transition hover:bg-muted/50" : ""}`}
                onClick={row.onClick}
              >
                {row.cols.map((c, j) => (
                  <td key={j} className={`py-2 pr-4 ${j === 0 ? "font-medium" : "tabular-nums text-muted-foreground"}`}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
