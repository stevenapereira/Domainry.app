import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { z } from "zod";
import { Clock, Gavel, Heart, History, Loader2, MessageSquare, Repeat, Rocket, ShieldCheck, Tag, UserRound } from "lucide-react";
import { BoostListingDialog } from "@/components/site/BoostListingDialog";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Countdown } from "@/components/site/Countdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { formatPrice } from "@/lib/format";
import { ValuationBlock } from "@/components/site/HumbleworthValuation";
import { useSession } from "@/lib/session";
import { getPublicListing, placeBid, makeOffer, toggleFavorite, sendMessage } from "@/lib/marketplace.functions";
import { StripeEmbeddedCheckoutView } from "@/components/StripeEmbeddedCheckout";
import { useCheckoutDebounce } from "@/hooks/useCheckoutDebounce";
import { hapticTap } from "@/lib/haptics";
import { StevieHeading } from "@/components/site/StevieHeading";
import { stevieInk } from "@/components/site/StevieHeading";

import { getSeoOverride, type SeoOverride } from "@/lib/seo-overrides.functions";

const q = (slug: string) =>
  queryOptions({
    queryKey: ["listing", slug],
    queryFn: () => getPublicListing({ data: { slug } }),
  });

const listingSeoQuery = (slug: string) =>
  queryOptions({
    queryKey: ["seo-override", "listing", slug],
    queryFn: () => getSeoOverride({ data: { scope: "listing", key: slug } }),
    staleTime: 60_000,
  });

export const Route = createFileRoute("/domains/$slug")({
  loader: async ({ params, context }) => {
    const [listing, seo] = await Promise.all([
      context.queryClient.ensureQueryData(q(params.slug)),
      context.queryClient.ensureQueryData(listingSeoQuery(params.slug)),
    ]);
    return { ...listing, seo: seo as SeoOverride | null };
  },
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: DomainDetail,
  head: ({ loaderData, params }) => {
    const url = `https://domainry.app/domains/${params.slug}`;
    const listing = loaderData?.listing;
    const seo = (loaderData as { seo?: SeoOverride | null } | undefined)?.seo ?? null;
    const domain = listing?.domain ?? params.slug;
    const priceValue = listing?.buy_price ?? listing?.monthly_price ?? null;
    const currency = listing?.currency ?? "USD";
    const kind = listing?.listing_type === "rent"
      ? "monthly lease"
      : listing?.listing_type === "auction"
      ? "live auction"
      : "buy it now";
    const defaultDescription = listing
      ? `${domain} on Domainry — ${kind}${priceValue ? ` from ${currency} ${priceValue}` : ""}. ${listing.description ?? "Premium domain name available on Domainry."}`.slice(0, 300)
      : `View pricing, auction status, and details for ${domain} on Domainry.`;
    const description = seo?.description || defaultDescription;
    const title = seo?.title || `${domain} — ${kind} on Domainry`;
    const ogTitle = seo?.og_title || `${domain} — Domainry`;
    const ogDescription = seo?.og_description || description;
    const canonical = seo?.canonical_url || url;
    const ogImage = seo?.og_image;
    const scripts: Array<{ type: string; children: string }> = [];
    if (listing) {
      scripts.push({
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Product",
          name: domain,
          description,
          url,
          category: listing.category ?? "Domain name",
          brand: { "@type": "Brand", name: "Domainry" },
          ...(priceValue
            ? {
                offers: {
                  "@type": "Offer",
                  price: priceValue,
                  priceCurrency: currency,
                  availability: "https://schema.org/InStock",
                  url,
                },
              }
            : {}),
        }),
      });
    }
    if (Array.isArray(seo?.faq_json) && seo.faq_json.length > 0) {
      scripts.push({
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: seo.faq_json.map((f) => ({
            "@type": "Question",
            name: f.q,
            acceptedAnswer: { "@type": "Answer", text: f.a },
          })),
        }),
      });
    }
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: ogTitle },
        { property: "og:description", content: ogDescription },
        { property: "og:url", content: url },
        { property: "og:type", content: "product" },
        ...(ogImage ? [{ property: "og:image", content: ogImage }, { name: "twitter:image", content: ogImage }] : []),
        ...(seo?.keywords ? [{ name: "keywords", content: seo.keywords }] : []),
        ...(seo?.noindex ? [{ name: "robots", content: "noindex,nofollow" }] : []),
      ],
      links: [{ rel: "canonical", href: canonical }],
      scripts,
    };
  },
});

function DomainDetail() {
  const { slug } = Route.useParams();
  const { data } = useSuspenseQuery(q(slug));
  const { user } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const placeBidFn = useServerFn(placeBid);
  const makeOfferFn = useServerFn(makeOffer);
  const toggleFavFn = useServerFn(toggleFavorite);
  const sendMessageFn = useServerFn(sendMessage);

  const [bidAmount, setBidAmount] = useState("");
  const [offerAmount, setOfferAmount] = useState("");
  const [offerMessage, setOfferMessage] = useState("");
  const [msgBody, setMsgBody] = useState("");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutKind, setCheckoutKind] = useState<"buy" | "rent" | null>(null);
  const [boostOpen, setBoostOpen] = useState(false);
  const debounceCheckout = useCheckoutDebounce();
  const openCheckoutFor = debounceCheckout((kind: "buy" | "rent") => {
    if (checkoutOpen) return;
    if (!user) { navigate({ to: "/auth" }); return; }
    hapticTap();
    setCheckoutKind(kind);
    setCheckoutOpen(true);
  });

  // Mint one idempotency key per bid attempt. React Query's built-in retry
  // and any user re-click while the request is in flight reuse the same
  // key, so the RPC returns the original outcome instead of double-applying.
  // A fresh key is minted on success / final failure for the next attempt.
  const bidIdemKeyRef = useRef<string | null>(null);
  const bidMutation = useMutation({
    mutationFn: async (amount: number) => {
      if (!data.auction) throw new Error("No auction");
      if (!bidIdemKeyRef.current) bidIdemKeyRef.current = crypto.randomUUID();
      return placeBidFn({
        data: {
          auction_id: data.auction.id,
          amount,
          idempotency_key: bidIdemKeyRef.current,
        },
      });
    },
    onSuccess: (res) => {
      const bidCid = (res as { bid_cid?: string } | undefined)?.bid_cid;
      toast.success("Bid placed", bidCid ? { description: `Trace: ${bidCid}` } : undefined);
      if (bidCid) console.info("[placeBid client] ok", { bid_cid: bidCid });
      queryClient.invalidateQueries({ queryKey: ["listing", slug] });
      setBidAmount("");
      bidIdemKeyRef.current = null;
    },
    onError: async (e) => {
      const { toFriendlyBidError } = await import("@/lib/bid-errors");
      const friendly = toFriendlyBidError(e);
      const bidCid = (e as { bid_cid?: string } | null)?.bid_cid;
      if (bidCid) console.error("[placeBid client] failed", { bid_cid: bidCid, kind: friendly.kind });
      const description = [friendly.hint, bidCid ? `Trace: ${bidCid}` : null].filter(Boolean).join(" · ");
      toast.error(friendly.message, description ? { description } : undefined);
      // Recycle the key on non-transient failures so the next attempt gets
      // a fresh key. Keep it for network errors so a retry stays idempotent.
      if (friendly.kind !== "network") bidIdemKeyRef.current = null;
    },
  });

  const offerMutation = useMutation({
    mutationFn: async (payload: { amount: number; message?: string }) => {
      if (!data.listing) throw new Error("No listing");
      return makeOfferFn({ data: { listing_id: data.listing.id, amount: payload.amount, message: payload.message } });
    },
    onSuccess: () => {
      toast.success("Offer sent to seller");
      setOfferAmount("");
      setOfferMessage("");
    },
    onError: (e) => toast.error(e.message),
  });

  const favMutation = useMutation({
    mutationFn: async () => {
      if (!user) {
        navigate({ to: "/auth" });
        throw new Error("Sign in to save");
      }
      if (!data.listing) throw new Error("No listing");
      return toggleFavFn({ data: { listing_id: data.listing.id } });
    },
    onSuccess: (res) => toast.success(res.favorited ? "Added to favorites" : "Removed"),
    onError: (e) => toast.error(e.message),
  });

  const messageMutation = useMutation({
    mutationFn: async (body: string) => {
      if (!user) { navigate({ to: "/auth" }); throw new Error("Sign in to message"); }
      if (!data.listing || !data.seller) throw new Error("No listing");
      return sendMessageFn({
        data: { listing_id: data.listing.id, recipient_id: data.seller.id, body },
      });
    },
    onSuccess: () => {
      toast.success("Message sent");
      setMsgBody("");
    },
    onError: (e) => toast.error(e.message),
  });

  if (!data.listing) {
    return (
      <div>
        <SiteHeader />
        <div className="mx-auto max-w-3xl px-4 py-24 text-center">
          <StevieHeading as="h1" title="Lot not found" className="text-4xl" />
          <p className="mt-3 text-muted-foreground">This domain isn't in our vault.</p>
          <Button className="mt-6" asChild><Link to="/browse">Back to floor</Link></Button>
        </div>
        <SiteFooter />
      </div>
    );
  }

  const l = data.listing;
  const a = data.auction;
  const currentBid = a?.current_bid ? Number(a.current_bid) : null;
  const minBid = currentBid ? currentBid + Number(a?.min_increment ?? 25) : Number(a?.starting_bid ?? 0);
  const showBuy = !!l.buy_price && l.listing_type !== "rent";
  const showRent = !!l.monthly_price;
  const isAuction = l.listing_type === "auction" && a;
  const now = Date.now();
  const auctionState = (a?.state ?? "").toLowerCase();
  const terminalStates = ["ended_sold", "ended_no_reserve", "ended_unpaid", "canceled"];
  const auctionEnded =
    !!a && (a.ended === true || terminalStates.includes(auctionState) || (!!a.ends_at && new Date(a.ends_at).getTime() <= now));
  const auctionScheduled = !!a && !auctionEnded && !!a.starts_at && new Date(a.starts_at).getTime() > now;
  const auctionLive = !!isAuction && !auctionEnded && !auctionScheduled;
  const auctionOutcome: "sold" | "unsold" | "canceled" | null = !auctionEnded
    ? null
    : auctionState === "ended_sold"
      ? "sold"
      : auctionState === "canceled"
        ? "canceled"
        : "unsold";
  const seller = data.seller;
  const whois = data.whois;

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-12 md:px-8">
        <Link to="/browse" className="font-mono text-xs uppercase tracking-widest text-muted-foreground hover:text-brass">
          ← Back to floor
        </Link>

        <div className="mt-8 grid gap-10 md:grid-cols-[1.5fr_1fr]">
          {/* Left: domain hero */}
          <div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs uppercase tracking-widest text-brass">
                {l.listing_type === "buy" ? "Buy now" : l.listing_type === "rent" ? "Rent monthly" : "Live auction"}
              </span>
              {l.category && (
                <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 text-xs text-muted-foreground">
                  {l.category}
                </span>
              )}
            </div>
            <StevieHeading
              as="h1"
              title={l.domain}
              className="mt-4 break-all font-mono text-4xl font-medium tracking-tight md:text-6xl lg:text-7xl"
            />


            {l.description && (
              <p className="mt-6 max-w-xl text-lg text-muted-foreground">{l.description}</p>
            )}

            <div className="mt-8 grid grid-cols-2 gap-4 border-y border-hairline py-5 md:grid-cols-4">
              <Metric label="Extension" value={`.${l.tld}`} />
              <Metric label="Length" value={`${l.domain.replace(/\..+/, "").length} chars`} />
              <Metric label="Currency" value={l.currency} />
              <Metric label="Views" value={String(l.view_count)} />
            </div>

            {seller && (
              <div className="mt-6 flex items-center gap-3 text-sm text-muted-foreground">
                <div className="h-9 w-9 rounded-full bg-surface-elevated grid place-items-center font-medium text-foreground">
                  {seller.display_name?.[0]?.toUpperCase() ?? "S"}
                </div>
                <div>
                  <p className="text-foreground">{seller.display_name ?? "Verified seller"}</p>
                  <p className="text-xs">
                    <ShieldCheck className="mr-1 inline h-3 w-3 text-brass" />
                    Ownership verified via DNS
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Right: actions */}
          <div className="space-y-4">
            {isAuction && (
              <div className="rounded-lg border border-hairline bg-surface p-6">
                <div className="flex items-center justify-between">
                  {auctionLive ? (
                    <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-live">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-live" /> Live
                    </span>
                  ) : auctionScheduled ? (
                    <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-brass">
                      <Clock className="h-3 w-3" /> Scheduled
                    </span>
                  ) : (
                    <span
                      className={
                        "flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest " +
                        (auctionOutcome === "sold" ? "text-violet-500" : "text-destructive")
                      }
                    >
                      <span
                        className={
                          "h-1.5 w-1.5 rounded-full " +
                          (auctionOutcome === "sold" ? "bg-violet-500" : "bg-destructive")
                        }
                      />
                      {auctionOutcome === "sold"
                        ? "Sold"
                        : auctionOutcome === "canceled"
                          ? "Canceled"
                          : "Ended"}
                    </span>
                  )}
                  {auctionLive && <Countdown endsAt={a.ends_at} />}
                  {auctionScheduled && (
                    <span className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
                      Starts <Countdown endsAt={a.starts_at!} compact />
                    </span>
                  )}
                </div>
                <p className="mt-6 text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
                  {auctionEnded ? (auctionOutcome === "sold" ? "Winning bid" : "Final bid") : currentBid ? "Current bid" : "Starting bid"}
                </p>
                <p className="mt-1 font-serif text-4xl">{formatPrice(currentBid ?? a.starting_bid, l.currency)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {a.bid_count} bids
                  {auctionLive && <> · min next {formatPrice(minBid, l.currency)}</>}
                </p>
                {auctionLive ? (
                  <form
                    className="mt-5 flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!user) {
                        // Preserve the intended bid page so /auth can bounce
                        // the user back after sign-in (auth.tsx reads
                        // `search.redirect` when it starts with "/"). Kept in
                        // sync with e2e/place-bid-anonymous-returnto.spec.ts.
                        const returnTo =
                          typeof window !== "undefined"
                            ? `${window.location.pathname}${window.location.search}`
                            : `/domains/${l.domain}`;
                        navigate({ to: "/auth", search: { redirect: returnTo } as never });
                        return;
                      }
                      const amount = Number(bidAmount);
                      if (!amount || amount < minBid) { toast.error(`Bid must be at least ${formatPrice(minBid, l.currency)}`); return; }
                      bidMutation.mutate(amount);
                    }}
                  >
                    <Input inputMode="numeric" value={bidAmount} onChange={(e) => setBidAmount(e.target.value)} placeholder={String(minBid)} />
                    <Button
                      type="submit"
                      className="cta-tap"
                      disabled={bidMutation.isPending}
                      data-loading={bidMutation.isPending ? "true" : undefined}
                      aria-busy={bidMutation.isPending}
                      aria-live="polite"
                    >
                      {bidMutation.isPending ? (
                        <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Placing…</>
                      ) : (
                        <><Gavel className="mr-2 h-4 w-4" aria-hidden="true" /> Place bid</>
                      )}
                    </Button>
                  </form>
                ) : (
                  <p
                    role="status"
                    className={
                      "mt-5 rounded-md border px-3 py-2 text-xs " +
                      (auctionScheduled
                        ? "border-brass/30 bg-brass/5 text-brass"
                        : auctionOutcome === "sold"
                          ? "border-violet-500/30 bg-violet-500/5 text-violet-500"
                          : "border-destructive/30 bg-destructive/5 text-destructive")
                    }
                  >
                    {auctionScheduled
                      ? "Bidding opens when the auction starts."
                      : auctionOutcome === "sold"
                        ? "This auction has ended and the winning bid was accepted."
                        : auctionOutcome === "canceled"
                          ? "This auction was canceled and is no longer accepting bids."
                          : "This auction has ended. Bidding is closed."}
                  </p>
                )}
              </div>
            )}

            {showBuy && (
              <div className="rounded-lg border border-hairline bg-surface p-6">
                <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">Buy outright</p>
                <p className="mt-1 font-serif text-4xl">{formatPrice(l.buy_price, l.currency)}</p>
                <p className="mt-1 text-xs text-muted-foreground">One-time · escrow · transferred in 3–7 days</p>
                <Button
                  className="cta-tap mt-5 w-full"
                  size="lg"
                  data-loading={checkoutOpen && checkoutKind === "buy" ? "true" : undefined}
                  aria-busy={checkoutOpen && checkoutKind === "buy"}
                  aria-live="polite"
                  disabled={checkoutOpen && checkoutKind === "rent"}
                  aria-label={`Buy ${l.domain} for ${formatPrice(l.buy_price, l.currency)}`}
                  onClick={() => openCheckoutFor("buy")}
                >
                  {checkoutOpen && checkoutKind === "buy" ? (
                    <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Opening checkout…</>
                  ) : (
                    <><Tag className="mr-2 h-4 w-4" aria-hidden="true" /> Buy for {formatPrice(l.buy_price, l.currency)}</>
                  )}
                </Button>
              </div>
            )}

            {showRent && (
              <div className="rounded-lg border border-hairline bg-surface p-6">
                <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">Lease monthly</p>
                <p className="mt-1 font-serif text-4xl">{formatPrice(l.monthly_price, l.currency)}<span className="ml-1 text-lg text-muted-foreground">/mo</span></p>
                <p className="mt-1 text-xs text-muted-foreground">Cancel anytime · option to purchase</p>
                <Button
                  className="cta-tap mt-5 w-full"
                  size="lg"
                  data-loading={checkoutOpen && checkoutKind === "rent" ? "true" : undefined}
                  aria-busy={checkoutOpen && checkoutKind === "rent"}
                  aria-live="polite"
                  disabled={checkoutOpen && checkoutKind === "buy"}
                  aria-label={`Start monthly lease for ${l.domain}`}
                  onClick={() => openCheckoutFor("rent")}
                >
                  {checkoutOpen && checkoutKind === "rent" ? (
                    <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Opening checkout…</>
                  ) : (
                    <><Repeat className="mr-2 h-4 w-4" aria-hidden="true" /> Start lease</>
                  )}
                </Button>
              </div>
            )}

            <ValuationBlock domain={l.domain} currency={l.currency} />


            <Dialog
              open={checkoutOpen}
              onOpenChange={(open) => {
                if (!open && checkoutOpen) {
                  toast("Checkout cancelled", {
                    description: `No charge was made for ${l.domain}. You can restart anytime.`,
                  });
                }
                setCheckoutOpen(open);
              }}
            >
              <DialogContent className="max-w-3xl">
                <DialogHeader>
                  <DialogTitle>{checkoutKind === "buy" ? `Buy ${l.domain}` : `Lease ${l.domain}`}</DialogTitle>
                </DialogHeader>
                {checkoutOpen && checkoutKind && (
                  <StripeEmbeddedCheckoutView
                    listing_id={l.id}
                    kind={checkoutKind}
                    returnUrl={`${window.location.origin}/checkout/return?session_id={CHECKOUT_SESSION_ID}`}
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


            {l.allow_offers && (
              <div className="rounded-lg border border-hairline bg-surface p-6">
                <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">Not the right price?</p>
                <StevieHeading title="Make an offer" tintKey={l.domain} className="mt-1 text-2xl" />
                <Dialog>
                  <DialogTrigger asChild>
                    <Button variant="outline" className="mt-5 w-full">
                      <MessageSquare className="mr-2 h-4 w-4" /> Send offer
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle className="font-serif" style={{ color: stevieInk(l.domain) }}>Offer on {l.domain}</DialogTitle>
                    </DialogHeader>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!user) { navigate({ to: "/auth" }); return; }
                        const amount = Number(offerAmount);
                        const parsed = z.number().positive().safeParse(amount);
                        if (!parsed.success) { toast.error("Enter a valid amount"); return; }
                        offerMutation.mutate({ amount, message: offerMessage || undefined });
                      }}
                      className="space-y-4"
                    >
                      <div>
                        <label className="text-xs font-mono uppercase tracking-widest text-muted-foreground">Your offer ({l.currency})</label>
                        <Input inputMode="numeric" value={offerAmount} onChange={(e) => setOfferAmount(e.target.value)} className="mt-1.5" placeholder="5000" />
                      </div>
                      <div>
                        <label className="text-xs font-mono uppercase tracking-widest text-muted-foreground">Message (optional)</label>
                        <Textarea value={offerMessage} onChange={(e) => setOfferMessage(e.target.value)} maxLength={500} className="mt-1.5" placeholder="A note to the seller…" />
                      </div>
                      <DialogFooter>
                        <Button
                          type="submit"
                          className="cta-tap"
                          disabled={offerMutation.isPending}
                          data-loading={offerMutation.isPending ? "true" : undefined}
                          aria-busy={offerMutation.isPending}
                          aria-live="polite"
                        >
                          {offerMutation.isPending ? (
                            <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Sending…</>
                          ) : (
                            "Send offer"
                          )}
                        </Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
              </div>
            )}

            {seller && user?.id !== l.seller_id && (
              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="outline" className="cta-tap w-full">
                    <MessageSquare className="mr-2 h-4 w-4" /> Message seller
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle className="font-serif" style={{ color: stevieInk(l.domain) }}>Message about {l.domain}</DialogTitle>
                  </DialogHeader>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (msgBody.trim()) messageMutation.mutate(msgBody.trim());
                    }}
                    className="space-y-4"
                  >
                    <Textarea
                      value={msgBody}
                      onChange={(e) => setMsgBody(e.target.value)}
                      maxLength={2000}
                      placeholder="Ask a question, propose a deal…"
                      className="min-h-[120px]"
                    />
                    <DialogFooter>
                      <Button
                        type="submit"
                        className="cta-tap"
                        disabled={messageMutation.isPending || !msgBody.trim()}
                        data-loading={messageMutation.isPending ? "true" : undefined}
                        aria-busy={messageMutation.isPending}
                        aria-live="polite"
                      >
                        {messageMutation.isPending ? (
                          <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Sending…</>
                        ) : (
                          "Send message"
                        )}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            )}

            <Button variant="ghost" className="w-full text-muted-foreground" onClick={() => favMutation.mutate()}>
              <Heart className="mr-2 h-4 w-4" /> Save to favorites
            </Button>

            {user?.id && user.id === l.seller_id && (
              <>
                {data.active_promotions && data.active_promotions.length > 0 && (
                  <div className="rounded-lg border border-brass/40 bg-brass/5 p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <Rocket className="h-4 w-4 text-brass" />
                      <p className="font-mono text-xs uppercase tracking-widest text-brass">
                        Active promotion{data.active_promotions.length > 1 ? "s" : ""}
                      </p>
                    </div>
                    {data.active_promotions.map((p) => {
                      return (

                        <div key={p.id} className="text-sm">
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-foreground">{p.addon_name}</span>
                            <Countdown endsAt={p.ends_at} compact />
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Ends {new Date(p.ends_at).toLocaleString()}
                          </p>
                        </div>
                      );
                    })}
                    <p className="text-xs text-muted-foreground border-t border-brass/20 pt-2">
                      Buying the same add-on again extends this promotion's end
                      date — it won't stack a duplicate. A different add-on adds
                      its own separate boost.
                    </p>
                  </div>
                )}
                <Button
                  variant="outline"
                  className="cta-tap w-full border-brass/60 text-brass hover:bg-brass/10"
                  onClick={() => setBoostOpen(true)}
                >
                  <Rocket className="mr-2 h-4 w-4" />
                  {data.active_promotions && data.active_promotions.length > 0
                    ? "Extend or add promotion"
                    : "Boost or extend promotion"}
                </Button>
                <BoostListingDialog
                  open={boostOpen}
                  onOpenChange={setBoostOpen}
                  listingId={l.id}
                  listingDomain={l.domain}
                  activePromotions={data.active_promotions ?? []}
                />

              </>
            )}
          </div>
        </div>

        {isAuction && data.bids.length > 0 && (
          <div className="mt-16">
            <StevieHeading as="h2" title="Bid ladder" tintKey={l.domain} className="text-3xl" />
            <Tabs defaultValue="history" className="mt-6">
              <TabsList>
                <TabsTrigger value="history">History</TabsTrigger>
                <TabsTrigger value="rules">Auction rules</TabsTrigger>
              </TabsList>
              <TabsContent value="history">
                <div className="mt-4 divide-y divide-hairline overflow-hidden rounded-lg border border-hairline bg-surface">
                  {data.bids.map((b, i) => (
                    <div key={b.id} className="flex items-center justify-between px-5 py-3">
                      <span className="font-mono text-sm text-muted-foreground">Bid #{data.bids.length - i}</span>
                      <span className="font-serif text-xl">{formatPrice(Number(b.amount), l.currency)}</span>
                      <span className="text-xs text-muted-foreground">{new Date(b.created_at).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </TabsContent>
              <TabsContent value="rules">
                <div className="mt-4 rounded-lg border border-hairline bg-surface p-6 text-sm text-muted-foreground">
                  <p>Minimum increment: {formatPrice(Number(a?.min_increment ?? 25), l.currency)}. Winner pays the final bid; domain transferred within 7 days of payment via manual registrar handoff.</p>
                </div>
              </TabsContent>
            </Tabs>
          </div>
        )}

        <OwnershipHistory
          domain={l.domain}
          listedAt={l.created_at}
          sellerName={seller?.display_name ?? null}
          registeredAt={whois?.registered_at ?? null}
          lastCheckedAt={whois?.availability_checked_at ?? null}
        />
      </main>
      <SiteFooter />
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">{label}</p>
      <p className="mt-1 font-serif text-lg">{value}</p>
    </div>
  );
}

function OwnershipHistory({
  domain,
  listedAt,
  sellerName,
  registeredAt,
  lastCheckedAt,
}: {
  domain: string;
  listedAt: string;
  sellerName: string | null;
  registeredAt: string | null;
  lastCheckedAt: string | null;
}) {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

  const events: Array<{ icon: typeof History; title: string; when: string; detail?: string }> = [];

  if (registeredAt) {
    const regY = new Date(registeredAt).getUTCFullYear();
    const nowY = new Date().getUTCFullYear();
    const yrs = Number.isFinite(regY) && nowY - regY >= 0 ? nowY - regY : null;
    const ago = yrs == null ? "" : yrs === 0 ? " · less than 1 year ago" : ` · ${yrs} ${yrs === 1 ? "year" : "years"} ago`;
    events.push({
      icon: History,
      title: "First registered",
      when: `${fmt(registeredAt)}${ago}`,
      detail: `WHOIS record for ${domain}`,
    });
  }
  events.push({
    icon: UserRound,
    title: sellerName ? `Custodianship — ${sellerName}` : "Current custodian",
    when: fmt(listedAt),
    detail: "DNS ownership verified by Domainry",
  });
  events.push({
    icon: Tag,
    title: "Listed on Domainry",
    when: fmt(listedAt),
    detail: "Available on the marketplace",
  });
  if (lastCheckedAt) {
    events.push({
      icon: Clock,
      title: "Availability re-verified",
      when: fmt(lastCheckedAt),
      detail: "Latest RDAP status check",
    });
  }

  return (
    <section aria-labelledby="ownership-history" className="mt-16">
      <StevieHeading as="h2" title="Ownership history" tintKey={domain} className="text-3xl" >
        <span id="ownership-history">Ownership history</span>
      </StevieHeading>
      <p className="mt-2 text-sm text-muted-foreground">
        Provenance we can attest to for {domain}. Older transfers before Domainry are only available where WHOIS retains them.
      </p>
      <ol className="mt-6 space-y-4 border-l border-hairline pl-6">
        {events.map((e, i) => {
          const Icon = e.icon;
          return (
            <li key={i} className="relative">
              <span className="absolute -left-[33px] top-1 grid h-6 w-6 place-items-center rounded-full border border-hairline bg-surface text-brass">
                <Icon className="h-3 w-3" />
              </span>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-serif text-lg text-foreground">{e.title}</p>
                <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">{e.when}</p>
              </div>
              {e.detail && <p className="mt-0.5 text-sm text-muted-foreground">{e.detail}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
