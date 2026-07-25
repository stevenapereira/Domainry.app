import { createFileRoute, redirect } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { RefreshCw, ChevronDown, ChevronRight } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { listWebhookEvents, type WebhookEventRow } from "@/lib/webhook-events.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHelp } from "@/components/admin/HelpTip";

const eventsQuery = queryOptions({
  queryKey: ["webhook-events"],
  queryFn: () => listWebhookEvents({ data: { limit: 100 } }),
});

export const Route = createFileRoute("/_authenticated/admin/webhooks")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Webhook events — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(eventsQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: WebhooksPage,
});

function statusVariant(s: string): "default" | "secondary" | "destructive" | "outline" {
  if (s === "handled") return "default";
  if (s === "error") return "destructive";
  if (s === "ignored") return "outline";
  return "secondary";
}

function WebhooksPage() {
  const { data } = useSuspenseQuery(eventsQuery);
  const qc = useQueryClient();
  const refetch = useServerFn(listWebhookEvents);
  const [refreshing, setRefreshing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refetch({ data: { limit: 100 } });
      await qc.invalidateQueries({ queryKey: ["webhook-events"] });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-5xl py-10">
        <div className="flex items-center justify-between mb-6">
          <div>
            <div className="flex items-center gap-1"><h1 className="text-3xl font-semibold tracking-tight">Webhook events</h1><PageHelp>Incoming and outgoing webhook events (Stripe, affiliates, health probes) with payload, delivery status, and replay.</PageHelp></div>
            <p className="text-muted-foreground text-sm mt-1">
              Latest {data.length} Stripe webhook deliveries. Use to debug payment and rental state.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {data.length === 0 ? (
          <div className="rounded-lg border p-10 text-center text-muted-foreground">
            No webhook events logged yet.
          </div>
        ) : (
          <div className="rounded-lg border divide-y">
            {data.map((ev) => (
              <EventRow key={ev.id} ev={ev} open={openId === ev.id} onToggle={() => setOpenId(openId === ev.id ? null : ev.id)} />
            ))}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

function EventRow({ ev, open, onToggle }: { ev: WebhookEventRow; open: boolean; onToggle: () => void }) {
  return (
    <div className="p-4">
      <button className="w-full flex items-start gap-3 text-left" onClick={onToggle}>
        {open ? <ChevronDown className="h-4 w-4 mt-1 shrink-0" /> : <ChevronRight className="h-4 w-4 mt-1 shrink-0" />}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusVariant(ev.status)}>{ev.status}</Badge>
            <span className="font-mono text-sm">{ev.event_type ?? "—"}</span>
            {ev.environment && <Badge variant="outline" className="text-xs">{ev.environment}</Badge>}
            <span className="text-xs text-muted-foreground ml-auto">
              {new Date(ev.created_at).toLocaleString()}
            </span>
          </div>
          <div className="text-xs text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {ev.event_id && <span className="font-mono">{ev.event_id}</span>}
            {ev.listing_id && <span>listing: {ev.listing_id.slice(0, 8)}…</span>}
            {ev.user_id && <span>user: {ev.user_id.slice(0, 8)}…</span>}
          </div>
          {ev.error_message && (
            <p className="text-xs text-destructive mt-1">{ev.error_message}</p>
          )}
        </div>
      </button>
      {open && ev.payload && (
        <pre className="mt-3 ml-7 rounded bg-muted p-3 text-xs overflow-x-auto max-h-96">
          {(() => {
            try { return JSON.stringify(JSON.parse(ev.payload), null, 2); }
            catch { return ev.payload; }
          })()}
        </pre>
      )}
    </div>
  );
}
