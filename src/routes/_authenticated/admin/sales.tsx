import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useMemo } from "react";
import { getSalesSummary, getDomainSalesDetail, type SalesSummary, type DomainSalesDetail } from "@/lib/sales.functions";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
  PieChart, Pie, Cell,
} from "recharts";
import { STEVIE_PALETTE, STEVIE_TOOLTIP_STYLE, stevieColor, stevieTint } from "@/lib/stevie-chart-palette";

import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
export const Route = createFileRoute("/_authenticated/admin/sales")({
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: SalesPage,
});

function formatMoney(cents: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format((cents ?? 0) / 100);
}

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}

function downloadCsv(name: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

function SalesPage() {
  const [days, setDays] = useState(30);
  const fetchFn = useServerFn(getSalesSummary);
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["admin", "sales", days],
    queryFn: () => fetchFn({ data: { days } }),
  });

  return (
    <div className="container max-w-6xl py-8 space-y-8">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Attribution</p>
          <div className="flex items-center gap-1"><StevieHeading as="h1" title="Sales & conversions" className="text-4xl mt-2" /><PageHelp>Attributed sales & conversions dashboard. Filter by domain, registrar, or affiliate; drill into each conversion and export CSV.</PageHelp></div>
          <p className="text-sm text-muted-foreground mt-1">
            Outbound clicks from /drops, attributed to signed-in users and reconciled by registrar postbacks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
            <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="7">Last 7 days</SelectItem>
              <SelectItem value="30">Last 30 days</SelectItem>
              <SelectItem value="90">Last 90 days</SelectItem>
              <SelectItem value="365">Last year</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            {isFetching ? "Refreshing…" : "Refresh"}
          </Button>
        </div>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {data && <SalesBody data={data} days={days} />}
    </div>
  );
}

function SalesBody({ data, days }: { data: SalesSummary; days: number }) {
  const t = data.totals;
  const [drilldown, setDrilldown] = useState<string | null>(null);

  const dayChart = useMemo(
    () => data.byDay.map((d) => ({
      day: d.day,
      clicks: d.clicks,
      conversions: d.conversions,
      revenue: (d.revenueCents ?? 0) / 100,
    })),
    [data.byDay],
  );
  const topDomains = useMemo(
    () => data.byDomain.slice(0, 8).map((d) => ({ name: d.domain, value: d.clicks || 0, revenue: d.revenueCents })),
    [data.byDomain],
  );

  return (
    <>
      <div className="grid gap-4 md:grid-cols-4">
        <Stat label="Clicks" value={t.clicks.toLocaleString()} tint={STEVIE_PALETTE.pink} />
        <Stat label="Conversions" value={t.conversions.toLocaleString()} tint={STEVIE_PALETTE.green} />
        <Stat label="Conversion rate" value={`${(t.conversionRate * 100).toFixed(2)}%`} tint={STEVIE_PALETTE.violet} />
        <Stat label="Revenue attributed" value={formatMoney(t.revenueCents)} tint={STEVIE_PALETTE.gold} />
      </div>

      <Panel
        title={`By day · last ${days} days`}
        onExport={() => downloadCsv(`sales-by-day-${days}d.csv`, toCsv(data.byDay))}
      >
        {dayChart.length === 0 ? (
          <Empty />
        ) : (
          <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dayChart} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                <defs>
                  <linearGradient id="sales-clicks" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={STEVIE_PALETTE.pink} stopOpacity={0.9} />
                    <stop offset="100%" stopColor={STEVIE_PALETTE.pink} stopOpacity={0.55} />
                  </linearGradient>
                  <linearGradient id="sales-conv" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={STEVIE_PALETTE.green} stopOpacity={0.9} />
                    <stop offset="100%" stopColor={STEVIE_PALETTE.green} stopOpacity={0.55} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.35} />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} minTickGap={16} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} allowDecimals={false} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} />
                <Tooltip contentStyle={STEVIE_TOOLTIP_STYLE} cursor={{ fill: "hsl(var(--muted) / 0.3)" }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar yAxisId="left" dataKey="clicks" name="Clicks" fill="url(#sales-clicks)" radius={[4, 4, 0, 0]} />
                <Bar yAxisId="left" dataKey="conversions" name="Conversions" fill="url(#sales-conv)" radius={[4, 4, 0, 0]} />
                <Line yAxisId="right" type="monotone" dataKey="revenue" name="Revenue ($)" stroke={STEVIE_PALETTE.gold} strokeWidth={2.5} dot={{ r: 3, fill: STEVIE_PALETTE.gold }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <Panel
        title="Top domains"
        onExport={() => downloadCsv(`sales-by-domain-${days}d.csv`, toCsv(data.byDomain))}
      >
        {topDomains.length > 0 && (
          <div className="mb-6 grid gap-4 md:grid-cols-[280px_1fr] items-center">
            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={topDomains} dataKey="value" nameKey="name" innerRadius={50} outerRadius={90} paddingAngle={2}>
                    {topDomains.map((_, i) => (
                      <Cell key={i} fill={stevieColor(i)} stroke="hsl(var(--card))" strokeWidth={2} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={STEVIE_TOOLTIP_STYLE} formatter={(v: number) => `${v.toLocaleString()} clicks`} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <ul className="grid grid-cols-2 gap-1 text-xs">
              {topDomains.map((d, i) => (
                <li key={d.name} className="flex items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: stevieColor(i) }} />
                  <span className="font-mono truncate">{d.name}</span>
                  <span className="ml-auto tabular-nums text-muted-foreground">{d.value.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Table
          head={["Domain", "Clicks", "Conv.", "CR", "Revenue", ""]}
          rows={data.byDomain.map((d) => [
            <button className="font-mono hover:underline" onClick={() => setDrilldown(d.domain)}>{d.domain}</button>,
            d.clicks,
            d.conversions,
            d.clicks ? `${((d.conversions / d.clicks) * 100).toFixed(1)}%` : "—",
            formatMoney(d.revenueCents),
            <Button variant="ghost" size="sm" onClick={() => setDrilldown(d.domain)}>Details</Button>,
          ])}
        />
      </Panel>
      <DomainDrilldown domain={drilldown} days={days} onClose={() => setDrilldown(null)} />

      <Panel
        title="Top users"
        onExport={() =>
          downloadCsv(
            `sales-by-user-${days}d.csv`,
            toCsv(data.byUser.map((u) => ({ user_id: u.user_id ?? "", email: u.email ?? "", display_name: u.display_name ?? "", clicks: u.clicks, conversions: u.conversions, revenue_cents: u.revenueCents }))),
          )
        }
      >
        <Table
          head={["User", "Clicks", "Conv.", "CR", "Revenue"]}
          rows={data.byUser.map((u) => [
            <div>
              <div className="text-sm">{u.display_name ?? u.email ?? "—"}</div>
              <div className="font-mono text-[10px] text-muted-foreground">{u.email ?? (u.user_id ? u.user_id.slice(0, 8) : "anonymous")}</div>
            </div>,
            u.clicks,
            u.conversions,
            u.clicks ? `${((u.conversions / u.clicks) * 100).toFixed(1)}%` : "—",
            formatMoney(u.revenueCents),
          ])}
        />
      </Panel>

      <Panel
        title="Recent activity"
        onExport={() => downloadCsv(`sales-recent-${days}d.csv`, toCsv(data.recent))}
      >
        <Table
          head={["When", "Domain", "Registrar", "User", "Status", "Amount"]}
          rows={data.recent.map((r) => [
            <span className="font-mono text-xs text-muted-foreground">
              {new Date(r.created_at).toLocaleString()}
            </span>,
            <button className="font-mono hover:underline" onClick={() => setDrilldown(r.domain)}>{r.domain}</button>,
            r.registrar ?? "—",
            r.email ?? (r.user_id ? r.user_id.slice(0, 8) : "anon"),
            r.converted ? (
              <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-400">
                converted
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">click</span>
            ),
            r.amount_cents != null ? formatMoney(r.amount_cents, r.currency ?? "USD") : "—",
          ])}
        />
      </Panel>
    </>
  );
}

function Stat({ label, value, tint }: { label: string; value: string; tint?: string }) {
  const color = tint ?? stevieTint(label);
  return (
    <div
      className="rounded-lg border p-5"
      style={{
        borderColor: `color-mix(in oklab, ${color} 40%, hsl(var(--border)))`,
        background: `color-mix(in oklab, ${color} 7%, hsl(var(--card)))`,
      }}
    >
      <div className="text-[10px] font-mono uppercase tracking-[0.2em]" style={{ color }}>{label}</div>
      <p className="mt-2 font-serif text-3xl" style={{ color }}>{value}</p>
    </div>
  );
}

function Panel({ title, children, onExport }: { title: string; children: React.ReactNode; onExport?: () => void }) {
  return (
    <section className="rounded-lg border border-hairline bg-surface p-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-serif text-xl">{title}</h2>
        {onExport && (
          <Button variant="outline" size="sm" onClick={onExport}>Export CSV</Button>
        )}
      </div>
      {children}
    </section>
  );
}

function Empty() {
  return <p className="text-sm text-muted-foreground py-6 text-center">No data yet.</p>;
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  if (rows.length === 0) return <Empty />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-hairline">
            {head.map((h) => (
              <th key={h} className="text-left py-2 px-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-hairline/50 last:border-0">
              {r.map((c, j) => (
                <td key={j} className="py-2 px-2 align-top">{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DomainDrilldown({ domain, days, onClose }: { domain: string | null; days: number; onClose: () => void }) {
  const fetchFn = useServerFn(getDomainSalesDetail);
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "sales", "domain", domain, days],
    queryFn: () => fetchFn({ data: { domain: domain!, days } }),
    enabled: !!domain,
  });
  const maxDay = useMemo(() => Math.max(1, ...(data?.byDay ?? []).map((d) => d.clicks)), [data]);

  return (
    <Sheet open={!!domain} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full sm:max-w-3xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="font-serif text-2xl font-mono">{domain}</SheetTitle>
          <SheetDescription>
            Attribution detail — last {days} days. Click IDs, postback log, and daily timeline.
          </SheetDescription>
        </SheetHeader>

        {isLoading && <p className="text-sm text-muted-foreground py-6">Loading…</p>}
        {error && <p className="text-sm text-destructive py-6">{(error as Error).message}</p>}
        {data && (
          <div className="space-y-6 mt-6">
            <div className="grid grid-cols-4 gap-3">
              <MiniStat label="Clicks" value={data.totals.clicks.toLocaleString()} />
              <MiniStat label="Conv." value={data.totals.conversions.toLocaleString()} />
              <MiniStat label="CR" value={`${(data.totals.conversionRate * 100).toFixed(1)}%`} />
              <MiniStat label="Revenue" value={formatMoney(data.totals.revenueCents)} />
            </div>

            <DrilldownSection title="Daily timeline">
              {data.byDay.length === 0 ? <Empty /> : (
                <div className="space-y-1">
                  {data.byDay.map((d) => (
                    <div key={d.day} className="grid grid-cols-[92px_1fr_auto] items-center gap-3 text-sm">
                      <span className="font-mono text-xs text-muted-foreground">{d.day}</span>
                      <div className="h-5 rounded bg-muted/50 relative overflow-hidden">
                        <div className="h-full bg-brass/70" style={{ width: `${(d.clicks / maxDay) * 100}%` }} />
                        {d.conversions > 0 && (
                          <div className="h-full bg-emerald-500/80 absolute top-0 left-0"
                            style={{ width: `${(d.conversions / maxDay) * 100}%` }} />
                        )}
                      </div>
                      <span className="font-mono text-xs tabular-nums text-right">
                        {d.clicks}c · {d.conversions}s · {formatMoney(d.revenueCents)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </DrilldownSection>

            <DrilldownSection title={`Click IDs (${data.clicks.length})`}>
              <Table
                head={["When", "Click ID", "User", "Registrar", "Status", "Amount"]}
                rows={data.clicks.map((c) => [
                  <span className="font-mono text-[11px] text-muted-foreground">{new Date(c.created_at).toLocaleString()}</span>,
                  <span className="font-mono text-[11px]" title={c.id}>{c.id.slice(0, 8)}…</span>,
                  <span className="text-xs">{c.display_name ?? c.email ?? (c.user_id ? c.user_id.slice(0, 8) : "anon")}</span>,
                  c.registrar ?? "—",
                  c.converted ? (
                    <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">converted</span>
                  ) : <span className="text-[11px] text-muted-foreground">click</span>,
                  c.conversion_amount_cents != null ? formatMoney(c.conversion_amount_cents, c.conversion_currency ?? "USD") : "—",
                ])}
              />
            </DrilldownSection>

            <DrilldownSection title={`Postback log (${data.postbacks.length})`}>
              <Table
                head={["When", "Sid", "Registrar", "Ext ref", "Amount", "Status", "HTTP"]}
                rows={data.postbacks.map((p) => [
                  <span className="font-mono text-[11px] text-muted-foreground">{new Date(p.created_at).toLocaleString()}</span>,
                  <span className="font-mono text-[11px]" title={p.sid ?? ""}>{p.sid ? p.sid.slice(0, 8) + "…" : "—"}</span>,
                  p.registrar ?? "—",
                  <span className="font-mono text-[11px]">{p.external_ref ?? "—"}</span>,
                  p.amount_cents != null ? formatMoney(p.amount_cents, p.currency ?? "USD") : "—",
                  <span className={`text-[11px] ${p.status === "ok" ? "text-emerald-700 dark:text-emerald-400" : p.error ? "text-destructive" : "text-muted-foreground"}`}>
                    {p.status ?? "—"}{p.error ? ` · ${p.error}` : ""}
                  </span>,
                  p.http_status ?? "—",
                ])}
              />
            </DrilldownSection>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-hairline bg-surface p-3">
      <div className="text-[9px] font-mono uppercase tracking-[0.2em] text-brass">{label}</div>
      <p className="mt-1 font-serif text-lg">{value}</p>
    </div>
  );
}

function DrilldownSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="font-serif text-lg mb-2">{title}</h3>
      {children}
    </section>
  );
}
