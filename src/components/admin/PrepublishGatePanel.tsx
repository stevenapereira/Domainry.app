import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, ShieldAlert, Loader2, PlayCircle, Radar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  runSmokeChecks,
  runPublishedSmokeChecks,
  type SmokeCheckReport,
} from "@/lib/smoke-checks.functions";
import {
  getPrepublishChecklist,
  type PrepublishReport,
} from "@/lib/prepublish.functions";

type Blocker = { id: string; title: string; detail: string; source: "smoke" | "checklist" | "post-publish" };

/**
 * "Pre-publish gate" — runs smoke checks + prepublish checklist in one click
 * and produces a single go/no-go verdict. Publishing is blocked while any
 * critical smoke target fails or any checklist item is severity=critical.
 *
 * After a passing gate, a *post-publish* smoke check re-validates the same
 * critical routes directly against the live published origin so the verdict
 * is confirmed against real live HTML — not just the preview build.
 */
export function PrepublishGatePanel() {
  const runSmoke = useServerFn(runSmokeChecks);
  const runChecklist = useServerFn(getPrepublishChecklist);
  const runPublished = useServerFn(runPublishedSmokeChecks);
  const [running, setRunning] = useState(false);
  const [smoke, setSmoke] = useState<SmokeCheckReport | null>(null);
  const [checklist, setChecklist] = useState<PrepublishReport | null>(null);
  const [ranAt, setRanAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [published, setPublished] = useState<SmokeCheckReport | null>(null);
  const [publishedRunning, setPublishedRunning] = useState(false);
  const [publishedError, setPublishedError] = useState<string | null>(null);
  const autoRanForRef = useRef<string | null>(null);


  const blockers: Blocker[] = [];
  if (smoke) {
    for (const r of smoke.results) {
      if (r.critical && !r.ok) {
        blockers.push({
          source: "smoke",
          id: `smoke:${r.path}`,
          title: `Critical route failing — ${r.label} (${r.path})`,
          detail: r.findings.join("; ") || `HTTP ${r.status ?? "no response"} in ${r.ms}ms`,
        });
      }
    }
  }
  if (checklist) {
    for (const it of checklist.items) {
      if (it.severity === "critical") {
        blockers.push({
          source: "checklist",
          id: `checklist:${it.id}`,
          title: it.title,
          detail: it.detail,
        });
      }
    }
  }

  const hasRun = !!ranAt;
  const ok = hasRun && blockers.length === 0 && !error;

  async function run() {
    setRunning(true);
    setError(null);
    setPublished(null);
    setPublishedError(null);
    try {
      const [s, c] = await Promise.all([runSmoke(), runChecklist()]);
      setSmoke(s);
      setChecklist(c);
      setRanAt(new Date().toISOString());
    } catch (e) {
      setError((e as Error).message || "Gate failed to run");
    } finally {
      setRunning(false);
    }
  }

  async function verifyPublished() {
    setPublishedRunning(true);
    setPublishedError(null);
    try {
      const r = await runPublished({ data: {} });
      setPublished(r);
    } catch (e) {
      setPublishedError((e as Error).message || "Post-publish verification failed");
    } finally {
      setPublishedRunning(false);
    }
  }

  // Auto-run the post-publish verification once per passing gate result.
  useEffect(() => {
    if (!ok || !ranAt) return;
    if (autoRanForRef.current === ranAt) return;
    autoRanForRef.current = ranAt;
    void verifyPublished();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ok, ranAt]);

  if (published) {
    for (const r of published.results) {
      if (r.critical && !r.ok) {
        blockers.push({
          source: "post-publish",
          id: `post-publish:${r.path}`,
          title: `Live route failing — ${r.label} (${r.path})`,
          detail: r.findings.join("; ") || `HTTP ${r.status ?? "no response"} in ${r.ms}ms`,
        });
      }
    }
  }
  const publishedOk = published && published.totals.failed === 0;


  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="mb-3 flex items-center gap-3">
        <ShieldAlert className="h-5 w-5 text-primary" />
        <div className="flex-1">
          <h2 className="text-base font-semibold">Pre-publish gate</h2>
          <p className="text-xs text-muted-foreground">
            Runs smoke checks + checklist and blocks publishing on any critical failure.
          </p>
        </div>
        <Button onClick={run} disabled={running} size="sm">
          {running ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Running…
            </>
          ) : (
            <>
              <PlayCircle className="mr-2 h-4 w-4" />
              {hasRun ? "Re-run gate" : "Run gate"}
            </>
          )}
        </Button>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {hasRun && !error && ok && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-4">
          <div className="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-5 w-5" /> Safe to publish
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {smoke?.totals.passed}/{smoke?.totals.total} routes healthy · no critical checklist
            items. Last run {new Date(ranAt!).toLocaleTimeString()}.
          </p>
        </div>
      )}

      {hasRun && !error && ok && (
        <div className="mt-3 rounded-md border bg-background/60 p-4">
          <div className="mb-2 flex items-center gap-2">
            <Radar className="h-4 w-4 text-primary" />
            <span className="text-sm font-medium">Post-publish verification</span>
            <span className="text-xs text-muted-foreground">
              re-checks Home + Auth on the live published origin
            </span>
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={verifyPublished}
              disabled={publishedRunning}
            >
              {publishedRunning ? (
                <>
                  <Loader2 className="mr-2 h-3 w-3 animate-spin" />
                  Verifying…
                </>
              ) : published ? (
                "Re-verify"
              ) : (
                "Verify now"
              )}
            </Button>
          </div>
          {publishedError && (
            <p className="text-xs text-destructive">{publishedError}</p>
          )}
          {published && (
            <div
              className={
                "rounded-md border p-3 text-xs " +
                (publishedOk
                  ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300"
                  : "border-destructive/40 bg-destructive/5 text-destructive")
              }
            >
              <div className="mb-1 flex items-center gap-2 font-medium">
                {publishedOk ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" /> Live origin verified
                  </>
                ) : (
                  <>
                    <ShieldAlert className="h-4 w-4" /> Live origin failing —{" "}
                    {published.totals.failed} critical
                  </>
                )}
              </div>
              <p className="text-muted-foreground">{published.origin}</p>
              <ul className="mt-2 space-y-1">
                {published.results.map((r) => (
                  <li key={r.path} className="flex items-start gap-2">
                    {r.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3 w-3 text-emerald-600" />
                    ) : (
                      <ShieldAlert className="mt-0.5 h-3 w-3 text-destructive" />
                    )}
                    <span>
                      <span className="font-medium">{r.label}</span>{" "}
                      <span className="text-muted-foreground">
                        ({r.path}) · HTTP {r.status ?? "—"} · {r.ms}ms
                      </span>
                      {r.findings.length > 0 && (
                        <span className="block text-[11px]">{r.findings.join("; ")}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!published && !publishedRunning && !publishedError && (
            <p className="text-xs text-muted-foreground">
              Runs automatically after a passing gate. Click <strong>Verify now</strong> to re-check
              at any time.
            </p>
          )}
        </div>
      )}


      {hasRun && !error && !ok && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4">
          <div className="flex items-center gap-2 font-medium text-destructive">
            <ShieldAlert className="h-5 w-5" /> Publish blocked — {blockers.length} critical
            issue{blockers.length === 1 ? "" : "s"}
          </div>
          <ul className="mt-3 space-y-2">
            {blockers.map((b) => (
              <li
                key={b.id}
                className="rounded-md border border-destructive/30 bg-background/60 p-3 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{b.title}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {b.source}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{b.detail}</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            Fix each blocker above, then re-run the gate before publishing.
          </p>
        </div>
      )}
    </div>
  );
}
