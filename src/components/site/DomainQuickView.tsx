import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Info,
  Tag,
  Repeat,
  Gavel,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Loader2,
  RefreshCw,
  AlertTriangle,
  XCircle,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPrice } from "@/lib/format";
import { identityForDomain } from "@/lib/domain-category";
import { DomainLogo } from "@/components/DomainLogo";
import { Countdown } from "./Countdown";
import { FavoriteButton } from "./FavoriteButton";
import { ValuationBlock } from "./HumbleworthValuation";
import { StripeEmbeddedCheckoutView } from "@/components/StripeEmbeddedCheckout";
import { getListingLiveAvailability } from "@/lib/marketplace.functions";
import { toast } from "sonner";
import { useCheckoutDebounce } from "@/hooks/useCheckoutDebounce";
import { hapticTap } from "@/lib/haptics";


type Listing = {
  id: string;
  domain: string;
  slug: string;
  tld: string;
  listing_type: "buy" | "rent" | "auction";
  buy_price: number | null;
  monthly_price: number | null;
  reserve_price?: number | null;
  currency: string;
  description?: string | null;
  category?: string | null;
  featured?: boolean;
  favorites_count?: number;
};

const TYPE_LABEL: Record<Listing["listing_type"], { label: string; icon: typeof Tag }> = {
  buy: { label: "Buy now", icon: Tag },
  rent: { label: "Rent monthly", icon: Repeat },
  auction: { label: "Live auction", icon: Gavel },
};

function fmtWhen(iso: string | null | undefined) {
  if (!iso) return "never";
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function DomainQuickView({
  listing,
  endsAt,
  currentBid,
  className,
}: {
  listing: Listing;
  endsAt?: string | null;
  currentBid?: number | null;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutKind, setCheckoutKind] = useState<"buy" | "rent" | null>(null);
  const TypeIcon = TYPE_LABEL[listing.listing_type].icon;
  const identity = identityForDomain(listing.domain);

  const hasBuy = typeof listing.buy_price === "number" && listing.buy_price > 0;
  const hasRent = typeof listing.monthly_price === "number" && listing.monthly_price > 0;
  const isAuction = listing.listing_type === "auction";
  const showBuy = hasBuy && listing.listing_type !== "rent";
  const showRent = hasRent;

  // Live availability — fetched only while the modal is open so we don't hit
  // RDAP on every card render. Refetches on window focus and can be manually
  // refreshed by the user before they commit to buy/rent.
  const fetchLive = useServerFn(getListingLiveAvailability);
  const liveQuery = useQuery({
    queryKey: ["listing-live-availability", listing.id],
    queryFn: () => fetchLive({ data: { id: listing.id } }),
    enabled: open,
    staleTime: 30_000,
    gcTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const live = liveQuery.data ?? null;
  const listingClosed = live?.listingStatus && live.listingStatus !== "active";
  const domainTaken = live?.isRegistered === false;
  const actionsDisabled = Boolean(listingClosed) || liveQuery.isError;

  // Buy-status pill (drops-style dot + label), driven by our live listing check.
  const buyStatus = listingClosed
    ? { label: `Listing ${live?.listingStatus}`, tone: "text-destructive", dot: "bg-destructive" }
    : hasBuy
      ? { label: "Available to buy on Domainry", tone: "text-emerald-500", dot: "bg-emerald-500" }
      : { label: "Not offered for purchase", tone: "text-muted-foreground", dot: "bg-muted-foreground" };

  const buySummary = listingClosed
    ? `This listing was just marked ${live?.listingStatus}. Buy is disabled — try again shortly or browse similar names.`
    : hasBuy
      ? `Instant purchase at ${formatPrice(listing.buy_price!, listing.currency)}. Ownership transfer is handled at checkout.`
      : "The seller isn't accepting outright purchase offers right now — rent monthly instead.";

  const rentStatus = listingClosed
    ? { label: `Listing ${live?.listingStatus}`, tone: "text-destructive", dot: "bg-destructive" }
    : hasRent
      ? { label: "Rent-to-own available", tone: "text-emerald-500", dot: "bg-emerald-500" }
      : { label: "Not offered for rent", tone: "text-muted-foreground", dot: "bg-muted-foreground" };

  const rentSummary = listingClosed
    ? "Rent is disabled while this listing is inactive."
    : hasRent
      ? `Lease this domain from ${formatPrice(listing.monthly_price!, listing.currency)}/mo. Cancel anytime; equity accrues toward purchase.`
      : "Monthly rental isn't enabled for this domain.";

  // Prefetch live availability on hover/focus so the modal shows fresh data
  // immediately instead of a spinner. Guarded by a ref to avoid spamming
  // RDAP if the user hovers repeatedly.
  const queryClient = useQueryClient();
  const prefetchedRef = useRef(false);
  const prefetchLive = () => {
    if (prefetchedRef.current || open) return;
    prefetchedRef.current = true;
    void queryClient.prefetchQuery({
      queryKey: ["listing-live-availability", listing.id],
      queryFn: () => fetchLive({ data: { id: listing.id } }),
      staleTime: 30_000,
    });
  };

  const debounceCheckout = useCheckoutDebounce();
  const startCheckout = debounceCheckout((kind: "buy" | "rent") => {
    if (actionsDisabled) {
      toast.error("This listing is no longer available.");
      return;
    }
    if (checkoutOpen) return;
    hapticTap();
    setCheckoutKind(kind);
    setCheckoutOpen(true);
  });

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Quick view ${listing.domain}`}
            aria-haspopup="dialog"
            onClick={(e) => {
              // Prevent parent Link/card handlers. Radix opens the dialog
              // via the native click that DialogTrigger listens for.
              e.stopPropagation();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") e.stopPropagation();
            }}
            onMouseEnter={prefetchLive}
            onFocus={prefetchLive}
            onTouchStart={prefetchLive}
            className={
              "relative z-[2] h-8 w-8 shrink-0 rounded-full border border-hairline bg-surface/80 text-muted-foreground backdrop-blur transition-colors hover:border-brass hover:text-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-background " +
              (className ?? "")
            }
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DialogTrigger>
      <DialogContent className="max-w-lg" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-brass">
            <TypeIcon className="h-3 w-3" /> {TYPE_LABEL[listing.listing_type].label}
            {listing.featured && (
              <Badge variant="outline" className="border-brass/40 text-brass">
                Featured
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-3">
            <DomainLogo domain={listing.domain} size="md" />
            <div className="min-w-0 flex-1">
              <DialogTitle
                className={`truncate text-2xl leading-none ${identity.fontClass}`}
                style={{ color: identity.ink }}
              >
                {listing.domain}
              </DialogTitle>
              <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                {listing.category ?? identity.categoryLabel} · .{listing.tld}
              </p>
            </div>
          </div>
          {listing.description ? (
            <DialogDescription className="text-sm text-muted-foreground">
              {listing.description}
            </DialogDescription>
          ) : (
            <DialogDescription className="sr-only">
              Quick details for {listing.domain}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="space-y-4">
          {liveQuery.isPending && !live ? (
            <div className="space-y-4" aria-busy="true" aria-live="polite">
              <span className="sr-only">Loading domain details…</span>
              <div className="flex flex-wrap items-center gap-2">
                <Skeleton className="h-6 w-32 rounded-full" />
                <Skeleton className="h-6 w-16 rounded-full" />
                <Skeleton className="h-6 w-14 rounded-full" />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Skeleton className="h-24 w-full rounded-lg" />
                <Skeleton className="h-24 w-full rounded-lg" />
              </div>
            </div>
          ) : liveQuery.isError && !live ? (
            <div
              role="alert"
              className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-medium">Couldn't load listing details.</p>
                  <p className="mt-1 text-xs text-destructive/80">
                    {liveQuery.error instanceof Error
                      ? liveQuery.error.message
                      : "The details fetch failed. Buy and rent are paused until we can verify this listing."}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => liveQuery.refetch()}
                disabled={liveQuery.isFetching}
                aria-busy={liveQuery.isFetching}
                className="cta-tap gap-1"
              >
                {liveQuery.isFetching ? (
                  <><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Retrying…</>
                ) : (
                  <><RefreshCw className="h-3 w-3" aria-hidden="true" /> Retry</>
                )}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <LiveAvailabilityBadge
                  loading={liveQuery.isPending || liveQuery.isFetching}
                  listingClosed={Boolean(listingClosed)}
                  domainTaken={domainTaken}
                  rdapUnknown={live !== null && live.isRegistered === null}
                  checkedAt={live?.checkedAt ?? null}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => liveQuery.refetch()}
                  disabled={liveQuery.isFetching}
                  className="h-7 gap-1 px-2 text-[10px] font-mono uppercase tracking-widest text-muted-foreground hover:text-brass"
                  aria-label="Refresh availability"
                >
                  <RefreshCw className={"h-3 w-3 " + (liveQuery.isFetching ? "animate-spin" : "")} aria-hidden="true" />
                  Refresh
                </Button>
                {typeof listing.favorites_count === "number" && listing.favorites_count > 0 && (
                  <span className="rounded-full border border-hairline px-2.5 py-1 font-mono uppercase tracking-widest text-muted-foreground">
                    ♥ {listing.favorites_count} saves
                  </span>
                )}
              </div>

              {/* Buy / Rent structured sections — same information architecture
                  as the /drops DomainDetailsDialog: dot status, one-line
                  summary, timestamp line. */}
              <div className="grid gap-3 sm:grid-cols-2">
                <section
                  aria-labelledby={`qv-buy-${listing.id}`}
                  className={
                    "rounded-lg border p-3 " +
                    (hasBuy && !listingClosed ? "border-brass/40 bg-brass/5" : "border-hairline bg-surface")
                  }
                >
                  <h3
                    id={`qv-buy-${listing.id}`}
                    className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground"
                  >
                    {hasBuy ? <Tag className="h-3 w-3 text-brass" /> : <Circle className="h-3 w-3" />} Buy
                  </h3>
                  <p className={`mt-1.5 inline-flex items-center gap-2 text-xs font-medium ${buyStatus.tone}`}>
                    <span className={`h-2 w-2 rounded-full ${buyStatus.dot}`} aria-hidden="true" />
                    {buyStatus.label}
                  </p>
                  <p className="mt-1.5 font-serif text-xl text-foreground tabular-nums">
                    {hasBuy ? formatPrice(listing.buy_price!, listing.currency) : "—"}
                  </p>
                  <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{buySummary}</p>
                  {live?.checkedAt && (
                    <p className="mt-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                      Checked {fmtWhen(live.checkedAt)}
                    </p>
                  )}
                </section>

                <section
                  aria-labelledby={`qv-rent-${listing.id}`}
                  className={
                    "rounded-lg border p-3 " +
                    (hasRent && !listingClosed ? "border-brass/40 bg-brass/5" : "border-hairline bg-surface")
                  }
                >
                  <h3
                    id={`qv-rent-${listing.id}`}
                    className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground"
                  >
                    {hasRent ? <Repeat className="h-3 w-3 text-brass" /> : <Circle className="h-3 w-3" />} Rent
                  </h3>
                  <p className={`mt-1.5 inline-flex items-center gap-2 text-xs font-medium ${rentStatus.tone}`}>
                    <span className={`h-2 w-2 rounded-full ${rentStatus.dot}`} aria-hidden="true" />
                    {rentStatus.label}
                  </p>
                  <p className="mt-1.5 font-serif text-xl text-foreground tabular-nums">
                    {hasRent ? (
                      <>
                        {formatPrice(listing.monthly_price!, listing.currency)}
                        <span className="ml-1 text-xs text-muted-foreground">/mo</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </p>
                  <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{rentSummary}</p>
                </section>

                {isAuction && (
                  <div className="sm:col-span-2 rounded-lg border border-live/40 bg-live/5 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.25em] text-live">
                          <Gavel className="h-3 w-3" /> {currentBid ? "Current bid" : "Starting bid"}
                        </p>
                        <p className="mt-1 font-serif text-2xl tabular-nums">
                          {formatPrice(currentBid ?? listing.reserve_price ?? 0, listing.currency)}
                        </p>
                      </div>
                      {endsAt && (
                        <div className="text-right">
                          <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                            Ends in
                          </p>
                          <Countdown endsAt={endsAt} />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <ValuationBlock domain={listing.domain} currency={listing.currency} />

              {listingClosed && (
                <div role="status" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p>
                    This listing was just marked <strong className="font-semibold">{live?.listingStatus}</strong>. Buy and rent are disabled — refresh in a moment or browse similar domains.
                  </p>
                </div>
              )}
            </>
          )}
        </div>


        <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
          <div className="flex items-center gap-2 sm:mr-auto">
            <FavoriteButton listingId={listing.id} />
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Close
            </Button>
          </div>
          <div className="flex flex-wrap gap-2 sm:justify-end">
            {showBuy && (
              <Button
                onClick={() => startCheckout("buy")}
                disabled={checkoutOpen || actionsDisabled}
                data-loading={checkoutOpen && checkoutKind === "buy" ? "true" : undefined}
                aria-busy={checkoutOpen && checkoutKind === "buy"}
                aria-live="polite"
                aria-label={`Buy ${listing.domain} for ${formatPrice(listing.buy_price!, listing.currency)}`}
                className="cta-tap"
              >
                {checkoutOpen && checkoutKind === "buy" ? (
                  <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Opening…</>
                ) : (
                  <><Tag className="mr-2 h-4 w-4" aria-hidden="true" /> Buy {formatPrice(listing.buy_price!, listing.currency)}</>
                )}
              </Button>
            )}
            {showRent && (
              <Button
                variant={showBuy ? "outline" : "default"}
                onClick={() => startCheckout("rent")}
                disabled={checkoutOpen || actionsDisabled}
                data-loading={checkoutOpen && checkoutKind === "rent" ? "true" : undefined}
                aria-busy={checkoutOpen && checkoutKind === "rent"}
                aria-live="polite"
                aria-label={`Rent ${listing.domain} for ${formatPrice(listing.monthly_price!, listing.currency)} per month`}
                className="cta-tap"
              >
                {checkoutOpen && checkoutKind === "rent" ? (
                  <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Opening…</>
                ) : (
                  <><Repeat className="mr-2 h-4 w-4" aria-hidden="true" /> Rent {formatPrice(listing.monthly_price!, listing.currency)}/mo</>
                )}
              </Button>
            )}
            <Button variant="ghost" asChild>
              <Link to="/seo/$domain" params={{ domain: listing.domain }}>
                SEO preview
              </Link>
            </Button>
            <Button variant="ghost" asChild>
              <Link to="/domains/$slug" params={{ slug: listing.slug }}>
                Details <ArrowUpRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Sibling dialog — kept outside the Quick View dialog so Radix does not
        nest two focus traps. Escape closes only the topmost open dialog. */}
    <Dialog
      open={checkoutOpen}
      onOpenChange={(next) => {
        if (!next && checkoutOpen) {
          toast("Checkout cancelled", {
            description: `No charge was made for ${listing.domain}. You can restart anytime.`,
          });
        }
        setCheckoutOpen(next);
        if (!next) setCheckoutKind(null);
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {checkoutKind === "buy" ? `Buy ${listing.domain}` : `Lease ${listing.domain}`}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Secure checkout for {listing.domain}. Press Escape to cancel.
          </DialogDescription>
        </DialogHeader>
        {checkoutOpen && checkoutKind && (
          <StripeEmbeddedCheckoutView
            listing_id={listing.id}
            kind={checkoutKind}
            returnUrl={`${typeof window !== "undefined" ? window.location.origin : ""}/checkout/return?session_id={CHECKOUT_SESSION_ID}`}
            onCancel={() => setCheckoutOpen(false)}
            onError={(message, meta) => {
              toast.error("Checkout couldn't open", {
                description: meta?.requestId ? `${message} (ref: ${meta.requestId})` : message,
              });
              setCheckoutOpen(false);
              setCheckoutKind(null);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
    </>
  );
}

function LiveAvailabilityBadge({
  loading,
  listingClosed,
  domainTaken,
  rdapUnknown,
  checkedAt,
}: {
  loading: boolean;
  listingClosed: boolean;
  domainTaken: boolean;
  rdapUnknown: boolean;
  checkedAt: string | null;
}) {
  const timeLabel = checkedAt
    ? new Date(checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : null;

  if (loading && !checkedAt) {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface px-2.5 py-1 font-mono uppercase tracking-widest text-muted-foreground"
      >
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Checking availability…
      </span>
    );
  }

  if (listingClosed) {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-1 font-mono uppercase tracking-widest text-destructive"
        title={timeLabel ? `Checked at ${timeLabel}` : undefined}
      >
        <XCircle className="h-3 w-3" aria-hidden="true" /> No longer available
      </span>
    );
  }

  if (rdapUnknown || domainTaken) {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 font-mono uppercase tracking-widest text-amber-600 dark:text-amber-400"
        title={timeLabel ? `Checked at ${timeLabel}` : undefined}
      >
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
        {domainTaken ? "Registry mismatch" : "Registry check unavailable"}
      </span>
    );
  }

  return (
    <span
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono uppercase tracking-widest text-emerald-500"
      title={timeLabel ? `Live · checked at ${timeLabel}` : "Available on Domainry"}
    >
      <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Available on Domainry
      {timeLabel && <span className="ml-1 normal-case tracking-normal opacity-70">· {timeLabel}</span>}
    </span>
  );
}
