import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  getBackupSchedule,
  setBackupSchedule,
  runScheduledBackupNow,
  type BackupSchedule,
} from "@/lib/backup.functions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Loader2, Clock, Play, AlertTriangle, CheckCircle2 } from "lucide-react";

const CRON_PRESETS: Array<{ label: string; value: string }> = [
  { label: "Every hour", value: "0 * * * *" },
  { label: "Every 6 hours", value: "0 */6 * * *" },
  { label: "Daily at 03:00 UTC", value: "0 3 * * *" },
  { label: "Weekly (Sunday 03:00 UTC)", value: "0 3 * * 0" },
];

type LastRun = { started_at: string | null; phase: string | null; message: string | null } | null;

export function BackupSchedulePanel() {
  const load = useServerFn(getBackupSchedule);
  const save = useServerFn(setBackupSchedule);
  const runNow = useServerFn(runScheduledBackupNow);

  const [cfg, setCfg] = useState<BackupSchedule | null>(null);
  const [lastRun, setLastRun] = useState<LastRun>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningNow, setRunningNow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const r = await load();
      const { last_run, ...schedule } = r;
      setCfg(schedule);
      setLastRun(last_run);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
     
  }, []);

  async function onSave() {
    if (!cfg) return;
    setSaving(true);
    setError(null);
    setInfo(null);
    try {
      const r = await save({ data: cfg });
      setCfg(r.schedule);
      setInfo(cfg.enabled ? "Scheduled backup enabled." : "Scheduled backup disabled.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function onRunNow() {
    setRunningNow(true);
    setError(null);
    setInfo(null);
    try {
      const r = await runNow();
      setInfo(
        r.ok
          ? `Backup created: ${r.filename} (${r.bytes.toLocaleString()} bytes)`
          : "Backup finished with issues — check the event log.",
      );
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunningNow(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Clock className="h-4 w-4" />
          Backup schedule
        </CardTitle>
        <CardDescription>
          Run automatic backups at a chosen interval and optionally restrict to a UTC time
          window. Archives are stored in the private <code>backups</code> bucket and pruned
          by the retention policy.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading || !cfg ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between rounded-md border p-3">
              <div>
                <div className="font-medium">Enable scheduled backups</div>
                <div className="text-xs text-muted-foreground">
                  When on, pg_cron will POST the backup hook on the configured schedule.
                </div>
              </div>
              <Switch
                checked={cfg.enabled}
                onCheckedChange={(v) => setCfg({ ...cfg, enabled: v })}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="backup-cron">Cron expression (UTC)</Label>
                <Input
                  id="backup-cron"
                  value={cfg.cron}
                  onChange={(e) => setCfg({ ...cfg, cron: e.target.value })}
                  placeholder="0 3 * * *"
                />
                <div className="flex flex-wrap gap-1">
                  {CRON_PRESETS.map((p) => (
                    <Button
                      key={p.value}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setCfg({ ...cfg, cron: p.value })}
                    >
                      {p.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label>Only run within UTC hour window (optional)</Label>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={0}
                    max={23}
                    placeholder="Start"
                    value={cfg.window_start_hour ?? ""}
                    onChange={(e) =>
                      setCfg({
                        ...cfg,
                        window_start_hour: e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                  <span className="text-xs text-muted-foreground">to</span>
                  <Input
                    type="number"
                    min={0}
                    max={23}
                    placeholder="End"
                    value={cfg.window_end_hour ?? ""}
                    onChange={(e) =>
                      setCfg({
                        ...cfg,
                        window_end_hour: e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="text-xs text-muted-foreground">
                  Runs triggered outside the window are skipped. Leave blank to run whenever the
                  cron fires.
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-md border p-3">
              <Checkbox
                id="backup-inc-storage"
                checked={cfg.include_storage}
                onCheckedChange={(v) => setCfg({ ...cfg, include_storage: v === true })}
              />
              <Label htmlFor="backup-inc-storage" className="text-sm">
                Include uploads (Storage buckets) in each scheduled archive
              </Label>
            </div>

            {lastRun && (
              <div className="rounded-md border p-3 text-xs text-muted-foreground">
                <div className="font-medium text-foreground">Last scheduled run</div>
                <div>
                  {lastRun.started_at ? new Date(lastRun.started_at).toLocaleString() : "—"} ·{" "}
                  {lastRun.phase ?? "unknown"}
                </div>
                {lastRun.message && <div className="mt-1">{lastRun.message}</div>}
              </div>
            )}

            {error && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Save failed</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {info && !error && (
              <Alert>
                <CheckCircle2 className="h-4 w-4" />
                <AlertDescription>{info}</AlertDescription>
              </Alert>
            )}

            <div className="flex flex-wrap gap-2">
              <Button onClick={onSave} disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save schedule
              </Button>
              <Button variant="outline" onClick={onRunNow} disabled={runningNow}>
                {runningNow ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Play className="mr-2 h-4 w-4" />
                )}
                Run scheduled backup now
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
