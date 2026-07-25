import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CalendarClock, CheckCircle2, XCircle, Clock, Loader2, Save } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { getDropsSchedule, updateDropsSchedule, getPublicDropsRefreshStatus, setPublicDropsRefreshEnabled } from "@/lib/dropped-domains.functions";

type Frequency = "daily" | "twice_daily" | "hourly" | "weekly" | "custom";

// Compose a 5-field cron expression from the simple UI controls.
function buildCron(freq: Frequency, hour: number, minute: number, weekday: number): string {
  const m = String(Math.max(0, Math.min(59, minute)));
  const h = String(Math.max(0, Math.min(23, hour)));
  switch (freq) {
    case "daily":
      return `${m} ${h} * * *`;
    case "twice_daily":
      return `${m} ${h},${(hour + 12) % 24} * * *`;
    case "hourly":
      return `${m} * * * *`;
    case "weekly":
      return `${m} ${h} * * ${weekday}`;
    case "custom":
      return `${m} ${h} * * *`;
  }
}

// Best-effort reverse of the above so opening the panel shows the current pattern.
function parseCron(expr: string | null | undefined): { freq: Frequency; hour: number; minute: number; weekday: number } {
  const parts = (expr ?? "0 6 * * *").trim().split(/\s+/);
  const [mm = "0", hh = "6", , , dow = "*"] = parts;
  const minute = Number(mm) || 0;
  const weekday = /^\d+$/.test(dow) ? Number(dow) : 0;
  if (hh === "*") return { freq: "hourly", hour: 0, minute, weekday: 0 };
  if (hh.includes(",")) {
    const first = Number(hh.split(",")[0]);
    return { freq: "twice_daily", hour: Number.isFinite(first) ? first : 6, minute, weekday: 0 };
  }
  if (dow !== "*") return { freq: "weekly", hour: Number(hh) || 0, minute, weekday };
  return { freq: "daily", hour: Number(hh) || 6, minute, weekday: 0 };
}

function toLocalHour(utcHour: number): number {
  const d = new Date();
  d.setUTCHours(utcHour, 0, 0, 0);
  return d.getHours();
}
function fromLocalHour(localHour: number): number {
  const d = new Date();
  d.setHours(localHour, 0, 0, 0);
  return d.getUTCHours();
}

function StatusSection({
  lastRunAt,
  lastRunStatus,
  lastRunMessage,
  nextRunAt,
  active,
  fmt,
  relative,
  dataUpdatedAt,
  isFetching,
  onRefresh,
}: {
  lastRunAt: string | null | undefined;
  lastRunStatus: string | null | undefined;
  lastRunMessage: string | null | undefined;
  nextRunAt: string | null | undefined;
  active: boolean | undefined;
  fmt: (iso: string | null | undefined) => string;
  relative: (iso: string | null | undefined) => string | null;
  dataUpdatedAt: number;
  isFetching: boolean;
  onRefresh: () => void;
}) {
  const ok = lastRunStatus === "succeeded";
  const failed = lastRunStatus && !ok;
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="text-sm font-semibold">Status</div>
          {dataUpdatedAt > 0 && (
            <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
              Live · updated {relative(new Date(dataUpdatedAt).toISOString()) ?? "just now"}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={active ? "secondary" : "outline"}>{active ? "Scheduler active" : "Scheduler paused"}</Badge>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={onRefresh}
            disabled={isFetching}
          >
            {isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Refresh"}
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-md border bg-muted/20 p-3">
          <div className="mb-1 flex items-center gap-1.5 text-xs uppercase tracking-wide text-muted-foreground">
            {ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            ) : failed ? (
              <XCircle className="h-3.5 w-3.5 text-destructive" />
            ) : (
              <Clock className="h-3.5 w-3.5" />
            )}
            Last run
          </div>
          <div className="text-sm font-medium">{fmt(lastRunAt)}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {lastRunStatus && (
              <Badge
                variant={ok ? "secondary" : "destructive"}
                className="h-4 px-1.5 text-[10px]"
              >
                {lastRunStatus}
              </Badge>
            )}
            {relative(lastRunAt) && <span>{relative(lastRunAt)}</span>}
          </div>
          {lastRunMessage && (
            <div className="mt-1 truncate text-xs text-muted-foreground" title={lastRunMessage}>
              {lastRunMessage}
            </div>
          )}
        </div>
        <div className="rounded-md border bg-muted/20 p-3">
          <div className="mb-1 flex items-center gap-1.5 text-xs uppercase tracking-wide text-muted-foreground">
            <CalendarClock className="h-3.5 w-3.5" />
            Next scheduled run (UTC)
          </div>
          <div className="text-sm font-medium">{fmt(nextRunAt)}</div>
          {relative(nextRunAt) && (
            <div className="mt-0.5 text-xs text-muted-foreground">{relative(nextRunAt)}</div>
          )}
          {!active && (
            <div className="mt-1 text-xs text-amber-600 dark:text-amber-400">
              Scheduler is paused — next run will not fire automatically.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function DropsSchedulePanel() {
  const qc = useQueryClient();
  const load = useServerFn(getDropsSchedule);
  const save = useServerFn(updateDropsSchedule);
  const loadPublicRefresh = useServerFn(getPublicDropsRefreshStatus);
  const setPublicRefresh = useServerFn(setPublicDropsRefreshEnabled);

  const { data, isLoading, dataUpdatedAt, refetch, isFetching } = useQuery({
    queryKey: ["drops-schedule"],
    queryFn: () => load(),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });
  const publicRefreshQuery = useQuery({
    queryKey: ["public-drops-refresh-status"],
    queryFn: () => loadPublicRefresh(),
  });
  const publicRefreshMutation = useMutation({
    mutationFn: (enabled: boolean) => setPublicRefresh({ data: { enabled } }),
    onSuccess: (res) => {
      toast.success(res.enabled ? "Public refresh button enabled" : "Public refresh button disabled");
      void qc.invalidateQueries({ queryKey: ["public-drops-refresh-status"] });
    },
    onError: (e) => toast.error((e as Error).message || "Could not update"),
  });

  const [tz, setTz] = useState<"utc" | "local">("utc");
  const [freq, setFreq] = useState<Frequency>("daily");
  const [hourUtc, setHourUtc] = useState(6);
  const [minute, setMinute] = useState(0);
  const [weekday, setWeekday] = useState(1);
  const [customCron, setCustomCron] = useState("0 6 * * *");
  const [cap, setCap] = useState(500);

  useEffect(() => {
    if (!data) return;
    const parsed = parseCron(data.schedule);
    setFreq(parsed.freq);
    setHourUtc(parsed.hour);
    setMinute(parsed.minute);
    setWeekday(parsed.weekday);
    setCustomCron(data.schedule || "0 6 * * *");
    setCap(data.import_cap ?? 500);
  }, [data]);

  const displayHour = tz === "local" ? toLocalHour(hourUtc) : hourUtc;
  const cronExpr = useMemo(
    () => (freq === "custom" ? customCron.trim() : buildCron(freq, hourUtc, minute, weekday)),
    [freq, hourUtc, minute, weekday, customCron],
  );

  const mutation = useMutation({
    mutationFn: () => save({ data: { schedule: cronExpr, import_cap: cap } }),
    onSuccess: () => {
      toast.success("Schedule saved");
      void qc.invalidateQueries({ queryKey: ["drops-schedule"] });
    },
    onError: (err) => toast.error((err as Error).message || "Could not save schedule"),
  });

  const localTzLabel = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const fmt = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
  const relative = (iso: string | null | undefined) => {
    if (!iso) return null;
    const diff = new Date(iso).getTime() - Date.now();
    const abs = Math.abs(diff);
    const mins = Math.round(abs / 60000);
    if (mins < 60) return diff >= 0 ? `in ${mins}m` : `${mins}m ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 48) return diff >= 0 ? `in ${hrs}h` : `${hrs}h ago`;
    const days = Math.round(hrs / 24);
    return diff >= 0 ? `in ${days}d` : `${days}d ago`;
  };
  const lastResult = data?.last_import_result;

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="h-4 w-4" />
          Drops schedule
        </CardTitle>
        <CardDescription>
          Controls how often the automated scraper runs and how many candidates it imports each run. Times are
          stored in UTC (pg_cron uses server time). Current schedule:{" "}
          <code className="rounded bg-muted px-1 py-0.5 text-xs">{data?.schedule ?? "—"}</code>{" "}
          <Badge variant={data?.active ? "secondary" : "outline"} className="ml-1 align-middle">
            {data?.active ? "active" : "paused"}
          </Badge>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <StatusSection
          lastRunAt={data?.last_run_at}
          lastRunStatus={data?.last_run_status}
          lastRunMessage={data?.last_run_message}
          nextRunAt={data?.next_run_at}
          active={data?.active}
          fmt={fmt}
          relative={relative}
          dataUpdatedAt={dataUpdatedAt}
          isFetching={isFetching}
          onRefresh={() => void refetch()}
        />


        <div className="grid gap-3 rounded-md border bg-muted/20 p-3 text-xs md:grid-cols-3">
          <div>
            <div className="text-muted-foreground">Last run</div>
            <div className="font-medium">{fmt(data?.last_run_at)}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1 text-muted-foreground">
              {data?.last_run_status && (
                <Badge
                  variant={data.last_run_status === "succeeded" ? "secondary" : "destructive"}
                  className="h-4 px-1.5 text-[10px]"
                >
                  {data.last_run_status}
                </Badge>
              )}
              {relative(data?.last_run_at) && <span>{relative(data?.last_run_at)}</span>}
            </div>
            {data?.last_run_message && (
              <div className="mt-0.5 truncate text-muted-foreground" title={data.last_run_message}>
                {data.last_run_message}
              </div>
            )}
          </div>
          <div>
            <div className="text-muted-foreground">Next run (UTC)</div>
            <div className="font-medium">{fmt(data?.next_run_at)}</div>
            {relative(data?.next_run_at) && (
              <div className="mt-0.5 text-muted-foreground">{relative(data?.next_run_at)}</div>
            )}
          </div>
          <div>
            <div className="text-muted-foreground">Last import result</div>
            {lastResult ? (
              <>
                <div className="font-medium">
                  +{lastResult.new_count ?? 0} new · {lastResult.updated_count ?? 0} refreshed
                </div>
                <div className="mt-0.5 text-muted-foreground">
                  Scanned {lastResult.scanned ?? 0} · considered {lastResult.considered ?? 0}
                </div>
                <div className="text-muted-foreground">{fmt(lastResult.at)}</div>
              </>
            ) : (
              <div className="text-muted-foreground">No manual imports recorded yet.</div>
            )}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label>Frequency</Label>
            <Select value={freq} onValueChange={(v) => setFreq(v as Frequency)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="daily">Once per day</SelectItem>
                <SelectItem value="twice_daily">Twice per day (12h apart)</SelectItem>
                <SelectItem value="hourly">Every hour</SelectItem>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="custom">Custom cron expression</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Import cap (max new/refresh per run, 1–500)</Label>
            <Input
              type="number"
              min={1}
              max={500}
              value={cap}
              onChange={(e) => setCap(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
            />
          </div>
        </div>

        {freq !== "custom" && freq !== "hourly" && (
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label>Time zone</Label>
              <Select value={tz} onValueChange={(v) => setTz(v as "utc" | "local")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="utc">UTC</SelectItem>
                  <SelectItem value="local">Local ({localTzLabel})</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Hour (0–23)</Label>
              <Input
                type="number"
                min={0}
                max={23}
                value={displayHour}
                onChange={(e) => {
                  const raw = Math.max(0, Math.min(23, Number(e.target.value) || 0));
                  setHourUtc(tz === "local" ? fromLocalHour(raw) : raw);
                }}
              />
            </div>
            <div className="space-y-2">
              <Label>Minute (0–59)</Label>
              <Input
                type="number"
                min={0}
                max={59}
                value={minute}
                onChange={(e) => setMinute(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
              />
            </div>
          </div>
        )}

        {freq === "hourly" && (
          <div className="space-y-2 md:w-1/3">
            <Label>Minute of the hour (0–59)</Label>
            <Input
              type="number"
              min={0}
              max={59}
              value={minute}
              onChange={(e) => setMinute(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
            />
          </div>
        )}

        {freq === "weekly" && (
          <div className="space-y-2 md:w-1/3">
            <Label>Day of week</Label>
            <Select value={String(weekday)} onValueChange={(v) => setWeekday(Number(v))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) => (
                  <SelectItem key={i} value={String(i)}>{d}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {freq === "custom" && (
          <div className="space-y-2">
            <Label>Cron expression (5 fields: min hour dom mon dow — UTC)</Label>
            <Input value={customCron} onChange={(e) => setCustomCron(e.target.value)} placeholder="0 6 * * *" />
          </div>
        )}

        <div className="rounded-md border bg-muted/30 p-3 text-xs">
          <div>New schedule: <code className="font-mono">{cronExpr}</code></div>
          <div className="text-muted-foreground">
            Job name: <code>refresh-dropped-domains-daily</code> · Cap: {cap} per run
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            size="sm"
            disabled={isLoading || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Save className="mr-1 h-3 w-3" />}
            Save schedule
          </Button>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/20 p-3">
          <div className="min-w-0">
            <div className="text-sm font-medium">Public "Check for new drops" button</div>
            <p className="text-xs text-muted-foreground">
              Shown on <code>/drops</code>. Server-side rate-limited to 2 requests per IP per 5
              minutes and 10 total site-wide. Turn off to hide the button entirely.
            </p>
          </div>
          <Switch
            checked={publicRefreshQuery.data?.enabled !== false}
            disabled={publicRefreshQuery.isLoading || publicRefreshMutation.isPending}
            onCheckedChange={(v) => publicRefreshMutation.mutate(v)}
            aria-label="Enable public drops refresh button"
          />
        </div>

      </CardContent>
    </Card>
  );
}
