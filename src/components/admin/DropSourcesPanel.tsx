import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, ExternalLink, CircleCheck, CircleAlert, XCircle, Info, Eye, RotateCw, Ban } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";


import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { StevieHeading } from "@/components/site/StevieHeading";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  DROP_SOURCES,
  runDropSourceScan,
  previewDropSourceScan,
  listDropSourceRuns,
  listDropSourceSettings,
  setDropSourceEnabled,
  cancelDropSourceRun,
  type DropSourceId,
} from "@/lib/drop-sources.functions";
import { ImportCapControl } from "@/components/admin/ImportCapControl";
import { DropSourceRunDetailsDrawer } from "@/components/admin/DropSourceRunDetailsDrawer";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type PreviewResult = {
  fetched: number;
  unique: number;
  would_insert: number;
  duplicates: number;
  capped_at: number;
  would_auto_approve: number;
  sample: string[];
  source_errors: { url?: string; message: string }[];
};

type Setting = { source: string; enabled: boolean; last_run_at: string | null; notes: string | null };
type Run = {
  id: string;
  source: string;
  correlation_id: string | null;
  started_at: string;
  finished_at: string | null;
  status: string;
  fetched: number;
  new_inserted: number;
  duplicates_skipped: number;
  auto_approved: number;
  pending_after: number;
  errors: unknown;
  stage: string | null;
  stage_detail: string | null;
  progress_current: number | null;
  progress_total: number | null;
  stage_updated_at: string | null;
  retry_of_run_id: string | null;
};

const STAGE_ORDER = ["queued", "fetching", "deduping", "diffing", "inserting", "approving", "completed"] as const;
const STAGE_LABEL: Record<string, string> = {
  queued: "Queued",
  fetching: "Fetching",
  deduping: "Deduping",
  diffing: "Diffing",
  inserting: "Inserting",
  approving: "Auto-approving",
  completed: "Completed",
  failed: "Failed",
};

function ProgressStrip({ run }: { run: Run }) {
  const stage = run.stage ?? (run.status === "running" ? "queued" : run.status);
  const isDone = run.status !== "running";
  const currentIdx = Math.max(0, STAGE_ORDER.indexOf(stage as typeof STAGE_ORDER[number]));
  const cur = run.progress_current ?? 0;
  const tot = run.progress_total ?? 0;
  const pct = tot > 0 ? Math.min(100, Math.round((cur / tot) * 100)) : (isDone ? 100 : 8);
  return (
    <div className="rounded-md border border-sky-500/20 bg-sky-500/5 p-2 space-y-2">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5">
          {!isDone && <Loader2 className="w-3 h-3 animate-spin text-sky-400" />}
          <span className="text-sky-300 font-semibold">{STAGE_LABEL[stage] ?? stage}</span>
          {tot > 0 && <span className="text-neutral-400">· {cur}/{tot}</span>}
        </div>
        <span className="text-neutral-500 truncate max-w-[55%]" title={run.stage_detail ?? ""}>
          {run.stage_detail}
        </span>
      </div>
      <div className="h-1 w-full bg-white/5 rounded overflow-hidden">
        <div
          className={`h-full transition-all duration-500 ${run.status === "failed" ? "bg-red-500" : "bg-sky-400"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex gap-1">
        {STAGE_ORDER.map((s, i) => (
          <div
            key={s}
            className={`h-0.5 flex-1 rounded ${
              i < currentIdx || (isDone && run.status !== "failed")
                ? "bg-emerald-400/70"
                : i === currentIdx
                ? "bg-sky-400"
                : "bg-white/10"
            }`}
            title={STAGE_LABEL[s]}
          />
        ))}
      </div>
    </div>
  );
}


function statusBadge(status: string) {
  const cls =
    status === "ok"
      ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
      : status === "partial"
      ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
      : status === "running"
      ? "bg-sky-500/15 text-sky-400 border-sky-500/30"
      : status === "cancelled"
      ? "bg-neutral-500/15 text-neutral-300 border-neutral-500/30"
      : "bg-red-500/15 text-red-400 border-red-500/30";
  const Icon =
    status === "ok" ? CircleCheck
    : status === "partial" ? CircleAlert
    : status === "running" ? Loader2
    : status === "cancelled" ? Ban
    : XCircle;
  return (
    <Badge variant="outline" className={cls}>
      <Icon className={`w-3 h-3 mr-1 ${status === "running" ? "animate-spin" : ""}`} />
      {status}
    </Badge>
  );
}

export function DropSourcesPanel() {
  const qc = useQueryClient();
  const runFn = useServerFn(runDropSourceScan);
  const previewFn = useServerFn(previewDropSourceScan);
  const listFn = useServerFn(listDropSourceRuns);
  const settingsFn = useServerFn(listDropSourceSettings);
  const toggleFn = useServerFn(setDropSourceEnabled);
  const cancelFn = useServerFn(cancelDropSourceRun);
  const [busy, setBusy] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, PreviewResult>>({});
  const [detailsRunId, setDetailsRunId] = useState<string | null>(null);
  const [retryTarget, setRetryTarget] = useState<{ source: DropSourceId; runId: string; shortId: string } | null>(null);
  const [selectedRetryIds, setSelectedRetryIds] = useState<Set<string>>(new Set());
  const [bulkRetryOpen, setBulkRetryOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  const settingsQ = useQuery({
    queryKey: ["drop-source-settings"],
    queryFn: () => settingsFn({}),
  });
  const runsQ = useQuery({
    queryKey: ["drop-source-runs"],
    queryFn: () => listFn({ data: { limit: 20 } }),
    refetchInterval: 15000,
  });

  const settings: Setting[] = (settingsQ.data as Setting[] | undefined) ?? [];
  const runs: Run[] = (runsQ.data as Run[] | undefined) ?? [];

  // ----- Recent runs filters + sorting -----
  type FilterKey = "all" | "queued" | "running" | "completed" | "partial" | "failed" | "cancelled" | "pending";
  type SortKey =
    | "started_desc"
    | "started_asc"
    | "duration_desc"
    | "fetched_desc"
    | "new_desc"
    | "auto_desc"
    | "pending_desc";
  const [filter, setFilter] = useState<FilterKey>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [sort, setSort] = useState<SortKey>("started_desc");

  function effectiveState(r: Run): FilterKey[] {
    const tags: FilterKey[] = [];
    if (r.status === "running") {
      tags.push((r.stage ?? "queued") === "queued" ? "queued" : "running");
    } else if (r.status === "ok") tags.push("completed");
    else if (r.status === "partial") tags.push("partial");
    else if (r.status === "failed") tags.push("failed");
    else if (r.status === "cancelled") tags.push("cancelled");
    if ((r.pending_after ?? 0) > 0) tags.push("pending");
    return tags;
  }

  const filterCounts = useMemo(() => {
    const c: Record<FilterKey, number> = {
      all: runs.length, queued: 0, running: 0, completed: 0,
      partial: 0, failed: 0, cancelled: 0, pending: 0,
    };
    for (const r of runs) for (const t of effectiveState(r)) c[t]++;
    return c;
  }, [runs]);

  const availableSources = useMemo(
    () => Array.from(new Set(runs.map((r) => r.source))).sort(),
    [runs],
  );

  const visibleRuns = useMemo(() => {
    const durMs = (r: Run) =>
      r.finished_at ? new Date(r.finished_at).getTime() - new Date(r.started_at).getTime() : 0;
    const filtered = runs.filter((r) => {
      if (sourceFilter !== "all" && r.source !== sourceFilter) return false;
      if (filter === "all") return true;
      return effectiveState(r).includes(filter);
    });
    const sorted = [...filtered].sort((a, b) => {
      switch (sort) {
        case "started_asc":
          return new Date(a.started_at).getTime() - new Date(b.started_at).getTime();
        case "duration_desc": return durMs(b) - durMs(a);
        case "fetched_desc": return b.fetched - a.fetched;
        case "new_desc": return b.new_inserted - a.new_inserted;
        case "auto_desc": return (b.auto_approved ?? 0) - (a.auto_approved ?? 0);
        case "pending_desc": return (b.pending_after ?? 0) - (a.pending_after ?? 0);
        case "started_desc":
        default:
          return new Date(b.started_at).getTime() - new Date(a.started_at).getTime();
      }
    });
    // Always keep in-progress runs pinned to the top for visibility
    return sorted.sort((a, b) => {
      const aRun = a.status === "running" ? 0 : 1;
      const bRun = b.status === "running" ? 0 : 1;
      return aRun - bRun;
    });
  }, [runs, filter, sourceFilter, sort]);

  const visibleRetryableIds = useMemo(
    () => visibleRuns.filter((r) => r.status === "failed" || r.status === "partial").map((r) => r.id),
    [visibleRuns],
  );
  const allVisibleSelected =
    visibleRetryableIds.length > 0 && visibleRetryableIds.every((id) => selectedRetryIds.has(id));

  function toggleSelected(id: string) {
    setSelectedRetryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleSelectAllVisible() {
    setSelectedRetryIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleRetryableIds.forEach((id) => next.delete(id));
      else visibleRetryableIds.forEach((id) => next.add(id));
      return next;
    });
  }


  // Live progress: subscribe to drop_source_runs INSERT/UPDATE events so the
  // stage indicator (queued → fetching → inserting → completed) advances in
  // real time without waiting for the 15s polling interval.
  useEffect(() => {
    const channel = supabase
      .channel("drop-source-runs-progress")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "drop_source_runs" },
        () => {
          qc.invalidateQueries({ queryKey: ["drop-source-runs"] });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [qc]);



  async function handleRun(id: DropSourceId, retryOfRunId?: string) {
    // Stable per-source toast id so retries replace the previous toast
    // instead of stacking — no stale error remains after a later success.
    const toastId = `drop-source-run:${id}`;
    // Transient errors we retry (network blips, upstream 5xx, timeouts).
    // Skip retry for user-actionable errors like rate limits, disabled
    // source, or CZDS gating — retrying can't help.
    const isRetryable = (msg: string) => {
      const m = msg.toLowerCase();
      if (m.includes("rate limit")) return false;
      if (m.includes("disabled")) return false;
      if (m.includes("czds is not")) return false;
      if (m.includes("forbidden") || m.includes("unauthorized")) return false;
      return true;
    };
    const MAX_ATTEMPTS = 3;
    const backoffMs = (attempt: number) => 400 * 2 ** (attempt - 1); // 400, 800, 1600

    setBusy(id);
    // Clear any prior toast for this source so a stale error can't
    // linger under the new attempt.
    toast.dismiss(toastId);

    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        if (attempt > 1) {
          toast.loading(`${id}: retrying (attempt ${attempt}/${MAX_ATTEMPTS})…`, {
            id: toastId,
          });
        }
        const r = (await runFn({ data: { source: id, retryOfRunId } })) as {
          run_id?: string;
          fetched: number;
          inserted: number;
          duplicates: number;
          status: string;
        };
        // Success — replace any prior loading/error toast on the same id.
        const shortId = r.run_id ? r.run_id.slice(0, 8) : null;
        toast.success(
          `${id}: fetched ${r.fetched}, +${r.inserted} new, ${r.duplicates} dup (${r.status})${shortId ? ` · run ${shortId}` : ""}`,
          {
            id: toastId,
            duration: 8000,
            action: r.run_id
              ? { label: "View progress", onClick: () => setDetailsRunId(r.run_id!) }
              : undefined,
          },
        );
        qc.invalidateQueries({ queryKey: ["drop-source-runs"] });
        qc.invalidateQueries({ queryKey: ["drop-source-settings"] });
        setBusy(null);
        return;

      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const canRetry = attempt < MAX_ATTEMPTS && isRetryable(msg);
        if (!canRetry) break;
        await new Promise((resolve) => setTimeout(resolve, backoffMs(attempt)));
      }
    }

    const finalMsg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    toast.error(finalMsg, { id: toastId });
    setBusy(null);
  }


  async function handleBulkRetry(ids: string[]) {
    setBulkBusy(true);
    const toastId = "drop-source-bulk-retry";
    toast.loading(`Retrying ${ids.length} run${ids.length === 1 ? "" : "s"}…`, { id: toastId });
    let ok = 0;
    let fail = 0;
    const errors: string[] = [];
    const newRunIds: string[] = [];
    for (const runId of ids) {
      const run = runs.find((r) => r.id === runId);
      if (!run) { fail++; continue; }
      try {
        const r = (await runFn({ data: { source: run.source as DropSourceId, retryOfRunId: runId } })) as { run_id?: string };
        if (r?.run_id) newRunIds.push(r.run_id);
        ok++;
      } catch (err) {
        fail++;
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${run.source}/${runId.slice(0, 8)}: ${msg}`);
      }
      qc.invalidateQueries({ queryKey: ["drop-source-runs"] });
    }
    setBulkBusy(false);
    setSelectedRetryIds(new Set());
    const firstNew = newRunIds[0];
    const idsSummary = newRunIds.length
      ? ` · new run${newRunIds.length === 1 ? "" : "s"}: ${newRunIds.slice(0, 3).map((i) => i.slice(0, 8)).join(", ")}${newRunIds.length > 3 ? ` +${newRunIds.length - 3}` : ""}`
      : "";
    const action = firstNew
      ? { label: newRunIds.length === 1 ? "View progress" : "Open first run", onClick: () => setDetailsRunId(firstNew) }
      : undefined;
    if (fail === 0) {
      toast.success(`Re-enqueued ${ok} run${ok === 1 ? "" : "s"}${idsSummary}`, { id: toastId, duration: 10000, action });
    } else {
      toast.error(`Retried ${ok}, failed ${fail}${errors.length ? ` — ${errors[0]}` : ""}${idsSummary}`, { id: toastId, duration: 10000, action });
    }
  }



  async function handlePreview(id: DropSourceId) {
    const toastId = `drop-source-preview:${id}`;
    setPreviewBusy(id);
    toast.loading(`${id}: previewing…`, { id: toastId });
    try {
      const r = (await previewFn({ data: { source: id } })) as PreviewResult;
      setPreviews((prev) => ({ ...prev, [id]: r }));
      toast.success(
        `${id}: ${r.would_insert} new (of ${r.unique}), ${r.would_auto_approve} would auto-approve`,
        { id: toastId },
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { id: toastId });
    } finally {
      setPreviewBusy(null);
    }
  }

  async function handleToggle(id: DropSourceId, enabled: boolean) {
    try {
      await toggleFn({ data: { source: id, enabled } });
      qc.invalidateQueries({ queryKey: ["drop-source-settings"] });
      toast.success(`${id} ${enabled ? "enabled" : "disabled"}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCancel(runId: string) {
    if (!confirm("Cancel this run? The worker will stop at the next safe checkpoint.")) return;
    setCancelBusy(runId);
    const toastId = `drop-source-cancel:${runId}`;
    toast.loading("Requesting cancellation…", { id: toastId });
    try {
      const r = await cancelFn({ data: { runId } }) as { forced?: boolean };
      toast.success(r.forced ? "Run marked cancelled (worker unreachable)" : "Cancellation requested", { id: toastId });
      qc.invalidateQueries({ queryKey: ["drop-source-runs"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { id: toastId });
    } finally {
      setCancelBusy(null);
    }
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-neutral-950/60 p-6 space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <StevieHeading as="h2" title="Drop sources" className="text-2xl" />
          <p className="text-sm text-neutral-400 mt-1 max-w-2xl">
            Pull public inventory from external marketplaces. Each source only exposes what its sellers have
            publicly opted in to list — expand a card for the full explainer.
          </p>
        </div>
        <a
          href="/docs/admin/drop-sources.md"
          target="_blank"
          rel="noreferrer"
          className="text-sm text-sky-400 hover:text-sky-300 inline-flex items-center gap-1"
        >
          <Info className="w-4 h-4" /> Full help doc
        </a>
      </div>
      <ImportCapControl />

      <div className="grid gap-4 md:grid-cols-2">

        {DROP_SOURCES.map((src) => {
          const s = settings.find((x) => x.source === src.id);
          const lastRun = runs.find((r) => r.source === src.id);
          const enabled = s?.enabled ?? false;
          const isCzds = src.id === "czds";
          return (
            <div
              key={src.id}
              className="rounded-xl border border-white/10 bg-black/40 p-4 flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-lg">{src.label}</h3>
                    {lastRun && statusBadge(lastRun.status)}
                  </div>
                  <p className="text-xs text-neutral-500 mt-1">{s?.notes}</p>
                </div>
                <Switch
                  checked={enabled}
                  disabled={isCzds}
                  onCheckedChange={(v) => handleToggle(src.id, v)}
                  aria-label={`Enable ${src.label}`}
                />
              </div>

              {lastRun && lastRun.status === "running" && <ProgressStrip run={lastRun} />}



              {lastRun && (
                <div className="text-xs text-neutral-400 flex flex-wrap gap-x-4 gap-y-1">
                  <span>Last: {new Date(lastRun.started_at).toLocaleString()}</span>
                  <span>Fetched: <span className="text-neutral-200">{lastRun.fetched}</span></span>
                  <span>New: <span className="text-emerald-400">{lastRun.new_inserted}</span></span>
                  <span>Auto-approved: <span className="text-emerald-300">{lastRun.auto_approved ?? 0}</span></span>
                  <span>Pending: <span className="text-amber-300">{lastRun.pending_after ?? 0}</span></span>
                  <span>Dup: <span className="text-neutral-300">{lastRun.duplicates_skipped}</span></span>
                </div>
              )}


              {isCzds && (
                <p className="text-xs text-amber-400/90 border border-amber-500/20 bg-amber-500/5 rounded p-2">
                  {src.disabled_reason}
                </p>
              )}

              <div className="flex gap-2 flex-wrap">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => handlePreview(src.id)}
                  disabled={previewBusy === src.id || !enabled || isCzds}
                  aria-label={`Preview ${src.label} dry run`}
                >
                  {previewBusy === src.id ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Eye className="w-4 h-4 mr-1" />}
                  Preview
                </Button>
                <Button
                  size="sm"
                  onClick={() => handleRun(src.id)}
                  disabled={busy === src.id || !enabled || isCzds}
                >
                  {busy === src.id ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Play className="w-4 h-4 mr-1" />}
                  Run now
                </Button>
                <a
                  href={src.docs}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 self-center"
                >
                  Docs <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href={src.tos}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-neutral-400 hover:text-neutral-200 inline-flex items-center gap-1 self-center"
                >
                  ToS <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {previews[src.id] && (
                <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sky-300">Dry-run preview</span>
                    <span className="text-neutral-500">nothing was inserted</span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-neutral-300">
                    <span>Fetched: <span className="text-neutral-100">{previews[src.id].fetched}</span></span>
                    <span>Unique: <span className="text-neutral-100">{previews[src.id].unique}</span></span>
                    <span>Would insert: <span className="text-emerald-400 font-semibold">{previews[src.id].would_insert}</span></span>
                    <span>Duplicates: <span className="text-neutral-300">{previews[src.id].duplicates}</span></span>
                    <span>Would auto-approve: <span className="text-emerald-300">{previews[src.id].would_auto_approve}</span></span>
                    <span>Cap: <span className="text-neutral-300">{previews[src.id].capped_at}</span></span>
                  </div>
                  {previews[src.id].sample.length > 0 && (
                    <div>
                      <div className="text-neutral-400 mb-1">Sample ({previews[src.id].sample.length}):</div>
                      <div className="font-mono text-neutral-200 text-[11px] break-all leading-relaxed">
                        {previews[src.id].sample.join(", ")}
                      </div>
                    </div>
                  )}
                  {previews[src.id].source_errors.length > 0 && (
                    <div className="text-amber-400">
                      {previews[src.id].source_errors.length} source URL(s) failed to scrape.
                    </div>
                  )}
                </div>
              )}

              <Accordion type="single" collapsible>
                <AccordionItem value="what" className="border-white/10">
                  <AccordionTrigger className="text-sm py-2">What this pulls</AccordionTrigger>
                  <AccordionContent className="text-xs space-y-2 text-neutral-300">
                    <p><strong className="text-emerald-400">Pulls:</strong> {src.what_pulls}</p>
                    <p><strong className="text-amber-400">Does NOT pull:</strong> {src.what_not}</p>
                    <p><strong className="text-sky-400">Seller choice:</strong> {src.seller_choice}</p>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>
          );
        })}
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
          <h3 className="text-sm font-semibold text-neutral-300">
            Recent runs{" "}
            <span className="text-neutral-500 font-normal">
              ({visibleRuns.length}
              {visibleRuns.length !== runs.length ? ` of ${runs.length}` : ""})
            </span>
          </h3>
          <div className="flex items-center gap-2 text-xs">
            <label className="text-neutral-500">Source:</label>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-neutral-200"
              aria-label="Filter runs by source"
            >
              <option value="all">All sources</option>
              {availableSources.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <label className="text-neutral-500 ml-2">Sort:</label>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-neutral-200"
              aria-label="Sort recent runs"
            >
              <option value="started_desc">Newest first</option>
              <option value="started_asc">Oldest first</option>
              <option value="duration_desc">Longest duration</option>
              <option value="fetched_desc">Most fetched</option>
              <option value="new_desc">Most new inserted</option>
              <option value="auto_desc">Most auto-approved</option>
              <option value="pending_desc">Most pending</option>
            </select>
          </div>
        </div>

        {/* Stage/status filter chips */}
        <div className="flex flex-wrap gap-1.5 mb-3">
          {([
            ["all", "All", "border-white/15 text-neutral-200"],
            ["queued", "Queued", "border-neutral-500/40 text-neutral-300"],
            ["running", "Running", "border-sky-500/40 text-sky-300"],
            ["completed", "Completed", "border-emerald-500/40 text-emerald-300"],
            ["partial", "Partial", "border-amber-500/40 text-amber-300"],
            ["failed", "Failed", "border-red-500/40 text-red-300"],
            ["cancelled", "Cancelled", "border-neutral-500/40 text-neutral-400"],
            ["pending", "Has pending", "border-amber-500/40 text-amber-300"],
          ] as [FilterKey, string, string][]).map(([key, label, cls]) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                aria-pressed={active}
                className={`text-[11px] px-2 py-1 rounded-full border transition ${cls} ${
                  active ? "bg-white/10 ring-1 ring-white/20" : "bg-transparent hover:bg-white/[0.04]"
                }`}
              >
                {label}
                <span className="ml-1.5 text-neutral-500">{filterCounts[key]}</span>
              </button>
            );
          })}
        </div>

        {/* Bulk actions bar */}
        {selectedRetryIds.size > 0 && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-sky-500/30 bg-sky-500/[0.06] px-3 py-2 text-xs">
            <span className="text-sky-200">
              {selectedRetryIds.size} run{selectedRetryIds.size === 1 ? "" : "s"} selected
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => setSelectedRetryIds(new Set())}
                disabled={bulkBusy}
              >
                Clear
              </Button>
              <Button
                size="sm"
                className="h-7 px-2 text-[11px]"
                disabled={bulkBusy}
                onClick={() => setBulkRetryOpen(true)}
              >
                {bulkBusy ? (
                  <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                ) : (
                  <RotateCw className="w-3 h-3 mr-1" />
                )}
                Retry {selectedRetryIds.size} run{selectedRetryIds.size === 1 ? "" : "s"}
              </Button>
            </div>
          </div>
        )}

        <div className="rounded-lg border border-white/10 overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-white/5 text-neutral-400">
              <tr>
                <th className="px-3 py-2 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all retryable runs"
                    disabled={visibleRetryableIds.length === 0}
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                  />
                </th>
                <th className="text-left px-3 py-2">Source</th>
                <th className="text-left px-3 py-2">Started</th>
                <th className="text-left px-3 py-2">Status</th>
                <th className="text-right px-3 py-2">Fetched</th>
                <th className="text-right px-3 py-2">New</th>
                <th className="text-right px-3 py-2">Auto-approved</th>
                <th className="text-right px-3 py-2">Pending</th>
                <th className="text-right px-3 py-2">Dup</th>
                <th className="text-left px-3 py-2">Correlation</th>
                <th className="text-right px-3 py-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {visibleRuns.length === 0 && (
                <tr>
                  <td colSpan={11} className="text-center text-neutral-500 py-4">
                    {runs.length === 0 ? "No runs yet" : "No runs match the current filters"}
                  </td>
                </tr>
              )}
              {visibleRuns.flatMap((r) => {
                const canRetry = (r.status === "failed" || r.status === "partial");
                const isSelected = selectedRetryIds.has(r.id);


                const isBusy = busy === (r.source as DropSourceId);
                const rows = [
                  <tr
                    key={r.id}
                    className="border-t border-white/5 cursor-pointer hover:bg-white/[0.03]"
                    onClick={() => setDetailsRunId(r.id)}
                    title="Click to view stage history"
                  >
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      {canRetry ? (
                        <input
                          type="checkbox"
                          aria-label={`Select ${r.source} run ${r.id.slice(0, 8)} for bulk retry`}
                          checked={isSelected}
                          onChange={() => toggleSelected(r.id)}
                        />
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      {r.source}
                      {r.retry_of_run_id && (
                        <span
                          className="ml-1 text-[10px] text-sky-400"
                          title={`Retry of run ${r.retry_of_run_id.slice(0, 8)}`}
                        >
                          ↻ retry
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">{new Date(r.started_at).toLocaleString()}</td>
                    <td className="px-3 py-2">{statusBadge(r.status)}</td>
                    <td className="px-3 py-2 text-right">{r.fetched}</td>
                    <td className="px-3 py-2 text-right text-emerald-400">{r.new_inserted}</td>
                    <td className="px-3 py-2 text-right text-emerald-300">{r.auto_approved ?? 0}</td>
                    <td className="px-3 py-2 text-right text-amber-300">{r.pending_after ?? 0}</td>
                    <td className="px-3 py-2 text-right">{r.duplicates_skipped}</td>
                    <td className="px-3 py-2 font-mono text-neutral-500 truncate max-w-[140px]">
                      {r.correlation_id?.slice(0, 8)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {r.status === "running" && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={cancelBusy === r.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCancel(r.id);
                          }}
                          aria-label={`Cancel ${r.source} run ${r.id.slice(0, 8)}`}
                          className="h-7 px-2 text-[11px] border-red-500/40 text-red-300 hover:bg-red-500/10"
                        >
                          {cancelBusy === r.id ? (
                            <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                          ) : (
                            <Ban className="w-3 h-3 mr-1" />
                          )}
                          Cancel
                        </Button>
                      )}
                      {canRetry && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRetryTarget({
                              source: r.source as DropSourceId,
                              runId: r.id,
                              shortId: r.id.slice(0, 8),
                            });
                          }}
                          aria-label={`Retry ${r.source} run ${r.id.slice(0, 8)}`}
                          className="h-7 px-2 text-[11px]"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                          ) : (
                            <RotateCw className="w-3 h-3 mr-1" />
                          )}
                          Retry
                        </Button>
                      )}
                    </td>
                  </tr>,
                ];
                if (r.status === "running") {
                  rows.push(
                    <tr key={`${r.id}-progress`} className="bg-sky-500/[0.03]">
                      <td colSpan={11} className="px-3 pb-3">
                        <ProgressStrip run={r} />
                      </td>
                    </tr>,
                  );
                }
                return rows;
              })}


            </tbody>

          </table>
        </div>
      </div>
      <DropSourceRunDetailsDrawer
        runId={detailsRunId}
        onOpenChange={(open) => !open && setDetailsRunId(null)}
      />
      <AlertDialog
        open={!!retryTarget}
        onOpenChange={(open) => !open && setRetryTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retry this run?</AlertDialogTitle>
            <AlertDialogDescription>
              {retryTarget && (
                <>
                  This re-enqueues a new <span className="font-mono">{retryTarget.source}</span> scan
                  linked to run <span className="font-mono">{retryTarget.shortId}</span>. It bypasses
                  the 5-minute per-source rate limit and will consume the current import cap.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (retryTarget) {
                  handleRun(retryTarget.source, retryTarget.runId);
                  setRetryTarget(null);
                }
              }}
            >
              Retry run
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={bulkRetryOpen}
        onOpenChange={(open) => !bulkBusy && !open && setBulkRetryOpen(false)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Retry {selectedRetryIds.size} run{selectedRetryIds.size === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This re-enqueues a new scan for each selected run using its original source and
              settings, linked back to the original via <span className="font-mono">retry_of_run_id</span>.
              Runs are re-enqueued sequentially, bypass the 5-minute per-source rate limit, and each
              consumes the current import cap.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={bulkBusy}
              onClick={(e) => {
                e.preventDefault();
                const ids = Array.from(selectedRetryIds);
                setBulkRetryOpen(false);
                handleBulkRetry(ids);
              }}
            >
              Retry {selectedRetryIds.size} run{selectedRetryIds.size === 1 ? "" : "s"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
