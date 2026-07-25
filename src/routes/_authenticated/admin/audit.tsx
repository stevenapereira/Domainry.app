import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { RefreshCw, ChevronDown, ChevronRight, Download, Undo2, GitCompare, Bookmark, Trash2 } from "lucide-react";

import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { listAuditLogs, type AuditLogRow } from "@/lib/audit.functions";
import { revertAuditAction, REVERTIBLE_ACTIONS } from "@/lib/undo.functions";
import {
  listAuditPresets,
  saveAuditPreset,
  deleteAuditPreset,
  type AuditPresetRow,
} from "@/lib/audit-presets.functions";


import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FaqChangesDiff } from "@/components/admin/FaqChangesDiff";
import { PageHelp } from "@/components/admin/HelpTip";

type AuditFilters = {
  category?: "" | "payment" | "security" | "admin" | "content";
  blockedOnly?: boolean;
  fActor?: string;
  fPath?: string;
  fMethod?: string;
  fSite?: string;
  fOrigin?: string;
  fReferer?: string;
  fCid?: string;
  sort?: "created_desc" | "created_asc";
  limit: number;
  offset: number;
};

const buildAuditData = (f: AuditFilters) => ({
  category: f.category || undefined,
  blockedOnly: f.blockedOnly || undefined,
  actor: f.fActor?.trim() || undefined,
  path: f.fPath?.trim() || undefined,
  method: f.fMethod?.trim() || undefined,
  secFetchSite: f.fSite?.trim() || undefined,
  origin: f.fOrigin?.trim() || undefined,
  referer: f.fReferer?.trim() || undefined,
  correlationId: f.fCid?.trim() || undefined,
  sort: f.sort ?? "created_desc",
  limit: f.limit,
  offset: f.offset,
});

const auditQuery = (f: AuditFilters) =>
  queryOptions({
    queryKey: ["audit-logs", buildAuditData(f)],
    queryFn: () => listAuditLogs({ data: buildAuditData(f) }),
  });

const DEFAULT_FILTERS: AuditFilters = { category: "", limit: 50, offset: 0, sort: "created_desc" };


export const Route = createFileRoute("/_authenticated/admin/audit")({
  head: () => ({ meta: [{ title: "Audit log — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(auditQuery(DEFAULT_FILTERS)),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: AuditPage,
});


function categoryVariant(c: string): "default" | "secondary" | "destructive" | "outline" {
  if (c === "security") return "destructive";
  if (c === "payment") return "default";
  if (c === "admin") return "outline";
  return "secondary";
}

function AuditPage() {
  const qc = useQueryClient();
  const revertGeneric = useServerFn(revertAuditAction);
  const [refreshing, setRefreshing] = useState(false);
  const [reverting, setReverting] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"" | "payment" | "security" | "admin" | "content">("");
  const [diffRow, setDiffRow] = useState<AuditLogRow | null>(null);

  // Server-side filters (applied via query key).
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [fActor, setFActor] = useState("");
  const [fPath, setFPath] = useState("");
  const [fMethod, setFMethod] = useState("");
  const [fSite, setFSite] = useState("");
  const [fOrigin, setFOrigin] = useState("");
  const [fReferer, setFReferer] = useState("");
  const [fCid, setFCid] = useState("");
  const [sort, setSort] = useState<"created_desc" | "created_asc">("created_desc");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);

  // Saved filter presets (synced across devices via database).
  type AuditPresetShape = {
    filter: "" | "payment" | "security" | "admin" | "content";
    blockedOnly: boolean;
    fActor: string;
    fPath: string;
    fMethod: string;
    fSite: string;
    fOrigin: string;
    fReferer: string;
    fCid: string;
    sort: "created_desc" | "created_asc";
    pageSize: number;
  };
  const listPresetsFn = useServerFn(listAuditPresets);
  const savePresetFn = useServerFn(saveAuditPreset);
  const deletePresetFn = useServerFn(deleteAuditPreset);
  const [presets, setPresets] = useState<AuditPresetRow[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");

  const refreshPresets = async () => {
    setPresetsLoading(true);
    try {
      const rows = await listPresetsFn();
      setPresets(rows);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to load presets");
    } finally {
      setPresetsLoading(false);
    }
  };
  useEffect(() => { void refreshPresets(); }, []);

  const parsePresetFilters = (raw: string): Partial<AuditPresetShape> => {
    try { return JSON.parse(raw) as Partial<AuditPresetShape>; } catch { return {}; }
  };

  const saveCurrentAsPreset = async () => {
    const name = window.prompt("Preset name (e.g. 'Blocked CSRF today', 'Actor: jane@…')");
    if (!name || !name.trim()) return;
    const payload: AuditPresetShape = {
      filter, blockedOnly, fActor, fPath, fMethod, fSite, fOrigin, fReferer, fCid, sort, pageSize,
    };
    try {
      const saved = await savePresetFn({ data: { name: name.trim(), filters: payload as unknown as Record<string, unknown> } });
      setPresets((prev) => [saved, ...prev.filter((p) => p.id !== saved.id && p.name !== saved.name)]);
      setSelectedPresetId(saved.id);
      toast.success(`Saved preset "${saved.name}"`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    }
  };
  const applyPreset = (id: string) => {
    setSelectedPresetId(id);
    if (!id) return;
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    const f = parsePresetFilters(p.filters);
    if (f.filter !== undefined) setFilter(f.filter);
    if (f.blockedOnly !== undefined) setBlockedOnly(f.blockedOnly);
    setFActor(f.fActor ?? "");
    setFPath(f.fPath ?? "");
    setFMethod(f.fMethod ?? "");
    setFSite(f.fSite ?? "");
    setFOrigin(f.fOrigin ?? "");
    setFReferer(f.fReferer ?? "");
    setFCid(f.fCid ?? "");
    if (f.sort) setSort(f.sort);
    if (f.pageSize) setPageSize(f.pageSize);
    setPage(0);
  };
  const deleteSelectedPreset = async () => {
    if (!selectedPresetId) return;
    const p = presets.find((x) => x.id === selectedPresetId);
    if (!p) return;
    if (!window.confirm(`Delete preset "${p.name}"?`)) return;
    try {
      await deletePresetFn({ data: { id: p.id } });
      setPresets((prev) => prev.filter((x) => x.id !== p.id));
      setSelectedPresetId("");
      toast.success("Preset deleted");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  };


  const filters: AuditFilters = {
    category: filter,
    blockedOnly,
    fActor,
    fPath,
    fMethod,
    fSite,
    fOrigin,
    fReferer,
    fCid,
    sort,
    limit: pageSize,
    offset: page * pageSize,
  };


  const { data: result } = useSuspenseQuery(auditQuery(filters));
  const rows: AuditLogRow[] = result.rows;
  const total = result.total;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));


  const onRevert = async (id: string) => {
    setReverting(id);
    try {
      const res = await revertGeneric({ data: { auditLogId: id } });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["audit-logs"] }),
        qc.invalidateQueries({ queryKey: ["admin-faqs"] }),
        qc.invalidateQueries({ queryKey: ["public-faqs"] }),
        qc.invalidateQueries({ queryKey: ["admin-drops"] }),
        qc.invalidateQueries({ queryKey: ["drops"] }),
        qc.invalidateQueries({ queryKey: ["category-defs"] }),
        qc.invalidateQueries({ queryKey: ["all-category-defs"] }),
      ]);
      toast.success(res?.summary ?? "Change reverted.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Revert failed");
    } finally {
      setReverting(null);
    }
  };

  const clearBlockedFilters = () => {
    setFActor(""); setFPath(""); setFMethod(""); setFSite(""); setFOrigin(""); setFReferer(""); setFCid("");
    setBlockedOnly(false);
    setPage(0);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await qc.invalidateQueries({ queryKey: ["audit-logs"] });
    } finally {
      setRefreshing(false);
    }
  };


  const download = (filename: string, mime: string, content: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
  const suffix = filter ? `-${filter}` : "";

  const exportJson = () => {
    const payload = rows.map((r) => ({
      ...r,
      details: r.details ? JSON.parse(r.details) : null,
    }));
    download(`audit-logs${suffix}-${stamp()}.json`, "application/json", JSON.stringify(payload, null, 2));
  };

  const csvEscape = (v: unknown) => {
    if (v == null) return "";
    const s = typeof v === "string" ? v : JSON.stringify(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const exportCsv = () => {
    const cols: (keyof AuditLogRow)[] = [
      "created_at",
      "category",
      "action",
      "actor_id",
      "actor_email",
      "target_type",
      "target_id",
      "ip",
      "user_agent",
      "details",
    ];
    const header = cols.join(",");
    const lines = rows.map((r) => cols.map((c) => csvEscape(r[c])).join(","));
    download(`audit-logs${suffix}-${stamp()}.csv`, "text/csv;charset=utf-8", [header, ...lines].join("\n"));
  };

  const [exportingFiltered, setExportingFiltered] = useState(false);
  const exportFilteredCsv = async () => {
    setExportingFiltered(true);
    try {
      const MAX_ROWS = 10_000;
      const PAGE = 500;
      const all: AuditLogRow[] = [];
      for (let off = 0; off < MAX_ROWS; off += PAGE) {
        const base = buildAuditData({ ...filters, limit: PAGE, offset: off });
        const res = await listAuditLogs({ data: base });
        all.push(...res.rows);
        if (res.rows.length < PAGE || all.length >= res.total) break;
      }
      const cols = [
        "created_at", "category", "action",
        "actor_id", "actor_email",
        "target_type", "target_id",
        "ip", "user_agent",
        "correlation_id", "method", "path",
        "sec_fetch_site", "origin", "referer", "host",
        "reason", "details",
      ] as const;
      const header = cols.join(",");
      const lines = all.map((r) => {
        let d: Record<string, unknown> = {};
        try { d = r.details ? JSON.parse(r.details) : {}; } catch { d = {}; }
        const row: Record<string, unknown> = {
          created_at: r.created_at,
          category: r.category,
          action: r.action,
          actor_id: r.actor_id,
          actor_email: r.actor_email,
          target_type: r.target_type,
          target_id: r.target_id,
          ip: r.ip,
          user_agent: r.user_agent,
          correlation_id: d.correlation_id ?? "",
          method: d.method ?? "",
          path: d.path ?? "",
          sec_fetch_site: d.sec_fetch_site ?? "",
          origin: d.origin ?? "",
          referer: d.referer ?? "",
          host: d.host ?? "",
          reason: d.reason ?? "",
          details: r.details,
        };
        return cols.map((c) => csvEscape(row[c])).join(",");
      });
      const blockedTag = filters.blockedOnly ? "-blocked" : "";
      download(
        `audit-logs${suffix}${blockedTag}-filtered-${stamp()}.csv`,
        "text/csv;charset=utf-8",
        [header, ...lines].join("\n"),
      );
      toast.success(`Exported ${all.length} row${all.length === 1 ? "" : "s"}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExportingFiltered(false);
    }
  };


  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-5xl py-10">
        <div className="mb-6 space-y-3">
          <div className="flex items-center gap-1">
            <h1 className="text-3xl font-semibold tracking-tight">Audit log</h1>
            <PageHelp>Immutable admin audit log — every state-changing action across the site with actor, target, category, correlation ID, and CSV export.</PageHelp>
          </div>
          <p className="text-muted-foreground text-sm whitespace-nowrap overflow-x-auto">
            Every admin view, payment, security, and content change — with actor, IP, and timestamp. Exportable for investigations.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant={filter === "" ? "default" : "outline"}
              size="sm"
              onClick={() => { setFilter(""); setPage(0); }}
            >
              All
            </Button>
            <Button
              variant={filter === "payment" ? "default" : "outline"}
              size="sm"
              onClick={() => { setFilter("payment"); setPage(0); }}
            >
              Payment
            </Button>
            <Button
              variant={filter === "security" ? "default" : "outline"}
              size="sm"
              onClick={() => { setFilter("security"); setPage(0); }}
            >
              Security
            </Button>
            <Button
              variant={filter === "admin" ? "default" : "outline"}
              size="sm"
              onClick={() => { setFilter("admin"); setPage(0); }}
            >
              Admin
            </Button>
            <Button
              variant={filter === "content" ? "default" : "outline"}
              size="sm"
              onClick={() => { setFilter("content"); setPage(0); }}
            >
              Content
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={exportCsv}
              disabled={rows.length === 0}
            >
              <Download className="h-4 w-4 mr-2" />
              CSV (page)
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={exportFilteredCsv}
              disabled={exportingFiltered || total === 0}
              title="Downloads all rows matching the current filters (up to 10,000)"
            >
              <Download className={`h-4 w-4 mr-2 ${exportingFiltered ? "animate-pulse" : ""}`} />
              {exportingFiltered ? "Exporting…" : `Export CSV (filtered${total ? ` · ${total}` : ""})`}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={exportJson}
              disabled={rows.length === 0}
            >
              <Download className="h-4 w-4 mr-2" />
              JSON
            </Button>
            <select
              value={sort}
              onChange={(e) => { setSort(e.target.value as "created_desc" | "created_asc"); setPage(0); }}
              className="h-9 rounded-md border bg-background px-3 text-sm"
              aria-label="Sort order"
            >
              <option value="created_desc">Newest first</option>
              <option value="created_asc">Oldest first</option>
            </select>
            <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </div>


        <div className="mb-6 rounded-lg border p-4 bg-muted/30">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={blockedOnly}
                  onChange={(e) => { setBlockedOnly(e.target.checked); setPage(0); }}
                  className="h-4 w-4"
                />
                Blocked entries only
              </label>
              <span className="text-xs text-muted-foreground">
                (admin.blocked_csrf / admin.blocked_forbidden)
              </span>
            </div>
            <Button variant="ghost" size="sm" onClick={clearBlockedFilters}>
              Clear filters
            </Button>
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Bookmark className="h-4 w-4 text-muted-foreground" />
            <span className="text-xs font-medium text-muted-foreground">Presets:</span>
            <select
              value={selectedPresetId}
              onChange={(e) => applyPreset(e.target.value)}
              className="h-8 rounded-md border bg-background px-2 text-xs min-w-[180px]"
            >
              <option value="">— Select a saved preset —</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <Button variant="outline" size="sm" onClick={saveCurrentAsPreset}>
              Save current
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={deleteSelectedPreset}
              disabled={!selectedPresetId}
              className="text-destructive hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5 mr-1" />
              Delete
            </Button>
            {presetsLoading && (
              <span className="text-xs text-muted-foreground">Loading presets…</span>
            )}
            {!presetsLoading && presets.length === 0 && (
              <span className="text-xs text-muted-foreground">
                No presets yet — set filters, then click "Save current". Presets sync across your devices.
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <input
              value={fActor}
              onChange={(e) => { setFActor(e.target.value); setPage(0); }}
              placeholder="Actor (id or email)"
              className="h-9 rounded-md border bg-background px-3 text-sm"
            />
            <input
              value={fPath}
              onChange={(e) => { setFPath(e.target.value); setPage(0); }}
              placeholder="Path (e.g. /_serverFn/…)"
              className="h-9 rounded-md border bg-background px-3 text-sm"
            />
            <select
              value={fMethod}
              onChange={(e) => { setFMethod(e.target.value); setPage(0); }}
              className="h-9 rounded-md border bg-background px-3 text-sm"
            >
              <option value="">Any method</option>
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="PUT">PUT</option>
              <option value="PATCH">PATCH</option>
              <option value="DELETE">DELETE</option>
            </select>
            <select
              value={fSite}
              onChange={(e) => { setFSite(e.target.value); setPage(0); }}
              className="h-9 rounded-md border bg-background px-3 text-sm"
            >
              <option value="">Any sec-fetch-site</option>
              <option value="same-origin">same-origin</option>
              <option value="same-site">same-site</option>
              <option value="cross-site">cross-site</option>
              <option value="none">none</option>
            </select>
            <input
              value={fOrigin}
              onChange={(e) => { setFOrigin(e.target.value); setPage(0); }}
              placeholder="Origin contains…"
              className="h-9 rounded-md border bg-background px-3 text-sm"
            />
            <input
              value={fReferer}
              onChange={(e) => { setFReferer(e.target.value); setPage(0); }}
              placeholder="Referer contains…"
              className="h-9 rounded-md border bg-background px-3 text-sm"
            />
            <input
              value={fCid}
              onChange={(e) => { setFCid(e.target.value); setPage(0); }}
              placeholder="Correlation ID"
              className="h-9 rounded-md border bg-background px-3 text-sm sm:col-span-2 lg:col-span-2 font-mono"
            />
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 flex-wrap">
            <div className="text-xs text-muted-foreground">
              {total === 0
                ? "0 matching entries"
                : `Showing ${page * pageSize + 1}–${Math.min((page + 1) * pageSize, total)} of ${total}`}
            </div>
            <div className="flex items-center gap-2">
              <select
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }}
                className="h-8 rounded-md border bg-background px-2 text-xs"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
                <option value={200}>200 / page</option>
              </select>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
              >
                Prev
              </Button>
              <span className="text-xs text-muted-foreground tabular-nums">
                Page {page + 1} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => (p + 1 < totalPages ? p + 1 : p))}
                disabled={page + 1 >= totalPages}
              >
                Next
              </Button>
            </div>
          </div>
        </div>



        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">No audit entries yet.</p>
        ) : (
          <div className="rounded-lg border divide-y">
            {rows.map((r) => {
              const isOpen = openId === r.id;
              const parsedDetails = r.details ? (JSON.parse(r.details) as { changed?: Record<string, unknown> }) : null;
              const isFaq = r.target_type === "faq" && r.action.startsWith("faq.");
              const canRevert = REVERTIBLE_ACTIONS.has(r.action);

              return (
                <div key={r.id} className="p-4">
                  <div className="flex items-start gap-3">
                    <button
                      className="flex-1 flex items-start gap-3 text-left min-w-0"
                      onClick={() => setOpenId(isOpen ? null : r.id)}
                    >
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4 mt-1 shrink-0" />
                      ) : (
                        <ChevronRight className="h-4 w-4 mt-1 shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant={categoryVariant(r.category)}>{r.category}</Badge>
                          <span className="font-mono text-sm">{r.action}</span>
                          {r.target_type && (
                            <span className="text-xs text-muted-foreground">
                              {r.target_type}
                              {r.target_id ? `:${r.target_id.slice(0, 8)}` : ""}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {new Date(r.created_at).toLocaleString()}
                          {r.actor_id && ` · actor ${r.actor_id.slice(0, 8)}`}
                          {r.actor_email && ` · ${r.actor_email}`}
                        </div>
                      </div>
                    </button>
                    {isFaq && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setDiffRow(r)}
                      >
                        <GitCompare className="h-4 w-4 mr-2" />
                        View changes
                      </Button>
                    )}
                    {canRevert && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={reverting === r.id}
                          >
                            <Undo2 className="h-4 w-4 mr-2" />
                            {reverting === r.id ? "Reverting…" : "Revert"}
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Undo this change?</AlertDialogTitle>
                            <AlertDialogDescription>
                              This restores the affected row(s) to their prior state using the snapshot
                              captured in this audit entry. A new audit entry ({r.action}.revert) will be written.
                            </AlertDialogDescription>

                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => onRevert(r.id)}>
                              Revert
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                  {isOpen && parsedDetails && (
                    <pre className="mt-3 ml-7 text-xs bg-muted rounded p-3 overflow-x-auto">
                      {JSON.stringify(parsedDetails, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
      <Dialog open={!!diffRow} onOpenChange={(o) => !o && setDiffRow(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GitCompare className="h-4 w-4" />
              FAQ changes
              {diffRow && (
                <span className="font-mono text-xs text-muted-foreground">
                  {diffRow.action}
                </span>
              )}
            </DialogTitle>
            <DialogDescription>
              {diffRow
                ? `${new Date(diffRow.created_at).toLocaleString()}${
                    diffRow.actor_email ? ` · ${diffRow.actor_email}` : ""
                  }${
                    diffRow.target_id ? ` · faq:${diffRow.target_id.slice(0, 8)}` : ""
                  }`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {diffRow && (
            <FaqChangesDiff
              action={diffRow.action}
              details={diffRow.details ? JSON.parse(diffRow.details) : null}
            />
          )}
        </DialogContent>
      </Dialog>
      <SiteFooter />
    </div>
  );
}
