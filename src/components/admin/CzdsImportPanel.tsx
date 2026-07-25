import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Play,
  Save,
  XCircle,
  AlertTriangle,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  getCzdsImportSchedule,
  updateCzdsImportSchedule,
  runCzdsImportNow,
  getCzdsImportRuns,
  getCzdsRunStages,
  type CzdsRunLogEntry,
} from "@/lib/czds-import.functions";

function statusBadge(status: string) {
  const s = status.toLowerCase();
  if (s === "ok" || s === "succeeded")
    return <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">ok</Badge>;
  if (s === "partial")
    return <Badge className="bg-amber-500 text-white hover:bg-amber-500">partial</Badge>;
  if (s === "running")
    return (
      <Badge className="bg-sky-600 text-white hover:bg-sky-600 inline-flex items-center gap-1">
        <Loader2 className="h-3 w-3 animate-spin" /> running
      </Badge>
    );
  if (s === "failed" || s === "error") return <Badge variant="destructive">failed</Badge>;
  if (s === "cancelled")
    return <Badge variant="outline" className="text-muted-foreground">cancelled</Badge>;
  return <Badge variant="outline">{status}</Badge>;
}

function fmt(iso: string | null | undefined) {
  return iso
    ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "—";
}

function RunLogRow({
  run,
  expanded,
  onToggle,
}: {
  run: CzdsRunLogEntry;
  expanded: boolean;
  onToggle: () => void;
}) {
  const getStages = useServerFn(getCzdsRunStages);
  const stagesQ = useQuery({
    queryKey: ["czds-run-stages", run.id],
    queryFn: () => getStages({ data: { runId: run.id } }),
    enabled: expanded,
    refetchInterval: run.status === "running" ? 2500 : false,
  });

  return (
    <>
      <TableRow className="cursor-pointer hover:bg-muted/40" onClick={onToggle}>
        <TableCell className="w-8 p-2">
          {expanded ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </TableCell>
        <TableCell className="text-sm">{fmt(run.startedAt)}</TableCell>
        <TableCell>{statusBadge(run.status)}</TableCell>
        <TableCell className="text-sm text-muted-foreground truncate max-w-[280px]">
          {run.stage ? (
            <>
              <span className="font-medium">{run.stage}</span>
              {run.stageDetail ? ` — ${run.stageDetail}` : ""}
            </>
          ) : (
            "—"
          )}
        </TableCell>
        <TableCell className="text-right tabular-nums">{run.fetched}</TableCell>
        <TableCell className="text-right tabular-nums">{run.newInserted}</TableCell>
        <TableCell className="text-right tabular-nums">{run.duplicatesSkipped}</TableCell>
        <TableCell className="text-right tabular-nums">
          {run.errors.length > 0 ? (
            <span className="text-destructive">{run.errors.length}</span>
          ) : (
            0
          )}
        </TableCell>
      </TableRow>
      {expanded && (
        <TableRow>
          <TableCell colSpan={8} className="bg-muted/30">
            <div className="px-2 py-3 space-y-3">
              <div className="text-xs text-muted-foreground">
                Correlation id:{" "}
                <code className="font-mono">{run.correlationId ?? "—"}</code>
                {run.triggeredBy ? (
                  <> · triggered by {run.triggeredBy.slice(0, 8)}…</>
                ) : (
                  <> · triggered by scheduler</>
                )}
                {run.finishedAt ? <> · finished {fmt(run.finishedAt)}</> : null}
              </div>

              {run.errors.length > 0 && (
                <Alert variant="destructive">
                  <AlertTitle className="flex items-center gap-1">
                    <XCircle className="h-4 w-4" /> {run.errors.length} error(s)
                  </AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc pl-4 space-y-0.5 text-xs">
                      {run.errors.map((e, i) => (
                        <li key={i}>
                          {e.url ? <code className="font-mono">{e.url}</code> : null}
                          {e.url ? " — " : ""}
                          {e.message}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              <div>
                <div className="text-xs font-medium mb-1">Stage timeline</div>
                {stagesQ.isLoading ? (
                  <div className="text-xs text-muted-foreground flex items-center gap-1">
                    <Loader2 className="h-3 w-3 animate-spin" /> Loading stages…
                  </div>
                ) : (stagesQ.data ?? []).length === 0 ? (
                  <div className="text-xs text-muted-foreground">No stage events.</div>
                ) : (
                  <ol className="border-l border-border pl-3 space-y-1.5">
                    {stagesQ.data!.map((s) => (
                      <li key={s.id} className="text-xs">
                        <div className="flex items-baseline gap-2">
                          <span className="text-muted-foreground tabular-nums">
                            {new Date(s.createdAt).toLocaleTimeString()}
                          </span>
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                            {s.stage}
                          </Badge>
                          {s.progressTotal > 0 && (
                            <span className="text-muted-foreground tabular-nums">
                              {s.progressCurrent}/{s.progressTotal}
                            </span>
                          )}
                        </div>
                        {s.detail && (
                          <div className="text-muted-foreground pl-1">{s.detail}</div>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

export function CzdsImportPanel() {
  const qc = useQueryClient();
  const load = useServerFn(getCzdsImportSchedule);
  const save = useServerFn(updateCzdsImportSchedule);
  const runNow = useServerFn(runCzdsImportNow);
  const loadRuns = useServerFn(getCzdsImportRuns);

  const scheduleQ = useQuery({
    queryKey: ["czds-import-schedule"],
    queryFn: () => load(),
    staleTime: 30_000,
  });
  const runsQ = useQuery({
    queryKey: ["czds-import-runs"],
    queryFn: () => loadRuns(),
    refetchInterval: (q) =>
      q.state.data && q.state.data.activeRunId ? 3000 : 15000,
  });

  const [schedule, setSchedule] = useState("0 5 * * *");
  const [enabled, setEnabled] = useState(false);
  const [maxTlds, setMaxTlds] = useState(3);
  const [maxPerTld, setMaxPerTld] = useState(500);
  const [budgetMs, setBudgetMs] = useState(25000);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [tldFilter, setTldFilter] = useState("");

  const cfg = scheduleQ.data;
  useMemo(() => {
    if (!cfg) return;
    if (cfg.schedule) setSchedule(cfg.schedule);
    setEnabled(cfg.config.enabled);
    setMaxTlds(cfg.config.max_tlds);
    setMaxPerTld(cfg.config.max_domains_per_tld);
    setBudgetMs(cfg.config.budget_ms);
  }, [cfg]);

  const saveMut = useMutation({
    mutationFn: () =>
      save({
        data: {
          schedule: schedule.trim(),
          enabled,
          max_tlds: maxTlds,
          max_domains_per_tld: maxPerTld,
          budget_ms: budgetMs,
        },
      }),
    onSuccess: () => {
      toast.success("CZDS schedule saved");
      void qc.invalidateQueries({ queryKey: ["czds-import-schedule"] });
    },
    onError: (e) => toast.error((e as Error).message || "Could not save schedule"),
  });

  const parsedTlds = tldFilter
    .split(/[\s,]+/)
    .map((t) => t.trim().toLowerCase().replace(/^\./, ""))
    .filter((t) => /^[a-z0-9-]{2,63}$/.test(t));

  const runMut = useMutation({
    mutationFn: () =>
      runNow(parsedTlds.length > 0 ? { data: { tlds: parsedTlds } } : undefined),
    onSuccess: (res) => {
      toast.success(
        `Run ${res.status}: ${res.inserted} new, ${res.duplicates} dupes, ${res.errors.length} errors`,
      );
      void qc.invalidateQueries({ queryKey: ["czds-import-runs"] });
    },
    onError: (e) => toast.error((e as Error).message || "Run failed"),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="h-4 w-4" /> CZDS import scheduler
        </CardTitle>
        <CardDescription>
          Automated CZDS zone-file ingestion. Runs are bounded per TLD and by a
          wall-clock budget so a single job stays within worker limits. Manual
          runs and cron runs both log to <code className="text-xs">drop_source_runs</code>{" "}
          with source <code className="text-xs">czds</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 rounded-md border bg-muted/20 p-3 text-xs md:grid-cols-3">
          <div>
            <div className="text-muted-foreground">Current cron</div>
            <div className="font-mono text-sm">{cfg?.schedule ?? "—"}</div>
            <div className="mt-0.5">
              {cfg?.active ? (
                <Badge variant="secondary" className="h-4 text-[10px]">active</Badge>
              ) : (
                <Badge variant="outline" className="h-4 text-[10px]">paused</Badge>
              )}
            </div>
          </div>
          <div>
            <div className="text-muted-foreground">Next run (UTC)</div>
            <div className="font-medium">{fmt(cfg?.next_run_at)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">Enabled</div>
            <div className="font-medium">
              {cfg?.config.enabled ? (
                <span className="inline-flex items-center gap-1 text-emerald-600">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Yes
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <AlertTriangle className="h-3.5 w-3.5" /> No — cron skips runs
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label>Cron expression (UTC, 5 fields)</Label>
            <Input
              value={schedule}
              onChange={(e) => setSchedule(e.target.value)}
              placeholder="0 5 * * *"
              className="font-mono"
            />
            <p className="text-xs text-muted-foreground">
              e.g. <code>0 5 * * *</code> (daily 05:00 UTC), <code>0 */6 * * *</code> (every 6h).
            </p>
          </div>
          <div className="space-y-2">
            <Label className="flex items-center justify-between">
              <span>Scheduler enabled</span>
              <Switch checked={enabled} onCheckedChange={setEnabled} />
            </Label>
            <p className="text-xs text-muted-foreground">
              When off, the cron job still exists but the hook returns
              early without running.
            </p>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-2">
            <Label>Max TLDs per run (1–50)</Label>
            <Input
              type="number"
              min={1}
              max={50}
              value={maxTlds}
              onChange={(e) =>
                setMaxTlds(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
              }
            />
          </div>
          <div className="space-y-2">
            <Label>Max domains per TLD (1–5000)</Label>
            <Input
              type="number"
              min={1}
              max={5000}
              value={maxPerTld}
              onChange={(e) =>
                setMaxPerTld(Math.max(1, Math.min(5000, Number(e.target.value) || 1)))
              }
            />
          </div>
          <div className="space-y-2">
            <Label>Wall-clock budget (ms, 5000–60000)</Label>
            <Input
              type="number"
              min={5000}
              max={60000}
              step={1000}
              value={budgetMs}
              onChange={(e) =>
                setBudgetMs(
                  Math.max(5000, Math.min(60000, Number(e.target.value) || 5000)),
                )
              }
            />
          </div>
        </div>

        <div className="space-y-2 rounded-md border bg-muted/10 p-3">
          <Label htmlFor="czds-tld-filter">Run specific TLDs only (optional)</Label>
          <Input
            id="czds-tld-filter"
            value={tldFilter}
            onChange={(e) => setTldFilter(e.target.value)}
            placeholder="e.g. xyz, shop, .app"
            className="font-mono"
          />
          <p className="text-xs text-muted-foreground">
            Comma- or space-separated. Leave empty to run the full approved set
            (up to <code>max_tlds</code>). TLDs not on your approved list are
            skipped and reported as errors.
            {parsedTlds.length > 0 && (
              <>
                {" "}Will run:{" "}
                <span className="font-mono">
                  {parsedTlds.map((t) => `.${t}`).join(", ")}
                </span>
                .
              </>
            )}
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2">
          <Button
            variant="default"
            onClick={() => runMut.mutate()}
            disabled={runMut.isPending || !!runsQ.data?.activeRunId}
          >
            {runMut.isPending || runsQ.data?.activeRunId ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Play className="mr-1 h-4 w-4" />
            )}
            {runsQ.data?.activeRunId
              ? "Run in progress…"
              : parsedTlds.length > 0
                ? `Run ${parsedTlds.length} TLD${parsedTlds.length === 1 ? "" : "s"} now`
                : "Run import now"}
          </Button>
          <Button
            variant="outline"
            onClick={() => saveMut.mutate()}
            disabled={saveMut.isPending}
          >
            {saveMut.isPending ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-1 h-4 w-4" />
            )}
            Save schedule
          </Button>
        </div>

        <div className="rounded-md border">
          <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/30">
            <div className="text-sm font-medium">Recent runs</div>
            <div className="text-xs text-muted-foreground">
              {runsQ.isFetching ? "Refreshing…" : "Auto-refresh every 15s"}
            </div>
          </div>
          {runsQ.isLoading ? (
            <div className="p-4 text-sm text-muted-foreground flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading runs…
            </div>
          ) : (runsQ.data?.runs.length ?? 0) === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">
              No CZDS runs yet. Click "Run import now" to trigger one.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead>Started</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Stage</TableHead>
                  <TableHead className="text-right">Fetched</TableHead>
                  <TableHead className="text-right">New</TableHead>
                  <TableHead className="text-right">Dupes</TableHead>
                  <TableHead className="text-right">Errors</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runsQ.data!.runs.map((run) => (
                  <RunLogRow
                    key={run.id}
                    run={run}
                    expanded={expanded === run.id}
                    onToggle={() =>
                      setExpanded((cur) => (cur === run.id ? null : run.id))
                    }
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
