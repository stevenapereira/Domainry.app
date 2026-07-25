import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Loader2, RefreshCw, AlertTriangle, ExternalLink, CheckCircle2, XCircle } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { listRdapFailures, retryRdapForIds, type RdapFailureRow } from "@/lib/dropped-domains.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";


import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
const failuresQuery = queryOptions({
  queryKey: ["rdap-failures"],
  queryFn: () => listRdapFailures({ data: { limit: 300 } }),
});

export const Route = createFileRoute("/_authenticated/admin/rdap-failures")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "RDAP failures — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(failuresQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">Failed to load: {error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: RdapFailuresPage,
});

function statusVariant(status: string | null): "destructive" | "secondary" | "outline" {
  if (!status) return "outline";
  if (status === "429") return "destructive";
  if (status.startsWith("5")) return "destructive";
  if (status === "timeout" || status === "error") return "destructive";
  return "secondary";
}

function fmtTime(iso: string | null): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function RdapFailuresPage() {
  const { data } = useSuspenseQuery(failuresQuery);
  const qc = useQueryClient();
  const retryFn = useServerFn(retryRdapForIds);
  const listFn = useServerFn(listRdapFailures);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; current?: string } | null>(null);
  const [summary, setSummary] = useState<{
    attempted: number;
    checked: number;
    taken: number;
    resolved: { id: string; domain: string }[];
    stillFailing: { id: string; domain: string; status: string | null; error: string | null }[];
  } | null>(null);

  const rows = data.rows;
  const allSelected = rows.length > 0 && selected.size === rows.length;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(rows.map((r) => r.id)));
  };

  const invalidate = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["rdap-failures"] }),
      qc.invalidateQueries({ queryKey: ["dropped-domains-admin"] }),
      qc.invalidateQueries({ queryKey: ["dropped-domains"] }),
    ]);

  const retry = async (ids: string[]) => {
    if (ids.length === 0) return;
    const attemptedIds = new Set(ids);
    const domainById = new Map(rows.map((r) => [r.id, r.domain] as const));
    setBusy(true);
    setProgress({ done: 0, total: ids.length });
    const CHUNK = 25;
    let checked = 0;
    let taken = 0;
    try {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const chunk = ids.slice(i, i + CHUNK);
        setProgress({
          done: i,
          total: ids.length,
          current: domainById.get(chunk[0]) ?? undefined,
        });
        try {
          const res = await retryFn({ data: { ids: chunk } });
          checked += res.checked ?? 0;
          taken += res.taken ?? 0;
        } catch (e) {
          toast.error(
            `Batch ${i / CHUNK + 1} failed: ${e instanceof Error ? e.message : "unknown"}`,
          );
        }
        setProgress({ done: Math.min(i + chunk.length, ids.length), total: ids.length });
      }

      // Re-fetch failures to compute per-domain outcome
      const fresh = await listFn({ data: { limit: 500 } });
      const stillFailingById = new Map<string, RdapFailureRow>(
        fresh.rows.filter((r) => attemptedIds.has(r.id)).map((r) => [r.id, r]),
      );
      const resolved: { id: string; domain: string }[] = [];
      const stillFailing: {
        id: string;
        domain: string;
        status: string | null;
        error: string | null;
      }[] = [];
      for (const id of ids) {
        const domain = domainById.get(id) ?? id;
        const f = stillFailingById.get(id);
        if (f) {
          stillFailing.push({
            id,
            domain: f.domain,
            status: f.rdap_last_status,
            error: f.rdap_last_error,
          });
        } else {
          resolved.push({ id, domain });
        }
      }
      setSummary({ attempted: ids.length, checked, taken, resolved, stillFailing });
      toast.success(
        `Retried ${ids.length} · ${resolved.length} resolved · ${stillFailing.length} still failing`,
      );
      setSelected(new Set());
      await invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Retry failed");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const counts = useMemo(() => {
    const by = new Map<string, number>();
    for (const r of rows) {
      const k = r.rdap_last_status ?? "unknown";
      by.set(k, (by.get(k) ?? 0) + 1);
    }
    return [...by.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);


  return (
    <div>
      <SiteHeader />
      <section>
        <div className="mx-auto max-w-7xl px-4 pb-8 pt-16 md:px-8 md:pt-24">
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Diagnostics</p>
          <div className="flex items-center gap-1"><StevieHeading as="h1" title="RDAP failures" className="mt-4 text-3xl md:text-5xl" /><PageHelp>RDAP registry lookups that failed after retries — inspect the error, retry, or exclude the TLD from future warmups.</PageHelp></div>
          <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
            Approved dropped domains whose last RDAP attempt returned 429, a 5xx,
            a timeout, or a network error. Retry manually here, or use the bulk
            controls in{" "}
            <Link to="/admin/drops" className="underline">
              /admin/drops
            </Link>{" "}
            to sweep everything on a schedule.
          </p>
        </div>
      </section>

      <section>
        <div className="mx-auto max-w-7xl px-4 pb-24 md:px-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <span>{rows.length} failing</span>
              {counts.map(([k, n]) => (
                <Badge key={k} variant={statusVariant(k)} className="font-mono">
                  {k} · {n}
                </Badge>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">{selected.size} selected</span>
              <Button size="sm" variant="outline" onClick={() => invalidate()} disabled={busy}>
                <RefreshCw className="mr-1 h-3 w-3" /> Refresh
              </Button>
              <Button
                size="sm"
                disabled={busy || selected.size === 0}
                onClick={() => retry([...selected])}
              >
                {busy ? (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="mr-1 h-3 w-3" />
                )}
                Retry selected ({selected.size})
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || rows.length === 0}
                onClick={() => retry(rows.map((r) => r.id))}
                title="Retry every visible failing row (chunked in batches of 25)"
              >
                Retry all ({rows.length})
              </Button>
            </div>
          </div>

          {progress && (
            <div className="mb-4 rounded-md border border-border/60 bg-card/40 p-3">
              <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-2">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Retrying {progress.done} / {progress.total}
                  {progress.current ? (
                    <span className="font-mono text-foreground">· {progress.current}</span>
                  ) : null}
                </span>
                <span>
                  {progress.total > 0
                    ? Math.round((progress.done / progress.total) * 100)
                    : 0}
                  %
                </span>
              </div>
              <Progress
                value={progress.total > 0 ? (progress.done / progress.total) * 100 : 0}
              />
            </div>
          )}


          {rows.length === 0 ? (
            <div className="rounded-md border border-border/60 bg-card/40 p-10 text-center text-sm text-muted-foreground">
              No failing RDAP lookups. 🎉
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border/60 bg-card/40">
              <table className="w-full text-sm">
                <thead className="border-b border-border/60 bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="w-10 px-3 py-2">
                      <Checkbox checked={allSelected} onCheckedChange={toggleAll} />
                    </th>
                    <th className="px-3 py-2 text-left">Domain</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-left">Error</th>
                    <th className="px-3 py-2 text-left">Last attempt</th>
                    <th className="px-3 py-2 text-left">Reg date</th>
                    <th className="w-10 px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b border-border/40 last:border-0">
                      <td className="px-3 py-2">
                        <Checkbox
                          checked={selected.has(r.id)}
                          onCheckedChange={() => toggle(r.id)}
                        />
                      </td>
                      <td className="px-3 py-2 font-mono">{r.domain}</td>
                      <td className="px-3 py-2">
                        <Badge variant={statusVariant(r.rdap_last_status)} className="font-mono">
                          {r.rdap_last_status ?? "—"}
                        </Badge>
                      </td>
                      <td className="max-w-xs truncate px-3 py-2 text-xs text-muted-foreground" title={r.rdap_last_error ?? ""}>
                        {r.rdap_last_error ?? "—"}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {fmtTime(r.rdap_last_attempt_at)}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {r.registered_at ? new Date(r.registered_at).toLocaleDateString() : "—"}
                      </td>
                      <td className="px-3 py-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => retry([r.id])}
                          title="Retry this domain"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="mt-4 text-xs text-muted-foreground">
            Tip: 429s mean rdap.org is rate-limiting us — retries use exponential
            backoff and respect <span className="font-mono">Retry-After</span>.
            If failures persist, wait a minute and try again.{" "}
            <a
              href="https://about.rdap.org/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 underline"
            >
              rdap.org <ExternalLink className="h-3 w-3" />
            </a>
          </p>
        </div>
      </section>

      <Dialog open={!!summary} onOpenChange={(o) => !o && setSummary(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Retry summary</DialogTitle>
            <DialogDescription>
              {summary
                ? `Attempted ${summary.attempted} · ${summary.checked} checked · ${summary.taken} newly taken`
                : null}
            </DialogDescription>
          </DialogHeader>
          {summary && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-md border border-border/60 bg-card/40 p-3">
                  <div className="flex items-center gap-2 text-emerald-600">
                    <CheckCircle2 className="h-4 w-4" />
                    <span className="font-medium">Resolved</span>
                  </div>
                  <div className="mt-1 text-2xl font-serif">{summary.resolved.length}</div>
                </div>
                <div className="rounded-md border border-border/60 bg-card/40 p-3">
                  <div className="flex items-center gap-2 text-destructive">
                    <XCircle className="h-4 w-4" />
                    <span className="font-medium">Still failing</span>
                  </div>
                  <div className="mt-1 text-2xl font-serif">{summary.stillFailing.length}</div>
                </div>
              </div>

              {summary.resolved.length > 0 && (
                <div>
                  <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">
                    Resolved ({summary.resolved.length})
                  </div>
                  <div className="max-h-40 overflow-y-auto rounded-md border border-border/60 bg-card/40 p-2 text-xs font-mono">
                    {summary.resolved.map((r) => (
                      <div key={r.id}>{r.domain}</div>
                    ))}
                  </div>
                </div>
              )}

              {summary.stillFailing.length > 0 && (
                <div>
                  <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">
                    Still failing ({summary.stillFailing.length})
                  </div>
                  <div className="max-h-56 overflow-y-auto rounded-md border border-border/60 bg-card/40 p-2 text-xs">
                    {summary.stillFailing.map((r) => (
                      <div key={r.id} className="flex items-start gap-2 py-1">
                        <Badge variant={statusVariant(r.status)} className="font-mono">
                          {r.status ?? "—"}
                        </Badge>
                        <span className="font-mono">{r.domain}</span>
                        {r.error && (
                          <span className="text-muted-foreground truncate" title={r.error}>
                            — {r.error}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSummary(null)}>
              Close
            </Button>
            {summary && summary.stillFailing.length > 0 && (
              <Button
                onClick={() => {
                  const ids = summary.stillFailing.map((r) => r.id);
                  setSummary(null);
                  retry(ids);
                }}
                disabled={busy}
              >
                <RefreshCw className="mr-1 h-3 w-3" />
                Retry still failing ({summary.stillFailing.length})
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SiteFooter />
    </div>

  );
}
