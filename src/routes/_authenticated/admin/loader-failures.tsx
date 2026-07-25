import { Fragment, useRef } from "react";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import {
  useSuspenseQuery,
  queryOptions,
  useQueryClient,
  useQuery,
  useMutation,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { RefreshCw, AlertTriangle, Trash2, Copy, X, Download } from "lucide-react";

import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import {
  listLoaderFailures,
  getLoaderFailureRetention,
  setLoaderFailureRetention,
  pruneLoaderFailuresNow,
} from "@/lib/loader-failure-log.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { HelpTip, PageHelp } from "@/components/admin/HelpTip";

const failuresQuery = (route: string | undefined, correlationId: string | undefined) =>
  queryOptions({
    queryKey: ["loader-failures", route ?? "*", correlationId ?? "*"],
    queryFn: () => listLoaderFailures({ data: { route, correlationId, limit: 200 } }),
  });

const retentionQuery = queryOptions({
  queryKey: ["loader-failures", "retention"],
  queryFn: () => getLoaderFailureRetention(),
});

export const Route = createFileRoute("/_authenticated/admin/loader-failures")({
  validateSearch: (search: Record<string, unknown>) => ({
    cid: typeof search.cid === "string" ? search.cid : undefined,
  }),
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Loader failures — Domainry" }] }),
  loaderDeps: ({ search }) => ({ cid: search.cid }),
  loader: ({ context, deps }) =>
    context.queryClient.ensureQueryData(failuresQuery(deps.cid ? undefined : "/drops", deps.cid)),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">Failed to load: {error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: LoaderFailuresPage,
});

function fmt(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function LoaderFailuresPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [route, setRoute] = useState<string>(search.cid ? "" : "/drops");
  const [correlationId, setCorrelationId] = useState<string>(search.cid ?? "");
  const qc = useQueryClient();
  const opts = failuresQuery(route || undefined, correlationId.trim() || undefined);
  const { data } = useSuspenseQuery(opts);
  const [expanded, setExpanded] = useState<string | null>(search.cid ?? null);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  // Jump: scroll to & highlight the row matching ?cid= once results arrive.
  useEffect(() => {
    if (!search.cid) return;
    const row = rowRefs.current[search.cid];
    if (row) {
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      setExpanded(search.cid);
    }
  }, [search.cid, data.rows]);

  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      toast.success("Correlation ID copied");
    } catch {
      toast.error("Copy failed");
    }
  };

  const jumpToId = (id: string) => {
    const trimmed = id.trim();
    if (!trimmed) return;
    setCorrelationId(trimmed);
    setRoute("");
    navigate({ search: { cid: trimmed } });
  };

  const clearCid = () => {
    setCorrelationId("");
    navigate({ search: { cid: undefined } });
  };

  const exportCsv = () => {
    const rows = data.rows;
    if (rows.length === 0) {
      toast.error("Nothing to export");
      return;
    }
    const headers = [
      "created_at",
      "route",
      "correlation_id",
      "error_name",
      "error_message",
      "duration_ms",
      "url",
      "user_agent",
      "error_stack",
    ];
    const esc = (v: unknown) => {
      if (v == null) return "";
      const s = String(v).replace(/\r?\n/g, " ");
      return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.join(",")];
    for (const r of rows) {
      lines.push([
        r.createdAt,
        r.route,
        r.correlationId,
        r.errorName ?? "",
        r.errorMessage ?? "",
        r.durationMs ?? "",
        r.url ?? "",
        r.userAgent ?? "",
        r.errorStack ?? "",
      ].map(esc).join(","));
    }
    const blob = new Blob(["\ufeff" + lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    a.href = url;
    a.download = `loader-failures-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(`Exported ${rows.length} ${rows.length === 1 ? "row" : "rows"}`);
  };


  // Retention: nightly pg_cron job deletes rows older than N days. Admins can
  // change N (persisted in platform_settings) or trigger an immediate prune.
  const retention = useQuery(retentionQuery);
  const [days, setDays] = useState<string>("");
  useEffect(() => {
    if (retention.data && days === "") setDays(String(retention.data.days));
  }, [retention.data, days]);

  const saveRetention = useMutation({
    mutationFn: (d: number) => setLoaderFailureRetention({ data: { days: d } }),
    onSuccess: (res) => {
      toast.success(`Retention set to ${res.days} days`);
      qc.invalidateQueries({ queryKey: ["loader-failures", "retention"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const pruneNow = useMutation({
    mutationFn: () => pruneLoaderFailuresNow(),
    onSuccess: (res) => {
      toast.success(`Deleted ${res.deleted} old ${res.deleted === 1 ? "row" : "rows"}`);
      qc.invalidateQueries({ queryKey: ["loader-failures"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 max-w-6xl mx-auto w-full px-6 py-10 space-y-6">
        <header className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-1"><h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-destructive" />
              Loader failures
            </h1><PageHelp>Persistent log of route loader crashes with correlation IDs, user agent, and URL — search by correlationId to trace user-reported issues.</PageHelp></div>
            <p className="text-sm text-muted-foreground">
              Persistent log of route loader errors with correlation IDs.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              <Input
                value={route}
                placeholder="Filter by route (e.g. /drops)"
                onChange={(e) => setRoute(e.target.value)}
                className="w-56"
              />
              <HelpTip ariaLabel="Help for route filter">
                Narrows the table to failures whose loader path starts with this value. Leave blank to show every route. Cleared automatically when you search by correlation ID.
              </HelpTip>
            </div>
            <div className="flex items-center gap-1">
              <div className="relative">
                <Input
                  value={correlationId}
                  placeholder="Search correlation ID"
                  onChange={(e) => setCorrelationId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") jumpToId(correlationId);
                  }}
                  className="w-64 font-mono text-xs pr-8"
                />
                {correlationId ? (
                  <button
                    type="button"
                    onClick={clearCid}
                    aria-label="Clear correlation ID"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>
              <HelpTip ariaLabel="Help for correlation ID search">
                Paste the correlation ID from a user's error page or a log line to find the exact failure. Press Enter or click Jump to scroll to and expand the matching row. The × button clears the filter.
              </HelpTip>
            </div>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                onClick={() => jumpToId(correlationId)}
                disabled={!correlationId.trim()}
              >
                Jump
              </Button>
              <HelpTip ariaLabel="Help for Jump button">
                Applies the correlation ID as a URL filter (?cid=…), reloads the list, and scrolls to the matching row with it expanded. Shareable link — send the URL to another admin to open the same failure.
              </HelpTip>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                onClick={exportCsv}
                disabled={data.rows.length === 0}
              >
                <Download className="w-4 h-4 mr-2" />
                Export CSV
              </Button>
              <HelpTip ariaLabel="Help for Export CSV">
                Downloads the currently filtered rows (up to 200) as a CSV including timestamp, route, correlation ID, error name/message, duration, URL, user agent, and stack trace. Useful for sharing with engineers or archiving.
              </HelpTip>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => qc.invalidateQueries({ queryKey: ["loader-failures"] })}
              >
                <RefreshCw className="w-4 h-4 mr-2" />
                Refresh
              </Button>
              <HelpTip ariaLabel="Help for Refresh">
                Re-fetches the failure list from the database. Use after triaging an issue to confirm no new failures have been logged.
              </HelpTip>
            </div>
          </div>

        </header>

        <section className="rounded-lg border border-border/60 p-4 flex flex-wrap items-end gap-3 bg-muted/20">
          <div>
            <div className="flex items-center gap-1 mb-1">
              <label className="block text-xs font-medium text-muted-foreground">
                Retention (days)
              </label>
              <HelpTip ariaLabel="Help for retention window">
                How many days of failure logs to keep. Older rows are auto-deleted every night by the scheduled prune job. Lower = less storage and PII exposure; higher = longer trail for debugging user-reported issues.
              </HelpTip>
            </div>
            <Input
              type="number"
              min={1}
              max={3650}
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className="w-28"
              disabled={retention.isLoading}
            />
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              onClick={() => {
                const n = Number(days);
                if (!Number.isFinite(n) || n < 1) {
                  toast.error("Enter a positive number of days");
                  return;
                }
                saveRetention.mutate(Math.floor(n));
              }}
              disabled={saveRetention.isPending || retention.isLoading}
            >
              Save retention
            </Button>
            <HelpTip ariaLabel="Help for Save retention">
              Persists the retention window to platform settings. Takes effect on the next nightly prune — click Prune now to apply immediately.
            </HelpTip>
          </div>
          <div className="flex-1" />
          <div className="text-xs text-muted-foreground max-w-md">
            Failures older than the retention window are auto-deleted nightly by a
            scheduled job (<span className="font-mono">prune-loader-failure-logs</span>).
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => pruneNow.mutate()}
              disabled={pruneNow.isPending}
            >
              <Trash2 className="w-4 h-4 mr-2" />
              Prune now
            </Button>
            <HelpTip ariaLabel="Help for Prune now">
              Immediately deletes every failure row older than the saved retention window without waiting for the nightly cron. Irreversible.
            </HelpTip>
          </div>
        </section>


        <div className="rounded-lg border border-border/60 overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Route</TableHead>
                <TableHead>Correlation ID</TableHead>
                <TableHead>Error</TableHead>
                <TableHead className="text-right">Duration</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground py-10">
                    No loader failures recorded.
                  </TableCell>
                </TableRow>
              ) : (
                data.rows.map((r) => {
                  const isMatch = search.cid === r.correlationId;
                  return (
                  <Fragment key={r.id}>
                    <TableRow
                      key={r.id}
                      ref={(el) => {
                        rowRefs.current[r.correlationId] = el;
                      }}
                      className={`cursor-pointer ${isMatch ? "bg-primary/10" : ""}`}
                      onClick={() => setExpanded(expanded === r.id ? null : r.id)}
                    >
                      <TableCell className="whitespace-nowrap text-xs">{fmt(r.createdAt)}</TableCell>
                      <TableCell><Badge variant="outline">{r.route}</Badge></TableCell>
                      <TableCell className="font-mono text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate max-w-[220px]">{r.correlationId}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              copyId(r.correlationId);
                            }}
                            className="p-1 text-muted-foreground hover:text-foreground rounded"
                            aria-label="Copy correlation ID"
                            title="Copy correlation ID"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </TableCell>
                      <TableCell className="max-w-md truncate text-xs">
                        <span className="font-medium">{r.errorName ?? "Error"}</span>
                        {r.errorMessage ? `: ${r.errorMessage}` : ""}
                      </TableCell>
                      <TableCell className="text-right text-xs">
                        {r.durationMs != null ? `${r.durationMs}ms` : "—"}
                      </TableCell>

                    </TableRow>
                    {expanded === r.id ? (
                      <TableRow key={`${r.id}-detail`}>
                        <TableCell colSpan={5} className="bg-muted/40">
                          <div className="space-y-2 text-xs">
                            {r.url ? (
                              <div><span className="font-medium">URL:</span> <span className="font-mono break-all">{r.url}</span></div>
                            ) : null}
                            {r.userAgent ? (
                              <div><span className="font-medium">User agent:</span> <span className="font-mono break-all">{r.userAgent}</span></div>
                            ) : null}
                            {r.errorStack ? (
                              <pre className="whitespace-pre-wrap font-mono text-[11px] bg-background p-3 rounded border border-border/60 overflow-auto">
                                {r.errorStack}
                              </pre>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                  );
                })

              )}
            </TableBody>
          </Table>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
