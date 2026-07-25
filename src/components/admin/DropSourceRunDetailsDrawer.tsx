import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { Loader2, CircleCheck, CircleAlert, XCircle, Clock, Radio } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { getDropSourceRunDetails } from "@/lib/drop-sources.functions";
import { supabase } from "@/integrations/supabase/client";


type Props = {
  runId: string | null;
  onOpenChange: (open: boolean) => void;
};

type Stage = {
  id: string;
  stage: string;
  stage_detail: string | null;
  progress_current: number | null;
  progress_total: number | null;
  created_at: string;
};

type RunHeader = {
  id: string;
  source: string;
  correlation_id: string | null;
  started_at: string;
  finished_at: string | null;
  status: string;
  fetched: number;
  new_inserted: number;
  duplicates_skipped: number;
  auto_approved: number | null;
  pending_after: number | null;
  errors: unknown;
  retry_of_run_id: string | null;
};

const STAGE_ICON: Record<string, typeof CircleCheck> = {
  completed: CircleCheck,
  failed: XCircle,
};

function fmt(ts: string) {
  return new Date(ts).toLocaleString(undefined, {
    hour12: false,
  });
}

function durationMs(a: string, b: string) {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  if (ms < 0) return "";
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}

type Attempt = {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  stage: string | null;
  stage_detail: string | null;
  fetched: number;
  new_inserted: number;
  retry_of_run_id: string | null;
  triggered_by: string | null;
};

export function DropSourceRunDetailsDrawer({ runId, onOpenChange }: Props) {
  const detailsFn = useServerFn(getDropSourceRunDetails);
  const qc = useQueryClient();

  const [viewRunId, setViewRunId] = useState<string | null>(runId);
  useEffect(() => { setViewRunId(runId); }, [runId]);
  const q = useQuery({
    enabled: !!viewRunId,
    queryKey: ["drop-source-run-details", viewRunId],
    queryFn: () => detailsFn({ data: { runId: viewRunId! } }),
    refetchInterval: (query) => {
      const data = query.state.data as { run: RunHeader } | undefined;
      return data?.run.status === "running" ? 2000 : false;
    },
  });

  const data = q.data as { run: RunHeader; stages: Stage[]; attempts: Attempt[]; rootRunId: string } | undefined;
  const errList = Array.isArray(data?.run.errors) ? (data!.run.errors as { message: string }[]) : [];
  const isLive = data?.run.status === "running";

  // Realtime-appended stages (live log stream)
  const [liveStages, setLiveStages] = useState<Stage[]>([]);
  useEffect(() => {
    setLiveStages([]);
  }, [viewRunId]);

  // Connection status for the live-log realtime channel. We auto-reconnect
  // with exponential backoff on CHANNEL_ERROR / TIMED_OUT / CLOSED so a brief
  // Supabase Realtime blip doesn't leave the drawer stuck on stale data.
  type LiveConn = "idle" | "connecting" | "live" | "reconnecting";
  const [liveConn, setLiveConn] = useState<LiveConn>("idle");

  useEffect(() => {
    if (!viewRunId || !isLive) {
      setLiveConn("idle");
      return;
    }

    let cancelled = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let currentChannel: ReturnType<typeof supabase.channel> | null = null;
    // Suffix channel name per attempt so a lingering server-side channel from
    // the previous socket doesn't collide with the new subscription.
    let channelSeq = 0;

    const clearRetry = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      attempt += 1;
      // 500ms, 1s, 2s, 4s, 8s, capped at 15s. Full jitter avoids thundering herd.
      const base = Math.min(500 * 2 ** (attempt - 1), 15_000);
      const delay = Math.floor(Math.random() * base);
      setLiveConn("reconnecting");
      clearRetry();
      retryTimer = setTimeout(() => {
        if (!cancelled) connect();
      }, delay);
    };

    const connect = () => {
      if (cancelled) return;
      setLiveConn((prev) => (prev === "live" ? "live" : prev === "idle" ? "connecting" : prev));
      channelSeq += 1;
      const ch = supabase
        .channel(`run-stages-${viewRunId}-${channelSeq}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "drop_source_run_stages", filter: `run_id=eq.${viewRunId}` },
          (payload) => {
            const row = payload.new as Stage;
            setLiveStages((prev) => (prev.some((s) => s.id === row.id) ? prev : [...prev, row]));
          },
        )
        .subscribe((status) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            attempt = 0;
            setLiveConn("live");
            // Backfill anything missed while we were offline.
            qc.invalidateQueries({ queryKey: ["drop-source-run-details", viewRunId] });
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            // Tear the dead channel down before scheduling a fresh one.
            if (currentChannel) {
              supabase.removeChannel(currentChannel);
              currentChannel = null;
            }
            scheduleReconnect();
          }
        });
      currentChannel = ch;
    };

    // Reconnect when the tab becomes visible again — mobile / background tabs
    // often silently drop the socket without emitting CLOSED promptly.
    const onVisible = () => {
      if (document.visibilityState === "visible" && liveConn !== "live" && !cancelled) {
        clearRetry();
        if (currentChannel) {
          supabase.removeChannel(currentChannel);
          currentChannel = null;
        }
        attempt = 0;
        connect();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    connect();

    return () => {
      cancelled = true;
      clearRetry();
      document.removeEventListener("visibilitychange", onVisible);
      if (currentChannel) supabase.removeChannel(currentChannel);
      setLiveConn("idle");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewRunId, isLive, qc]);


  // Merge server stages with live-appended ones, dedupe by id, sort by created_at
  const mergedStages = useMemo<Stage[]>(() => {
    if (!data) return [];
    const map = new Map<string, Stage>();
    for (const s of data.stages) map.set(s.id, s);
    for (const s of liveStages) map.set(s.id, s);
    return [...map.values()].sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
  }, [data, liveStages]);

  // Auto-scroll the live log console to the newest entry
  const logRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (isLive && logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [mergedStages, isLive]);


  return (
    <Sheet open={!!runId} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Run details</SheetTitle>
          <SheetDescription>
            Stage-by-stage timeline for this drop source run.
          </SheetDescription>
        </SheetHeader>

        {q.isLoading && (
          <div className="mt-6 flex items-center gap-2 text-sm text-neutral-400">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        )}
        {q.error && (
          <p className="mt-6 text-sm text-red-400">
            {q.error instanceof Error ? q.error.message : "Failed to load run"}
          </p>
        )}

        {data && (
          <div className="mt-6 space-y-6">
            {/* Header */}
            <div className="rounded-lg border border-white/10 bg-black/40 p-3 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-neutral-100">{data.run.source}</div>
                <Badge variant="outline" className="uppercase text-[10px]">{data.run.status}</Badge>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-neutral-400">
                <span>Started: <span className="text-neutral-200">{fmt(data.run.started_at)}</span></span>
                <span>
                  Finished:{" "}
                  <span className="text-neutral-200">
                    {data.run.finished_at ? fmt(data.run.finished_at) : "—"}
                  </span>
                </span>
                {data.run.finished_at && (
                  <span className="col-span-2">
                    Duration:{" "}
                    <span className="text-neutral-200">
                      {durationMs(data.run.started_at, data.run.finished_at)}
                    </span>
                  </span>
                )}
                <span>Fetched: <span className="text-neutral-200">{data.run.fetched}</span></span>
                <span>New: <span className="text-emerald-400">{data.run.new_inserted}</span></span>
                <span>Auto-approved: <span className="text-emerald-300">{data.run.auto_approved ?? 0}</span></span>
                <span>Pending: <span className="text-amber-300">{data.run.pending_after ?? 0}</span></span>
                <span>Duplicates: <span className="text-neutral-200">{data.run.duplicates_skipped}</span></span>
                {data.run.correlation_id && (
                  <span className="col-span-2 font-mono text-neutral-500 truncate">
                    {data.run.correlation_id}
                  </span>
                )}
                {data.run.retry_of_run_id && (
                  <span className="col-span-2 text-sky-400">
                    ↻ Retry of {data.run.retry_of_run_id.slice(0, 8)}
                  </span>
                )}
              </div>
            </div>

            {/* Attempt history — shows every run in this retry chain */}
            {data.attempts.length > 1 && (
              <div>
                <h4 className="text-xs uppercase tracking-wide text-neutral-400 mb-2 flex items-center gap-2">
                  ↻ Attempt history
                  <span className="text-[10px] text-neutral-500 normal-case tracking-normal">
                    {data.attempts.length} attempts · {data.attempts.length - 1} retries
                  </span>
                </h4>
                <ol className="space-y-1.5">
                  {data.attempts.map((a, i) => {
                    const isCurrent = a.id === data.run.id;
                    const isRoot = a.id === data.rootRunId;
                    const statusCls =
                      a.status === "completed"
                        ? "text-emerald-400 border-emerald-500/30"
                        : a.status === "failed"
                        ? "text-red-400 border-red-500/30"
                        : a.status === "running"
                        ? "text-sky-400 border-sky-500/30 animate-pulse"
                        : a.status === "cancelled"
                        ? "text-amber-400 border-amber-500/30"
                        : "text-neutral-400 border-white/10";
                    return (
                      <li key={a.id}>
                        <button
                          type="button"
                          onClick={() => !isCurrent && setViewRunId(a.id)}
                          disabled={isCurrent}
                          className={`w-full text-left rounded-md border px-2.5 py-2 text-xs transition ${
                            isCurrent
                              ? "border-sky-500/50 bg-sky-500/5 cursor-default"
                              : "border-white/10 bg-black/30 hover:border-white/20 hover:bg-black/50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-neutral-300">
                              #{i + 1} {isRoot ? "(original)" : `(retry ${i})`}
                              {isCurrent && <span className="ml-1.5 text-sky-400">← viewing</span>}
                            </span>
                            <Badge variant="outline" className={`uppercase text-[9px] ${statusCls}`}>
                              {a.status}
                            </Badge>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-neutral-500">
                            <span>{fmt(a.started_at)}</span>
                            <span className="flex gap-2">
                              {a.stage && <span className="text-neutral-400">{a.stage}</span>}
                              <span>
                                <span className="text-emerald-400">+{a.new_inserted}</span>
                                <span className="text-neutral-600"> / {a.fetched}</span>
                              </span>
                              {a.finished_at && (
                                <span>{durationMs(a.started_at, a.finished_at)}</span>
                              )}
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}



            {/* Errors */}
            {errList.length > 0 && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3 space-y-1">
                <div className="text-xs font-semibold text-red-400 flex items-center gap-1">
                  <CircleAlert className="w-3.5 h-3.5" /> Errors ({errList.length})
                </div>
                <ul className="text-xs text-red-300 space-y-1 list-disc pl-5">
                  {errList.map((e, i) => (
                    <li key={i} className="break-words">{e.message}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Live log console (only while running) */}
            {isLive && (
              <div>
                <h4 className="text-xs uppercase tracking-wide text-neutral-400 mb-2 flex items-center gap-2">
                  <Radio className={`w-3.5 h-3.5 ${liveConn === "live" ? "text-emerald-400 animate-pulse" : liveConn === "reconnecting" ? "text-amber-400 animate-pulse" : "text-neutral-500"}`} />
                  Live log
                  {liveConn === "live" && <span className="text-[10px] text-emerald-400 font-mono">● streaming</span>}
                  {liveConn === "connecting" && <span className="text-[10px] text-neutral-400 font-mono">connecting…</span>}
                  {liveConn === "reconnecting" && <span className="text-[10px] text-amber-400 font-mono">reconnecting…</span>}
                </h4>

                <div
                  ref={logRef}
                  className="rounded-lg border border-emerald-500/20 bg-black/70 p-3 font-mono text-[11px] leading-relaxed text-neutral-300 max-h-64 overflow-y-auto space-y-1"
                >
                  {mergedStages.length === 0 ? (
                    <p className="text-neutral-500">Waiting for first stage event…</p>
                  ) : (
                    mergedStages.map((s) => (
                      <div key={s.id} className="flex gap-2">
                        <span className="text-neutral-600 shrink-0">
                          {new Date(s.created_at).toLocaleTimeString(undefined, { hour12: false })}
                        </span>
                        <span
                          className={
                            s.stage === "completed"
                              ? "text-emerald-400"
                              : s.stage === "failed"
                              ? "text-red-400"
                              : s.stage === "cancelled"
                              ? "text-amber-400"
                              : "text-sky-400"
                          }
                        >
                          [{s.stage}]
                        </span>
                        <span className="text-neutral-300 break-words">
                          {s.stage_detail ?? ""}
                          {(s.progress_total ?? 0) > 0 && (
                            <span className="text-neutral-500">
                              {" "}
                              ({s.progress_current}/{s.progress_total})
                            </span>
                          )}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Stage timeline */}
            <div>
              <h4 className="text-xs uppercase tracking-wide text-neutral-400 mb-2">
                Stage history ({mergedStages.length})
              </h4>
              {mergedStages.length === 0 ? (
                <p className="text-sm text-neutral-500">No stage entries recorded.</p>
              ) : (
                <ol className="relative border-l border-white/10 pl-4 space-y-4">
                  {mergedStages.map((s, i) => {
                    const next = mergedStages[i + 1];
                    const dur = next ? durationMs(s.created_at, next.created_at) : "";
                    const Icon = STAGE_ICON[s.stage] ?? Clock;
                    const iconCls =
                      s.stage === "completed"
                        ? "text-emerald-400"
                        : s.stage === "failed"
                        ? "text-red-400"
                        : "text-sky-400";
                    return (
                      <li key={s.id} className="relative">
                        <span
                          className={`absolute -left-[22px] top-0.5 rounded-full bg-neutral-950 p-0.5 ${iconCls}`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </span>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-semibold capitalize text-neutral-100">
                            {s.stage}
                          </span>
                          <span className="text-[10px] text-neutral-500">{fmt(s.created_at)}</span>
                        </div>
                        {s.stage_detail && (
                          <p className="text-xs text-neutral-400 mt-0.5">{s.stage_detail}</p>
                        )}
                        <div className="text-[11px] text-neutral-500 mt-1 flex gap-3">
                          {(s.progress_total ?? 0) > 0 && (
                            <span>
                              Progress:{" "}
                              <span className="text-neutral-300">
                                {s.progress_current}/{s.progress_total}
                              </span>
                            </span>
                          )}
                          {dur && <span>+{dur}</span>}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
