import { createFileRoute, useRouter, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import {
  listAffiliatePostbackLogs,
  POSTBACK_SORT_COLUMNS,
  type PostbackLog,
} from "@/lib/affiliate-postback-logs.functions";
import {
  reconcileUnmatchedPostbacks,
  type ReconcileResult,
} from "@/lib/affiliate-reconcile.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { RefreshCw, Download, ArrowUp, ArrowDown, ChevronsUpDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Wand2, Link2 } from "lucide-react";
import { PageHelp } from "@/components/admin/HelpTip";

type SortColumn = (typeof POSTBACK_SORT_COLUMNS)[number];
type SortDir = "asc" | "desc";

const searchSchema = z.object({
  status: fallback(z.string(), "all").default("all"),
  registrar: fallback(z.string(), "").default(""),
  externalRef: fallback(z.string(), "").default(""),
  domain: fallback(z.string(), "").default(""),
  limit: fallback(z.number().int(), 100).default(100),
  page: fallback(z.number().int(), 1).default(1),
  sortColumn: fallback(z.string(), "created_at").default("created_at"),
  sortDir: fallback(z.string(), "desc").default("desc"),
});

export const Route = createFileRoute("/_authenticated/admin/affiliate-postbacks")({
  validateSearch: zodValidator(searchSchema),
  component: AffiliatePostbacksPage,
});

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "ok", label: "OK" },
  { value: "duplicate", label: "Duplicate" },
  { value: "unauthorized", label: "Unauthorized" },
  { value: "invalid_params", label: "Invalid params" },
  { value: "missing_identifier", label: "Missing identifier" },
  { value: "update_failed", label: "Update failed" },
  { value: "not_configured", label: "Not configured" },
];

function statusBadge(row: PostbackLog) {
  if (row.status === "ok" && row.matched_count === 0)
    return <Badge variant="outline" className="border-amber-500 text-amber-600">OK · no match</Badge>;
  if (row.status === "duplicate")
    return <Badge variant="outline" className="border-sky-500 text-sky-600">Duplicate</Badge>;
  if (row.status === "ok") return <Badge className="bg-emerald-600">OK</Badge>;
  if (row.status === "unauthorized") return <Badge variant="destructive">Unauthorized</Badge>;
  if (row.status === "invalid_params") return <Badge variant="destructive">Invalid</Badge>;
  if (row.status === "missing_identifier") return <Badge variant="outline">Missing ID</Badge>;
  return <Badge variant="destructive">{row.status}</Badge>;
}

const CSV_COLS: Array<{ key: keyof PostbackLog | "amount"; label: string }> = [
  { key: "created_at", label: "created_at" },
  { key: "status", label: "status" },
  { key: "http_status", label: "http_status" },
  { key: "method", label: "method" },
  { key: "registrar", label: "registrar" },
  { key: "sid", label: "sid" },
  { key: "external_ref", label: "external_ref" },
  { key: "amount_cents", label: "amount_cents" },
  { key: "currency", label: "currency" },
  { key: "matched_count", label: "matched_count" },
  { key: "idempotency_key", label: "idempotency_key" },
  { key: "ip_hash", label: "ip_hash" },
  { key: "user_agent", label: "user_agent" },
  { key: "url", label: "url" },
  { key: "raw_query", label: "raw_query" },
  { key: "parsed_params", label: "parsed_params" },
  { key: "raw_body", label: "raw_body" },
  { key: "error", label: "error" },
];

function csvEscape(v: unknown): string {
  if (v == null) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportPostbacksCsv(rows: PostbackLog[]) {
  if (rows.length === 0) return;
  const header = CSV_COLS.map((c) => c.label).join(",");
  const body = rows.map((r) =>
    CSV_COLS.map((c) => csvEscape((r as unknown as Record<string, unknown>)[c.key as string])).join(","),
  ).join("\n");
  const csv = `${header}\n${body}\n`;
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `affiliate-postbacks-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function AffiliatePostbacksPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: Route.fullPath });
  const search = Route.useSearch();
  const { status, registrar: registrarQ, externalRef: externalRefQ, domain: domainQ, limit, page } = search;
  const sortColumn = search.sortColumn as SortColumn;
  const sortDir = search.sortDir as SortDir;

  const list = useServerFn(listAffiliatePostbackLogs);

  // Local input state for debounced free-text filters (seeded from URL).
  const [registrar, setRegistrar] = useState<string>(registrarQ);
  const [externalRef, setExternalRef] = useState<string>(externalRefQ);
  const [domain, setDomain] = useState<string>(domainQ);

  // Keep inputs in sync when URL changes externally (back/forward, Clear filters).
  useEffect(() => { setRegistrar(registrarQ); }, [registrarQ]);
  useEffect(() => { setExternalRef(externalRefQ); }, [externalRefQ]);
  useEffect(() => { setDomain(domainQ); }, [domainQ]);

  const [selected, setSelected] = useState<PostbackLog | null>(null);
  const reconcile = useServerFn(reconcileUnmatchedPostbacks);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileRowId, setReconcileRowId] = useState<string | null>(null);
  const [reconcileResult, setReconcileResult] = useState<ReconcileResult | null>(null);

  function updateSearch(patch: Record<string, unknown>, resetPage = true) {
    void navigate({
      search: (prev: Record<string, unknown>) => ({ ...prev, ...patch, ...(resetPage ? { page: 1 } : {}) }),
      replace: true,
    });
  }

  async function runReconcile(logIds?: string[]) {
    const isBulk = !logIds;
    if (isBulk) setReconciling(true); else setReconcileRowId(logIds![0]);
    try {
      const result = await reconcile({ data: logIds ? { logIds } : {} });
      setReconcileResult(result);
      const parts = [
        `${result.matched} newly matched`,
        `${result.already} already converted`,
        `${result.missing} unmatched`,
      ];
      if (result.errored > 0) parts.push(`${result.errored} errored`);
      toast.success(`Reconciled ${result.scanned} postback${result.scanned === 1 ? "" : "s"}`, { description: parts.join(" · ") });
      void query.refetch();
    } catch (e) {
      toast.error("Reconcile failed", { description: (e as Error).message });
    } finally {
      setReconciling(false);
      setReconcileRowId(null);
    }
  }

  // Debounce free-text filters -> push into URL
  useEffect(() => {
    const t = setTimeout(() => {
      const r = registrar.trim();
      const x = externalRef.trim();
      const d = domain.trim();
      if (r !== registrarQ || x !== externalRefQ || d !== domainQ) {
        updateSearch({ registrar: r, externalRef: x, domain: d });
      }
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registrar, externalRef, domain]);

  const query = useQuery({
    queryKey: ["affiliate-postback-logs", status, registrarQ, externalRefQ, domainQ, limit, page, sortColumn, sortDir],
    queryFn: () => list({
      data: {
        status: status === "all" ? undefined : status,
        registrar: registrarQ || undefined,
        externalRef: externalRefQ || undefined,
        domain: domainQ || undefined,
        limit,
        page,
        sortColumn,
        sortDir,
      },
    }),
    placeholderData: keepPreviousData,
  });

  const rows: PostbackLog[] = query.data?.rows ?? [];
  const stats = query.data?.stats ?? null;
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const rangeStart = total === 0 ? 0 : (page - 1) * limit + 1;
  const rangeEnd = Math.min(page * limit, total);

  function toggleSort(col: SortColumn) {
    if (col === sortColumn) {
      updateSearch({ sortDir: sortDir === "asc" ? "desc" : "asc" });
    } else {
      const nextDir: SortDir = (col === "created_at" || col === "amount_cents" || col === "matched_count" || col === "http_status") ? "desc" : "asc";
      updateSearch({ sortColumn: col, sortDir: nextDir });
    }
  }

  function setPage(p: number | ((prev: number) => number)) {
    const next = typeof p === "function" ? p(page) : p;
    updateSearch({ page: next }, false);
  }

  async function copyShareUrl() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link copied", { description: "The current filters are encoded in the URL." });
    } catch {
      toast.error("Could not copy link");
    }
  }

  return (
    <div className="container max-w-6xl py-6 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-1"><h1 className="text-2xl font-semibold">Affiliate postback log</h1><PageHelp>Raw log of registrar postback callbacks (conversions). Use filters, badges, and reconcile actions to spot missing or duplicate sales.</PageHelp></div>
          <p className="text-sm text-muted-foreground">
            Every request to <code className="text-xs">/api/public/hooks/affiliate-postback</code>,
            validation result, and conversion mapping.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => runReconcile()}
            disabled={reconciling || query.isFetching}
            title="Attempt to re-map recent unmatched OK postbacks to drop-click conversions"
          >
            <Wand2 className={`h-4 w-4 mr-2 ${reconciling ? "animate-pulse" : ""}`} />
            {reconciling ? "Reconciling…" : "Reconcile unmatched"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => { void copyShareUrl(); }} title="Copy a shareable link that restores these filters, sort and page">
            <Link2 className="h-4 w-4 mr-2" />
            Copy link
          </Button>
          <Button variant="outline" size="sm" onClick={() => exportPostbacksCsv(rows)} disabled={rows.length === 0}>
            <Download className="h-4 w-4 mr-2" />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => { void query.refetch(); router.invalidate(); }} disabled={query.isFetching}>
            <RefreshCw className={`h-4 w-4 mr-2 ${query.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-8 gap-2">
          {[
            { label: "Total (7d)", value: stats.total, tone: "" },
            { label: "OK", value: stats.ok, tone: "text-emerald-600" },
            { label: "Duplicate", value: stats.duplicate, tone: "text-sky-600" },
            { label: "Unmatched", value: stats.unmatched, tone: "text-amber-600" },
            { label: "Unauthorized", value: stats.unauthorized, tone: "text-destructive" },
            { label: "Invalid", value: stats.invalid, tone: "text-destructive" },
            { label: "Missing ID", value: stats.missing, tone: "text-muted-foreground" },
            { label: "Failed", value: stats.failed, tone: "text-destructive" },
          ].map((s) => (
            <Card key={s.label}>
              <CardContent className="p-3">
                <div className="text-xs text-muted-foreground">{s.label}</div>
                <div className={`text-xl font-semibold ${s.tone}`}>{s.value}</div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-row items-center gap-3 flex-wrap">
            <CardTitle className="text-base flex-1">Recent requests</CardTitle>
            <Select value={status} onValueChange={(v) => updateSearch({ status: v })}>
              <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={String(limit)} onValueChange={(v) => updateSearch({ limit: Number(v) })}>
              <SelectTrigger className="w-[120px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[25, 50, 100, 200, 500].map((n) => (
                  <SelectItem key={n} value={String(n)}>{n} / page</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-row items-center gap-2 flex-wrap">
            <input
              value={registrar}
              onChange={(e) => setRegistrar(e.target.value)}
              placeholder="Registrar contains…"
              className="h-9 rounded-md border bg-background px-3 text-sm w-[200px]"
            />
            <input
              value={externalRef}
              onChange={(e) => setExternalRef(e.target.value)}
              placeholder="external_ref contains…"
              className="h-9 rounded-md border bg-background px-3 text-sm w-[220px]"
            />
            <input
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="Matched domain (e.g. acme.com)"
              className="h-9 rounded-md border bg-background px-3 text-sm w-[240px]"
            />
            {(registrar || externalRef || domain || status !== "all") && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { setRegistrar(""); setExternalRef(""); setDomain(""); updateSearch({ status: "all", registrar: "", externalRef: "", domain: "" }); }}
              >
                Clear filters
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr className="text-left">
                  <SortableTh label="Time" col="created_at" sortColumn={sortColumn} sortDir={sortDir} onSort={toggleSort} />
                  <SortableTh label="Status" col="status" sortColumn={sortColumn} sortDir={sortDir} onSort={toggleSort} />
                  <SortableTh label="HTTP" col="http_status" sortColumn={sortColumn} sortDir={sortDir} onSort={toggleSort} />
                  <SortableTh label="Registrar" col="registrar" sortColumn={sortColumn} sortDir={sortDir} onSort={toggleSort} />
                  <th className="p-2 font-medium">sid / ref</th>
                  <SortableTh label="Amount" col="amount_cents" sortColumn={sortColumn} sortDir={sortDir} onSort={toggleSort} />
                  <SortableTh label="Matched" col="matched_count" sortColumn={sortColumn} sortDir={sortDir} onSort={toggleSort} align="right" />
                  <th className="p-2 font-medium">Error</th>
                  <th className="p-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {query.isLoading && (
                  <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">Loading…</td></tr>
                )}
                {query.error && (
                  <tr><td colSpan={9} className="p-6 text-center text-destructive">{(query.error as Error).message}</td></tr>
                )}
                {!query.isLoading && rows.length === 0 && (
                  <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">No postbacks recorded.</td></tr>
                )}
                {rows.map((r) => {
                  const isUnmatched = r.status === "ok" && r.matched_count === 0;
                  const rowBusy = reconcileRowId === r.id;
                  return (
                    <tr key={r.id} className="border-t hover:bg-muted/30 cursor-pointer" onClick={() => setSelected(r)}>
                      <td className="p-2 whitespace-nowrap text-xs text-muted-foreground">
                        {new Date(r.created_at).toLocaleString()}
                      </td>
                      <td className="p-2">{statusBadge(r)}</td>
                      <td className="p-2 font-mono text-xs">{r.http_status}</td>
                      <td className="p-2 text-xs">{r.registrar ?? "—"}</td>
                      <td className="p-2 font-mono text-xs">
                        {r.sid ? r.sid.slice(0, 8) : (r.external_ref ?? "—")}
                      </td>
                      <td className="p-2 text-xs">
                        {r.amount_cents != null
                          ? `${(r.amount_cents / 100).toFixed(2)} ${r.currency ?? ""}`
                          : "—"}
                      </td>
                      <td className="p-2 text-right font-mono">{r.matched_count}</td>
                      <td className="p-2 text-xs text-destructive max-w-[240px] truncate">
                        {r.error ?? ""}
                      </td>
                      <td className="p-2 text-right">
                        {isUnmatched && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7"
                            disabled={rowBusy || reconciling}
                            onClick={(e) => { e.stopPropagation(); void runReconcile([r.id]); }}
                            title="Try to re-map this postback to a drop click"
                          >
                            <Wand2 className={`h-3.5 w-3.5 mr-1 ${rowBusy ? "animate-pulse" : ""}`} />
                            {rowBusy ? "…" : "Reconcile"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 border-t p-3 text-xs text-muted-foreground">
            <div>
              {total > 0
                ? <>Showing <span className="font-medium text-foreground">{rangeStart}</span>–<span className="font-medium text-foreground">{rangeEnd}</span> of <span className="font-medium text-foreground">{total.toLocaleString()}</span></>
                : "No rows"}
              {query.isFetching && <span className="ml-2 opacity-70">Updating…</span>}
            </div>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setPage(1)} disabled={page <= 1 || query.isFetching}>
                <ChevronsLeft className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1 || query.isFetching}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="px-2">Page <span className="font-medium text-foreground">{page}</span> of {totalPages}</span>
              <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages || query.isFetching}>
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setPage(totalPages)} disabled={page >= totalPages || query.isFetching}>
                <ChevronsRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Postback details</DialogTitle>
          </DialogHeader>
          {selected && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Time" value={new Date(selected.created_at).toLocaleString()} />
                <Field label="Status" value={selected.status} />
                <Field label="HTTP" value={String(selected.http_status)} />
                <Field label="Method" value={selected.method} />
                <Field label="Registrar" value={selected.registrar ?? "—"} />
                <Field label="Matched clicks" value={String(selected.matched_count)} />
                <Field label="sid" value={selected.sid ?? "—"} mono />
                <Field label="external_ref" value={selected.external_ref ?? "—"} mono />
                <Field
                  label="Amount"
                  value={selected.amount_cents != null
                    ? `${(selected.amount_cents / 100).toFixed(2)} ${selected.currency ?? ""}`
                    : "—"}
                />
                <Field label="IP hash" value={selected.ip_hash ?? "—"} mono />
              </div>
              {selected.error && (
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Error</div>
                  <pre className="p-2 rounded bg-destructive/10 text-destructive text-xs whitespace-pre-wrap">{selected.error}</pre>
                </div>
              )}
              <Block label="URL" value={selected.url} />
              <Block label="Query params (raw)" value={JSON.stringify(selected.raw_query, null, 2)} />
              <Block label="Parsed params" value={JSON.stringify(selected.parsed_params, null, 2)} />
              {selected.raw_body && <Block label="Body" value={selected.raw_body} />}
              <Block label="User agent" value={selected.user_agent ?? "—"} />
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!reconcileResult} onOpenChange={(o) => !o && setReconcileResult(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Reconciliation result</DialogTitle>
            <DialogDescription>
              Attempted to re-map unmatched postbacks to drop clicks by <code>sid</code>,
              then <code>registrar + external_ref</code>, then <code>external_ref</code>.
            </DialogDescription>
          </DialogHeader>
          {reconcileResult && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-5 gap-2">
                {[
                  { label: "Scanned", value: reconcileResult.scanned, tone: "" },
                  { label: "Matched", value: reconcileResult.matched, tone: "text-emerald-600" },
                  { label: "Already", value: reconcileResult.already, tone: "text-sky-600" },
                  { label: "Missing", value: reconcileResult.missing, tone: "text-amber-600" },
                  { label: "Errored", value: reconcileResult.errored, tone: "text-destructive" },
                ].map((s) => (
                  <Card key={s.label}>
                    <CardContent className="p-3">
                      <div className="text-xs text-muted-foreground">{s.label}</div>
                      <div className={`text-lg font-semibold ${s.tone}`}>{s.value}</div>
                    </CardContent>
                  </Card>
                ))}
              </div>
              <div className="rounded border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr className="text-left">
                      <th className="p-2 font-medium">Log</th>
                      <th className="p-2 font-medium">Outcome</th>
                      <th className="p-2 font-medium">Matched by</th>
                      <th className="p-2 font-medium">Click / message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reconcileResult.outcomes.map((o) => (
                      <tr key={o.log_id} className="border-t">
                        <td className="p-2 font-mono">{o.log_id.slice(0, 8)}</td>
                        <td className="p-2">
                          {o.outcome === "matched" && <Badge className="bg-emerald-600">Matched</Badge>}
                          {o.outcome === "already_converted" && <Badge variant="outline" className="border-sky-500 text-sky-600">Already</Badge>}
                          {o.outcome === "no_click_found" && <Badge variant="outline" className="border-amber-500 text-amber-600">No click</Badge>}
                          {o.outcome === "not_unmatched" && <Badge variant="outline">Skipped</Badge>}
                          {o.outcome === "error" && <Badge variant="destructive">Error</Badge>}
                        </td>
                        <td className="p-2 text-muted-foreground">{o.matched_by ?? "—"}</td>
                        <td className="p-2 font-mono break-all">
                          {o.matched_click_id ? o.matched_click_id.slice(0, 12) : ""}
                          {o.message ? <span className="ml-1 text-muted-foreground">{o.message}</span> : null}
                        </td>
                      </tr>
                    ))}
                    {reconcileResult.outcomes.length === 0 && (
                      <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">No candidate postbacks in the window.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={mono ? "font-mono text-xs break-all" : "text-sm"}>{value}</div>
    </div>
  );
}

function Block({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground mb-1">{label}</div>
      <pre className="p-2 rounded bg-muted text-xs whitespace-pre-wrap break-all">{value}</pre>
    </div>
  );
}

function SortableTh({
  label, col, sortColumn, sortDir, onSort, align = "left",
}: {
  label: string;
  col: SortColumn;
  sortColumn: SortColumn;
  sortDir: SortDir;
  onSort: (c: SortColumn) => void;
  align?: "left" | "right";
}) {
  const active = sortColumn === col;
  const Icon = !active ? ChevronsUpDown : sortDir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th className={`p-2 font-medium ${align === "right" ? "text-right" : ""}`}>
      <button
        type="button"
        onClick={() => onSort(col)}
        className={`inline-flex items-center gap-1 hover:text-foreground ${active ? "text-foreground" : "text-muted-foreground"}`}
      >
        {label}
        <Icon className="h-3 w-3" />
      </button>
    </th>
  );
}
