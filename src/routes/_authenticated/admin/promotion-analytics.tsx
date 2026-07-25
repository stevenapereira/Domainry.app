import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ChevronDown, ChevronRight, Loader2, RefreshCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StevieHeading } from "@/components/site/StevieHeading";
import {
  adminPromotionAnalytics,
  adminPromotionConversions,
  type PromotionConversionRow,
} from "@/lib/promotions.functions";
import { PageHelp } from "@/components/admin/HelpTip";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell, Legend,
} from "recharts";
import { STEVIE_PALETTE, STEVIE_TOOLTIP_STYLE, stevieColor, stevieTint } from "@/lib/stevie-chart-palette";

export const Route = createFileRoute("/_authenticated/admin/promotion-analytics")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({
    meta: [
      { title: "Promotion analytics — Domainry admin" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PromotionAnalyticsPage,
});

const fmtMoney = (cents: number | null | undefined) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents ?? 0) / 100);

function PromotionAnalyticsPage() {
  const fetchAnalytics = useServerFn(adminPromotionAnalytics);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const { data, isLoading, isFetching, refetch, error } = useQuery({
    queryKey: ["admin", "promotion_analytics"],
    queryFn: () => fetchAnalytics(),
  });

  const toggle = (slug: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  };

  return (
    <div className="container max-w-6xl py-10">
      <header className="mb-6 flex items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Admin</p>
          <div className="flex items-center gap-1"><StevieHeading as="h1" title="Promotion analytics" className="mt-2 text-3xl" /><PageHelp>Revenue, uptake, and lift metrics for paid boost add-ons (browse bump / home-page slot) over time.</PageHelp></div>
          <p className="mt-1 text-sm text-muted-foreground">
            Conversions, active counts, and revenue totals per promotion add-on.{" "}
            <Link to="/admin/promotions" className="underline">Manage add-ons →</Link>
          </p>
        </div>
        <Button variant="outline" onClick={() => refetch()} disabled={isFetching}>
          {isFetching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCcw className="mr-2 h-4 w-4" />}
          Refresh
        </Button>
      </header>

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : error ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          {error instanceof Error ? error.message : "Failed to load analytics"}
        </div>
      ) : data ? (
        <>
          <section className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Stat label="Active promotions" value={data.totals.active.toLocaleString()} tint={STEVIE_PALETTE.violet} />
            <Stat label="Total conversions" value={data.totals.conversions.toLocaleString()} tint={STEVIE_PALETTE.green} />
            <Stat label="Conversions (30d)" value={data.totals.conversions_30d.toLocaleString()} tint={STEVIE_PALETTE.teal} />
            <Stat label="Revenue" value={fmtMoney(data.totals.revenue_cents)} tint={STEVIE_PALETTE.gold} />
            <Stat label="Revenue (30d)" value={fmtMoney(data.totals.revenue_cents_30d)} tint={STEVIE_PALETTE.amber} />
          </section>

          {data.rows.length > 0 && (
            <section className="mb-6 rounded-lg border bg-card p-4">
              <h2 className="mb-3 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                Revenue & conversions by add-on (30d)
              </h2>
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.rows.map((r) => ({
                      name: r.addon_name ?? r.addon_slug,
                      revenue: (r.revenue_cents_30d ?? 0) / 100,
                      conversions: r.conversions_30d,
                    }))}
                    margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.35} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} interval={0} />
                    <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} />
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} allowDecimals={false} />
                    <Tooltip contentStyle={STEVIE_TOOLTIP_STYLE} cursor={{ fill: "hsl(var(--muted) / 0.3)" }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar yAxisId="left" dataKey="revenue" name="Revenue ($)" radius={[6, 6, 0, 0]}>
                      {data.rows.map((_, i) => (
                        <Cell key={i} fill={stevieColor(i)} />
                      ))}
                    </Bar>
                    <Bar yAxisId="right" dataKey="conversions" name="Conversions" radius={[6, 6, 0, 0]}>
                      {data.rows.map((_, i) => (
                        <Cell key={i} fill={stevieColor(i + 4)} fillOpacity={0.6} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left font-mono text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="w-8 px-2 py-3"></th>
                  <th className="px-4 py-3">Add-on</th>
                  <th className="px-4 py-3">Price</th>
                  <th className="px-4 py-3 text-right">Active</th>
                  <th className="px-4 py-3 text-right">Conversions</th>
                  <th className="px-4 py-3 text-right">30-day</th>
                  <th className="px-4 py-3 text-right">Revenue</th>
                  <th className="px-4 py-3 text-right">Revenue (30d)</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                      No promotion add-ons configured yet.
                    </td>
                  </tr>
                ) : (
                  data.rows.map((r) => {
                    const isOpen = expanded.has(r.addon_slug);
                    return (
                      <FragmentRow
                        key={r.addon_slug}
                        slug={r.addon_slug}
                        name={r.addon_name ?? r.addon_slug}
                        priceCents={r.price_cents}
                        active={r.active_count}
                        conversions={r.total_conversions}
                        conversions30d={r.conversions_30d}
                        revenue={r.revenue_cents_total}
                        revenue30d={r.revenue_cents_30d}
                        isOpen={isOpen}
                        onToggle={() => toggle(r.addon_slug)}
                      />
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Click a row to drill down into the domains, customers, and timestamps for each conversion.
          </p>
        </>
      ) : null}
    </div>
  );
}

function FragmentRow(props: {
  slug: string;
  name: string;
  priceCents: number | null;
  active: number;
  conversions: number;
  conversions30d: number;
  revenue: number;
  revenue30d: number;
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr
        className="border-t cursor-pointer transition hover:bg-muted/30"
        onClick={props.onToggle}
      >
        <td className="px-2 py-3 text-muted-foreground">
          {props.isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </td>
        <td className="px-4 py-3">
          <div className="font-medium">{props.name}</div>
          <div className="text-xs text-muted-foreground font-mono">{props.slug}</div>
        </td>
        <td className="px-4 py-3">{props.priceCents != null ? fmtMoney(props.priceCents) : "—"}</td>
        <td className="px-4 py-3 text-right">{props.active.toLocaleString()}</td>
        <td className="px-4 py-3 text-right">{props.conversions.toLocaleString()}</td>
        <td className="px-4 py-3 text-right">{props.conversions30d.toLocaleString()}</td>
        <td className="px-4 py-3 text-right">{fmtMoney(props.revenue)}</td>
        <td className="px-4 py-3 text-right">{fmtMoney(props.revenue30d)}</td>
      </tr>
      {props.isOpen ? (
        <tr className="border-t bg-muted/10">
          <td colSpan={8} className="px-4 py-4">
            <ConversionsDrilldown slug={props.slug} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function ConversionsDrilldown({ slug }: { slug: string }) {
  const fetchConversions = useServerFn(adminPromotionConversions);
  const [limit, setLimit] = useState(25);
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["admin", "promotion_conversions", slug, limit],
    queryFn: () => fetchConversions({ data: { addon_slug: slug, limit, offset: 0 } }),
  });

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading conversions…
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
        {error instanceof Error ? error.message : "Failed to load conversions"}
      </div>
    );
  }
  const rows = data?.rows ?? [];
  if (!rows.length) {
    return <p className="text-xs text-muted-foreground">No conversions recorded for this add-on yet.</p>;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Showing {rows.length} of {data?.total ?? rows.length} conversions
        </p>
        <div className="flex items-center gap-2">
          {data && data.total > rows.length ? (
            <Button size="sm" variant="outline" onClick={() => setLimit((n) => n + 25)}>
              Load more
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => refetch()} disabled={isFetching}>
            {isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCcw className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto rounded border bg-background">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-left font-mono uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Domain</th>
              <th className="px-3 py-2">Customer</th>
              <th className="px-3 py-2">Purchased</th>
              <th className="px-3 py-2">Window</th>
              <th className="px-3 py-2 text-right">Amount</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r: PromotionConversionRow) => (
              <tr key={r.id} className="border-t">
                <td className="px-3 py-2">
                  {r.listing_slug && r.listing_domain ? (
                    <Link
                      to="/domains/$slug"
                      params={{ slug: r.listing_slug }}
                      className="font-mono underline"
                    >
                      {r.listing_domain}
                    </Link>
                  ) : (
                    <span className="font-mono text-muted-foreground">
                      {r.listing_domain ?? "deleted"}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <div className="font-medium">{r.user_display_name ?? "—"}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {r.user_email ?? r.user_id ?? "—"}
                  </div>
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                  {new Date(r.created_at).toLocaleString()}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                  {new Date(r.starts_at).toLocaleDateString()} →{" "}
                  {new Date(r.ends_at).toLocaleDateString()}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {r.amount_cents != null ? fmtMoney(r.amount_cents) : "—"}
                </td>
                <td className="px-3 py-2">
                  {r.active ? (
                    <Badge variant="outline" className="border-brass/50 text-brass">Active</Badge>
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground">Expired</Badge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({ label, value, tint }: { label: string; value: string; tint?: string }) {
  const color = tint ?? stevieTint(label);
  return (
    <div
      className="rounded-lg border p-4"
      style={{
        borderColor: `color-mix(in oklab, ${color} 40%, hsl(var(--border)))`,
        background: `color-mix(in oklab, ${color} 7%, hsl(var(--card)))`,
      }}
    >
      <div className="font-mono text-[10px] uppercase tracking-wider" style={{ color }}>{label}</div>
      <div className="mt-2 font-serif text-2xl" style={{ color }}>{value}</div>
    </div>
  );
}
