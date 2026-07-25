import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AlertCircle, RefreshCw, ShieldCheck, X } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { listBidFailures, type BidFailureRow } from "@/lib/bid-failure-log.functions";

type Filters = {
  auctionId: string;
  actorId: string;
  decision: "any" | "retry" | "fail-fast";
  rule: string;
};

const emptyFilters: Filters = { auctionId: "", actorId: "", decision: "any", rule: "any" };

function toInput(f: Filters) {
  return {
    limit: 200,
    auctionId: f.auctionId.trim() || undefined,
    actorId: f.actorId.trim() || undefined,
    decision: f.decision === "any" ? undefined : f.decision,
    rule: f.rule === "any" ? undefined : f.rule,
  };
}

const failuresQuery = (f: Filters) =>
  queryOptions({
    queryKey: ["admin", "bid-failures", f],
    queryFn: () => listBidFailures({ data: toInput(f) }),
    refetchInterval: 30_000,
  });

export const Route = createFileRoute("/_authenticated/admin/bid-failures")({
  loader: ({ context }) => context.queryClient.ensureQueryData(failuresQuery(emptyFilters)),
  head: () => ({ meta: [{ title: "Bid Failures — Admin" }] }),
  errorComponent: ({ error }) => (
    <div className="p-6 text-sm text-destructive">Failed to load bid failures: {error.message}</div>
  ),
  notFoundComponent: () => <div className="p-6">Not found.</div>,
  component: BidFailuresPage,
});

const KNOWN_RULES = [
  "rls",
  "business",
  "auth",
  "feature-disabled",
  "http-status",
  "pg-sqlstate",
  "rate-limit",
  "text-pattern",
  "unknown",
];

function BidFailuresPage() {
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [draft, setDraft] = useState<Filters>(emptyFilters);
  const q = useSuspenseQuery(failuresQuery(filters));
  const qc = useQueryClient();
  const rows = q.data.rows as BidFailureRow[];

  const apply = () => setFilters(draft);
  const clear = () => {
    setDraft(emptyFilters);
    setFilters(emptyFilters);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "bid-failures"] });

  const hasFilter =
    filters.auctionId || filters.actorId || filters.decision !== "any" || filters.rule !== "any";

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold flex items-center gap-2">
              <ShieldCheck className="h-6 w-6" /> Bid failures
            </h1>
            <p className="text-sm text-muted-foreground">
              Recent <code>place_bid</code> failures with classification and correlation IDs.
              Filter by auction or actor. Polls every 30s.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline">{q.data.total} shown</Badge>
            <Button variant="outline" size="sm" onClick={refresh} disabled={q.isFetching}>
              <RefreshCw className={`h-4 w-4 mr-1 ${q.isFetching ? "animate-spin" : ""}`} /> Refresh
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 rounded-lg border p-4 bg-muted/20">
          <div className="md:col-span-2">
            <label className="text-xs font-medium text-muted-foreground">Auction ID</label>
            <Input
              placeholder="uuid…"
              value={draft.auctionId}
              onChange={(e) => setDraft({ ...draft, auctionId: e.target.value })}
              className="font-mono text-xs"
            />
          </div>
          <div className="md:col-span-2">
            <label className="text-xs font-medium text-muted-foreground">Actor ID</label>
            <Input
              placeholder="uuid…"
              value={draft.actorId}
              onChange={(e) => setDraft({ ...draft, actorId: e.target.value })}
              className="font-mono text-xs"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Decision</label>
            <Select
              value={draft.decision}
              onValueChange={(v) => setDraft({ ...draft, decision: v as Filters["decision"] })}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any</SelectItem>
                <SelectItem value="fail-fast">fail-fast</SelectItem>
                <SelectItem value="retry">retry</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Rule</label>
            <Select value={draft.rule} onValueChange={(v) => setDraft({ ...draft, rule: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any</SelectItem>
                {KNOWN_RULES.map((r) => (
                  <SelectItem key={r} value={r}>{r}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-4 flex items-center gap-2">
            <Button size="sm" onClick={apply}>Apply filters</Button>
            {hasFilter && (
              <Button size="sm" variant="ghost" onClick={clear}>
                <X className="h-4 w-4 mr-1" /> Clear
              </Button>
            )}
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
            No bid failures recorded for the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left">
                <tr>
                  <th className="px-3 py-2">When</th>
                  <th className="px-3 py-2">Decision</th>
                  <th className="px-3 py-2">Rule</th>
                  <th className="px-3 py-2">Kind</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Auction</th>
                  <th className="px-3 py-2">Actor</th>
                  <th className="px-3 py-2">Bid CID</th>
                  <th className="px-3 py-2">Request CID</th>
                  <th className="px-3 py-2">Code / status</th>
                  <th className="px-3 py-2">Message</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t align-top">
                    <td className="px-3 py-2 whitespace-nowrap">
                      {new Date(r.created_at).toLocaleString()}
                    </td>
                    <td className="px-3 py-2">
                      <Badge
                        variant={r.decision === "fail-fast" ? "destructive" : "secondary"}
                        className="gap-1"
                      >
                        {r.decision === "fail-fast" && <AlertCircle className="h-3 w-3" />}
                        {r.decision}
                      </Badge>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{r.rule}</div>
                      {r.rule_detail && (
                        <div className="text-xs text-muted-foreground">{r.rule_detail}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs">{r.kind ?? "—"}</td>
                    <td className="px-3 py-2 text-xs">{r.source}</td>
                    <td className="px-3 py-2">
                      {r.auction_id ? (
                        <button
                          className="font-mono text-xs underline hover:no-underline"
                          onClick={() => {
                            const next = { ...emptyFilters, auctionId: r.auction_id! };
                            setDraft(next);
                            setFilters(next);
                          }}
                          title="Filter by this auction"
                        >
                          {r.auction_id.slice(0, 8)}…
                        </button>
                      ) : "—"}
                    </td>
                    <td className="px-3 py-2">
                      {r.actor_id ? (
                        <button
                          className="font-mono text-xs underline hover:no-underline"
                          onClick={() => {
                            const next = { ...emptyFilters, actorId: r.actor_id! };
                            setDraft(next);
                            setFilters(next);
                          }}
                          title="Filter by this actor"
                        >
                          {r.actor_id.slice(0, 8)}…
                        </button>
                      ) : "—"}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{r.bid_cid ?? "—"}</td>
                    <td className="px-3 py-2 font-mono text-xs">{r.request_cid ?? "—"}</td>
                    <td className="px-3 py-2 font-mono text-xs whitespace-nowrap">
                      {r.code ?? "—"}
                      {r.status != null && <> / {r.status}</>}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground max-w-md">
                      <div className="line-clamp-2">{r.raw_message ?? ""}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
      <SiteFooter />
    </>
  );
}
