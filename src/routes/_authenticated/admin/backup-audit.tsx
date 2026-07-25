import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { Fragment, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { checkIsAdmin } from "@/lib/admin.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Database,
  Loader2,
  Download,
  RefreshCw,
  Search,
  ChevronDown,
  ChevronRight,
  ArrowLeft,
} from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/backup-audit")({
  beforeLoad: async () => {
    const access = await checkIsAdmin();
    if (!access.isAdmin && !access.isAuditor) throw redirect({ to: "/admin" });
    return { access };
  },
  head: () => ({ meta: [{ title: "Backup audit · Admin" }] }),
  component: BackupAuditPage,
});

const ACTIONS = [
  { value: "all", label: "All backup actions" },
  { value: "admin.backup.created", label: "Backup created" },
  { value: "admin.backup.restored", label: "Restore (live)" },
  { value: "admin.backup.restore_dryrun", label: "Restore (dry-run)" },
  { value: "admin.backup.restore_failed", label: "Restore failed" },
] as const;

const STATUS = [
  { value: "all", label: "All statuses" },
  { value: "success", label: "Success" },
  { value: "failed", label: "Failed" },
] as const;

type Row = {
  id: string;
  action: string;
  actor_id: string | null;
  actor_email: string | null;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown>;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
};

const PAGE_SIZE = 50;

function actionLabel(a: string): { label: string; tone: "ok" | "info" | "warn" | "err" } {
  if (a === "admin.backup.created") return { label: "Backup created", tone: "ok" };
  if (a === "admin.backup.restored") return { label: "Restore (live)", tone: "info" };
  if (a === "admin.backup.restore_dryrun") return { label: "Restore (dry-run)", tone: "warn" };
  if (a === "admin.backup.restore_failed") return { label: "Restore failed", tone: "err" };
  return { label: a, tone: "info" };
}

function isFailed(row: Row): boolean {
  if (row.action === "admin.backup.restore_failed") return true;
  const d = row.details ?? {};
  const failedTables = Array.isArray((d as { failed_tables?: unknown }).failed_tables)
    ? ((d as { failed_tables: unknown[] }).failed_tables.length)
    : 0;
  const failedBuckets = Array.isArray((d as { failed_buckets?: unknown }).failed_buckets)
    ? ((d as { failed_buckets: unknown[] }).failed_buckets.length)
    : 0;
  return failedTables > 0 || failedBuckets > 0;
}

function toCsv(rows: Row[]): string {
  const headers = [
    "created_at", "action", "actor_email", "actor_id",
    "filename", "status", "total_rows", "total_objects",
    "failed_tables", "failed_buckets", "ip", "user_agent",
  ];
  const escape = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(",")];
  for (const r of rows) {
    const d = r.details ?? {};
    lines.push([
      r.created_at,
      r.action,
      r.actor_email ?? "",
      r.actor_id ?? "",
      (d as { filename?: string }).filename ?? r.target_id ?? "",
      isFailed(r) ? "failed" : "success",
      (d as { total_rows?: number }).total_rows ?? "",
      (d as { total_objects?: number }).total_objects ?? "",
      Array.isArray((d as { failed_tables?: unknown[] }).failed_tables)
        ? (d as { failed_tables: unknown[] }).failed_tables.join("|")
        : "",
      Array.isArray((d as { failed_buckets?: unknown[] }).failed_buckets)
        ? (d as { failed_buckets: unknown[] }).failed_buckets.join("|")
        : "",
      r.ip ?? "",
      r.user_agent ?? "",
    ].map(escape).join(","));
  }
  return lines.join("\n");
}

function BackupAuditPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState<number>(0);

  // Filters
  const [action, setAction] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  const [actor, setActor] = useState("");
  const [filename, setFilename] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  async function load() {
    setLoading(true);
    setError(null);
    try {
      let q = supabase
        .from("audit_logs")
        .select("*", { count: "exact" })
        .eq("category", "admin")
        .like("action", "admin.backup.%")
        .order("created_at", { ascending: false })
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

      if (action !== "all") q = q.eq("action", action);
      if (actor.trim()) q = q.ilike("actor_email", `%${actor.trim()}%`);
      if (from) q = q.gte("created_at", new Date(from).toISOString());
      if (to) q = q.lte("created_at", new Date(to).toISOString());

      const { data, error, count } = await q;
      if (error) throw error;
      let list = (data ?? []) as Row[];

      // Client-side filters (filename in details/target_id, and status which is derived)
      if (filename.trim()) {
        const f = filename.trim().toLowerCase();
        list = list.filter((r) => {
          const fname =
            (r.details as { filename?: string })?.filename ?? r.target_id ?? "";
          return String(fname).toLowerCase().includes(f);
        });
      }
      if (status === "success") list = list.filter((r) => !isFailed(r));
      if (status === "failed") list = list.filter((r) => isFailed(r));

      setRows(list);
      setTotal(count ?? list.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  function onApply() {
    setPage(0);
    void load();
  }

  function onReset() {
    setAction("all");
    setStatus("all");
    setActor("");
    setFilename("");
    setFrom("");
    setTo("");
    setPage(0);
    setTimeout(load, 0);
  }

  function onExport() {
    const csv = toCsv(rows);
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `backup-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const summary = useMemo(() => {
    const s = { success: 0, failed: 0, backups: 0, restores: 0 };
    for (const r of rows) {
      if (isFailed(r)) s.failed += 1;
      else s.success += 1;
      if (r.action === "admin.backup.created") s.backups += 1;
      else s.restores += 1;
    }
    return s;
  }, [rows]);

  return (
    <div className="container max-w-6xl py-8 space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link to="/admin" className="hover:underline flex items-center gap-1">
              <ArrowLeft className="h-3 w-3" /> Admin
            </Link>
            <span>/</span>
            <Link to="/admin/backup" className="hover:underline">Backup &amp; Restore</Link>
          </div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <Database className="h-6 w-6" />
            Backup audit log
          </h1>
          <p className="text-muted-foreground mt-1">
            Every backup and restore action performed by admins. Filter by actor,
            filename, status, action type, and date range.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={onExport} disabled={!rows.length}>
            <Download className="h-4 w-4 mr-1" />
            Export CSV
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filters</CardTitle>
          <CardDescription>All filters apply together (AND).</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <Label className="text-xs">Action</Label>
            <Select value={action} onValueChange={setAction}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {ACTIONS.map((a) => (
                  <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUS.map((a) => (
                  <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Actor (email contains)</Label>
            <Input value={actor} onChange={(e) => setActor(e.target.value)} placeholder="admin@…" />
          </div>
          <div>
            <Label className="text-xs">Filename contains</Label>
            <Input value={filename} onChange={(e) => setFilename(e.target.value)} placeholder="backup-2026-…zip" />
          </div>
          <div>
            <Label className="text-xs">From</Label>
            <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <Label className="text-xs">To</Label>
            <Input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="md:col-span-3 flex gap-2 justify-end">
            <Button variant="ghost" size="sm" onClick={onReset}>Reset</Button>
            <Button size="sm" onClick={onApply}>
              <Search className="h-4 w-4 mr-1" /> Apply filters
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Summary chips */}
      <div className="flex flex-wrap gap-2 text-xs">
        <Badge variant="outline">Loaded: {rows.length.toLocaleString()} / {total.toLocaleString()}</Badge>
        <Badge variant="outline" className="text-green-700">Success: {summary.success}</Badge>
        <Badge variant="outline" className="text-destructive">Failed: {summary.failed}</Badge>
        <Badge variant="outline">Backups: {summary.backups}</Badge>
        <Badge variant="outline">Restores: {summary.restores}</Badge>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Table */}
      <div className="border rounded-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="text-left px-3 py-2">When</th>
                <th className="text-left px-3 py-2">Action</th>
                <th className="text-left px-3 py-2">Actor</th>
                <th className="text-left px-3 py-2">Filename</th>
                <th className="text-right px-3 py-2">Rows</th>
                <th className="text-right px-3 py-2">Objects</th>
                <th className="text-left px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {loading && (
                <tr><td colSpan={8} className="text-center py-8 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin inline mr-2" />Loading…
                </td></tr>
              )}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={8} className="text-center py-8 text-muted-foreground">
                  No backup or restore actions match the current filters.
                </td></tr>
              )}
              {!loading && rows.map((r) => {
                const meta = actionLabel(r.action);
                const d = r.details ?? {};
                const fname =
                  (d as { filename?: string }).filename ?? r.target_id ?? "—";
                const failed = isFailed(r);
                const open = !!expanded[r.id];
                return (
                  <Fragment key={r.id}>
                    <tr key={r.id} className={failed ? "bg-destructive/5" : undefined}>
                      <td className="px-2 py-1.5">
                        <button
                          onClick={() => setExpanded((s) => ({ ...s, [r.id]: !s[r.id] }))}
                          aria-label={open ? "Collapse" : "Expand"}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      </td>
                      <td className="px-3 py-1.5 whitespace-nowrap text-xs">
                        {new Date(r.created_at).toLocaleString()}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge
                          variant="outline"
                          className={
                            meta.tone === "ok" ? "text-green-700 border-green-300"
                            : meta.tone === "err" ? "text-destructive border-destructive/40"
                            : meta.tone === "warn" ? "text-amber-700 border-amber-300"
                            : ""
                          }
                        >
                          {meta.label}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        {r.actor_email ?? r.actor_id ?? "—"}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-xs break-all max-w-[280px]">
                        {fname}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-xs">
                        {(d as { total_rows?: number }).total_rows?.toLocaleString() ?? "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-xs">
                        {(d as { total_objects?: number }).total_objects?.toLocaleString() ?? "—"}
                      </td>
                      <td className="px-3 py-1.5">
                        {failed ? (
                          <span className="text-destructive text-xs font-medium">Failed</span>
                        ) : (
                          <span className="text-green-600 text-xs">OK</span>
                        )}
                      </td>
                    </tr>
                    {open && (
                      <tr key={`${r.id}-detail`} className="bg-muted/30">
                        <td />
                        <td colSpan={7} className="px-3 py-2">
                          <div className="text-xs text-muted-foreground mb-1">
                            {r.ip ? <>IP: <span className="font-mono">{r.ip}</span> · </> : null}
                            {r.user_agent ? <>UA: <span className="font-mono break-all">{r.user_agent}</span></> : null}
                          </div>
                          <pre className="text-xs bg-background border rounded p-2 overflow-x-auto max-h-64">
                            {JSON.stringify(r.details, null, 2)}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <div>
          Page {page + 1} of {Math.max(1, Math.ceil(total / PAGE_SIZE))}
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline" size="sm"
            disabled={page === 0 || loading}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >Previous</Button>
          <Button
            variant="outline" size="sm"
            disabled={loading || (page + 1) * PAGE_SIZE >= total}
            onClick={() => setPage((p) => p + 1)}
          >Next</Button>
        </div>
      </div>
    </div>
  );
}
