import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { zodValidator } from "@tanstack/zod-adapter";
import { z } from "zod";
import { ArrowLeft, Eye, MousePointerClick, ShoppingBag, Repeat, Gavel, Smartphone, Tablet, Monitor, HelpCircle, Download } from "lucide-react";
import { ResponsiveContainer, LineChart, Line } from "recharts";
import { ChartGrid, ChartXAxis, ChartYAxis, ChartTooltip, ChartLegend } from "@/components/charts/stevie-chart";
import { STEVIE_PALETTE } from "@/lib/stevie-chart-palette";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { getListingAnalytics } from "@/lib/listing-metrics.functions";
import { StevieHeading } from "@/components/site/StevieHeading";

const searchSchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

export const Route = createFileRoute("/_authenticated/listings/$id/analytics")({
  validateSearch: zodValidator(searchSchema),
  errorComponent: ErrorView,
  notFoundComponent: () => <NotFound />,
  component: AnalyticsPage,
});

function ErrorView({ error }: { error: Error }) {
  const router = useRouter();
  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-3xl px-4 py-16 text-center md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Analytics</p>
        <StevieHeading as="h1" title="Couldn't load analytics" className="mt-3 text-4xl" />
        <p className="mt-3 text-sm text-muted-foreground">{error.message}</p>
        <button
          className="mt-6 inline-flex items-center gap-2 rounded-md border border-hairline px-4 py-2 text-sm hover:bg-surface"
          onClick={() => router.invalidate()}
        >Retry</button>
      </div>
      <SiteFooter />
    </div>
  );
}

function NotFound() {
  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-3xl px-4 py-16 text-center md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Analytics</p>
        <StevieHeading as="h1" title="Listing not found" className="mt-3 text-4xl" />
        <Link to="/listings" className="mt-4 inline-block text-sm text-brass hover:underline">Back to my listings</Link>
      </div>
      <SiteFooter />
    </div>
  );
}

const TYPE_META: Record<string, { label: string; icon: typeof ShoppingBag }> = {
  buy: { label: "Buy", icon: ShoppingBag },
  rent: { label: "Rent", icon: Repeat },
  bid: { label: "Bid", icon: Gavel },
  auction: { label: "Auction", icon: Gavel },
  unknown: { label: "Other", icon: HelpCircle },
};
const DEVICE_META: Record<string, { label: string; icon: typeof Monitor }> = {
  desktop: { label: "Desktop", icon: Monitor },
  mobile: { label: "Mobile", icon: Smartphone },
  tablet: { label: "Tablet", icon: Tablet },
  unknown: { label: "Unknown", icon: HelpCircle },
};

type AnalyticsData = Awaited<ReturnType<typeof getListingAnalytics>>;

function csvEscape(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadAnalyticsCsv(data: AnalyticsData) {
  const rows: string[] = [];
  rows.push(`# Domain,${csvEscape(data.listing.domain)}`);
  rows.push(`# Range (days),${data.days}`);
  rows.push(`# Generated,${new Date().toISOString()}`);
  rows.push("");
  rows.push("Section,Key,Day,Impressions,Clicks,CTR %");
  const ctr = (i: number, c: number) => (i > 0 ? ((c / i) * 100).toFixed(2) : "0.00");
  rows.push(`Totals,,,${data.totals.impressions},${data.totals.clicks},${ctr(data.totals.impressions, data.totals.clicks)}`);
  for (const p of data.series) {
    rows.push(`Timeseries,,${p.day},${p.impressions},${p.clicks},${ctr(p.impressions, p.clicks)}`);
  }
  for (const b of data.byType) {
    rows.push(`By listing action,${csvEscape(b.key)},,${b.impressions},${b.clicks},${ctr(b.impressions, b.clicks)}`);
  }
  for (const b of data.byDevice) {
    rows.push(`By device,${csvEscape(b.key)},,${b.impressions},${b.clicks},${ctr(b.impressions, b.clicks)}`);
  }
  const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `analytics-${data.listing.domain}-${data.days}d-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function AnalyticsPage() {
  const { id } = Route.useParams();
  const { days } = Route.useSearch();
  const navigate = Route.useNavigate();
  const fn = useServerFn(getListingAnalytics);
  const { data } = useSuspenseQuery({
    queryKey: ["listing-analytics", id, days],
    queryFn: () => fn({ data: { listingId: id, days } }),
    refetchInterval: 60_000,
  });

  const ctr = data.totals.impressions > 0
    ? (data.totals.clicks / data.totals.impressions) * 100
    : 0;

  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-6xl px-4 py-12 md:px-8">
        <Link to="/listings" className="inline-flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to listings
        </Link>
        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Domain analytics</p>
            <StevieHeading as="h1" title={data.listing.domain} className="mt-2 text-4xl md:text-5xl" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[7, 30, 90].map((d) => (
              <button
                key={d}
                onClick={() => navigate({ search: (prev: { days: number }) => ({ ...prev, days: d }) })}
                className={`rounded-md border px-3 py-1.5 text-xs uppercase tracking-widest transition ${
                  days === d ? "border-brass bg-brass/10 text-foreground" : "border-hairline text-muted-foreground hover:bg-surface"
                }`}
              >Last {d}d</button>
            ))}
            <button
              onClick={() => downloadAnalyticsCsv(data)}
              className="inline-flex items-center gap-1.5 rounded-md border border-hairline px-3 py-1.5 text-xs uppercase tracking-widest text-muted-foreground transition hover:bg-surface hover:text-foreground"
              title="Download CSV"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          </div>
        </div>

        {/* Totals */}
        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          <StatCard icon={Eye} label="Impressions" value={data.totals.impressions} />
          <StatCard icon={MousePointerClick} label="Clicks" value={data.totals.clicks} />
          <StatCard label="Click-through" value={`${ctr.toFixed(1)}%`} />
        </div>

        {/* Timeseries */}
        <section className="mt-10 rounded-lg border border-hairline bg-surface p-6">
          <StevieHeading as="h2" title="Impressions & clicks over time" className="text-xl" />
          <p className="text-xs uppercase tracking-widest text-muted-foreground">Last {data.days} days · UTC</p>
          <div className="mt-6 h-72 w-full">
            <ResponsiveContainer>
              <LineChart data={data.series} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <ChartGrid />
                <ChartXAxis
                  dataKey="day"
                  tickFormatter={(v: string) => v.slice(5)}
                />
                <ChartYAxis allowDecimals={false} />
                <ChartTooltip labelFormatter={(v: string) => v} />
                <ChartLegend />
                <Line type="monotone" dataKey="impressions" stroke={STEVIE_PALETTE.purple} strokeWidth={2} dot={false} name="Impressions" />
                <Line type="monotone" dataKey="clicks" stroke={STEVIE_PALETTE.pink} strokeWidth={2} dot={false} name="Clicks" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Breakdowns */}
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <BreakdownCard
            title="By listing action"
            subtitle="Split of Buy / Rent / Bid clicks and passive views."
            rows={data.byType}
            meta={TYPE_META}
          />
          <BreakdownCard
            title="By device"
            subtitle="Where your viewers are browsing from."
            rows={data.byDevice}
            meta={DEVICE_META}
          />
        </div>

        <p className="mt-8 text-xs text-muted-foreground">
          Views count once per visitor per hour and update within a minute of activity.
        </p>
      </div>
      <SiteFooter />
    </div>
  );
}

function StatCard({ icon: Icon, label, value }: { icon?: typeof Eye; label: string; value: number | string }) {
  const display = typeof value === "number" ? value.toLocaleString() : value;
  return (
    <div className="rounded-md border border-hairline bg-surface p-4">
      <p className="flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground">
        {Icon ? <Icon className="h-3.5 w-3.5 text-brass" /> : null}
        {label}
      </p>
      <p className="mt-1 font-serif text-3xl tabular-nums">{display}</p>
    </div>
  );
}

function BreakdownCard({
  title, subtitle, rows, meta,
}: {
  title: string;
  subtitle: string;
  rows: { key: string; impressions: number; clicks: number }[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  meta: Record<string, { label: string; icon: any }>;
}) {
  const total = rows.reduce((n, r) => n + r.impressions, 0);
  return (
    <section className="rounded-lg border border-hairline bg-surface p-6">
      <StevieHeading as="h2" title={title} className="text-xl" />
      <p className="text-xs text-muted-foreground">{subtitle}</p>
      {rows.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">No activity yet.</p>
      ) : (
        <ul className="mt-5 space-y-3">
          {rows.map((r) => {
            const m = meta[r.key] ?? { label: r.key, icon: HelpCircle };
            const pct = total > 0 ? (r.impressions / total) * 100 : 0;
            const rowCtr = r.impressions > 0 ? (r.clicks / r.impressions) * 100 : 0;
            const Icon = m.icon;
            return (
              <li key={r.key}>
                <div className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2">
                    <Icon className="h-4 w-4 text-brass" />
                    <span>{m.label}</span>
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {r.impressions.toLocaleString()} views · {r.clicks.toLocaleString()} clicks · {rowCtr.toFixed(1)}% CTR
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-background">
                  <div className="h-full bg-brass" style={{ width: `${pct}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
