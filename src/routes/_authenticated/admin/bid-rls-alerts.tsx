import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AlertTriangle, RefreshCw, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { listBidRlsAlerts, type BidRlsAlertRow } from "@/lib/bid-alerts.functions";

const alertsQuery = queryOptions({
  queryKey: ["admin", "bid-rls-alerts"],
  queryFn: () => listBidRlsAlerts({ data: { limit: 100 } }),
  refetchInterval: 30_000, // poll every 30s so new violations surface without a reload
});

export const Route = createFileRoute("/_authenticated/admin/bid-rls-alerts")({
  loader: ({ context }) => context.queryClient.ensureQueryData(alertsQuery),
  head: () => ({ meta: [{ title: "Bid RLS Alerts — Admin" }] }),
  errorComponent: ({ error }) => (
    <div className="p-6 text-sm text-destructive">Failed to load alerts: {error.message}</div>
  ),
  notFoundComponent: () => <div className="p-6">Not found.</div>,
  component: BidRlsAlertsPage,
});

const LAST_SEEN_KEY = "admin.bid-rls-alerts.last-seen";

function BidRlsAlertsPage() {
  const { data, refetch, isFetching } = useSuspenseQuery(alertsQuery);
  const rows = data.rows as BidRlsAlertRow[];
  const [lastSeen, setLastSeen] = useState<string | null>(null);

  useEffect(() => {
    setLastSeen(localStorage.getItem(LAST_SEEN_KEY));
  }, []);

  const unread = lastSeen ? rows.filter((r) => r.created_at > lastSeen).length : rows.length;

  const markAllRead = () => {
    const now = new Date().toISOString();
    localStorage.setItem(LAST_SEEN_KEY, now);
    setLastSeen(now);
  };

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold flex items-center gap-2">
              <ShieldCheck className="h-6 w-6" /> Bid RLS alerts
            </h1>
            <p className="text-sm text-muted-foreground">
              Every production placeBid failure classified as a row-level-security violation
              on <code>public.bids</code> is recorded here. This page polls every 30s.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {unread > 0 && (
              <Badge variant="destructive" className="gap-1">
                <AlertTriangle className="h-3.5 w-3.5" /> {unread} new
              </Badge>
            )}
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={`h-4 w-4 mr-1 ${isFetching ? "animate-spin" : ""}`} /> Refresh
            </Button>
            <Button size="sm" onClick={markAllRead} disabled={rows.length === 0}>
              Mark all read
            </Button>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
            No RLS violations recorded. 🎉
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left">
                <tr>
                  <th className="px-3 py-2">When</th>
                  <th className="px-3 py-2">Actor</th>
                  <th className="px-3 py-2">Auction</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Code</th>
                  <th className="px-3 py-2">Raw message</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const d = (r.details ? JSON.parse(r.details) : {}) as Record<string, unknown>;
                  const isNew = lastSeen ? r.created_at > lastSeen : true;
                  return (
                    <tr key={r.id} className={`border-t ${isNew ? "bg-destructive/5" : ""}`}>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {new Date(r.created_at).toLocaleString()}
                      </td>
                      <td className="px-3 py-2">{r.actor_email ?? r.actor_id ?? "—"}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.target_id ?? "—"}</td>
                      <td className="px-3 py-2">{String(d.source ?? "—")}</td>
                      <td className="px-3 py-2 font-mono text-xs">{String(d.raw_code ?? "—")}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground max-w-md truncate">
                        {String(d.raw_message ?? "")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
      <SiteFooter />
    </>
  );
}
