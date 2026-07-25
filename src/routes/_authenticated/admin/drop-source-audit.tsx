import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { checkIsAdmin } from "@/lib/admin.functions";
import { listDropSourceRunsAudit, type DropSourceAuditRow } from "@/lib/drop-source-audit.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ArrowLeft, Download, Loader2, RefreshCw } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/drop-source-audit")({
  beforeLoad: async () => {
    const access = await checkIsAdmin();
    if (!access.isAdmin && !access.isAuditor) throw redirect({ to: "/admin" });
    return { access };
  },
  head: () => ({
    meta: [
      { title: "Drop-source ingestion audit · Admin" },
      { name: "description", content: "Audit log of Dynadot / GoDaddy / Sav / CZDS ingestion runs." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: DropSourceAuditPage,
});

const SOURCES = [
  { value: "all", label: "All sources" },
  { value: "dynadot", label: "Dynadot" },
  { value: "godaddy_auctions", label: "GoDaddy Auctions" },
  { value: "sav", label: "Sav" },
  { value: "czds", label: "CZDS" },
] as const;

const STATUSES = [
  { value: "all", label: "All statuses" },
  { value: "ok", label: "OK" },
  { value: "partial", label: "Partial" },
  { value: "failed", label: "Failed" },
  { value: "running", label: "Running" },
] as const;

const PAGE_SIZE = 25;

function statusBadge(status: string) {
  const variant =
    status === "ok" ? "default"
    : status === "partial" ? "secondary"
    : status === "failed" ? "destructive"
    : "outline";
  return <Badge variant={variant as "default" | "secondary" | "destructive" | "outline"}>{status}</Badge>;
}

function fmtDuration(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

function toCsv(rows: DropSourceAuditRow[]): string {
  const header = [
    "id", "source", "correlation_id", "started_at", "finished_at",
    "duration_ms", "status", "fetched", "new_inserted", "duplicates_skipped",
    "error_count", "error_summary",
  ];
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(header.map((k) => esc((r as Record<string, unknown>)[k])).join(","));
  }
  return lines.join("\n");
}

function DropSourceAuditPage() {
  const [source, setSource] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  const [page, setPage] = useState(0);

  const query = useQuery({
    queryKey: ["admin", "drop-source-audit", source, status, page],
    queryFn: () =>
      listDropSourceRunsAudit({
        data: {
          source: source === "all" ? undefined : (source as "dynadot"),
          status: status === "all" ? undefined : (status as "ok"),
          limit: PAGE_SIZE,
          offset: page * PAGE_SIZE,
        },
      }),
    staleTime: 15_000,
  });

  const rows = query.data?.rows ?? [];
  const total = query.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const summary = useMemo(() => {
    const counts = { ok: 0, partial: 0, failed: 0, running: 0 } as Record<string, number>;
    for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
    return counts;
  }, [rows]);

  const downloadCsv = () => {
    const csv = toCsv(rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `drop-source-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="container mx-auto px-4 py-8 space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Button asChild size="sm" variant="ghost">
              <Link to="/admin"><ArrowLeft className="w-4 h-4 mr-1" /> Back to admin</Link>
            </Button>
          </div>
          <h1 className="text-2xl font-semibold">Drop-source ingestion audit</h1>
          <p className="text-sm text-muted-foreground">
            Every Dynadot / GoDaddy / Sav / CZDS ingestion run with start &amp; end time,
            outcome, and a sanitized error summary. Secrets in upstream error messages
            are redacted server-side before rendering.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => query.refetch()} disabled={query.isFetching}>
            {query.isFetching ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-1" />}
            Refresh
          </Button>
          <Button size="sm" variant="outline" onClick={downloadCsv} disabled={rows.length === 0}>
            <Download className="w-4 h-4 mr-1" /> Export CSV
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filters</CardTitle>
          <CardDescription>
            {total.toLocaleString()} matching run{total === 1 ? "" : "s"} · Showing page {page + 1} of {pageCount}
            {" · "}
            <span className="text-emerald-600 dark:text-emerald-400">ok {summary.ok ?? 0}</span> ·{" "}
            <span>partial {summary.partial ?? 0}</span> ·{" "}
            <span className="text-destructive">failed {summary.failed ?? 0}</span> ·{" "}
            <span>running {summary.running ?? 0}</span>
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Source</span>
            <Select value={source} onValueChange={(v) => { setSource(v); setPage(0); }}>
              <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SOURCES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Status</span>
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(0); }}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            {query.error instanceof Error ? query.error.message : "Failed to load audit rows."}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Started</TableHead>
                <TableHead>Finished</TableHead>
                <TableHead>Duration</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Fetched</TableHead>
                <TableHead className="text-right">New</TableHead>
                <TableHead className="text-right">Dupes</TableHead>
                <TableHead>Correlation</TableHead>
                <TableHead>Error summary</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.isLoading ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading audit rows…
                  </TableCell>
                </TableRow>
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">
                    No runs match these filters yet.
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{fmtTime(r.started_at)}</TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{fmtTime(r.finished_at)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{fmtDuration(r.duration_ms)}</TableCell>
                    <TableCell className="font-medium">{r.source}</TableCell>
                    <TableCell>{statusBadge(r.status)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.fetched ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.new_inserted ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.duplicates_skipped ?? "—"}</TableCell>
                    <TableCell className="font-mono text-[11px] text-muted-foreground">
                      {r.correlation_id ? r.correlation_id.slice(0, 8) : "—"}
                    </TableCell>
                    <TableCell className="max-w-[420px]">
                      {r.error_count === 0 ? (
                        <span className="text-muted-foreground text-xs">—</span>
                      ) : (
                        <div className="text-xs">
                          <Badge variant="destructive" className="mr-2">{r.error_count}</Badge>
                          <span className="break-words">{r.error_summary}</span>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">
          Error summaries are sanitized: bearer tokens, JWTs, Supabase keys, and long
          opaque strings are replaced with placeholders before leaving the server.
        </span>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
            Previous
          </Button>
          <span className="text-sm tabular-nums">{page + 1} / {pageCount}</span>
          <Button size="sm" variant="outline" disabled={page + 1 >= pageCount} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}
