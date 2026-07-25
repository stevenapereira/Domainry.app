import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  getCronActivity,
  setCronJobActive,
  setAllCronJobsActive,
  type CronActivityRow,
} from "@/lib/cron-activity.functions";

const activityQuery = queryOptions({
  queryKey: ["admin", "cron-activity"],
  queryFn: () => getCronActivity(),
  refetchInterval: 60_000,
});


export const Route = createFileRoute("/_authenticated/admin/cron-activity")({
  head: () => ({ meta: [{ title: "Cron activity — Domainry" }, { name: "robots", content: "noindex" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(activityQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: CronActivityPage,
});

function fmtMs(v: number | null): string {
  if (v == null) return "—";
  if (v < 1000) return `${Math.round(v)}ms`;
  return `${(v / 1000).toFixed(2)}s`;
}
function fmtWhen(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  const abs = Math.abs(diff);
  const s = Math.round(abs / 1000);
  if (s < 60) return diff >= 0 ? `${s}s ago` : `in ${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return diff >= 0 ? `${m}m ago` : `in ${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return diff >= 0 ? `${h}h ago` : `in ${h}h`;
  return d.toLocaleString();
}
function rate(succ: number, total: number): string {
  if (total === 0) return "—";
  return `${Math.round((succ / total) * 100)}%`;
}

function StatusBadge({ status }: { status: string | null }) {
  if (!status) return <span className="text-muted-foreground">—</span>;
  const ok = status === "succeeded";
  return (
    <Badge variant={ok ? "secondary" : "destructive"} className="font-mono text-[10px]">
      {status}
    </Badge>
  );
}

function CronActivityPage() {
  const { data } = useSuspenseQuery(activityQuery);
  const qc = useQueryClient();
  const rows = data.jobs;
  const total24 = rows.reduce((a, r) => a + r.runs_24h, 0);
  const fail24 = rows.reduce((a, r) => a + r.failed_24h, 0);
  const total7 = rows.reduce((a, r) => a + r.runs_window, 0);
  const fail7 = rows.reduce((a, r) => a + r.failed_window, 0);
  const anyActive = rows.some((r) => r.active);
  const anyPaused = rows.some((r) => !r.active);

  const setOneFn = useServerFn(setCronJobActive);
  const setAllFn = useServerFn(setAllCronJobsActive);

  const toggleOne = useMutation({
    mutationFn: (v: { jobname: string; active: boolean }) => setOneFn({ data: v }),
    onSuccess: (res) => {
      toast.success(`${res.jobname} ${res.active ? "resumed" : "paused"}`);
      qc.invalidateQueries({ queryKey: ["admin", "cron-activity"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleAll = useMutation({
    mutationFn: (active: boolean) => setAllFn({ data: { active } }),
    onSuccess: (res) => {
      toast.success(`${res.changed} job${res.changed === 1 ? "" : "s"} ${res.active ? "resumed" : "paused"}`);
      qc.invalidateQueries({ queryKey: ["admin", "cron-activity"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });


  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 py-16 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Operations</p>
        <div className="flex items-center gap-1">
          <StevieHeading as="h1" title="Cron activity" className="mt-4 text-5xl" />
          <PageHelp>Per-job run counts, durations and success rate for every pg_cron job. New jobs appear automatically.</PageHelp>
        </div>
        <p className="mt-2 text-muted-foreground">
          Auto-refreshes every 60s. Server time: {new Date(data.serverNow).toLocaleString()}.
        </p>

        <div className="mt-8 grid gap-3 sm:grid-cols-4">
          <StatCard label="Jobs tracked" value={rows.length} />
          <StatCard label="Runs (24h)" value={total24} sub={`${fail24} failed`} />
          <StatCard label="Runs (7d)" value={total7} sub={`${fail7} failed`} />
          <StatCard label="Success (7d)" value={rate(total7 - fail7, total7)} />
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!anyActive || toggleAll.isPending}
            onClick={() => {
              if (confirm("Pause ALL active cron jobs? Scheduled work will stop until resumed.")) {
                toggleAll.mutate(false);
              }
            }}
          >
            Pause all
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!anyPaused || toggleAll.isPending}
            onClick={() => toggleAll.mutate(true)}
          >
            Resume all
          </Button>
          <span className="font-mono text-[10px] text-muted-foreground">
            {rows.filter((r) => r.active).length} active · {rows.filter((r) => !r.active).length} paused
          </span>
        </div>

        <section className="mt-6 overflow-x-auto rounded-lg border border-hairline bg-surface">
          <table className="w-full text-sm">
            <thead className="text-left text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
              <tr>
                <th className="p-3">Job</th>
                <th className="p-3">Schedule</th>
                <th className="p-3">24h runs</th>
                <th className="p-3">24h success</th>
                <th className="p-3">24h avg / max</th>
                <th className="p-3">7d runs</th>
                <th className="p-3">7d success</th>
                <th className="p-3">7d avg / max</th>
                <th className="p-3">Last run</th>
                <th className="p-3">Next run</th>
                <th className="p-3">Status</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Row
                  key={r.jobid}
                  r={r}
                  onToggle={(active) => toggleOne.mutate({ jobname: r.jobname, active })}
                  pending={toggleOne.isPending && toggleOne.variables?.jobname === r.jobname}
                />
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={12} className="p-6 text-center text-muted-foreground">No cron jobs configured.</td></tr>
              )}
            </tbody>
          </table>
        </section>


        <p className="mt-4 text-xs text-muted-foreground">
          Duration is measured from run start to end (SQL-only jobs are usually sub-second; HTTP callbacks include the full round-trip).
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}

function Row({ r, onToggle, pending }: { r: CronActivityRow; onToggle: (active: boolean) => void; pending: boolean }) {
  const success24 = r.runs_24h > 0 ? r.succeeded_24h / r.runs_24h : null;
  const success7 = r.runs_window > 0 ? r.succeeded_window / r.runs_window : null;
  return (
    <tr className="border-t border-hairline align-top">
      <td className="p-3">
        <div className="font-mono text-xs">{r.jobname}</div>
        {!r.active && <Badge variant="outline" className="mt-1 font-mono text-[9px]">disabled</Badge>}
      </td>
      <td className="p-3 font-mono text-xs text-muted-foreground">{r.schedule}</td>
      <td className="p-3 font-mono">{r.runs_24h}</td>
      <td className="p-3">
        <div className="font-mono text-xs">{rate(r.succeeded_24h, r.runs_24h)}</div>
        {r.failed_24h > 0 && <div className="font-mono text-[10px] text-destructive">{r.failed_24h} failed</div>}
        {success24 != null && <Bar pct={success24 * 100} />}
      </td>
      <td className="p-3 font-mono text-xs">{fmtMs(r.avg_ms_24h)} / {fmtMs(r.max_ms_24h)}</td>
      <td className="p-3 font-mono">{r.runs_window}</td>
      <td className="p-3">
        <div className="font-mono text-xs">{rate(r.succeeded_window, r.runs_window)}</div>
        {r.failed_window > 0 && <div className="font-mono text-[10px] text-destructive">{r.failed_window} failed</div>}
        {success7 != null && <Bar pct={success7 * 100} />}
      </td>
      <td className="p-3 font-mono text-xs">{fmtMs(r.avg_ms_window)} / {fmtMs(r.max_ms_window)}</td>
      <td className="p-3 text-xs">
        <div>{fmtWhen(r.last_start)}</div>
        {r.last_return_message && (
          <div className="mt-0.5 max-w-[220px] truncate font-mono text-[10px] text-muted-foreground" title={r.last_return_message}>
            {r.last_return_message}
          </div>
        )}
      </td>
      <td className="p-3 text-xs">{r.active ? fmtWhen(r.next_run) : <span className="text-muted-foreground">—</span>}</td>
      <td className="p-3"><StatusBadge status={r.last_status} /></td>
      <td className="p-3">
        <Button
          size="sm"
          variant={r.active ? "outline" : "default"}
          disabled={pending}
          onClick={() => onToggle(!r.active)}
        >
          {pending ? "…" : r.active ? "Pause" : "Resume"}
        </Button>
      </td>
    </tr>
  );
}


function Bar({ pct }: { pct: number }) {
  const tone = pct >= 95 ? "bg-emerald-500" : pct >= 80 ? "bg-brass" : "bg-destructive";
  return (
    <div className="mt-1 h-1 w-24 overflow-hidden rounded bg-hairline">
      <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: number | string; sub?: string }) {
  return (
    <div className="rounded-lg border border-hairline bg-surface p-4">
      <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-1 font-serif text-3xl text-brass">{value}</p>
      {sub && <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{sub}</p>}
    </div>
  );
}
