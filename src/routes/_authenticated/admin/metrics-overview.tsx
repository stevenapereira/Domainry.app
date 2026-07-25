import { useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, queryOptions, useQueryClient, useMutation } from "@tanstack/react-query";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { getMetricsOverview, getEventDetails, getMetricsTimeseries, refreshMetricsOverview } from "@/lib/metrics-overview.functions";
import { logMetricsExport } from "@/lib/metrics-export-audit.functions";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  STEVIE_PALETTE,
  STEVIE_TOOLTIP_STYLE,
  stevieColor,
  stevieTint,
} from "@/lib/stevie-chart-palette";

const CHART_COLORS = {
  events: STEVIE_PALETTE.purple,
  drop_clicks: STEVIE_PALETTE.pink,
  public_refresh: STEVIE_PALETTE.green,
  unique_sessions: STEVIE_PALETTE.amber,
};

const searchSchema = z.object({
  range: fallback(z.string(), "24h").default("24h"),
  from: fallback(z.string(), "").default(""),
  to: fallback(z.string(), "").default(""),
  event: fallback(z.string(), "").default(""),
  q: fallback(z.string(), "").default(""),
});

const PRESETS: Record<string, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

function resolveWindow(range: string, from: string, to: string) {
  const now = Date.now();
  if (range === "custom" && from && to) {
    return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  }
  const ms = PRESETS[range] ?? PRESETS["24h"];
  return { from: new Date(now - ms).toISOString(), to: new Date(now).toISOString() };
}

const overviewQuery = (range: string, from: string, to: string) => {
  const w = resolveWindow(range, from, to);
  return queryOptions({
    queryKey: ["admin", "metrics-overview", w.from, w.to],
    queryFn: () => getMetricsOverview({ data: w }),
    refetchInterval: 60_000,
  });
};

export const Route = createFileRoute("/_authenticated/admin/metrics-overview")({
  validateSearch: zodValidator(searchSchema),
  loaderDeps: ({ search: { range, from, to } }) => ({ range, from, to }),
  head: () => ({
    meta: [
      { title: "Metrics overview — Domainry" },
      { name: "robots", content: "noindex" },
    ],
  }),
  loader: () => null,
  pendingComponent: MetricsPendingState,
  errorComponent: MetricsErrorState,
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: MetricsOverviewPage,
});

function isTimeoutError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("522") ||
    m.includes("524") ||
    m.includes("timeout") ||
    m.includes("timed out") ||
    m.includes("upstream connect") ||
    m.includes("connection reset") ||
    m.includes("connection terminated") ||
    m.includes("hosted backend was preparing") ||
    m.includes("<!doctype html")
  );
}

function friendlyMetricsErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "Unable to load metrics.");
  if (isTimeoutError(message)) {
    return "Metrics are taking longer than expected. Try a shorter range or retry in a moment.";
  }
  return message.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
}

function MetricsPendingState() {
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 py-16 md:px-8" aria-busy="true" aria-live="polite">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Analytics</p>
        <div className="mt-4 h-12 w-full max-w-xl animate-pulse rounded-md bg-muted" />
        <p className="mt-3 text-sm text-muted-foreground">
          Loading the latest metrics snapshot. If this is the first visit, it should fill shortly.
        </p>
        <div className="mt-6 rounded-lg border border-hairline bg-surface p-4">
          <div className="h-8 w-72 animate-pulse rounded bg-muted" />
          <div className="mt-4 flex flex-wrap gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-8 w-24 animate-pulse rounded-md bg-muted" />
            ))}
          </div>
        </div>
        <div className="mt-8 grid gap-3 sm:grid-cols-2 md:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-lg border border-hairline bg-surface" />
          ))}
        </div>
        <div className="mt-10 h-80 animate-pulse rounded-lg border border-hairline bg-surface" />
      </main>
      <SiteFooter />
    </div>
  );
}

function MetricsErrorState({ error, reset }: { error: Error; reset: () => void }) {
  const message = error?.message ?? "Unable to load metrics overview.";
  if (message === "Forbidden") {
    return <div className="p-10 text-center text-muted-foreground">Admins only.</div>;
  }
  const timeout = isTimeoutError(message);
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-24 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Analytics</p>
        <StevieHeading
          as="h1"
          title={timeout ? "Metrics took too long to load" : "Metrics couldn't load"}
          className="mt-4 text-4xl"
        />
        <p className="mt-4 text-muted-foreground">
          {timeout
            ? "The backend is responding, but this metrics window took too long to prepare. Try the 24h range, then widen the window once the cache warms up."
            : "Something went wrong while loading the metrics overview. You can retry, or come back in a moment."}
        </p>
        <details className="mt-6 rounded-lg border border-hairline bg-surface p-4">
          <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            Technical details
          </summary>
          <pre className="mt-3 whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
            {message}
          </pre>
        </details>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => {
              reset();
              if (typeof window !== "undefined") window.location.reload();
            }}
          >
            Retry
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (typeof window === "undefined") return;
              const url = new URL(window.location.href);
              url.searchParams.set("range", "24h");
              url.searchParams.delete("from");
              url.searchParams.delete("to");
              window.location.href = url.toString();
            }}
          >
            Switch to last 24h
          </Button>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows: Array<Array<unknown>>): string {
  return rows.map((r) => r.map(csvEscape).join(",")).join("\n");
}

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function downloadXlsx(filename: string, rows: Array<Array<unknown>>) {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.aoa_to_sheet(rows as unknown[][]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Metrics");
  XLSX.writeFile(wb, filename);
}

async function downloadCsvXlsxZip(baseName: string, rows: Array<Array<unknown>>) {
  const [{ default: JSZip }, XLSX] = await Promise.all([
    import("jszip"),
    import("xlsx"),
  ]);
  const zip = new JSZip();
  zip.file(`${baseName}.csv`, toCsv(rows));
  const ws = XLSX.utils.aoa_to_sheet(rows as unknown[][]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Metrics");
  const xlsxBuf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  zip.file(`${baseName}.xlsx`, xlsxBuf);
  const blob = await zip.generateAsync({ type: "blob" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${baseName}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

type AuditExportInput = {
  dataset: string;
  format: "csv" | "xlsx" | "zip";
  filename: string;
  range_preset?: string | null;
  range_from?: string | null;
  range_to?: string | null;
  event?: string | null;
  query?: string | null;
  row_count?: number | null;
};

function auditExport(input: AuditExportInput) {
  // Fire-and-forget; never block the download UX on audit write.
  void logMetricsExport({ data: input }).catch((err) => {
    console.error("[metrics-export audit] failed", err);
  });
}



function tsForFilename(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  // UTC, human-sortable, unambiguous: YYYY-MM-DD_HHmmssZ-UTC
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}_${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z-UTC`;
}

function slugForFilename(s: string): string {
  return (s || "unknown").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "unknown";
}

function toLocalInput(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Stat({ label, value, sub, tint }: { label: string; value: number | string; sub?: string; tint?: string }) {
  const color = tint ?? stevieTint(label);
  return (
    <div
      className="rounded-lg border p-4 transition-colors"
      style={{
        borderColor: `color-mix(in oklab, ${color} 40%, hsl(var(--border)))`,
        background: `color-mix(in oklab, ${color} 7%, hsl(var(--card)))`,
      }}
    >
      <p className="font-mono text-[10px] uppercase tracking-widest" style={{ color }}>{label}</p>
      <p className="mt-1 font-serif text-3xl" style={{ color }}>{typeof value === "number" ? fmt(value) : value}</p>
      {sub && <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-3 font-mono text-[10px] uppercase tracking-[0.35em] text-brass">{title}</h2>
      {children}
    </section>
  );
}

function RangePicker() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const range = search.range;
  const setRange = (r: string) =>
    navigate({ search: (p: Record<string, unknown>) => ({ ...p, range: r }) });

  const presets: Array<{ id: string; label: string }> = [
    { id: "24h", label: "Last 24h" },
    { id: "7d", label: "Last 7d" },
    { id: "30d", label: "Last 30d" },
    { id: "custom", label: "Custom" },
  ];

  const now = new Date();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const fromValue = toLocalInput(search.from || dayAgo.toISOString());
  const toValue = toLocalInput(search.to || now.toISOString());

  return (
    <div className="mt-6 rounded-lg border border-hairline bg-surface p-4">
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => (
          <Button
            key={p.id}
            size="sm"
            variant={range === p.id ? "default" : "outline"}
            onClick={() => setRange(p.id)}
          >
            {p.label}
          </Button>
        ))}
      </div>
      {range === "custom" && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <Label className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">From</Label>
            <Input
              type="datetime-local"
              value={fromValue}
              onChange={(e) =>
                navigate({
                  search: (p: Record<string, unknown>) => ({
                    ...p,
                    range: "custom",
                    from: e.target.value ? new Date(e.target.value).toISOString() : "",
                  }),
                })
              }
            />
          </div>
          <div>
            <Label className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">To</Label>
            <Input
              type="datetime-local"
              value={toValue}
              onChange={(e) =>
                navigate({
                  search: (p: Record<string, unknown>) => ({
                    ...p,
                    range: "custom",
                    to: e.target.value ? new Date(e.target.value).toISOString() : "",
                  }),
                })
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}

function MetricsOverviewPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const queryClient = useQueryClient();
  const refreshMetrics = useServerFn(refreshMetricsOverview);
  const { data, isLoading, error, refetch } = useQuery(overviewQuery(search.range, search.from, search.to));

  const refresh = useMutation({
    mutationFn: () => refreshMetrics(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "metrics-overview"] });
      toast.success("Metrics snapshot refreshed");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Refresh failed"),
  });

  if (isLoading) return <MetricsPendingState />;
  if (error) return <MetricsErrorState error={error instanceof Error ? error : new Error(String(error))} reset={() => refetch()} />;
  if (!data) return <MetricsErrorState error={new Error("No metrics data returned")} reset={() => refetch()} />;
  if (data.cache_status === "warming") return <MetricsPendingState />;

  const openEvent = (event: string) =>
    navigate({ search: (p: Record<string, unknown>) => ({ ...p, event }) });

  const periodLabel =
    search.range === "custom" ? "selected range" : `last ${search.range}`;

  const q = search.q.trim().toLowerCase();
  const filteredEvents = q
    ? data.analytics.top_events.filter((e) => e.name.toLowerCase().includes(q))
    : data.analytics.top_events;
  const filteredPaths = q
    ? data.analytics.top_paths.filter((p) => p.path.toLowerCase().includes(q))
    : data.analytics.top_paths;

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 py-16 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Analytics</p>
        <div className="flex items-center gap-1">
          <StevieHeading as="h1" title="Metrics overview" className="mt-4 text-5xl" />
          <PageHelp>
            One place for every counter we track: clicks, impressions, unique visitors, refreshes,
            favorites, admin actions, and more. Use the range picker to view any window; totals stay all-time.
          </PageHelp>
        </div>
        <p className="mt-2 text-muted-foreground">
          Auto-refreshes every 60s. Snapshot: {new Date(data.generated_at).toLocaleString()}.
          {data.cache_status === "fallback" && (
            <span className="ml-2 text-amber-500">(stale — refresh recommended)</span>
          )}
          <br />
          <span className="font-mono text-xs">
            Window: {new Date(data.range.from).toLocaleString()} → {new Date(data.range.to).toLocaleString()}
          </span>
        </p>

        <RangePicker />

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            variant="outline"
            onClick={() => refresh.mutate()}
            disabled={refresh.isPending}
          >
            <RefreshCw className={cn("mr-2 h-4 w-4", refresh.isPending && "animate-spin")} />
            {refresh.isPending ? "Refreshing…" : "Refresh snapshot"}
          </Button>
          {data.cache_status === "fallback" && data.cache_error && (
            <span className="text-xs text-amber-500">{data.cache_error}</span>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] flex-1">
            <Label className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Filter top events / paths
            </Label>
            <Input
              value={search.q}
              placeholder="e.g. drop_click or /drops"
              onChange={(e) =>
                navigate({ search: (p: Record<string, unknown>) => ({ ...p, q: e.target.value }) })
              }
            />
          </div>
        </div>

        {(() => {
          const d = data;


          const buildRows = (): Array<Array<unknown>> => [
            ["Filters", "", ""],
            ["Range preset", search.range, ""],
            ["From", d.range.from, ""],
            ["To", d.range.to, ""],
            ["Search filter (q)", search.q || "(none)", ""],
            ["Generated at", d.generated_at, ""],
            [],
            ["Section", "Metric", "Value"],
            ["Visitors", "Unique sessions (period)", d.visitors.unique_sessions_period],
            ["Analytics", "Events (period)", d.analytics.period],
            ["Analytics", "Events (all-time)", d.analytics.total],
            ["Drops", "Domains in feed", d.drops.total_domains],
            ["Drops", "Clicks (period)", d.drops.clicks_period],
            ["Drops", "Clicks (all-time)", d.drops.clicks_total],
            ["Drops", "Public refresh (period)", d.drops.public_refresh_period],
            ["Drops", "Public refresh (all-time)", d.drops.public_refresh_total],
            ["Listings", "Total", d.listings.total],
            ["Listings", "Active", d.listings.active],
            ["Listings", "Impressions (all-time)", d.listings.impressions_total],
            ["Listings", "Clicks (all-time)", d.listings.clicks_total],
            ["Banner", "Impressions (all-time)", d.banner.impressions_total],
            ["Banner", "Clicks (all-time)", d.banner.clicks_total],
            ["Users", "Profiles total", d.users.profiles_total],
            ["Engagement", "Marketplace favorites", d.engagement.favorites_total],
            ["Engagement", "Drop favorites", d.engagement.drop_favorites_total],
            ["Engagement", "Auctions", d.engagement.auctions_total],
            ["Ops", "Admin actions (period)", d.ops.audit_period],
            ["Ops", "Admin actions (all-time)", d.ops.audit_total],
            ["Ops", "Loader failures (period)", d.ops.loader_failures_period],
            [],
            [`Top events${q ? ` (filtered by "${search.q}")` : ""}`, "Event", "Count"],
            ...filteredEvents.map((e) => ["", e.name, e.count]),
            [],
            [`Top paths${q ? ` (filtered by "${search.q}")` : ""}`, "Path", "Events"],
            ...filteredPaths.map((p) => ["", p.path, p.count]),
          ];
          return (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const filename = `metrics-overview-${tsForFilename()}.csv`;
                  downloadCsv(filename, toCsv(buildRows()));
                  auditExport({
                    dataset: "metrics_overview",
                    format: "csv",
                    filename,
                    range_preset: search.range,
                    range_from: d.range.from,
                    range_to: d.range.to,
                    query: search.q || null,
                  });
                }}
              >
                Export CSV
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const filename = `metrics-overview-${tsForFilename()}.xlsx`;
                  void downloadXlsx(filename, buildRows());
                  auditExport({
                    dataset: "metrics_overview",
                    format: "xlsx",
                    filename,
                    range_preset: search.range,
                    range_from: d.range.from,
                    range_to: d.range.to,
                    query: search.q || null,
                  });
                }}
              >
                Export XLSX
              </Button>

            </div>
          );
        })()}




        <TimeseriesSection
          from={data.range.from}
          to={data.range.to}
          periodLabel={periodLabel}
        />

        <Section title={`Visitors (${periodLabel})`}>

          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
            <Stat label="Unique sessions" value={data.visitors.unique_sessions_period} />
            <Stat label="Analytics events" value={data.analytics.period} sub={`${fmt(data.analytics.total)} all-time`} />
          </div>
        </Section>

        <Section title={`Drops (${periodLabel})`}>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-5">
            <Stat label="Domains in feed" value={data.drops.total_domains} />
            <Stat label="Drop clicks" value={data.drops.clicks_period} sub={`${fmt(data.drops.clicks_total)} all-time`} />
            <Stat label="'Check for new drops'" value={data.drops.public_refresh_period} sub={`${fmt(data.drops.public_refresh_total)} all-time`} />
            <Stat label="Drop favorites" value={data.engagement.drop_favorites_total} />
            <Stat label="Auctions" value={data.engagement.auctions_total} />
          </div>
        </Section>

        <Section title="Listings & marketplace">
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
            <Stat label="Total listings" value={data.listings.total} />
            <Stat label="Active listings" value={data.listings.active} />
            <Stat label="Listing impressions" value={data.listings.impressions_total} />
            <Stat label="Listing clicks" value={data.listings.clicks_total} />
          </div>
        </Section>

        <Section title="Homepage banner">
          <div className="grid gap-3 sm:grid-cols-2">
            <Stat label="Banner impressions (all-time)" value={data.banner.impressions_total} />
            <Stat label="Banner clicks (all-time)" value={data.banner.clicks_total} />
          </div>
        </Section>

        <Section title="Users & engagement">
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
            <Stat label="Registered accounts" value={data.users.profiles_total} />
            <Stat label="Marketplace favorites" value={data.engagement.favorites_total} />
            <Stat label="Drop favorites" value={data.engagement.drop_favorites_total} />
          </div>
        </Section>

        <Section title={`Ops signals (${periodLabel})`}>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
            <Stat label="Admin actions" value={data.ops.audit_period} sub={`${fmt(data.ops.audit_total)} all-time`} />
            <Stat label="Loader failures" value={data.ops.loader_failures_period} />
          </div>
        </Section>

        <Section title={`Top events (${periodLabel})`}>
          <p className="mb-2 text-xs text-muted-foreground">
            Click a row to drill into per-event timestamps, paths, and properties.
          </p>
          {filteredEvents.length > 0 && (
            <div className="mb-4 h-[260px] w-full rounded-lg border border-hairline bg-surface p-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={filteredEvents.slice(0, 12)}
                  layout="vertical"
                  margin={{ top: 4, right: 24, left: 8, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.35} horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} />
                  <YAxis type="category" dataKey="name" width={160} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} />
                  <Tooltip contentStyle={STEVIE_TOOLTIP_STYLE} cursor={{ fill: "hsl(var(--muted) / 0.35)" }} />
                  <Bar dataKey="count" radius={[0, 6, 6, 0]}>
                    {filteredEvents.slice(0, 12).map((_, i) => (
                      <Cell key={i} fill={stevieColor(i)} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
            <table className="w-full text-sm">
              <thead className="text-left text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                <tr><th className="p-3">Event</th><th className="p-3 text-right">Count</th></tr>
              </thead>
              <tbody>
                {filteredEvents.length === 0 ? (
                  <tr><td colSpan={2} className="p-6 text-center text-muted-foreground">{q ? "No events match filter." : "No events yet."}</td></tr>
                ) : filteredEvents.map((e) => (
                  <tr
                    key={e.name}
                    className="cursor-pointer border-t border-hairline transition-colors hover:bg-muted/40"
                    onClick={() => openEvent(e.name)}
                  >
                    <td className="p-3 font-mono text-xs text-brass underline-offset-4 hover:underline">{e.name}</td>
                    <td className="p-3 text-right font-mono">{fmt(e.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <EventDetailsDialog
          event={search.event}
          from={data.range.from}
          to={data.range.to}
          pathFilter={search.q}
          onClose={() => openEvent("")}
        />


        <Section title={`Top paths (${periodLabel})`}>
          <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
            <table className="w-full text-sm">
              <thead className="text-left text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                <tr><th className="p-3">Path</th><th className="p-3 text-right">Events</th></tr>
              </thead>
              <tbody>
                {filteredPaths.length === 0 ? (
                  <tr><td colSpan={2} className="p-6 text-center text-muted-foreground">{q ? "No paths match filter." : "No events yet."}</td></tr>
                ) : filteredPaths.map((p) => (
                  <tr key={p.path} className="border-t border-hairline">
                    <td className="p-3 font-mono text-xs">{p.path}</td>
                    <td className="p-3 text-right font-mono">{fmt(p.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <p className="mt-10 text-xs text-muted-foreground">
          As we add new tracked actions (button clicks, page views, feature toggles), they show up
          under Top events without any extra admin work — just call <code>trackEvent</code> in the client.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}

function EventDetailsDialog({
  event,
  from,
  to,
  pathFilter,
  onClose,
}: {
  event: string;
  from: string;
  to: string;
  pathFilter: string;
  onClose: () => void;
}) {
  const open = !!event;
  const { data, isLoading, error } = useQuery({
    enabled: open,
    queryKey: ["admin", "event-details", event, from, to],
    queryFn: () => getEventDetails({ data: { event, from, to, limit: 300 } }),
  });

  type PreviewPayload = {
    label: string;
    filename: string;
    header: string[];
    dataRows: Array<Array<unknown>>;
    execute: (visibleIndices: number[]) => void;
  };
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [colOn, setColOn] = useState<Record<string, boolean>>({});
  function openPreview(p: PreviewPayload) {
    const initial: Record<string, boolean> = {};
    p.header.forEach((h) => { initial[h] = true; });
    setColOn(initial);
    setPreview(p);
  }


  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-sm">{event || "Event details"}</DialogTitle>
          <DialogDescription>
            {from && to ? (
              <>Window: {new Date(from).toLocaleString()} → {new Date(to).toLocaleString()}</>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {isLoading && <p className="p-4 text-sm text-muted-foreground">Loading event details…</p>}
        {error && <p className="p-4 text-sm text-destructive">{friendlyMetricsErrorMessage(error)}</p>}
        {data && (() => {
          const qTrim = pathFilter.trim();
          const qLc = qTrim.toLowerCase();
          const filteredRows = qLc
            ? data.rows.filter((r) => (r.path ?? "").toLowerCase().includes(qLc))
            : data.rows;
          const filteredTopPaths = qLc
            ? data.top_paths.filter((p) => p.path.toLowerCase().includes(qLc))
            : data.top_paths;
          const filterLabel = qTrim ? ` (filtered by "${qTrim}")` : "";
          // Discover all property keys across filtered rows so each key gets its own column
          const flattenProps = (raw: string | null | undefined): Record<string, unknown> => {
            if (!raw) return {};
            try {
              const parsed = JSON.parse(raw);
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                const out: Record<string, unknown> = {};
                const walk = (obj: Record<string, unknown>, prefix: string) => {
                  for (const [k, v] of Object.entries(obj)) {
                    const key = prefix ? `${prefix}.${k}` : k;
                    if (v && typeof v === "object" && !Array.isArray(v)) {
                      walk(v as Record<string, unknown>, key);
                    } else {
                      out[key] = Array.isArray(v) ? JSON.stringify(v) : v;
                    }
                  }
                };
                walk(parsed as Record<string, unknown>, "");
                return out;
              }
              return { value: parsed };
            } catch {
              return { _raw: raw };
            }
          };
          const flattenedByRow = filteredRows.map((r) => flattenProps(r.properties_json));
          const propKeys = Array.from(
            new Set(flattenedByRow.flatMap((p) => Object.keys(p))),
          ).sort();
          const propHeaders = propKeys.map((k) => `prop.${k}`);
          const cellForProp = (v: unknown): unknown => {
            if (v === null || v === undefined) return "";
            if (typeof v === "object") return JSON.stringify(v);
            return v as string | number | boolean;
          };
          const prettyJson = (raw: string | null | undefined): string => {
            if (!raw) return "";
            try { return JSON.stringify(JSON.parse(raw)); } catch { return raw; }
          };
          return (
          <div className="space-y-4">
            <div className="flex justify-end gap-2">
              {(() => {
                const recentHeader = [
                  "Timestamp (ISO 8601, UTC)",
                  "Path (URL pathname)",
                  "Session ID (anonymous visitor)",
                  "Source (referrer / channel)",
                  ...propHeaders,
                  "Properties (JSON payload)",
                ];
                const recentDataRows = filteredRows.map((r, i) => [
                  r.created_at,
                  r.path ?? "",
                  r.session_id ?? "",
                  r.source ?? "",
                  ...propKeys.map((k) => cellForProp(flattenedByRow[i][k])),
                  prettyJson(r.properties_json),
                ]);
                const buildRows = (hdr: string[], rows: Array<Array<unknown>>): Array<Array<unknown>> => [
                  ["Summary", "", ""],
                  ["Event", event, ""],
                  ["Window from", from, ""],
                  ["Window to", to, ""],
                  ["Search filter (q)", qTrim || "(none)", ""],
                  ["Total in range", data.total_in_range, ""],
                  ["Rows returned (unfiltered)", data.returned, ""],
                  ["Rows after search filter", filteredRows.length, ""],
                  ["Unique sessions (sample, unfiltered)", data.unique_sessions_sample, ""],
                  ["Property columns discovered", propKeys.length, ""],
                  ["Columns included in export", hdr.length, ""],
                  [],
                  [`Top paths${filterLabel}`, "Path", "Count"],
                  ...filteredTopPaths.map((p) => ["", p.path, p.count]),
                  [],
                  [`Recent rows${filterLabel}`],
                  hdr,
                  ...rows,
                ];
                const buildRecentRows = (hdr: string[], rows: Array<Array<unknown>>): Array<Array<unknown>> => [
                  [`Drill-down — Recent rows for event "${event}"${filterLabel}`],
                  ["Window from", from],
                  ["Window to", to],
                  ["Search filter (q)", qTrim || "(none)"],
                  ["Rows returned (unfiltered)", data.returned],
                  ["Rows after search filter", filteredRows.length],
                  ["Property columns discovered", propKeys.length],
                  ["Columns included in export", hdr.length],
                  [],
                  hdr,
                  ...rows,
                ];

                const pickCols = (indices: number[]) => ({
                  hdr: indices.map((i) => recentHeader[i]),
                  rows: recentDataRows.map((r) => indices.map((i) => r[i])),
                });

                return (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const filename = `drilldown_${slugForFilename(event)}_rows_${tsForFilename()}.csv`;
                        openPreview({
                          label: "Drill-down export (CSV)",
                          filename,
                          header: recentHeader,
                          dataRows: recentDataRows,
                          execute: (idx) => {
                            const { hdr, rows } = pickCols(idx);
                            downloadCsv(filename, toCsv(buildRows(hdr, rows)));
                            auditExport({
                              dataset: "event_drilldown",
                              format: "csv",
                              filename,
                              range_from: from,
                              range_to: to,
                              event,
                              query: qTrim || null,
                              row_count: filteredRows.length,
                            });
                          },
                        });
                      }}
                    >
                      Export CSV
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const filename = `drilldown_${slugForFilename(event)}_rows_${tsForFilename()}.xlsx`;
                        openPreview({
                          label: "Drill-down export (XLSX)",
                          filename,
                          header: recentHeader,
                          dataRows: recentDataRows,
                          execute: (idx) => {
                            const { hdr, rows } = pickCols(idx);
                            void downloadXlsx(filename, buildRows(hdr, rows));
                            auditExport({
                              dataset: "event_drilldown",
                              format: "xlsx",
                              filename,
                              range_from: from,
                              range_to: to,
                              event,
                              query: qTrim || null,
                              row_count: filteredRows.length,
                            });
                          },
                        });
                      }}
                    >
                      Export XLSX
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const filename = `drilldown_${slugForFilename(event)}_recent-rows_${tsForFilename()}.csv`;
                        openPreview({
                          label: "Drill-down export — Recent rows only (CSV)",
                          filename,
                          header: recentHeader,
                          dataRows: recentDataRows,
                          execute: (idx) => {
                            const { hdr, rows } = pickCols(idx);
                            downloadCsv(filename, toCsv(buildRecentRows(hdr, rows)));
                            auditExport({
                              dataset: "event_drilldown_recent_rows",
                              format: "csv",
                              filename,
                              range_from: from,
                              range_to: to,
                              event,
                              query: qTrim || null,
                              row_count: filteredRows.length,
                            });
                          },
                        });
                      }}
                    >
                      Export recent rows CSV (drill-down)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const baseName = `drilldown_${slugForFilename(event)}_rows_${tsForFilename()}`;
                        openPreview({
                          label: "Drill-down export (CSV + XLSX in ZIP)",
                          filename: `${baseName}.zip`,
                          header: recentHeader,
                          dataRows: recentDataRows,
                          execute: (idx) => {
                            const { hdr, rows } = pickCols(idx);
                            void downloadCsvXlsxZip(baseName, buildRows(hdr, rows));
                            auditExport({
                              dataset: "event_drilldown",
                              format: "zip",
                              filename: `${baseName}.zip`,
                              range_from: from,
                              range_to: to,
                              event,
                              query: qTrim || null,
                              row_count: filteredRows.length,
                            });
                          },
                        });
                      }}
                    >
                      Export CSV + XLSX (.zip)
                    </Button>

                  </>
                );
              })()}

            </div>



            <div className="grid gap-3 sm:grid-cols-3">
              <Stat label="Total in range" value={data.total_in_range} />
              <Stat label="Rows returned" value={data.returned} sub="Newest first, capped at 300" />
              <Stat label="Unique sessions (sample)" value={data.unique_sessions_sample} />
            </div>

            <div>
              <h3 className="mb-2 font-mono text-[10px] uppercase tracking-widest text-brass">Top paths</h3>
              <div className="max-h-40 overflow-y-auto rounded border border-hairline">
                <table className="w-full text-xs">
                  <tbody>
                    {data.top_paths.length === 0 ? (
                      <tr><td className="p-3 text-center text-muted-foreground">No paths.</td></tr>
                    ) : data.top_paths.map((p) => (
                      <tr key={p.path} className="border-t border-hairline">
                        <td className="p-2 font-mono">{p.path}</td>
                        <td className="p-2 text-right font-mono">{fmt(p.count)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="mb-2 font-mono text-[10px] uppercase tracking-widest text-brass">Recent rows</h3>
              <div className="max-h-96 overflow-y-auto rounded border border-hairline">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-surface text-left font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    <tr>
                      <th className="p-2">Timestamp</th>
                      <th className="p-2">Path</th>
                      <th className="p-2">Session</th>
                      <th className="p-2">Source</th>
                      <th className="p-2">Properties</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.length === 0 ? (
                      <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">{qTrim ? `No rows match "${qTrim}".` : "No rows."}</td></tr>
                    ) : filteredRows.map((r) => (
                      <tr key={r.id} className="border-t border-hairline align-top">
                        <td className="p-2 font-mono whitespace-nowrap">{new Date(r.created_at).toLocaleString()}</td>
                        <td className="p-2 font-mono">{r.path ?? "—"}</td>
                        <td className="p-2 font-mono">{r.session_id ? r.session_id.slice(0, 8) : "—"}</td>
                        <td className="p-2 font-mono">{r.source ?? "—"}</td>
                        <td className="p-2 max-w-[320px]">
                          <PropertiesCell raw={r.properties_json} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          );
        })()}

      </DialogContent>

      <Dialog open={!!preview} onOpenChange={(v) => { if (!v) setPreview(null); }}>
        <DialogContent className="max-w-5xl">
          {preview && (() => {
            const visibleIndices = preview.header
              .map((h, i) => (colOn[h] ? i : -1))
              .filter((i) => i >= 0);
            const previewRows = preview.dataRows.slice(0, 20);
            const fmtCell = (v: unknown): string => {
              if (v === null || v === undefined) return "";
              if (typeof v === "object") { try { return JSON.stringify(v); } catch { return String(v); } }
              return String(v);
            };
            const allOn = visibleIndices.length === preview.header.length;
            return (
              <>
                <DialogHeader>
                  <DialogTitle className="font-mono text-sm">{preview.label} — preview</DialogTitle>
                  <DialogDescription className="break-all">
                    First 20 of {preview.dataRows.length} rows · {visibleIndices.length}/{preview.header.length} columns · <span className="font-mono">{preview.filename}</span>
                  </DialogDescription>
                </DialogHeader>

                <div className="flex flex-wrap items-center gap-2 border-b border-hairline pb-3">
                  <button
                    type="button"
                    className="rounded border border-hairline px-2 py-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground hover:text-ink"
                    onClick={() => {
                      const next: Record<string, boolean> = {};
                      preview.header.forEach((h) => { next[h] = !allOn; });
                      setColOn(next);
                    }}
                  >
                    {allOn ? "Deselect all" : "Select all"}
                  </button>
                  <div className="flex flex-wrap gap-1">
                    {preview.header.map((h) => (
                      <label key={h} className="flex items-center gap-1 rounded border border-hairline px-2 py-1 text-[11px]">
                        <input
                          type="checkbox"
                          checked={!!colOn[h]}
                          onChange={(e) => setColOn((prev) => ({ ...prev, [h]: e.target.checked }))}
                        />
                        <span className="font-mono">{h}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="max-h-96 overflow-auto rounded border border-hairline">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-surface text-left font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                      <tr>
                        {visibleIndices.map((i) => (
                          <th key={i} className="p-2 whitespace-nowrap">{preview.header[i]}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleIndices.length === 0 ? (
                        <tr><td className="p-4 text-center text-muted-foreground">Select at least one column.</td></tr>
                      ) : previewRows.length === 0 ? (
                        <tr><td colSpan={visibleIndices.length} className="p-4 text-center text-muted-foreground">No rows to preview.</td></tr>
                      ) : previewRows.map((r, ri) => (
                        <tr key={ri} className="border-t border-hairline align-top">
                          {visibleIndices.map((ci) => (
                            <td key={ci} className="p-2 font-mono break-all">{fmtCell(r[ci])}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end gap-2 pt-3">
                  <Button size="sm" variant="outline" onClick={() => setPreview(null)}>Cancel</Button>
                  <Button
                    size="sm"
                    disabled={visibleIndices.length === 0}
                    onClick={() => {
                      preview.execute(visibleIndices);
                      setPreview(null);
                    }}
                  >
                    Download
                  </Button>
                </div>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}

function PropertiesCell({ raw }: { raw: string | null | undefined }) {
  if (!raw) return <span className="text-muted-foreground">—</span>;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return (
      <span className="font-mono text-[10px] break-all text-muted-foreground" title={raw}>
        {raw}
      </span>
    );
  }
  if (parsed === null || typeof parsed !== "object") {
    return <span className="font-mono text-[10px]">{String(parsed)}</span>;
  }
  const entries = Array.isArray(parsed)
    ? parsed.map((v, i) => [String(i), v] as const)
    : (Object.entries(parsed as Record<string, unknown>));
  if (entries.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  const fmtVal = (v: unknown): string => {
    if (v === null) return "null";
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    try { return JSON.stringify(v); } catch { return String(v); }
  };
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
            {k}
          </dt>
          <dd className="font-mono text-[10px] break-all text-ink" title={fmtVal(v)}>
            {fmtVal(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function TimeseriesSection({
  from,
  to,
  periodLabel,
}: {
  from: string;
  to: string;
  periodLabel: string;
}) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "metrics-timeseries", from, to],
    queryFn: () => getMetricsTimeseries({ data: { from, to } }),
    refetchInterval: 60_000,
  });

  const bucketMs = data?.range.bucket_ms ?? 60 * 60 * 1000;
  const isDaily = bucketMs >= 24 * 60 * 60 * 1000;
  const isHourly = bucketMs <= 60 * 60 * 1000;

  const chartData = (data?.points ?? []).map((p) => {
    const d = new Date(p.bucket);
    const label = isDaily
      ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
      : isHourly
      ? d.toLocaleTimeString(undefined, { hour: "2-digit" })
      : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit" });
    const fullLabel = isDaily
      ? d.toLocaleDateString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : d.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
    return { ...p, label, fullLabel };
  });


  const series: Array<{ key: keyof typeof CHART_COLORS; name: string }> = [
    { key: "events", name: "Analytics events" },
    { key: "unique_sessions", name: "Unique sessions" },
    { key: "drop_clicks", name: "Drop clicks" },
    { key: "public_refresh", name: "Public refreshes" },
  ];

  const [visible, setVisible] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(series.map((s) => [s.key, true])),
  );
  const toggle = (key: string) =>
    setVisible((prev) => ({ ...prev, [key]: !prev[key] }));

  const bucketLabel = isDaily ? "daily" : isHourly ? "hourly" : "6-hour";
  const activeSeries = series.filter((s) => visible[s.key]);

  function buildTimeseriesRows(): Array<Array<unknown>> {
    const header = ["Bucket (ISO)", "Bucket (local)", ...activeSeries.map((s) => s.name)];
    const body = chartData.map((p) => [
      p.bucket,
      p.fullLabel,
      ...activeSeries.map((s) => Number(p[s.key] ?? 0)),
    ]);
    return [
      ["# Time-series export"],
      [`# Range: ${new Date(from).toISOString()} → ${new Date(to).toISOString()}`],
      [`# Bucket size: ${bucketLabel} (${bucketMs} ms)`],
      [`# Metrics: ${activeSeries.map((s) => s.name).join(", ") || "(none)"}`],
      [`# Rows: ${chartData.length}`],
      [],
      header,
      ...body,
    ];
  }

  const exportTimeseriesCsv = () => {
    if (activeSeries.length === 0) return;
    const rows = buildTimeseriesRows();
    const filename = `metrics-timeseries-${tsForFilename()}.csv`;
    downloadCsv(filename, toCsv(rows));
    auditExport({
      dataset: "timeseries",
      format: "csv",
      filename,
      range_from: new Date(from).toISOString(),
      range_to: new Date(to).toISOString(),
      row_count: chartData.length,
    });
  };

  const exportTimeseriesXlsx = async () => {
    if (activeSeries.length === 0) return;
    const rows = buildTimeseriesRows();
    const filename = `metrics-timeseries-${tsForFilename()}.xlsx`;
    await downloadXlsx(filename, rows);
    auditExport({
      dataset: "timeseries",
      format: "xlsx",
      filename,
      range_from: new Date(from).toISOString(),
      range_to: new Date(to).toISOString(),
      row_count: chartData.length,
    });
  };

  const exportTimeseriesPdf = async () => {
    if (activeSeries.length === 0) return;
    const { jsPDF } = await import("jspdf");
    const autoTable = (await import("jspdf-autotable")).default;
    const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });

    doc.setFontSize(16);
    doc.text("Domainry — Time-series metrics", 40, 40);
    doc.setFontSize(10);
    doc.setTextColor(90);
    doc.text(
      `Range: ${new Date(from).toLocaleString()} → ${new Date(to).toLocaleString()}`,
      40,
      60,
    );
    doc.text(`Bucket size: ${bucketLabel} · ${chartData.length} rows`, 40, 74);
    doc.text(`Metrics: ${activeSeries.map((s) => s.name).join(", ")}`, 40, 88);

    autoTable(doc, {
      startY: 110,
      head: [["Bucket", ...activeSeries.map((s) => s.name)]],
      body: chartData.map((p) => [
        p.fullLabel,
        ...activeSeries.map((s) => Number(p[s.key] ?? 0).toLocaleString()),
      ]),
      styles: { fontSize: 9, cellPadding: 4 },
      headStyles: { fillColor: [30, 30, 30], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 245, 238] },
      margin: { left: 40, right: 40 },
    });

    const filename = `metrics-timeseries-${tsForFilename()}.pdf`;
    doc.save(filename);
    auditExport({
      dataset: "timeseries",
      format: "csv", // audit enum limited; annotate via query field
      filename,
      range_from: new Date(from).toISOString(),
      range_to: new Date(to).toISOString(),
      query: "format=pdf",
      row_count: chartData.length,
    });
  };


  return (
    <section className="mt-10">
      <h2 className="mb-3 font-mono text-[10px] uppercase tracking-[0.35em] text-brass">
        Activity over time ({periodLabel})
      </h2>
      <div className="rounded-lg border border-hairline bg-surface p-4">
        <div className="mb-3 flex flex-wrap gap-3">
          {series.map((s) => (
            <label
              key={s.key}
              className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
            >
              <input
                type="checkbox"
                checked={visible[s.key] ?? true}
                onChange={() => toggle(s.key)}
                className="h-3.5 w-3.5 cursor-pointer accent-brass"
                aria-label={`Toggle ${s.name}`}
              />
              <span
                className="inline-block h-2 w-3 rounded-sm"
                style={{ background: CHART_COLORS[s.key] }}
                aria-hidden
              />
              {s.name}
            </label>
          ))}
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2 border-t border-hairline pt-3">
          <span className="mr-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            Export chart data
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={exportTimeseriesCsv}
            disabled={!data || chartData.length === 0 || activeSeries.length === 0}
          >
            CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={exportTimeseriesXlsx}
            disabled={!data || chartData.length === 0 || activeSeries.length === 0}
          >
            Excel
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={exportTimeseriesPdf}
            disabled={!data || chartData.length === 0 || activeSeries.length === 0}
          >
            PDF
          </Button>
          <span className="ml-2 text-[11px] text-muted-foreground">
            {activeSeries.length} metric{activeSeries.length === 1 ? "" : "s"} · {chartData.length} bucket{chartData.length === 1 ? "" : "s"}
          </span>
        </div>


        {isLoading && (
          <div className="p-6" aria-busy="true" aria-live="polite">
            <div className="mx-auto h-56 max-w-4xl animate-pulse rounded-lg bg-muted" />
            <p className="mt-4 text-center text-sm text-muted-foreground">Loading activity chart…</p>
          </div>
        )}
        {error && (
          <p className="p-6 text-center text-sm text-destructive">{friendlyMetricsErrorMessage(error)}</p>
        )}
        {data && chartData.length > 0 && (
          <div className="h-[320px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                <defs>
                  {series.map((s) => (
                    <linearGradient key={s.key} id={`ov-grad-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={CHART_COLORS[s.key]} stopOpacity={0.55} />
                      <stop offset="100%" stopColor={CHART_COLORS[s.key]} stopOpacity={0.02} />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.4} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  tickLine={false}
                  axisLine={{ stroke: "hsl(var(--border))" }}
                  minTickGap={16}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  tickLine={false}
                  axisLine={{ stroke: "hsl(var(--border))" }}
                  allowDecimals={false}
                />
                <Tooltip
                  cursor={{ stroke: "hsl(var(--border))", strokeWidth: 1 }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const point = payload[0]?.payload as
                      | (typeof chartData)[number]
                      | undefined;
                    if (!point) return null;
                    const bucketDate = new Date(point.bucket);
                    const bucketEnd = new Date(bucketDate.getTime() + bucketMs);
                    const rangeLabel = isDaily
                      ? bucketDate.toLocaleDateString(undefined, {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })
                      : `${bucketDate.toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })} → ${bucketEnd.toLocaleTimeString(undefined, {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}`;
                    return (
                      <div
                        className="rounded-lg border border-hairline bg-popover p-3 text-xs shadow-lg"
                        style={{ minWidth: 200 }}
                      >
                        <div className="mb-2 border-b border-hairline pb-1.5 font-semibold text-foreground">
                          {rangeLabel}
                        </div>
                        <div className="mb-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                          {isDaily ? "Daily bucket" : isHourly ? "Hourly bucket" : "6-hour bucket"}
                        </div>
                        <ul className="space-y-1">
                          {series
                            .filter((s) => visible[s.key])
                            .map((s) => {
                              const value = Number(point[s.key] ?? 0);
                              return (
                                <li
                                  key={s.key}
                                  className="flex items-center justify-between gap-4"
                                >
                                  <span className="flex items-center gap-2 text-muted-foreground">
                                    <span
                                      className="inline-block h-2 w-3 rounded-sm"
                                      style={{ background: CHART_COLORS[s.key] }}
                                      aria-hidden
                                    />
                                    {s.name}
                                  </span>
                                  <span className="font-mono font-semibold tabular-nums text-foreground">
                                    {value.toLocaleString()}
                                  </span>
                                </li>
                              );
                            })}
                        </ul>
                      </div>
                    );
                  }}
                />

                <Legend wrapperStyle={{ fontSize: 11 }} />
                {series.filter((s) => visible[s.key]).map((s) => (
                  <Area
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.name}
                    stroke={CHART_COLORS[s.key]}
                    strokeWidth={2}
                    fill={`url(#ov-grad-${s.key})`}
                    activeDot={{ r: 4 }}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
        {data && chartData.length === 0 && (
          <p className="p-6 text-center text-sm text-muted-foreground">
            No activity recorded in this range.
          </p>
        )}
        {data && (
          <p className="mt-2 text-center font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            Bucket: {isDaily ? "daily" : isHourly ? "hourly" : "6-hour"} · {chartData.length} points
          </p>
        )}
      </div>
    </section>
  );
}

