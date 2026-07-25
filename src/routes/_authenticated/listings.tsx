import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Plus, Trash2, Edit3, ShieldCheck, ShieldAlert, MessageSquare, Gavel, ShoppingBag, Repeat, Heart, Rocket, Eye, MousePointerClick } from "lucide-react";
import { listMyListings, deleteListing, listMyListingActivity } from "@/lib/marketplace.functions";
import { getMyListingMetrics } from "@/lib/listing-metrics.functions";
import { formatPrice } from "@/lib/format";
import { BoostListingDialog } from "@/components/site/BoostListingDialog";
import { StevieHeading } from "@/components/site/StevieHeading";


export const Route = createFileRoute("/_authenticated/listings")({
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: Listings,
});

function Listings() {
  const listMyListingsFn = useServerFn(listMyListings);
  const listActivityFn = useServerFn(listMyListingActivity);
  const getMetricsFn = useServerFn(getMyListingMetrics);
  const deleteFn = useServerFn(deleteListing);
  const queryClient = useQueryClient();
  const [boostFor, setBoostFor] = useState<{ id: string; domain: string } | null>(null);


  const { data } = useSuspenseQuery({ queryKey: ["my-listings"], queryFn: () => listMyListingsFn() });
  const { data: activityData } = useSuspenseQuery({
    queryKey: ["my-listings", "activity"],
    queryFn: () => listActivityFn(),
    // Poll every 30s so inquiry / purchase status refreshes without a reload.
    refetchInterval: 30_000,
  });
  const activity = activityData.activity;
  const listingIds = data.listings.map((l) => l.id);
  const { data: metricsData } = useSuspenseQuery({
    queryKey: ["my-listings", "metrics", listingIds.join(",")],
    queryFn: () => getMetricsFn({ data: { listingIds } }),
    refetchInterval: 60_000,
  });
  const metrics = metricsData.metrics;

  const del = useMutation({
    mutationFn: async (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Listing deleted");
      queryClient.invalidateQueries({ queryKey: ["my-listings"] });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-7xl px-4 py-14 md:px-8">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Inventory</p>
            <StevieHeading as="h1" title="My listings" className="mt-3 text-5xl" />
            <p className="mt-2 text-sm text-muted-foreground">
              List domains for sale or monthly rent, and track every inquiry and purchase in one place.
            </p>
          </div>
          <Button asChild><Link to="/listings/new"><Plus className="mr-2 h-4 w-4" />New listing</Link></Button>
        </div>

        {data.listings.length === 0 ? (
          <div className="mt-12 rounded-lg border border-dashed border-hairline p-16 text-center">
            <StevieHeading as="h3" title="Your vault is empty." className="text-2xl" />
            <p className="mt-2 text-muted-foreground">List your first domain to reach buyers.</p>
            <Button asChild className="mt-6"><Link to="/listings/new">List a domain</Link></Button>
          </div>
        ) : (
          <div className="mt-8 overflow-x-auto rounded-lg border border-hairline bg-surface">
            <table className="w-full min-w-[900px]">
              <thead>
                <tr className="border-b border-hairline text-left text-xs font-mono uppercase tracking-widest text-muted-foreground">
                  <th className="px-6 py-3">Domain</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Price</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Verification</th>
                  <th className="px-4 py-3">Saves</th>
                  <th className="px-4 py-3">Views</th>
                  <th className="px-4 py-3">Clicks</th>
                  <th className="px-4 py-3">Activity</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {data.listings.map((l) => {
                  const a = activity[l.id];
                  const m = metrics[l.id] ?? { impressions: 0, clicks: 0 };
                  return (
                    <tr key={l.id} className="border-b border-hairline last:border-0">
                      <td className="px-6 py-4 font-mono">{l.domain}</td>
                      <td className="px-4 py-4"><Badge variant="secondary">{l.listing_type}</Badge></td>
                      <td className="px-4 py-4 font-serif">
                        {l.listing_type === "auction" && l.auction ? (
                          <AuctionScheduleCell auction={l.auction} currency={l.currency} />
                        ) : (
                          formatPrice(l.buy_price ?? l.monthly_price ?? l.reserve_price, l.currency)
                        )}
                      </td>
                      <td className="px-4 py-4"><Badge variant={l.status === "active" ? "default" : "outline"}>{l.status}</Badge></td>
                      <td className="px-4 py-4">
                        {l.verification === "verified" ? (
                          <span className="flex items-center gap-1 text-xs text-brass"><ShieldCheck className="h-3.5 w-3.5" />Verified</span>
                        ) : (
                          <span className="flex items-center gap-1 text-xs text-muted-foreground"><ShieldAlert className="h-3.5 w-3.5" />{l.verification}</span>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        {(l.favorites_count ?? 0) > 0 ? (
                          <span
                            className="inline-flex items-center gap-1 text-xs text-foreground"
                            title={`${l.favorites_count} ${l.favorites_count === 1 ? "person has" : "people have"} saved this domain`}
                          >
                            <Heart className="h-3.5 w-3.5 fill-current text-brass" />
                            <span className="tabular-nums">{l.favorites_count}</span>
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        <span
                          className="inline-flex items-center gap-1 text-xs text-foreground"
                          title={`Shown on screen ${m.impressions} time${m.impressions === 1 ? "" : "s"}`}
                        >
                          <Eye className="h-3.5 w-3.5 text-brass" />
                          <span className="tabular-nums">{m.impressions}</span>
                        </span>
                      </td>
                      <td className="px-4 py-4">
                        <span
                          className="inline-flex items-center gap-1 text-xs text-foreground"
                          title={`${m.clicks} click${m.clicks === 1 ? "" : "s"} on the card or its buttons`}
                        >
                          <MousePointerClick className="h-3.5 w-3.5 text-brass" />
                          <span className="tabular-nums">{m.clicks}</span>
                        </span>
                      </td>
                      <td className="px-4 py-4">
                        <ActivityCell activity={a} />
                      </td>
                      <td className="px-4 py-4 text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            title="Boost this listing"
                            onClick={() => setBoostFor({ id: l.id, domain: l.domain })}
                            disabled={l.status !== "active"}
                          >
                            <Rocket className="h-4 w-4" />
                          </Button>
                          <Button size="icon" variant="ghost" asChild title="Analytics"><Link to="/listings/$id/analytics" params={{ id: l.id }}><Eye className="h-4 w-4" /></Link></Button>
                          <Button size="icon" variant="ghost" asChild><Link to="/listings/$id/edit" params={{ id: l.id }}><Edit3 className="h-4 w-4" /></Link></Button>
                          <Button size="icon" variant="ghost" onClick={() => { if (confirm(`Delete ${l.domain}?`)) del.mutate(l.id); }}><Trash2 className="h-4 w-4" /></Button>
                        </div>
                      </td>

                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <SiteFooter />
      {boostFor ? (
        <BoostListingDialog
          open={!!boostFor}
          onOpenChange={(v) => { if (!v) setBoostFor(null); }}
          listingId={boostFor.id}
          listingDomain={boostFor.domain}
        />
      ) : null}
    </div>
  );
}


type Activity = {
  offers_pending: number;
  offers_countered: number;
  offers_accepted: number;
  latest_order: { status: string; amount: number; currency: string; updated_at: string } | null;
  active_rental: { status: string; monthly_amount: number; currency: string; current_period_end: string | null } | null;
  unread_messages: number;
};

function ActivityCell({ activity }: { activity: Activity | undefined }) {
  if (!activity) return <span className="text-xs text-muted-foreground">—</span>;
  const chips: React.ReactNode[] = [];
  if (activity.offers_pending > 0) {
    chips.push(
      <Link key="offers" to="/offers" className="inline-flex items-center gap-1 rounded-full border border-hairline bg-background px-2 py-0.5 text-[11px] hover:text-brass">
        <Gavel className="h-3 w-3" /> {activity.offers_pending} offer{activity.offers_pending === 1 ? "" : "s"}
      </Link>,
    );
  }
  if (activity.offers_countered > 0) {
    chips.push(
      <span key="counter" className="inline-flex items-center gap-1 rounded-full border border-hairline px-2 py-0.5 text-[11px] text-muted-foreground">
        {activity.offers_countered} countered
      </span>,
    );
  }
  if (activity.unread_messages > 0) {
    chips.push(
      <Link key="msgs" to="/messages" className="inline-flex items-center gap-1 rounded-full border border-hairline bg-background px-2 py-0.5 text-[11px] hover:text-brass">
        <MessageSquare className="h-3 w-3" /> {activity.unread_messages} new
      </Link>,
    );
  }
  if (activity.latest_order) {
    const o = activity.latest_order;
    const tone = o.status === "paid" || o.status === "completed" ? "default" : "secondary";
    chips.push(
      <Badge key="order" variant={tone as "default" | "secondary"} className="gap-1">
        <ShoppingBag className="h-3 w-3" /> Sale · {o.status}
      </Badge>,
    );
  }
  if (activity.active_rental) {
    const r = activity.active_rental;
    chips.push(
      <Badge key="rent" variant="secondary" className="gap-1">
        <Repeat className="h-3 w-3" /> Rent · {r.status}
      </Badge>,
    );
  }
  if (chips.length === 0) return <span className="text-xs text-muted-foreground">No activity yet</span>;
  return <div className="flex flex-wrap gap-1.5">{chips}</div>;
}

function AuctionScheduleCell({
  auction,
  currency,
}: {
  auction: { starts_at: string; starting_bid: number; timezone: string | null };
  currency: string;
}) {
  const tz = auction.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  let formatted = "";
  try {
    formatted = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: tz,
      timeZoneName: "short",
    }).format(new Date(auction.starts_at));
  } catch {
    formatted = new Date(auction.starts_at).toLocaleString();
  }
  return (
    <div className="flex flex-col gap-0.5">
      <span
        className="text-sm tabular-nums"
        data-testid="auction-starting-bid"
        data-starting-bid={String(auction.starting_bid)}
      >
        Starting bid {formatPrice(auction.starting_bid, currency)}
      </span>
      <span
        className="text-[11px] text-muted-foreground"
        data-testid="auction-starts-at"
        data-starts-at={auction.starts_at}
        data-timezone={tz}
      >
        Starts {formatted}
      </span>
    </div>
  );
}


