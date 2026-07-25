import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import { PlayCircle, CheckCircle2, AlertOctagon, AlertTriangle, ExternalLink, Download, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StevieHeading } from "@/components/site/StevieHeading";
import {
  runSmokeChecks,
  runSingleSmokeCheck,
  type SmokeCheckResult,
  type SmokeCheckReport,
} from "@/lib/smoke-checks.functions";


function triggerDownload(filename: string, mime: string, body: string) {
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = Array.isArray(v) ? v.join(" | ") : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function reportToCsv(report: SmokeCheckReport): string {
  const headers = [
    "path",
    "label",
    "critical",
    "ok",
    "status",
    "ms",
    "bytes",
    "expects_coming_soon",
    "saw_coming_soon",
    "preview_wall_detected",
    "preview_wall_location",
    "verified_url",
    "findings",
    "content_type",
    "cache_control",
    "server",
    "title",
    "h1",
    "meta_description",
    "canonical",
    "og_title",
    "og_image",
    "screenshot_url",
  ];
  const rows = report.results.map((r) => [
    r.path,
    r.label,
    r.critical,
    r.ok,
    r.status ?? "",
    r.ms,
    r.bytes,
    r.expects_coming_soon ?? "",
    r.saw_coming_soon,
    r.preview_wall_detected,
    r.preview_wall_location ?? "",
    r.verified_url,
    r.findings,
    r.response_headers?.content_type ?? "",
    r.response_headers?.cache_control ?? "",
    r.response_headers?.server ?? "",
    r.dom?.title ?? "",
    r.dom?.h1 ?? "",
    r.dom?.meta_description ?? "",
    r.dom?.canonical ?? "",
    r.dom?.og_title ?? "",
    r.dom?.og_image ?? "",
    r.screenshot_url ?? "",
  ]);
  const meta = `# origin,${csvCell(report.origin)}\n# generated_at,${csvCell(report.generated_at)}\n# passed,${report.totals.passed},failed,${report.totals.failed},warned,${report.totals.warned},total,${report.totals.total}\n`;
  return meta + [headers.join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n");
}


export const Route = createFileRoute("/_authenticated/admin/smoke-checks")({
  head: () => ({
    meta: [
      { title: "Smoke checks — Admin" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SmokeChecksPage,
});

function StatusBadge({ r }: { r: SmokeCheckResult }) {
  if (r.ok) {
    return (
      <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="mr-1 h-3 w-3" /> OK
      </Badge>
    );
  }
  if (r.critical) {
    return (
      <Badge variant="outline" className="border-destructive/30 bg-destructive/10 text-destructive">
        <AlertOctagon className="mr-1 h-3 w-3" /> FAIL
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
      <AlertTriangle className="mr-1 h-3 w-3" /> WARN
    </Badge>
  );
}

function SmokeChecksPage() {
  const fetcher = useServerFn(runSmokeChecks);
  const singleFetcher = useServerFn(runSingleSmokeCheck);
  const m = useMutation({
    mutationFn: () => fetcher(),
  });
  const [overrides, setOverrides] = useState<Record<string, SmokeCheckResult>>({});
  const [rerunning, setRerunning] = useState<Record<string, boolean>>({});
  const [rerunError, setRerunError] = useState<Record<string, string>>({});

  const baseReport = m.data;
  const report: SmokeCheckReport | undefined = baseReport
    ? (() => {
        const merged = baseReport.results.map((r) => overrides[r.path] ?? r);
        const failed = merged.filter((r) => !r.ok && r.critical).length;
        const warned = merged.filter((r) => !r.ok && !r.critical).length;
        const passed = merged.filter((r) => r.ok).length;
        return {
          ...baseReport,
          results: merged,
          totals: { total: merged.length, passed, failed, warned },
        };
      })()
    : undefined;

  async function rerunOne(path: string) {
    setRerunning((s) => ({ ...s, [path]: true }));
    setRerunError((s) => {
      const { [path]: _drop, ...rest } = s;
      return rest;
    });
    try {
      const result = await singleFetcher({ data: { path } });
      setOverrides((s) => ({ ...s, [path]: result }));
    } catch (e) {
      setRerunError((s) => ({ ...s, [path]: (e as Error).message }));
    } finally {
      setRerunning((s) => ({ ...s, [path]: false }));
    }
  }

  return (
    <div className="container max-w-5xl py-10">
      <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Admin</p>

          <StevieHeading as="h1" title="Smoke checks" className="mt-3 text-3xl md:text-4xl" />
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Server-side fetch of every critical page against the current build. Confirms 2xx
            status, no swallowed SSR errors, expected text, and matches each page's Coming Soon
            visibility. Run this from the preview environment before publishing.
          </p>
        </div>
        <Button onClick={() => m.mutate()} disabled={m.isPending}>
          <PlayCircle className={`mr-2 h-4 w-4 ${m.isPending ? "animate-pulse" : ""}`} />
          {m.isPending ? "Running…" : "Run smoke checks"}
        </Button>
      </header>

      {m.error && (
        <div className="mb-6 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Failed to run: {(m.error as Error).message}
        </div>
      )}

      {!report && !m.isPending && (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          No results yet. Click <strong>Run smoke checks</strong> to probe every critical route.
        </div>
      )}

      {report && (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-2">
            <Badge variant="outline">{report.totals.total} routes</Badge>
            <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              {report.totals.passed} passed
            </Badge>
            <Badge variant="outline" className="border-destructive/30 bg-destructive/10 text-destructive">
              {report.totals.failed} critical failures
            </Badge>
            <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
              {report.totals.warned} warnings
            </Badge>
            <span className="ml-auto text-xs text-muted-foreground">
              {report.origin} · {new Date(report.generated_at).toLocaleString()}
            </span>
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const ts = report.generated_at.replace(/[:.]/g, "-");
                  triggerDownload(
                    `smoke-checks-${ts}.json`,
                    "application/json",
                    JSON.stringify(report, null, 2),
                  );
                }}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" /> JSON
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const ts = report.generated_at.replace(/[:.]/g, "-");
                  triggerDownload(
                    `smoke-checks-${ts}.csv`,
                    "text/csv;charset=utf-8",
                    reportToCsv(report),
                  );
                }}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" /> CSV
              </Button>
            </div>

          </div>

          <div className="overflow-hidden rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left">Route</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 text-right">HTTP</th>
                  <th className="px-3 py-2 text-right">Time</th>
                  <th className="px-3 py-2 text-right">Size</th>
                  <th className="px-3 py-2 text-left">Findings</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {report.results.map((r) => (
                  <tr key={r.path} className={!r.ok ? "bg-destructive/[0.03]" : undefined}>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <a
                          href={`${report.origin}${r.path}`}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium hover:underline"
                        >
                          {r.label}
                        </a>
                        <ExternalLink className="h-3 w-3 text-muted-foreground" />
                        {r.critical && (
                          <Badge variant="outline" className="text-[10px]">
                            critical
                          </Badge>
                        )}
                        {r.expects_coming_soon && (
                          <Badge variant="outline" className="text-[10px]">
                            expects Coming Soon
                          </Badge>
                        )}
                      </div>
                      <code className="text-[10px] text-muted-foreground">{r.path}</code>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col items-start gap-1.5">
                        <StatusBadge r={r} />
                        {!r.ok && r.critical && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs"
                              onClick={() => rerunOne(r.path)}
                              disabled={rerunning[r.path]}
                            >
                              <RefreshCw
                                className={`mr-1 h-3 w-3 ${rerunning[r.path] ? "animate-spin" : ""}`}
                              />
                              {rerunning[r.path] ? "Re-running…" : "Re-run"}
                            </Button>
                            {rerunError[r.path] && (
                              <span className="text-[10px] text-destructive">
                                {rerunError[r.path]}
                              </span>
                            )}
                            {overrides[r.path] && !rerunError[r.path] && (
                              <span className="text-[10px] text-muted-foreground">
                                re-run just now
                              </span>
                            )}
                          </>

                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.status ?? "—"}</td>

                    <td className="px-3 py-3 text-right tabular-nums">{r.ms} ms</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {(r.bytes / 1024).toFixed(1)} kB
                    </td>
                    <td className="px-3 py-3">
                      {r.findings.length === 0 ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : (
                        <ul className="space-y-0.5 text-xs">
                          {r.findings.map((f, i) => (
                            <li key={i} className={r.critical ? "text-destructive" : "text-amber-700 dark:text-amber-300"}>
                              • {f}
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
                        <div>
                          <span className="font-medium">Verified:</span>{" "}
                          <code className="break-all">{r.verified_url}</code>
                        </div>
                        {r.response_headers?.content_type && (
                          <div>
                            <span className="font-medium">Content-Type:</span>{" "}
                            {r.response_headers.content_type}
                            {r.response_headers.cache_control && (
                              <>
                                {" · "}
                                <span className="font-medium">Cache:</span>{" "}
                                {r.response_headers.cache_control}
                              </>
                            )}
                          </div>
                        )}
                        {r.dom && (
                          <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                            {r.dom.title && (
                              <span>
                                <span className="font-medium">title:</span>{" "}
                                {r.dom.title.slice(0, 60)}
                              </span>
                            )}
                            {r.dom.h1 && (
                              <span>
                                <span className="font-medium">h1:</span>{" "}
                                {r.dom.h1.slice(0, 50)}
                              </span>
                            )}
                            <span>
                              <span className="font-medium">selectors:</span>{" "}
                              {[
                                r.dom.root_present && "#root",
                                r.dom.main_present && "main",
                                r.dom.nav_present && "nav",
                                r.dom.footer_present && "footer",
                              ]
                                .filter(Boolean)
                                .join(", ") || "none"}
                            </span>
                            <span>
                              <span className="font-medium">counts:</span> a×
                              {r.dom.link_count} · button×{r.dom.button_count} · form×
                              {r.dom.form_count} · img×{r.dom.img_count} · script×
                              {r.dom.script_count}
                            </span>
                          </div>
                        )}
                        {r.screenshot_url && (
                          <div className="pt-1">
                            <div className="mb-1 font-medium text-destructive">
                              Failure screenshot (thum.io)
                            </div>
                            <a
                              href={r.screenshot_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-block"
                            >
                              <img
                                src={r.screenshot_url}
                                alt={`Screenshot of ${r.verified_url}`}
                                loading="lazy"
                                className="max-h-64 rounded border border-border"
                              />
                            </a>
                          </div>
                        )}
                        {r.html_excerpt && (
                          <details className="pt-1">
                            <summary className="cursor-pointer font-medium">
                              HTML excerpt (first 1.5 kB)
                            </summary>
                            <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 text-[10px] leading-tight">
                              {r.html_excerpt}
                            </pre>
                          </details>
                        )}
                      </div>
                    </td>

                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
