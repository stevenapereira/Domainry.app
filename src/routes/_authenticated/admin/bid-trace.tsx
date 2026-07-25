import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { Search, GitBranch, ShieldCheck, Copy } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { traceBid, type BidTraceResult, type TraceEvent } from "@/lib/bid-trace.functions";

const searchSchema = z.object({ cid: z.string().optional() });

export const Route = createFileRoute("/_authenticated/admin/bid-trace")({
  validateSearch: (s) => searchSchema.parse(s),
  head: () => ({ meta: [{ title: "Bid trace — Admin" }] }),
  errorComponent: ({ error }) => (
    <div className="p-6 text-sm text-destructive">Failed to load bid trace: {error.message}</div>
  ),
  notFoundComponent: () => <div className="p-6">Not found.</div>,
  component: BidTracePage,
});

const sourceStyles: Record<TraceEvent["source"], string> = {
  bid_failure_log: "bg-destructive/10 text-destructive border-destructive/30",
  bid_idempotency: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  audit_logs: "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30",
  bids: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
};

function BidTracePage() {
  const { cid: initial } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [cid, setCid] = useState(initial ?? "");
  const [result, setResult] = useState<BidTraceResult | null>(null);

  const run = useMutation({
    mutationFn: (value: string) => traceBid({ data: { cid: value } }),
    onSuccess: (r) => setResult(r),
  });

  const submit = () => {
    const v = cid.trim();
    if (!v) return;
    navigate({ search: { cid: v }, replace: true });
    run.mutate(v);
  };

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <GitBranch className="h-6 w-6" /> Bid trace
          </h1>
          <p className="text-sm text-muted-foreground">
            Enter a <code>bid_cid</code>, <code>request_cid</code>, or idempotency key (UUID) to see
            the full attempt timeline across failures, idempotency replays, audit log entries, and
            accepted bids.
          </p>
        </div>

        <div className="flex gap-2 rounded-lg border p-3 bg-muted/20">
          <Input
            value={cid}
            onChange={(e) => setCid(e.target.value)}
            placeholder="bid_cid, request_cid, or idempotency uuid…"
            className="font-mono text-xs"
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
          <Button onClick={submit} disabled={run.isPending || cid.trim().length < 4}>
            <Search className="h-4 w-4 mr-1" /> Trace
          </Button>
        </div>

        {run.isError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {(run.error as Error).message}
          </div>
        )}

        {result && <TraceView result={result} />}
      </main>
      <SiteFooter />
    </>
  );
}

function TraceView({ result }: { result: BidTraceResult }) {
  const { events, counts, cid } = result;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="gap-1">
          <ShieldCheck className="h-3 w-3" /> {cid}
        </Badge>
        <Badge variant="secondary">{events.length} events</Badge>
        <Badge className={sourceStyles.bid_failure_log}>{counts.failures} failures</Badge>
        <Badge className={sourceStyles.bid_idempotency}>{counts.idempotency} idempotency</Badge>
        <Badge className={sourceStyles.audit_logs}>{counts.audit} audit</Badge>
        <Badge className={sourceStyles.bids}>{counts.bids} accepted</Badge>
      </div>

      {events.length === 0 ? (
        <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          No events found for this correlation ID.
        </div>
      ) : (
        <ol className="relative border-s ps-6 space-y-4">
          {events.map((e, i) => (
            <li key={i} className="relative">
              <span className="absolute -start-[7px] top-2 h-3 w-3 rounded-full bg-background border-2 border-foreground/60" />
              <div className="rounded-lg border p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted-foreground font-mono">
                    {new Date(e.at).toLocaleString()}
                  </span>
                  <Badge className={sourceStyles[e.source]} variant="outline">
                    {e.source}
                  </Badge>
                  <Badge variant="secondary">{e.kind}</Badge>
                </div>
                <div className="text-sm">{e.summary}</div>
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground select-none flex items-center gap-1">
                    <Copy className="h-3 w-3" /> raw details
                  </summary>
                  <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 text-[11px] leading-relaxed">
                    {JSON.stringify(e.details, null, 2)}
                  </pre>
                </details>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
