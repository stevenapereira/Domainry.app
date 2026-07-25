import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery, useSuspenseInfiniteQuery, queryOptions } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Gavel, MessageSquare, Repeat, Tag, Plus, Sparkles, Heart, Bell, ShoppingBag, ArrowRight, Clock, AlertTriangle, HeartOff, BellOff, RefreshCw, Rocket, Eye, MousePointerClick, Globe } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { listMyListings, listMyBids, listMyOffers, listMyListingActivity, listMyFavorites, listMyWatchAlerts, listMyThreads } from "@/lib/marketplace.functions";
import { getMyListingMetrics } from "@/lib/listing-metrics.functions";
import { getMyHistory, type OrderRow, type RentalRow } from "@/lib/history.functions";
import { listMyBoostHistory, listMyAffectedListingsForAddon, type BoostHistoryEntry, type AffectedListingRow } from "@/lib/promotions.functions";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { formatPrice } from "@/lib/format";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { checkIsAdmin } from "@/lib/admin.functions";
import { useQuery } from "@tanstack/react-query";
import { StevieHeading } from "@/components/site/StevieHeading";


const AuthHealthCard = lazy(() =>
  import("@/components/AuthHealthCard").then((m) => ({ default: m.AuthHealthCard })),
);
const ValuationHealthCard = lazy(() =>
  import("@/components/ValuationHealthCard").then((m) => ({ default: m.ValuationHealthCard })),
);
const HumbleworthLiveBadge = lazy(() =>
  import("@/components/HumbleworthLiveBadge").then((m) => ({ default: m.HumbleworthLiveBadge })),
);

const dashQuery = () =>
  queryOptions({
    queryKey: ["dashboard"],
    queryFn: async () => {
      const l = useServerFn(listMyListings);
      const b = useServerFn(listMyBids);
      const o = useServerFn(listMyOffers);
      const [listings, bids, offers] = await Promise.all([l(), b(), o()]);
      return { listings: listings.listings, bids: bids.bids, offers };
    },
  });

export const Route = createFileRoute("/_authenticated/dashboard")({
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: Dashboard,
});

function Dashboard() {
  return <DashboardInner />;
}

function DashboardInner() {
  const listMyListingsFn = useServerFn(listMyListings);
  const listMyBidsFn = useServerFn(listMyBids);
  const listMyOffersFn = useServerFn(listMyOffers);
  const listActivityFn = useServerFn(listMyListingActivity);

  const listings = useSuspenseQuery({
    queryKey: ["my-listings"],
    queryFn: () => listMyListingsFn(),
  });
  const bids = useSuspenseQuery({
    queryKey: ["my-bids"],
    queryFn: () => listMyBidsFn(),
  });
  const offers = useSuspenseQuery({
    queryKey: ["my-offers"],
    queryFn: () => listMyOffersFn(),
  });
  const activity = useSuspenseQuery({
    queryKey: ["my-listings", "activity"],
    queryFn: () => listActivityFn(),
    refetchInterval: 30_000,
  });
  const listFavoritesFn = useServerFn(listMyFavorites);
  const listAlertsFn = useServerFn(listMyWatchAlerts);
  const getHistoryFn = useServerFn(getMyHistory);
  const listThreadsFn = useServerFn(listMyThreads);
  const favorites = useSuspenseQuery({
    queryKey: ["my-favorites"],
    queryFn: () => listFavoritesFn(),
  });
  const [alertsInterval, setAlertsInterval] = useState<number>(() => {
    if (typeof window === "undefined") return 20_000;
    const v = Number(window.localStorage.getItem("dashboard.alertsInterval"));
    return Number.isFinite(v) && v >= 0 ? v : 20_000;
  });
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem("dashboard.alertsInterval", String(alertsInterval));
    }
  }, [alertsInterval]);
  const alerts = useSuspenseQuery({
    queryKey: ["watch-alerts", { onlyUnread: false, limit: 8 }],
    queryFn: () => listAlertsFn({ data: { onlyUnread: false, limit: 8 } }),
    refetchInterval: alertsInterval > 0 ? alertsInterval : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const history = useSuspenseQuery({
    queryKey: ["my-history"],
    queryFn: () => getHistoryFn(),
  });
  const threads = useSuspenseQuery({
    queryKey: ["my-threads"],
    queryFn: () => listThreadsFn(),
    refetchInterval: 60_000,
  });
  const listBoostsFn = useServerFn(listMyBoostHistory);
  const BOOST_PAGE_SIZE = 10;
  const [boostStatus, setBoostStatus] = useState<"all" | "active" | "expired">("all");
  const boosts = useSuspenseInfiniteQuery({
    queryKey: ["my-boost-history", BOOST_PAGE_SIZE, boostStatus],
    queryFn: ({ pageParam }) =>
      listBoostsFn({
        data: { limit: BOOST_PAGE_SIZE, offset: pageParam as number, status: boostStatus },
      }),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset,
    refetchInterval: 60_000,
  });

  const listingIds = listings.data.listings.map((l) => l.id);
  const getMetricsFn = useServerFn(getMyListingMetrics);
  const metricsQ = useSuspenseQuery({
    queryKey: ["my-listings", "metrics", listingIds.join(",")],
    queryFn: () => getMetricsFn({ data: { listingIds } }),
    refetchInterval: 60_000,
  });
  const totalImpressions = Object.values(metricsQ.data.metrics).reduce((n, m) => n + m.impressions, 0);
  const totalClicks = Object.values(metricsQ.data.metrics).reduce((n, m) => n + m.clicks, 0);



  const active = listings.data.listings.filter((l) => l.status === "active");
  const drafts = listings.data.listings.filter((l) => l.status === "draft");
  const acts = Object.values(activity.data.activity);
  const openInquiries = acts.reduce((n, a) => n + a.offers_pending + a.offers_countered + a.unread_messages, 0);
  const sales = acts.filter((a) => a.latest_order && (a.latest_order.status === "paid" || a.latest_order.status === "completed")).length;
  const rentedOut = acts.filter((a) => a.active_rental && (a.active_rental.status === "active" || a.active_rental.status === "past_due")).length;

  const purchased = history.data.orders.filter((o) => o.role === "buyer" && (o.status === "paid" || o.status === "completed"));
  const rentedIn = history.data.rentals.filter((r) => r.role === "renter" && (r.status === "active" || r.status === "past_due" || r.status === "trialing"));
  const rentedPastDue = rentedIn.filter((r) => r.status === "past_due").length;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unreadMsgs = (threads.data.messages as any[]).filter((m) => m.recipient_id && !m.read_at).length;


  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-7xl px-4 py-14 md:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Your vault</p>
            <StevieHeading as="h1" title="Dashboard" className="mt-3 text-5xl md:text-6xl" />
          </div>
          <div className="flex gap-2">
            <Button asChild size="lg" variant="outline"><Link to="/portfolio"><Globe className="mr-2 h-4 w-4" />My Domains</Link></Button>
            <Button asChild size="lg"><Link to="/listings/new"><Plus className="mr-2 h-4 w-4" />New listing</Link></Button>
          </div>
        </div>

        <div className="mt-10 grid gap-4 md:grid-cols-3 lg:grid-cols-6">
          <Stat icon={ShoppingBag} label="Owned" value={purchased.length} />
          <Stat icon={Repeat} label="Renting" value={rentedIn.length} tone={rentedPastDue > 0 ? "warn" : undefined} />
          <Stat icon={Heart} label="Favorites" value={favorites.data.favorites.length} />
          <Stat icon={Tag} label="Active listings" value={active.length} />
          <Stat icon={MessageSquare} label="Unread messages" value={unreadMsgs} />
          <Stat icon={Bell} label="Alerts" value={alerts.data.unread_count ?? 0} />
        </div>

        <AcquiredWidget purchased={purchased} rented={rentedIn} />

        <div className="mt-10 grid gap-4 md:grid-cols-3 lg:grid-cols-6">
          <Stat icon={Tag} label="Drafts" value={drafts.length} />
          <Stat icon={MessageSquare} label="Open inquiries" value={openInquiries} />
          <Stat icon={Gavel} label="My bids" value={bids.data.bids.length} />
          <Stat icon={Repeat} label="Rented out" value={rentedOut} />
          <Stat icon={Eye} label="Views" value={totalImpressions} />
          <Stat icon={MousePointerClick} label="Clicks" value={totalClicks} />
        </div>



        <div className="mt-12 grid gap-8 lg:grid-cols-2">
          <Panel title="Recent listings" cta={{ to: "/listings", label: "All listings" }}>
            {listings.data.listings.length === 0 ? (
              <Empty label="No listings yet." action={{ to: "/listings/new", label: "List a domain" }} />
            ) : (
              <ul className="divide-y divide-hairline">
                {listings.data.listings.slice(0, 6).map((l) => {
                  const m = metricsQ.data.metrics[l.id] ?? { impressions: 0, clicks: 0 };
                  return (
                    <li key={l.id} className="flex items-center justify-between py-3">
                      <div>
                        <p className="font-mono text-base">{l.domain}</p>
                        <p className="text-xs uppercase tracking-widest text-muted-foreground">{l.status} · {l.listing_type}</p>
                        <p className="mt-1 flex items-center gap-3 text-[11px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1"><Eye className="h-3 w-3 text-brass" /><span className="tabular-nums">{m.impressions}</span> views</span>
                          <span className="inline-flex items-center gap-1"><MousePointerClick className="h-3 w-3 text-brass" /><span className="tabular-nums">{m.clicks}</span> clicks</span>
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-serif">{formatPrice(l.buy_price ?? l.monthly_price ?? l.reserve_price, l.currency)}</p>
                        <Link to="/listings/$id/edit" params={{ id: l.id }} className="text-xs text-brass hover:underline">Manage</Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel title="Offers received" cta={{ to: "/offers", label: "All offers" }}>
            {offers.data.received.length === 0 ? (
              <Empty label="No offers yet." />
            ) : (
              <ul className="divide-y divide-hairline">
                {offers.data.received.slice(0, 6).map((o) => (
                  <li key={o.id} className="flex items-center justify-between py-3">
                    <div>
                      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                      <p className="font-mono text-sm">{(o as any).listings?.domain}</p>
                      <p className="text-xs text-muted-foreground">{o.status}</p>
                    </div>
                    <p className="font-serif">{formatPrice(Number(o.amount))}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <FavoritesWidget
          favorites={favorites.data.favorites}
          alerts={alerts.data.alerts}
          unread={alerts.data.unread_count ?? 0}
          isFetchingFavorites={favorites.isFetching}
          isFetchingAlerts={alerts.isFetching}
          onRefreshAlerts={() => alerts.refetch()}
          alertsInterval={alertsInterval}
          onChangeAlertsInterval={setAlertsInterval}
        />

        <BoostHistoryPanel
          entries={boosts.data.pages.flatMap((p) => p.entries)}
          total={boosts.data.pages[0]?.total ?? 0}
          activeCount={boosts.data.pages[0]?.activeCount ?? 0}
          hasNextPage={Boolean(boosts.hasNextPage)}
          isFetchingNextPage={boosts.isFetchingNextPage}
          isFetching={boosts.isFetching}
          onLoadMore={() => boosts.fetchNextPage()}
          status={boostStatus}
          onChangeStatus={setBoostStatus}
        />

        <AdminOnlyAuthHealth />
      </div>
      <SiteFooter />
    </div>
  );
}

export function AdminOnlyAuthHealth() {
  const checkIsAdminFn = useServerFn(checkIsAdmin);
  const { data } = useQuery({
    queryKey: ["dashboard", "is-admin"],
    queryFn: () => checkIsAdminFn(),
    staleTime: 60_000,
  });
  if (!data?.isAdmin) return <SellerTipsCard />;
  return (
    <div className="mt-8 space-y-4">
      <Suspense fallback={null}>
        <HumbleworthLiveBadge />
      </Suspense>
      <div className="space-y-8">
        <Suspense fallback={null}>
          <ValuationHealthCard />
        </Suspense>
        <Suspense fallback={null}>
          <AuthHealthCard />
        </Suspense>
      </div>
    </div>
  );
}

function SellerTipsCard() {
  return (
    <div className="mt-8 rounded-lg border border-hairline bg-surface p-6">
      <div className="flex items-start gap-3">
        <Sparkles className="mt-1 h-4 w-4 text-brass" aria-hidden />
        <div className="flex-1">
          <StevieHeading as="h2" title="Tips to sell faster" className="text-2xl" />
          <p className="mt-1 text-sm text-muted-foreground">
            A few small changes usually double the number of enquiries.
          </p>
          <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
            <li className="rounded-md border border-hairline px-3 py-2">
              Add a clear one-line pitch to each listing.
            </li>
            <li className="rounded-md border border-hairline px-3 py-2">
              Set a fair Buy Now price alongside offers.
            </li>
            <li className="rounded-md border border-hairline px-3 py-2">
              Reply to offers within 24 hours to keep momentum.
            </li>
            <li className="rounded-md border border-hairline px-3 py-2">
              Enable rent-to-own to attract more buyers.
            </li>
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link to="/listings/new">List a domain</Link>
            </Button>
            <Button asChild size="sm" variant="ghost">
              <Link to="/faq">Browse the seller guide</Link>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value, tone }: { icon: typeof Tag; label: string; value: number; tone?: "warn" }) {
  return (
    <div className={`rounded-lg border p-5 ${tone === "warn" ? "border-amber-500/60 bg-amber-500/5" : "border-hairline bg-surface"}`}>
      <div className={`flex items-center gap-2 ${tone === "warn" ? "text-amber-600" : "text-brass"}`}><Icon className="h-4 w-4" /><span className="text-[10px] font-mono uppercase tracking-[0.2em]">{label}</span></div>
      <p className="mt-3 font-serif text-4xl tabular-nums">{value}</p>
    </div>
  );
}

function AcquiredWidget({ purchased, rented }: { purchased: OrderRow[]; rented: RentalRow[] }) {
  const daysUntil = (iso: string | null) => {
    if (!iso) return null;
    const ms = new Date(iso).getTime() - Date.now();
    return Math.round(ms / 86400000);
  };
  return (
    <div className="mt-12 grid gap-8 lg:grid-cols-2">
      <Panel title="Owned domains" cta={{ to: "/history", label: "Full history" }}>
        {purchased.length === 0 ? (
          <Empty label="You haven't purchased any domains yet." action={{ to: "/browse", label: "Browse domains" }} />
        ) : (
          <ul className="divide-y divide-hairline">
            {purchased.slice(0, 6).map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {o.listing?.slug ? (
                      <Link to="/domains/$slug" params={{ slug: o.listing.slug }} className="font-mono text-base hover:text-brass break-all">
                        {o.listing.domain}
                      </Link>
                    ) : (
                      <span className="font-mono text-base">{o.listing?.domain ?? "—"}</span>
                    )}
                    <Badge variant="outline" className="text-[10px]">{o.status}</Badge>
                  </div>
                  <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                    Purchased {new Date(o.created_at).toLocaleDateString()} · {formatPrice(o.amount, o.currency)}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button asChild size="sm" variant="outline"><Link to="/messages">Message</Link></Button>
                  {o.listing?.slug && (
                    <Button asChild size="sm" variant="ghost">
                      <Link to="/domains/$slug" params={{ slug: o.listing.slug }}>View <ArrowRight className="ml-1 h-3 w-3" /></Link>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Renting" cta={{ to: "/history", label: "Full history" }}>
        {rented.length === 0 ? (
          <Empty label="You aren't renting any domains yet." action={{ to: "/browse", label: "Browse domains" }} />
        ) : (
          <ul className="divide-y divide-hairline">
            {rented.slice(0, 6).map((r) => {
              const days = daysUntil(r.current_period_end);
              const pastDue = r.status === "past_due";
              return (
                <li key={r.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {r.listing?.slug ? (
                        <Link to="/domains/$slug" params={{ slug: r.listing.slug }} className="font-mono text-base hover:text-brass break-all">
                          {r.listing.domain}
                        </Link>
                      ) : (
                        <span className="font-mono text-base">{r.listing?.domain ?? "—"}</span>
                      )}
                      <Badge variant={pastDue ? "destructive" : "outline"} className="text-[10px]">
                        {pastDue && <AlertTriangle className="mr-1 h-3 w-3" />}{r.status}
                      </Badge>
                    </div>
                    <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                      <Clock className="h-3 w-3" />
                      {formatPrice(r.monthly_amount, r.currency)}/mo
                      {days !== null && ` · renews in ${days}d`}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {pastDue && (
                      <Button asChild size="sm"><Link to="/history">Pay now</Link></Button>
                    )}
                    <Button asChild size="sm" variant="outline"><Link to="/messages">Message</Link></Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
}


function Panel({ title, children, cta }: { title: string; children: React.ReactNode; cta?: { to: string; label: string } }) {
  return (
    <div className="rounded-lg border border-hairline bg-surface p-6">
      <div className="mb-4 flex items-center justify-between">
        <StevieHeading title={title} className="text-2xl" />
        {cta && <Link to={cta.to} className="text-xs text-brass hover:underline">{cta.label} →</Link>}
      </div>
      {children}
    </div>
  );
}

function Empty({ label, action, icon: Icon, hint }: { label: string; action?: { to: string; label: string }; icon?: React.ComponentType<{ className?: string }>; hint?: string }) {
  return (
    <div className="rounded-md border border-dashed border-hairline p-8 text-center text-sm text-muted-foreground">
      {Icon ? (
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-hairline text-brass">
          <Icon className="h-5 w-5" />
        </div>
      ) : null}
      <p className="font-medium text-foreground">{label}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      {action && <Button size="sm" variant="outline" className="mt-4" asChild><Link to={action.to}>{action.label}</Link></Button>}
    </div>
  );
}

function RowSkeleton({ trailing = "price" }: { trailing?: "price" | "bell" }) {
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-2.5 w-1/3" />
      </div>
      {trailing === "price" ? (
        <div className="flex flex-col items-end gap-2">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-3 w-3 rounded-full" />
        </div>
      ) : (
        <Skeleton className="h-3 w-3 rounded-full" />
      )}
    </li>
  );
}

function ListSkeleton({ rows = 4, trailing }: { rows?: number; trailing?: "price" | "bell" }) {
  return (
    <ul className="divide-y divide-hairline" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => <RowSkeleton key={i} trailing={trailing} />)}
    </ul>
  );
}

type FavItem = { listing_id: string; created_at: string; listings: { id: string; domain: string; slug: string; status: string | null; listing_type: string; currency: string; buy_price: number | null; monthly_price: number | null } | null };
type AlertItem = { id: string; listing_id: string; kind: string; read_at: string | null; created_at: string; listings: { domain: string; slug: string; currency: string } | null };

function FavoritesWidget({ favorites, alerts, unread, isFetchingAlerts, isFetchingFavorites, onRefreshAlerts, alertsInterval, onChangeAlertsInterval }: { favorites: FavItem[]; alerts: AlertItem[]; unread: number; isFetchingAlerts?: boolean; isFetchingFavorites?: boolean; onRefreshAlerts?: () => void; alertsInterval?: number; onChangeAlertsInterval?: (ms: number) => void }) {
  const KIND_LABEL: Record<string, string> = {
    became_available: "Now available",
    became_unavailable: "Unavailable",
    buy_price_dropped: "Buy price dropped",
    buy_price_increased: "Buy price up",
    rent_price_dropped: "Rent dropped",
    rent_price_increased: "Rent up",
    status_changed: "Status changed",
  };
  const [favQuery, setFavQuery] = useState("");
  const [favCategory, setFavCategory] = useState<string>("all");
  const categories = Array.from(
    new Set(
      favorites
        .map((f) => f.listings?.listing_type)
        .filter((v): v is string => Boolean(v)),
    ),
  ).sort();
  const q = favQuery.trim().toLowerCase();
  const filteredFavorites = favorites.filter((f) => {
    const l = f.listings;
    if (!l) return false;
    if (favCategory !== "all" && l.listing_type !== favCategory) return false;
    if (q && !l.domain.toLowerCase().includes(q)) return false;
    return true;
  });
  return (
    <div className="mt-12 grid gap-8 lg:grid-cols-2">
      <Panel title="Saved domains" cta={{ to: "/favorites", label: "All favorites" }}>
        {isFetchingFavorites && favorites.length === 0 ? (
          <ListSkeleton rows={4} trailing="price" />
        ) : favorites.length === 0 ? (
          <Empty
            icon={HeartOff}
            label="No saved domains yet"
            hint="Tap the heart on any listing to save it here for quick access."
            action={{ to: "/browse", label: "Browse domains" }}
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 pb-3">
              <input
                type="search"
                value={favQuery}
                onChange={(e) => setFavQuery(e.target.value)}
                placeholder="Search domains…"
                aria-label="Search saved domains"
                className="flex-1 min-w-[10rem] rounded-md border border-hairline bg-background/60 px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brass"
              />
              <select
                value={favCategory}
                onChange={(e) => setFavCategory(e.target.value)}
                aria-label="Filter saved domains by category"
                className="rounded-md border border-hairline bg-background/60 px-2 py-1.5 text-xs font-mono uppercase tracking-widest outline-none focus-visible:ring-2 focus-visible:ring-brass"
              >
                <option value="all">All types</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              {(q || favCategory !== "all") && (
                <button
                  type="button"
                  onClick={() => { setFavQuery(""); setFavCategory("all"); }}
                  className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground hover:text-brass"
                >
                  Clear
                </button>
              )}
            </div>
            {filteredFavorites.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No saved domains match your filters.
              </p>
            ) : (
              <ul className="divide-y divide-hairline">
                {filteredFavorites.slice(0, 6).map((f) => {
                  const l = f.listings;
                  if (!l) return null;
                  const price = l.buy_price ?? l.monthly_price;
                  return (
                    <li key={f.listing_id} className="flex items-center justify-between py-3">
                      <div className="min-w-0">
                        <Link to="/domains/$slug" params={{ slug: l.slug }} className="font-mono text-base hover:text-brass break-all">
                          {l.domain}
                        </Link>
                        <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                          {l.status ?? "—"} · {l.listing_type}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-serif tabular-nums">{price != null ? formatPrice(price, l.currency) : "—"}</p>
                        <Heart className="ml-auto mt-1 h-3.5 w-3.5 text-brass" aria-hidden />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {filteredFavorites.length > 0 && (
              <p className="pt-2 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                Showing {Math.min(6, filteredFavorites.length)} of {filteredFavorites.length}
                {filteredFavorites.length !== favorites.length ? ` (${favorites.length} total)` : ""}
              </p>
            )}
          </>
        )}
      </Panel>


      <Panel
        title="Recently changed"
        cta={{ to: "/alerts", label: unread > 0 ? `${unread} unread` : "All alerts" }}
      >
        <div className="flex flex-wrap items-center gap-2 pb-2 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
          <span className="relative inline-flex h-2 w-2">
            {alertsInterval && alertsInterval > 0 ? (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brass opacity-60" />
            ) : null}
            <span className={"relative inline-flex h-2 w-2 rounded-full " + (alertsInterval && alertsInterval > 0 ? "bg-brass" : "bg-muted-foreground/50")} />
          </span>
          {alertsInterval && alertsInterval > 0 ? "Live · auto-refresh" : "Auto-refresh off"}
          {isFetchingAlerts ? <span className="text-brass">updating…</span> : null}

          <label className="ml-auto inline-flex items-center gap-1">
            <span className="sr-only">Auto-refresh interval</span>
            <select
              value={String(alertsInterval ?? 20_000)}
              onChange={(e) => onChangeAlertsInterval?.(Number(e.target.value))}
              aria-label="Auto-refresh interval"
              className="rounded-full border border-hairline bg-transparent px-2 py-0.5 text-[10px] font-mono uppercase tracking-widest text-muted-foreground hover:border-brass hover:text-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <option value="0">Off</option>
              <option value="10000">10s</option>
              <option value="20000">20s</option>
              <option value="60000">1m</option>
              <option value="300000">5m</option>
              <option value="900000">15m</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => onRefreshAlerts?.()}
            disabled={isFetchingAlerts}
            aria-label="Refresh recent changes"
            aria-busy={isFetchingAlerts}
            className="inline-flex items-center gap-1 rounded-full border border-hairline px-2 py-0.5 text-[10px] font-mono uppercase tracking-widest text-muted-foreground transition-colors hover:border-brass hover:text-brass disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <RefreshCw className={"h-3 w-3 " + (isFetchingAlerts ? "animate-spin" : "")} aria-hidden="true" />
            Refresh
          </button>

        </div>

        {isFetchingAlerts && alerts.length === 0 ? (
          <ListSkeleton rows={4} trailing="bell" />
        ) : alerts.length === 0 ? (
          <Empty
            icon={BellOff}
            label="No recent changes"
            hint="We'll notify you here when a saved domain's price or availability changes."
            action={{ to: "/watches", label: "Manage watches" }}
          />
        ) : (
          <ul className="divide-y divide-hairline">
            {alerts.slice(0, 6).map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  {a.listings ? (
                    <Link to="/domains/$slug" params={{ slug: a.listings.slug }} className="font-mono text-sm hover:text-brass break-all">
                      {a.listings.domain}
                    </Link>
                  ) : (
                    <span className="font-mono text-sm text-muted-foreground">deleted</span>
                  )}
                  <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                    {KIND_LABEL[a.kind] ?? a.kind}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!a.read_at && <span className="h-2 w-2 rounded-full bg-brass" aria-label="Unread" />}
                  <Bell className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function BoostHistoryPanel({
  entries,
  total,
  activeCount,
  hasNextPage,
  isFetchingNextPage,
  isFetching,
  onLoadMore,
  status,
  onChangeStatus,
}: {
  entries: BoostHistoryEntry[];
  total: number;
  activeCount: number;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetching: boolean;
  onLoadMore: () => void;
  status: "all" | "active" | "expired";
  onChangeStatus: (s: "all" | "active" | "expired") => void;
}) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<BoostHistoryEntry | null>(null);
  useEffect(() => {
    if (!hasNextPage) return;
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) {
          onLoadMore();
        }
      },
      { rootMargin: "200px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, onLoadMore]);

  return (
    <div className="mt-8 rounded-lg border border-hairline bg-surface p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Rocket className="h-5 w-5 text-brass" aria-hidden />
          <StevieHeading as="h2" title="Boost history" className="text-2xl" />
          {total > 0 ? (
            <span className="text-xs font-mono uppercase tracking-widest text-muted-foreground">
              {entries.length} of {total}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {activeCount > 0 ? (
            <Badge variant="outline" className="border-brass/50 text-brass">
              {activeCount} active
            </Badge>
          ) : null}
          <Link to="/pricing" className="text-xs text-brass hover:underline">Buy a boost →</Link>
        </div>
      </div>
      <div className="mb-4 inline-flex rounded-md border border-hairline p-0.5" role="tablist" aria-label="Filter boosts">
        {(["all", "active", "expired"] as const).map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={status === s}
            onClick={() => onChangeStatus(s)}
            disabled={isFetching && status !== s}
            className={`px-3 py-1.5 text-xs font-mono uppercase tracking-widest rounded transition ${
              status === s
                ? "bg-brass/20 text-brass"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {s === "all" ? "All" : s === "active" ? "Active" : "Expired"}
          </button>
        ))}
      </div>
      {entries.length === 0 && status !== "all" ? (
        <div className="rounded-md border border-hairline bg-background/50 p-6 text-center text-sm text-muted-foreground">
          No {status} promotions.{" "}
          <button
            onClick={() => onChangeStatus("all")}
            className="text-brass hover:underline"
          >
            Show all
          </button>
        </div>
      ) : entries.length === 0 ? (
        <Empty
          icon={Rocket}
          label="No promotions yet"
          hint="Boost a listing from your Listings page to feature it in browse or on the homepage."
          action={{ to: "/listings", label: "Go to listings" }}
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                  <th className="py-2 pr-4">Purchased</th>
                  <th className="py-2 pr-4">Add-on</th>
                  <th className="py-2 pr-4">Listing</th>
                  <th className="py-2 pr-4">Window</th>
                  <th className="py-2 pr-4">Amount</th>
                  <th className="py-2 pr-4">Payment ref</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {entries.map((e) => {
                  const ends = new Date(e.ends_at);
                  const msLeft = ends.getTime() - Date.now();
                  const daysLeft = Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
                  return (
                    <tr
                      key={e.id}
                      tabIndex={0}
                      role="button"
                      aria-label={`View boost details for ${e.listing_domain ?? "listing"}`}
                      onClick={() => setSelected(e)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          setSelected(e);
                        }
                      }}
                      className="cursor-pointer transition hover:bg-brass/5 focus:bg-brass/5 outline-none"
                    >
                      <td className="py-3 pr-4 text-muted-foreground whitespace-nowrap">
                        <div>{new Date(e.created_at).toLocaleDateString()}</div>
                        <div className="text-[10px] font-mono text-muted-foreground/70">
                          {new Date(e.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="font-medium">{e.addon_name ?? e.addon_slug}</div>
                        <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                          {e.addon_slug}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <span className="font-mono text-sm break-all">
                          {e.listing_domain ?? "deleted"}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-xs text-muted-foreground whitespace-nowrap">
                        {new Date(e.starts_at).toLocaleDateString()} → {ends.toLocaleDateString()}
                      </td>
                      <td className="py-3 pr-4 whitespace-nowrap">
                        {typeof e.amount_cents === "number"
                          ? formatPrice(e.amount_cents / 100)
                          : "—"}
                      </td>
                      <td className="py-3 pr-4 whitespace-nowrap">
                        {e.stripe_payment_intent || e.stripe_session_id ? (
                          <span
                            className="font-mono text-[10px] text-muted-foreground"
                            title={e.stripe_payment_intent ?? e.stripe_session_id ?? ""}
                          >
                            {(e.stripe_payment_intent ?? e.stripe_session_id ?? "").slice(0, 14)}…
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="py-3">
                        {e.active ? (
                          <Badge variant="outline" className="border-brass/50 text-brass">
                            Active · {daysLeft}d left
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-muted-foreground">
                            Expired
                          </Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div ref={sentinelRef} aria-hidden className="h-1" />
          <div className="mt-4 flex items-center justify-center">
            {hasNextPage ? (
              <Button
                variant="outline"
                size="sm"
                onClick={onLoadMore}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage ? "Loading…" : "Load more"}
              </Button>
            ) : entries.length > 0 ? (
              <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                End of history
              </p>
            ) : null}
          </div>
        </>
      )}
      <BoostDetailsDialog entry={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

function BoostDetailsDialog({
  entry,
  onClose,
}: {
  entry: BoostHistoryEntry | null;
  onClose: () => void;
}) {
  const open = !!entry;
  const now = Date.now();
  const startMs = entry ? new Date(entry.starts_at).getTime() : 0;
  const endMs = entry ? new Date(entry.ends_at).getTime() : 0;
  const totalMs = Math.max(1, endMs - startMs);
  const elapsedMs = Math.min(totalMs, Math.max(0, now - startMs));
  const pct = Math.round((elapsedMs / totalMs) * 100);
  const msLeft = endMs - now;
  const daysLeft = Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
  const durationDays = Math.max(1, Math.round(totalMs / (24 * 60 * 60 * 1000)));

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        {entry ? (
          <>
            <DialogHeader>
              <DialogTitle className="font-serif text-2xl">
                {entry.addon_name ?? entry.addon_slug}
              </DialogTitle>
              <DialogDescription>
                {entry.addon_description ?? "Promotion details and the listing this boost applies to."}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 text-sm">
              <div className="rounded-md border border-hairline bg-background/50 p-4">
                <div className="mb-2 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                  Boost window
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs">
                    {new Date(entry.starts_at).toLocaleString()}
                  </span>
                  <span className="text-muted-foreground">→</span>
                  <span className="font-mono text-xs">
                    {new Date(entry.ends_at).toLocaleString()}
                  </span>
                </div>
                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-hairline">
                  <div
                    className="h-full bg-brass transition-all"
                    style={{ width: `${pct}%` }}
                    aria-label={`${pct}% elapsed`}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{durationDays}d total</span>
                  {entry.active ? (
                    <Badge variant="outline" className="border-brass/50 text-brass">
                      Active · {daysLeft}d left
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground">Expired</Badge>
                  )}
                </div>
              </div>

              <div className="rounded-md border border-hairline bg-background/50 p-4">
                <div className="mb-2 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                  Add-on
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Slug</div>
                    <div className="font-mono text-xs">{entry.addon_slug}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Paid</div>
                    <div className="font-mono text-xs">
                      {typeof entry.amount_cents === "number" ? formatPrice(entry.amount_cents / 100) : "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Purchased</div>
                    <div className="font-mono text-xs">{new Date(entry.created_at).toLocaleString()}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Env</div>
                    <div className="font-mono text-xs">{entry.environment}</div>
                  </div>
                </div>
              </div>

              <div className="rounded-md border border-hairline bg-background/50 p-4">
                <div className="mb-2 flex items-center justify-between">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                    Payment
                  </div>
                  <Badge variant="outline" className="text-[10px] font-mono uppercase">
                    Stripe · {entry.environment}
                  </Badge>
                </div>
                <div className="space-y-2 text-xs">
                  <div>
                    <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Purchase date</div>
                    <div className="font-mono">{new Date(entry.created_at).toLocaleString()}</div>
                  </div>
                  {entry.stripe_payment_intent ? (
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Payment intent</div>
                        <div className="font-mono truncate" title={entry.stripe_payment_intent}>
                          {entry.stripe_payment_intent}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0"
                        onClick={() => navigator.clipboard?.writeText(entry.stripe_payment_intent!)}
                      >
                        Copy
                      </Button>
                    </div>
                  ) : null}
                  {entry.stripe_session_id ? (
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Checkout session</div>
                        <div className="font-mono truncate" title={entry.stripe_session_id}>
                          {entry.stripe_session_id}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0"
                        onClick={() => navigator.clipboard?.writeText(entry.stripe_session_id!)}
                      >
                        Copy
                      </Button>
                    </div>
                  ) : null}
                  {!entry.stripe_payment_intent && !entry.stripe_session_id ? (
                    <p className="text-muted-foreground">No Stripe reference recorded for this boost.</p>
                  ) : null}
                </div>
              </div>

              <AffectedListingsTable
                addonSlug={entry.addon_slug}
                primary={entry}
                onNavigate={onClose}
              />


              {entry.extensions.length > 0 ? (
                <div className="rounded-md border border-hairline bg-background/50 p-4">
                  <div className="mb-2 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                    Extensions ({entry.extensions.length})
                  </div>
                  <ul className="space-y-2">
                    {entry.extensions.map((ext, i) => (
                      <li key={i} className="text-xs text-muted-foreground">
                        <span className="font-mono">
                          {ext.at ? new Date(ext.at).toLocaleString() : "—"}
                        </span>
                        {typeof ext.added_days === "number" ? (
                          <span> · +{ext.added_days}d</span>
                        ) : null}
                        {ext.new_ends_at ? (
                          <span> · new end {new Date(ext.new_ends_at).toLocaleDateString()}</span>
                        ) : null}
                        {typeof ext.amount_cents === "number" ? (
                          <span> · {formatPrice(ext.amount_cents / 100)}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Close</Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

type SortKey = "domain" | "type" | "status" | "price" | "ends";
type SortDir = "asc" | "desc";

function AffectedListingsTable({
  addonSlug,
  primary,
  onNavigate,
}: {
  addonSlug: string;
  primary: BoostHistoryEntry;
  onNavigate: () => void;
}) {
  const fetchAffected = useServerFn(listMyAffectedListingsForAddon);
  const { data, isLoading } = useQuery({
    queryKey: ["boost-affected-listings", addonSlug],
    queryFn: () => fetchAffected({ data: { addon_slug: addonSlug, limit: 25 } }),
  });
  const [sortKey, setSortKey] = useState<SortKey>("ends");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const fallback: AffectedListingRow[] = [
    {
      promotion_id: primary.id,
      listing_id: primary.listing_id,
      listing_domain: primary.listing_domain,
      listing_slug: primary.listing_slug,
      listing_status: primary.listing_status,
      listing_type: primary.listing_type,
      listing_price_usd: primary.listing_price_usd,
      starts_at: primary.starts_at,
      ends_at: primary.ends_at,
      active: primary.active,
    },
  ];
  const rows = data?.rows?.length ? data.rows : fallback;

  const sorted = [...rows].sort((a, b) => {
    const dir = sortDir === "asc" ? 1 : -1;
    switch (sortKey) {
      case "domain":
        return ((a.listing_domain ?? "").localeCompare(b.listing_domain ?? "")) * dir;
      case "type":
        return ((a.listing_type ?? "").localeCompare(b.listing_type ?? "")) * dir;
      case "status":
        return ((a.listing_status ?? "").localeCompare(b.listing_status ?? "")) * dir;
      case "price":
        return ((a.listing_price_usd ?? 0) - (b.listing_price_usd ?? 0)) * dir;
      case "ends":
      default:
        return (new Date(a.ends_at).getTime() - new Date(b.ends_at).getTime()) * dir;
    }
  });

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir(k === "price" || k === "ends" ? "desc" : "asc");
    }
  };

  const SortTh = ({ k, label, className }: { k: SortKey; label: string; className?: string }) => (
    <th className={`p-2 text-left ${className ?? ""}`}>
      <button
        type="button"
        onClick={() => toggleSort(k)}
        className="inline-flex items-center gap-1 hover:text-foreground"
      >
        {label}
        <span className="text-[9px] opacity-70">
          {sortKey === k ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
        </span>
      </button>
    </th>
  );

  const total = data?.total ?? rows.length;

  return (
    <div className="rounded-md border border-hairline bg-background/50 p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
          Affected listings {total > 0 ? `(${total})` : ""}
        </div>
        <Link
          to="/dashboard"
          hash="boost-history"
          search={{ addon: addonSlug } as never}
          onClick={onNavigate}
          className="text-xs text-brass hover:underline whitespace-nowrap"
        >
          View all →
        </Link>
      </div>
      {isLoading && !data ? (
        <div className="py-4 text-center text-xs text-muted-foreground">Loading…</div>
      ) : rows.length === 0 || (rows.length === 1 && !rows[0].listing_domain) ? (
        <p className="text-xs text-muted-foreground">Listing has been deleted.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
              <tr>
                <SortTh k="domain" label="Domain" />
                <SortTh k="type" label="Type" />
                <SortTh k="status" label="Status" />
                <SortTh k="price" label="Price" />
                <SortTh k="ends" label="Boost ends" />
                <th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.promotion_id} className="border-t border-hairline align-top">
                  <td className="p-2 font-mono break-all">{r.listing_domain ?? "—"}</td>
                  <td className="p-2">
                    {r.listing_type ? <Badge variant="outline">{r.listing_type}</Badge> : "—"}
                  </td>
                  <td className="p-2">
                    {r.listing_status ? <Badge variant="outline">{r.listing_status}</Badge> : "—"}
                  </td>
                  <td className="p-2 font-mono">
                    {typeof r.listing_price_usd === "number" ? formatPrice(r.listing_price_usd) : "—"}
                  </td>
                  <td className="p-2 font-mono whitespace-nowrap">
                    {new Date(r.ends_at).toLocaleDateString()}
                    {r.active ? (
                      <Badge variant="outline" className="ml-1 border-brass/50 text-brass">Active</Badge>
                    ) : null}
                  </td>
                  <td className="p-2 text-right">
                    {r.listing_slug ? (
                      <Link
                        to="/domains/$slug"
                        params={{ slug: r.listing_slug }}
                        onClick={onNavigate}
                        className="text-brass hover:underline whitespace-nowrap"
                      >
                        View →
                      </Link>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

