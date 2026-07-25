import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, XCircle, AlertCircle, RefreshCw, Clock, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getCronHealth, testAvailabilityCron, type CronJobHealth, type TestCronResult } from "@/lib/cron-health.functions";


function fmt(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function relTime(iso: string | null, now: Date): string {
  if (!iso) return "";
  const diff = new Date(iso).getTime() - now.getTime();
  const abs = Math.abs(diff);
  const sec = Math.round(abs / 1000);
  const min = Math.round(sec / 60);
  const hr = Math.round(min / 60);
  const day = Math.round(hr / 24);
  let v: string;
  if (sec < 60) v = `${sec}s`;
  else if (min < 60) v = `${min}m`;
  else if (hr < 48) v = `${hr}h`;
  else v = `${day}d`;
  return diff < 0 ? `${v} ago` : `in ${v}`;
}

function JobRow({ job, now }: { job: CronJobHealth; now: Date }) {
  const succeeded = job.lastStatus === "succeeded";
  return (
    <div className="rounded-md border p-4 space-y-2 bg-card/40">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-medium">{job.jobname}</div>
          <div className="text-xs text-muted-foreground font-mono">
            {job.schedule} · {job.method === "http" ? "HTTP" : "SQL"}
            {!job.active && " · disabled"}
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          {job.method === "http" && (
            job.authOk ? (
              <Badge variant="outline" className="gap-1 border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3 w-3" /> auth ok
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1 border-red-500/40 text-red-600 dark:text-red-400">
                <XCircle className="h-3 w-3" /> auth mismatch
              </Badge>
            )
          )}
          {job.lastStatus && (
            <Badge variant={succeeded ? "secondary" : "destructive"} className="gap-1">
              {succeeded ? <CheckCircle2 className="h-3 w-3" /> : <AlertCircle className="h-3 w-3" />}
              {job.lastStatus}
            </Badge>
          )}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 text-sm">
        <div>
          <span className="text-muted-foreground">Last run: </span>
          <span>{fmt(job.lastStart)}</span>
          {job.lastStart && (
            <span className="text-muted-foreground text-xs ml-1">({relTime(job.lastStart, now)})</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Clock className="h-3 w-3 text-muted-foreground" />
          <span className="text-muted-foreground">Next run: </span>
          <span>{fmt(job.nextRun)}</span>
          {job.nextRun && (
            <span className="text-muted-foreground text-xs">({relTime(job.nextRun, now)})</span>
          )}
        </div>
      </div>
      {job.url && (
        <div className="text-xs text-muted-foreground font-mono break-all">{job.url}</div>
      )}
      {job.method === "http" && !job.authOk && (
        <p className="text-xs text-red-600 dark:text-red-400">
          {!job.hasSecret
            ? "This job command has no x-cron-secret header — requests will be rejected as 401."
            : "The x-cron-secret in this job does not match the CRON_SECRET env var. Reschedule the job with the current secret or update the env var."}
        </p>
      )}
    </div>
  );
}

export function CronHealthPanel() {
  const qc = useQueryClient();
  const fetchFn = useServerFn(getCronHealth);
  const testFn = useServerFn(testAvailabilityCron);
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ["cron-health"],
    queryFn: () => fetchFn(),
    refetchInterval: 60_000,
  });
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestCronResult | null>(null);

  const runTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await testFn();
      setTestResult(r);
      qc.invalidateQueries({ queryKey: ["cron-health"] });
    } catch (e) {
      setTestResult({
        ok: false,
        status: 0,
        durationMs: 0,
        url: "",
        bodyPreview: "",
        error: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTesting(false);
    }
  };


  const now = new Date();

  return (
    <section className="mt-10">
      <div className="flex items-end justify-between mb-2 gap-4">
        <div>
          <h2 className="text-xl font-semibold">Cron health</h2>
          <p className="text-muted-foreground text-sm">
            Scheduled background jobs, their next run, and whether the shared <code>x-cron-secret</code> matches the
            server env.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={runTest}
            disabled={testing}
          >
            <Zap className={`h-4 w-4 mr-2 ${testing ? "animate-pulse" : ""}`} />
            {testing ? "Testing…" : "Test availability cron"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => qc.invalidateQueries({ queryKey: ["cron-health"] })}
            disabled={isFetching}
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {testResult && (
        <div
          className={`mb-3 rounded-md border p-3 text-sm ${
            testResult.ok
              ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
              : "border-red-500/40 text-red-600 dark:text-red-400"
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            {testResult.ok ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
            HTTP {testResult.status || "ERR"} · {testResult.durationMs}ms
            {testResult.status === 401 && " · x-cron-secret mismatch"}
          </div>
          {testResult.url && (
            <div className="mt-1 font-mono text-xs break-all opacity-80">{testResult.url}</div>
          )}
          {testResult.error && (
            <div className="mt-1 font-mono text-xs">{testResult.error}</div>
          )}
          {testResult.bodyPreview && (
            <pre className="mt-2 max-h-40 overflow-auto rounded bg-muted/40 p-2 font-mono text-xs whitespace-pre-wrap">
              {testResult.bodyPreview}
            </pre>
          )}
        </div>
      )}


      {error && (
        <div className="rounded-md border border-red-500/40 p-4 text-sm text-red-600 dark:text-red-400">
          {(error as Error).message}
        </div>
      )}

      {isLoading && !data ? (
        <div className="rounded-md border p-6 text-sm text-muted-foreground">Loading…</div>
      ) : data ? (
        <>
          {!data.cronSecretConfigured && (
            <div className="mb-3 rounded-md border border-amber-500/40 p-3 text-sm text-amber-700 dark:text-amber-400">
              <strong>CRON_SECRET is not set on the server.</strong> All HTTP cron endpoints will reject requests as
              401 until this env secret is configured.
            </div>
          )}
          <div className="space-y-3">
            {data.jobs.map((j) => (
              <JobRow key={j.jobid} job={j} now={now} />
            ))}
            {data.jobs.length === 0 && (
              <div className="rounded-md border p-6 text-sm text-muted-foreground">No scheduled jobs.</div>
            )}
          </div>

          {data.recentHttp.length > 0 && (
            <details className="mt-4 rounded-md border p-4 text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                Recent outbound HTTP responses ({data.recentHttp.length})
              </summary>
              <ul className="mt-3 space-y-1 font-mono text-xs">
                {data.recentHttp.map((r) => (
                  <li key={r.id} className="flex gap-3">
                    <span
                      className={
                        r.status_code && r.status_code >= 200 && r.status_code < 300
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-red-600 dark:text-red-400"
                      }
                    >
                      {r.status_code ?? "ERR"}
                    </span>
                    <span className="text-muted-foreground">{fmt(r.created)}</span>
                    {r.error_msg && <span className="text-muted-foreground truncate">{r.error_msg}</span>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : null}
    </section>
  );
}
