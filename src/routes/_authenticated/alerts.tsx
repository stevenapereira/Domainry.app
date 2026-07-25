import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Bell, BellOff, CheckCheck, TrendingDown, TrendingUp, CircleDot, CircleOff } from "lucide-react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatPrice } from "@/lib/format";
import { listMyWatchAlerts, markWatchAlertsRead } from "@/lib/marketplace.functions";
import { StevieHeading } from "@/components/site/StevieHeading";

export const Route = createFileRoute("/_authenticated/alerts")({
  head: () => ({ meta: [{ title: "Watch alerts · Domainry" }] }),
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: AlertsPage,
});

type Kind =
  | "became_available"
  | "became_unavailable"
  | "buy_price_dropped"
  | "buy_price_increased"
  | "rent_price_dropped"
  | "rent_price_increased"
  | "status_changed";

type AlertRow = {
  id: string;
  listing_id: string;
  kind: Kind;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  read_at: string | null;
  created_at: string;
  listings: {
    id: string;
    domain: string;
    slug: string;
    listing_type: "buy" | "rent" | "auction";
    currency: string;
  } | null;
};

const KIND_META: Record<Kind, { label: string; Icon: typeof Bell; tone: string }> = {
  became_available: { label: "Now available", Icon: CircleDot, tone: "text-emerald-500" },
  became_unavailable: { label: "No longer available", Icon: CircleOff, tone: "text-muted-foreground" },
  buy_price_dropped: { label: "Buy price dropped", Icon: TrendingDown, tone: "text-emerald-500" },
  buy_price_increased: { label: "Buy price increased", Icon: TrendingUp, tone: "text-amber-500" },
  rent_price_dropped: { label: "Rent dropped", Icon: TrendingDown, tone: "text-emerald-500" },
  rent_price_increased: { label: "Rent increased", Icon: TrendingUp, tone: "text-amber-500" },
  status_changed: { label: "Status changed", Icon: Bell, tone: "text-brass" },
};

function summarize(a: AlertRow) {
  const cur = a.listings?.currency ?? "USD";
  const o = a.old_value ?? {};
  const n = a.new_value ?? {};
  switch (a.kind) {
    case "buy_price_dropped":
    case "buy_price_increased":
      return `${formatPrice(Number(o.buy_price), cur)} → ${formatPrice(Number(n.buy_price), cur)}`;
    case "rent_price_dropped":
    case "rent_price_increased":
      return `${formatPrice(Number(o.monthly_price), cur)}/mo → ${formatPrice(Number(n.monthly_price), cur)}/mo`;
    case "became_available":
      return "This domain is back on the market.";
    case "became_unavailable":
      return "This domain is no longer being offered.";
    case "status_changed":
      return `${String(o.status ?? "—")} → ${String(n.status ?? "—")}`;
  }
}

function AlertsPage() {
  const listFn = useServerFn(listMyWatchAlerts);
  const markFn = useServerFn(markWatchAlertsRead);
  const qc = useQueryClient();
  const [onlyUnread, setOnlyUnread] = useState(false);

  const { data } = useSuspenseQuery({
    queryKey: ["watch-alerts", { onlyUnread }],
    queryFn: () => listFn({ data: { onlyUnread, limit: 200 } }),
  });

  const markMut = useMutation({
    mutationFn: async (payload: { ids?: string[]; all?: boolean }) => markFn({ data: payload }),
    onSuccess: (res) => {
      if (res.updated) toast.success(`Marked ${res.updated} as read`);
      qc.invalidateQueries({ queryKey: ["watch-alerts"] });
      qc.invalidateQueries({ queryKey: ["watch-alerts-unread"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const alerts = (data.alerts ?? []) as AlertRow[];
  const unread = data.unread_count ?? 0;

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 py-14 md:px-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <StevieHeading as="h1" title="Watch alerts" className="flex items-center gap-2 text-4xl">
              <><Bell className="h-6 w-6 text-brass" /> Watch alerts</>
            </StevieHeading>
            <p className="mt-2 text-sm text-muted-foreground">
              Price and availability changes on the domains you've saved.
              {unread > 0 && <> · <span className="text-foreground">{unread} unread</span></>}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setOnlyUnread((v) => !v)}>
              {onlyUnread ? <><BellOff className="mr-2 h-4 w-4" /> Show all</> : <><Bell className="mr-2 h-4 w-4" /> Unread only</>}
            </Button>
            <Button
              size="sm"
              disabled={unread === 0 || markMut.isPending}
              onClick={() => markMut.mutate({ all: true })}
            >
              <CheckCheck className="mr-2 h-4 w-4" /> Mark all read
            </Button>
          </div>
        </header>

        {alerts.length === 0 ? (
          <div className="mt-12 rounded-lg border border-hairline bg-surface p-10 text-center">
            <p className="text-muted-foreground">
              {onlyUnread ? "No unread alerts." : "No alerts yet. Save a domain to start watching."}
            </p>
            <Button asChild variant="ghost" className="mt-4">
              <Link to="/favorites">Go to watchlist</Link>
            </Button>
          </div>
        ) : (
          <ul className="mt-8 grid gap-3">
            {alerts.map((a) => {
              const meta = KIND_META[a.kind];
              const Icon = meta.Icon;
              const l = a.listings;
              const isUnread = !a.read_at;
              return (
                <li
                  key={a.id}
                  className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 rounded-lg border border-hairline bg-surface px-5 py-4 ${isUnread ? "ring-1 ring-brass/30" : ""}`}
                >
                  <div className={`rounded-full bg-background p-2 ${meta.tone}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2">
                      {l ? (
                        <Link to="/domains/$slug" params={{ slug: l.slug }} className="break-all font-mono text-base text-foreground hover:text-brass">
                          {l.domain}
                        </Link>
                      ) : (
                        <span className="font-mono text-muted-foreground">deleted listing</span>
                      )}
                      <Badge variant="outline" className="text-[10px] uppercase tracking-widest">{meta.label}</Badge>
                      {isUnread && <span className="text-[10px] uppercase tracking-widest text-brass">New</span>}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{summarize(a)}</p>
                    <p className="mt-1 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                      {new Date(a.created_at).toLocaleString()}
                    </p>
                  </div>
                  <div className="shrink-0">
                    {isUnread && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={markMut.isPending}
                        onClick={() => markMut.mutate({ ids: [a.id] })}
                      >
                        Mark read
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
