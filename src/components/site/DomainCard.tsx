// Marketplace domain card — visually aligned with the /drops DropCard so
// the site reads as one system. Uses the same deterministic identity
// (DomainLogo + identityForDomain) for icon/hue/font, the same badge row
// (category + SLD length), edge-glow + hover-lift, tooltip on the name,
// and a premium/featured corner ribbon. Marketplace-specific bits
// (Buy/Rent/Auction pricing, Countdown, FavoriteButton, QuickView) stay.
import { Link } from "@tanstack/react-router";
import { useState, type KeyboardEvent, type MouseEvent } from "react";

import { Crown, Gavel, Heart, Loader2, Repeat, Sparkles, Tag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatPrice } from "@/lib/format";
import { sldLength } from "@/lib/sld";
import { traceDelay } from "@/lib/trace-delay";
import { identityForDomain } from "@/lib/domain-category";
import { computeQualityScore, yearsSince } from "@/lib/domain-score";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { DomainLogo } from "@/components/DomainLogo";
import { Countdown } from "./Countdown";
import { EndingSoonBadge } from "./EndingSoonBadge";
import { AuctionScheduleBlock } from "./AuctionScheduleBlock";
import { FavoriteButton } from "./FavoriteButton";
import { DomainQuickView } from "./DomainQuickView";
import { ValuationRect } from "./HumbleworthValuation";
import { AvailabilityChip, type AvailabilityState } from "./AvailabilityChip";
import { hapticTap } from "@/lib/haptics";
import { useListingImpression, trackListingClick } from "@/hooks/use-listing-metrics";

type Listing = {
  id: string;
  domain: string;
  slug: string;
  tld: string;
  listing_type: "buy" | "rent" | "auction";
  buy_price: number | null;
  monthly_price: number | null;
  min_rental_months?: number | null;
  reserve_price?: number | null;
  currency: string;
  description?: string | null;
  category?: string | null;
  featured?: boolean;
  favorites_count?: number;
  // Vault/drops parity fields (all optional — enriched from dropped_domains)
  registered_at?: string | null;
  age_source?: string | null;
  age_fetched_at?: string | null;

  drops_score?: number | null;
  is_dictionary_word?: boolean | null;
  is_premium?: boolean | null;
  premium_price_usd?: number | null;
  status?: string | null;
  /** Currently-active paid promotion (browse bump, home feature, etc.).
   *  When present, the card renders a "Promoted" badge with the expiry. */
  active_promotion?: {
    addon_slug: string;
    ends_at: string;
    starts_at?: string | null;
    created_at?: string | null;
  } | null;
};


const TYPE_META: Record<Listing["listing_type"], { icon: typeof Tag; label: string; hue: string }> = {
  buy: { icon: Tag, label: "Buy now", hue: "text-brass" },
  rent: { icon: Repeat, label: "Rent monthly", hue: "text-brass" },
  auction: { icon: Gavel, label: "Live auction", hue: "text-live" },
};

export function DomainCard({ listing, endsAt, startsAt, currentBid, bidCount }: {
  listing: Listing;
  endsAt?: string | null;
  startsAt?: string | null;
  currentBid?: number | null;
  /** Total accepted bids on the auction (drives the "Bids made" cell). */
  bidCount?: number | null;
}) {
  const meta = TYPE_META[listing.listing_type];

  const Icon = meta.icon;
  const s = identityForDomain(listing.domain);
  const featured = !!listing.featured;
  const price =
    listing.listing_type === "buy"
      ? listing.buy_price
      : listing.listing_type === "rent"
        ? listing.monthly_price
        : currentBid ?? listing.reserve_price ?? 0;
  const sldLen = sldLength(listing.domain, listing.tld);
  const qualityScore =
    typeof listing.drops_score === "number" && Number.isFinite(listing.drops_score)
      ? Math.max(0, Math.min(100, Math.round(listing.drops_score)))
      : computeQualityScore(listing.domain, listing.tld, {
          isDictionaryWord: !!listing.is_dictionary_word,
        });
  const regYears = yearsSince(listing.registered_at ?? null);
  const isPremium = listing.is_premium === true;
  const tooltipText = `${listing.domain} — ${s.categoryLabel} • ${s.fontLabel}${featured ? " • featured" : ""}${isPremium ? " • premium" : ""}`;
  const domainPath = { to: "/domains/$slug" as const, params: { slug: listing.slug } };
  const status = (listing.status ?? "").toLowerCase();
  // Terminal outcome resolution for auctions/listings:
  //   • Explicit "sold" status ⇒ Sold chip (violet, positive outcome).
  //   • Any other terminal status (ended/closed/completed/settled) OR the
  //     scheduled end time has elapsed ⇒ decide Sold vs Ended-Unsold by
  //     whether a bid was accepted at/above the reserve. We treat
  //     currentBid >= reserve (or any bid when no reserve is set) as sold;
  //     everything else is Ended · Unsold.
  const auctionEndedByTime =
    listing.listing_type === "auction" && !!endsAt && new Date(endsAt).getTime() <= Date.now();
  const isTerminal = ["sold", "ended", "closed", "completed", "settled"].includes(status);
  const reserve = listing.reserve_price ?? null;
  const clearedReserve =
    typeof currentBid === "number" &&
    currentBid > 0 &&
    (reserve == null || currentBid >= reserve);
  const availabilityState: AvailabilityState | null =
    status === "sold"
      ? "sold"
      : isTerminal || auctionEndedByTime
        ? clearedReserve
          ? "sold"
          : "ended"
        : status === "active"
          ? "available"
          : status === "rented"
            ? "rented"
            : status === "pending"
              ? "pending"
              : null;

  // Per-CTA pending state so the tapped button shows a spinner while the
  // route transition to /domains/$slug is in flight. Prevents double-taps
  // (button also becomes disabled + aria-busy) without blocking the other
  // CTA on the same card.
  const [pendingCta, setPendingCta] = useState<null | "buy" | "rent" | "bid">(null);
  const impressionRef = useListingImpression(listing.id, listing.listing_type);

  // Primary-click handler for the CTA <Link>s. We DO NOT preventDefault:
  // the anchor must navigate natively so that middle-click, Cmd/Ctrl-click,
  // right-click "Open in new tab", and "Copy link" all keep working. We
  // only intercept modified/non-primary clicks to skip the spinner state,
  // and stop propagation so the outer card link doesn't double-fire.
  const ctaClick = (kind: "buy" | "rent" | "bid") => (event: MouseEvent) => {
    // New-tab / new-window / download intents — do nothing at all. We must
    // not preventDefault OR stopPropagation, so the browser's native link
    // behavior (open in new tab/window, download, copy link) is preserved
    // exactly as it would be on a bare <a href>. We also skip click
    // tracking here since the current tab isn't navigating to the domain.
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    // Primary click — this tab is about to navigate. Safe to stop the
    // outer card overlay from double-firing and to flip pending state.
    event.stopPropagation();
    trackListingClick(listing.id, kind);
    if (pendingCta) {
      event.preventDefault();
      return;
    }
    hapticTap();
    setPendingCta(kind);
    // Link handles navigation natively.
  };

  // Native <a> elements activate on Enter but NOT on Space. Our CTAs are
  // rendered as anchors (Button asChild + Link) but visually read as
  // buttons, so keyboard users reasonably expect Space to activate them
  // too. Forward Space to a synthetic click on the anchor itself — the
  // browser then follows the href, preserving router SPA navigation via
  // TanStack Link's own click handler. We stopPropagation so the outer
  // card overlay (tabIndex=-1, non-tabbable) can never be triggered by a
  // keyboard event bubbling up from a focused CTA.
  const ctaKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Native <a> activates on Enter but not Space. Our CTAs render as
    // anchors (Button asChild + Link) but read as buttons, so keyboard
    // users reasonably expect Space to activate them too. Forward Space
    // to a synthetic click on the focused element (the anchor via Radix
    // Slot). Attached to the parent Button because TanStack Link's own
    // prop pipeline does not reliably keep custom event handlers on the
    // rendered anchor.
    if (event.key !== " " && event.key !== "Spacebar") return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).click();
  };

  return (
    <article
      ref={impressionRef as React.RefObject<HTMLElement>}
      aria-label={`${listing.domain} — ${meta.label}`}
      className="card-edge-glow group relative flex h-full flex-col overflow-hidden rounded-lg border p-4 [transition:transform_200ms_ease,box-shadow_200ms_ease,border-color_200ms_ease] will-change-transform hover:-translate-y-0.5 focus-within:-translate-y-0.5 focus-visible:outline-none focus-within:ring-2 focus-within:ring-brass focus-within:ring-offset-2 focus-within:ring-offset-background motion-reduce:transform-none motion-reduce:transition-none"
      style={{
        background: `linear-gradient(135deg, ${s.tint}, transparent 70%)`,
        borderColor: featured ? "rgb(245 158 11 / 0.6)" : s.border,
        boxShadow: featured ? "0 0 0 1px rgb(245 158 11 / 0.25) inset" : undefined,
        minHeight: "19.625rem",
        ["--trace-delay" as string]: traceDelay(listing.domain, 4200, "card"),
      }}
    >
      {/* Full-card link overlay — a real anchor so middle-click, Cmd/Ctrl-click,
          and right-click "Open in new tab" / "Copy link" work on the card body.
          Sits at z-[1]; every interactive child (CTAs, favorite, quick-view,
          tooltips) sits at z-[2]+ so it renders above and receives its own
          clicks first. */}
      <Link
        {...domainPath}
        aria-label={`Open ${listing.domain}`}
        tabIndex={-1}
        onClick={() => trackListingClick(listing.id, listing.listing_type)}
        className="absolute inset-0 z-[1] rounded-lg focus:outline-none"
      >
        <span className="sr-only">Open {listing.domain}</span>
      </Link>

      {/* Top-edge label stack — deterministic priority: Premium > Featured.
          Both render as sibling rectangular tabs in a centered flex row so
          they can coexist without overlap. On narrow cards (< sm) only the
          highest-priority tab is shown to guarantee the row never wraps or
          clips against the top-LEFT NEW ribbon or top-RIGHT favorite. Each
          tab exposes an accessible name via role="img" + aria-label and a
          native title tooltip. */}
      {(isPremium || featured) && (
        <div className="ribbon-tab-row">
          {isPremium && (
            <span
              role="img"
              aria-label="Premium registrar tier — this domain carries premium pricing at the registrar"
              title="Premium registrar tier"
              className="ribbon-tab ribbon-tab--premium"
            >
              <Crown aria-hidden="true" className="mr-1 inline h-2.5 w-2.5" /> Premium
            </span>
          )}
          {featured && (
            <span
              role="img"
              aria-label="Featured listing — boosted placement in the marketplace"
              title="Featured listing"
              className={
                (isPremium ? "hidden sm:inline-flex " : "") +
                "ribbon-tab ribbon-tab--featured"
              }
            >
              <Crown aria-hidden="true" className="mr-1 inline h-2.5 w-2.5" /> Featured
            </span>
          )}
        </div>
      )}





      {/* Header row: logo + domain name + badges.
          Uses the shared `card-header-row-both-corners` utility so the
          corner inset (--card-corner-inset in src/styles.css) is applied
          on BOTH sides — heart sits top-LEFT (matching /drops) and the
          Featured ribbon sits top-RIGHT. */}
      <div className="card-header-row-both-corners">


        <DomainLogo domain={listing.domain} size="lg" />
        <div className="flex min-w-0 flex-1 flex-col justify-between py-0">
          <div className="flex h-8 items-start justify-between gap-2 sm:h-9">
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <p
                    className={`relative z-[2] inline-block max-w-full cursor-help truncate text-lg leading-none sm:text-xl ${s.fontClass}`}
                    style={{ color: s.ink }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {listing.domain}
                  </p>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs text-center">
                  {tooltipText}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <div className="flex shrink-0 items-center gap-1.5">
              {(() => {
                const src = listing.age_source ?? null;
                const sourceLabel =
                  src === "rdap_authoritative"
                    ? "Authoritative RDAP"
                    : src === "rdap_org_fallback"
                      ? "rdap.org fallback"
                      : src === "rdap_none"
                        ? "RDAP (no registration event)"
                        : src === "rdap" || src === "marketplace_rdap"
                          ? "RDAP live lookup"
                          : src
                            ? `cached enrichment (${src})`
                            : "cached enrichment";
                const sourceShort =
                  src === "rdap_authoritative"
                    ? "AUTH"
                    : src === "rdap_org_fallback"
                      ? "rdap.org"
                      : src === "rdap_none"
                        ? "no data"
                        : null;
                const fetchedAt = listing.age_fetched_at
                  ? new Date(listing.age_fetched_at)
                  : null;
                const fetchedLabel = fetchedAt
                  ? fetchedAt.toLocaleString(undefined, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : null;
                const label = regYears == null ? "?" : regYears === 0 ? "<1y" : `${regYears}y`;
                const aria =
                  regYears == null
                    ? `Registration age unknown for ${listing.domain} — source: ${sourceLabel}${fetchedLabel ? `, last checked ${fetchedLabel}` : ""}`
                    : regYears === 0
                      ? `${listing.domain} registered less than a year ago — source: ${sourceLabel}`
                      : `${listing.domain} registered ${regYears} ${regYears === 1 ? "year" : "years"} ago — source: ${sourceLabel}`;
                const tip = (
                  <div className="space-y-1">
                    <div>
                      {regYears == null
                        ? "Registration age unavailable"
                        : regYears === 0
                          ? "First registered less than a year ago"
                          : `First registered ${regYears} ${regYears === 1 ? "year" : "years"} ago`}
                    </div>
                    <div className="text-[10px] opacity-80">Source: {sourceLabel}</div>
                    {fetchedLabel && (
                      <div className="text-[10px] opacity-80">Last checked: {fetchedLabel}</div>
                    )}
                  </div>
                );
                return (
                  <TooltipProvider delayDuration={100}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          tabIndex={0}
                          aria-label={aria}
                          className="inline-flex flex-col items-center justify-center gap-0.5 shrink-0 cursor-help rounded-full border border-hairline/70 bg-muted/60 px-1.5 py-1 font-mono text-[10px] font-semibold leading-none tabular-nums text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1 focus-visible:ring-offset-background sm:text-xs min-h-8 sm:min-h-9"
                        >
                          <span>{label}</span>
                          {regYears == null && sourceShort && (
                            <span className="text-[7px] font-normal leading-none tracking-tight opacity-70">
                              {sourceShort}
                            </span>
                          )}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-[240px] text-center">
                        {tip}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                );
              })()}




              <TooltipProvider delayDuration={100}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className="inline-flex h-8 w-8 shrink-0 cursor-help items-center justify-center rounded-full border p-0 font-serif text-sm font-semibold leading-none tabular-nums sm:h-9 sm:w-9 sm:text-base"
                      style={{ color: s.ink, backgroundColor: s.tint, borderColor: s.border }}
                      aria-label={`Quality score ${qualityScore} out of 100`}
                      tabIndex={0}
                    >
                      {qualityScore}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-[260px] text-left">
                    <p className="mb-1 font-semibold">Quality score: {qualityScore}/100</p>
                    <p className="text-xs text-muted-foreground">
                      Deterministic score based on SLD length (shorter is better),
                      dictionary-word bonus, and TLD weight (.com {'>'} .ai {'>'} .io {'>'} others).
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>

              {typeof listing.favorites_count === "number" && listing.favorites_count > 0 && (
                <TooltipProvider delayDuration={100}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        tabIndex={0}
                        className="inline-flex h-7 shrink-0 cursor-help items-center gap-1 rounded-full border px-2 font-mono text-[10px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-brass"
                        style={{ color: s.ink, backgroundColor: s.tint, borderColor: s.border }}
                        aria-label={`${listing.favorites_count} saves`}
                      >
                        <Heart className="h-3 w-3 fill-current" />
                        {listing.favorites_count}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top">
                      {listing.favorites_count} {listing.favorites_count === 1 ? "person has" : "people have"} saved this domain
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
            </div>

          </div>

          <div className="flex min-h-5 flex-wrap items-center gap-x-1 gap-y-1 sm:min-h-[22px]">
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge
                    variant="outline"
                    tabIndex={0}
                    className="relative z-[2] min-w-0 shrink truncate whitespace-nowrap px-1.5 py-0 font-mono text-[10px] uppercase leading-none outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1 focus-visible:ring-offset-background"
                    style={{ color: s.ink, backgroundColor: s.tint, borderColor: s.border }}
                    aria-label={`Category: ${s.categoryLabel}`}
                  >
                    <span className="block truncate">{listing.category ?? s.categoryLabel}</span>
                  </Badge>
                </TooltipTrigger>
                <TooltipContent side="top">{listing.category ?? s.categoryLabel}</TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge
                    variant="secondary"
                    tabIndex={0}
                    className="shrink-0 whitespace-nowrap px-1.5 py-0 font-mono text-[10px] uppercase leading-none outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1 focus-visible:ring-offset-background"
                    aria-label={`${sldLen} characters in the SLD, excluding .${listing.tld}`}
                  >
                    {sldLen} chars
                  </Badge>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-[220px] text-center">
                  Counts the SLD only — the .{listing.tld} extension is excluded.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <Badge
              className={`shrink-0 gap-1 whitespace-nowrap bg-transparent px-1.5 py-0 font-mono text-[10px] uppercase leading-none ${meta.hue}`}
              variant="outline"
            >
              <Icon className="h-2.5 w-2.5" /> {meta.label}
            </Badge>

            {listing.registered_at && (() => {
              const dt = new Date(listing.registered_at);
              if (!Number.isFinite(dt.getTime())) return null;
              const short = dt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
              const full = dt.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
              return (
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Badge
                        variant="outline"
                        tabIndex={0}
                        className="shrink-0 whitespace-nowrap px-1.5 py-0 font-mono text-[10px] uppercase leading-none tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1 focus-visible:ring-offset-background"
                        aria-label={`First registered on ${full}${regYears !== null ? ` (${regYears} ${regYears === 1 ? "year" : "years"} ago)` : ""}`}
                      >
                        Reg {short}
                        {regYears !== null && (
                          <span className="ml-1 text-muted-foreground normal-case">
                            · {regYears === 0 ? "<1 yr ago" : `${regYears} ${regYears === 1 ? "yr" : "yrs"} ago`}
                          </span>
                        )}
                      </Badge>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-[240px] text-center">
                      First registered on {full}
                      {regYears !== null ? ` — ${regYears === 0 ? "less than a year ago" : `${regYears} ${regYears === 1 ? "year" : "years"} ago`}` : ""}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              );
            })()}

            {isPremium && (
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Badge
                      tabIndex={0}
                      className="shrink-0 cursor-help gap-1 whitespace-nowrap bg-amber-500/15 px-1.5 py-0 font-mono text-[10px] uppercase leading-none text-amber-500 outline-none hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-brass"
                      aria-label="Official premium domain"
                    >
                      <Crown className="h-2.5 w-2.5" /> premium
                    </Badge>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-[260px] text-left">
                    <p className="mb-1 font-semibold">Official premium</p>
                    <p className="text-xs text-muted-foreground">
                      Flagged as premium by the registry itself
                      {listing.premium_price_usd != null
                        ? ` (registry premium price ≈ $${Math.round(listing.premium_price_usd).toLocaleString()})`
                        : ""}
                      . These names carry a registry-set surcharge on top of the standard renewal.
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}

            {listing.active_promotion && (() => {
              const promo = listing.active_promotion;
              const endsMs = Date.parse(promo.ends_at);
              if (!Number.isFinite(endsMs) || endsMs <= Date.now()) return null;
              const nowMs = Date.now();
              const diffMs = endsMs - nowMs;
              const days = Math.floor(diffMs / 86_400_000);
              const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);
              const shortLeft =
                days >= 1 ? `${days}d` : hours >= 1 ? `${hours}h` : "<1h";
              const longLeft =
                days >= 1
                  ? `${days} ${days === 1 ? "day" : "days"}${hours ? ` ${hours}h` : ""}`
                  : hours >= 1
                    ? `${hours} ${hours === 1 ? "hour" : "hours"}`
                    : "less than an hour";
              const slug = promo.addon_slug;
              const kindLabel = slug.includes("home")
                ? "Homepage promotion"
                : slug.includes("browse")
                  ? "Browse promotion"
                  : "Promoted listing";
              const kindDescription = slug.includes("home")
                ? "This listing is boosted onto the home page featured slots for the duration below."
                : slug.includes("browse")
                  ? "This listing is boosted to the top of browse search results for the duration below."
                  : "This listing has an active paid promotion.";
              const fmt = (iso: string | null | undefined) => {
                if (!iso) return "—";
                const ms = Date.parse(iso);
                if (!Number.isFinite(ms)) return "—";
                return new Date(ms).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                });
              };
              const startedIso = promo.starts_at ?? promo.created_at ?? null;
              const startsMs = startedIso ? Date.parse(startedIso) : NaN;
              const totalMs =
                Number.isFinite(startsMs) && endsMs > startsMs ? endsMs - startsMs : null;
              const elapsedPct =
                totalMs && Number.isFinite(startsMs)
                  ? Math.max(0, Math.min(100, ((nowMs - startsMs) / totalMs) * 100))
                  : null;
              const endsIso = new Date(endsMs).toISOString();
              return (
                <Dialog>
                  <DialogTrigger asChild>
                    <Badge
                      role="button"
                      tabIndex={0}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") e.stopPropagation();
                      }}
                      className="shrink-0 cursor-pointer gap-1 whitespace-nowrap bg-brass/15 px-1.5 py-0 font-mono text-[10px] uppercase leading-none text-brass outline-none hover:bg-brass/25 focus-visible:ring-2 focus-visible:ring-brass"
                      aria-label={`${kindLabel} · expires in ${longLeft}. Open promotion details.`}
                    >
                      <Sparkles className="h-2.5 w-2.5" /> Promoted · {shortLeft} left
                    </Badge>
                  </DialogTrigger>
                  <DialogContent
                    className="sm:max-w-md"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <DialogHeader>
                      <DialogTitle className="flex items-center gap-2">
                        <Sparkles className="h-4 w-4 text-brass" />
                        {kindLabel}
                      </DialogTitle>
                      <DialogDescription>
                        {listing.domain} — {kindDescription}
                      </DialogDescription>
                    </DialogHeader>
                    <dl className="mt-2 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
                      <dt className="text-muted-foreground">Promotion</dt>
                      <dd className="font-medium">{kindLabel}</dd>
                      <dt className="text-muted-foreground">Add-on</dt>
                      <dd className="font-mono text-xs">{slug}</dd>
                      <dt className="text-muted-foreground">Started</dt>
                      <dd>{fmt(startedIso)}</dd>
                      <dt className="text-muted-foreground">Expires</dt>
                      <dd>
                        <time dateTime={endsIso}>{fmt(promo.ends_at)}</time>
                      </dd>
                      <dt className="text-muted-foreground">Time left</dt>
                      <dd>{longLeft}</dd>
                    </dl>
                    {elapsedPct != null && (
                      <div className="mt-3">
                        <div
                          className="h-1.5 w-full overflow-hidden rounded-full bg-brass/15"
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(elapsedPct)}
                          aria-label="Promotion progress"
                        >
                          <div
                            className="h-full bg-brass"
                            style={{ width: `${elapsedPct}%` }}
                          />
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {Math.round(elapsedPct)}% of promotion window elapsed
                        </p>
                      </div>
                    )}
                  </DialogContent>
                </Dialog>
              );
            })()}
          </div>

        </div>
      </div>


      <ValuationRect
        domain={listing.domain}
        currency={listing.currency}
        inkColor={s.ink}
        className="mt-3"
      />

      {/* Price + CTA footer — each price sits directly to the left of its own CTA */}
      <div className="relative z-[1] mt-auto flex min-h-[8.8125rem] flex-col gap-2 border-t border-hairline pt-4">
        <div className="mt-auto flex flex-col gap-2">


        {listing.listing_type === "auction" ? (


          <>
          {endsAt && (
            <AuctionScheduleBlock startsAt={startsAt ?? null} endsAt={endsAt} bidCount={bidCount ?? 0} className="-mt-1" />
          )}
          <div className="flex items-end justify-between gap-3">



            <div className="min-w-0 flex-1">
              {availabilityState && (
                <AvailabilityChip state={availabilityState} className="mb-1.5 leading-none" />
              )}
              <p className="text-[10px] font-mono uppercase leading-none tracking-[0.2em] text-muted-foreground">
                {currentBid ? "Current bid" : "Starting"}
              </p>
              <p className="mt-1 truncate font-serif text-2xl leading-none text-foreground tabular-nums">
                {formatPrice(price, listing.currency)}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              {endsAt && <EndingSoonBadge endsAt={endsAt} />}
              {endsAt && <Countdown endsAt={endsAt} compact />}
              <Button
                asChild
                size="sm"
                className="cta-tap btn-trace-glow relative z-[2] shrink-0 gap-1.5"
                style={{ ["--trace-delay" as string]: traceDelay(listing.domain, 3600, "bid") }}
                disabled={pendingCta === "bid"}
                data-loading={pendingCta === "bid" ? "true" : undefined}
                aria-busy={pendingCta === "bid"}
                aria-live="polite"
                onKeyDown={ctaKeyDown}
              >
                <Link
                  {...domainPath}
                  onClick={ctaClick("bid")}
                  
                  aria-label={`Bid on ${listing.domain}`}
                >
                  {pendingCta === "bid" ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Opening…</>
                  ) : (
                    <><Gavel className="h-3.5 w-3.5" aria-hidden="true" /> Bid now</>
                  )}
                </Link>
              </Button>
            </div>
          </div>
          </>
        ) : (
          <>
            {listing.monthly_price != null && (
              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {availabilityState && (
                    <AvailabilityChip state={availabilityState} className="mb-1.5 leading-none" />
                  )}

                  <p className="text-[10px] font-mono uppercase leading-none tracking-[0.2em] text-muted-foreground">
                    {listing.buy_price != null ? "Rent-to-buy" : "Per month"}
                  </p>
                  <p className="mt-1 truncate font-serif text-lg leading-none text-foreground tabular-nums">
                    {formatPrice(listing.monthly_price, listing.currency)}
                    <span className="ml-1 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                      /mo
                    </span>
                  </p>
                  <p className="mt-0.5 text-[10px] leading-none text-muted-foreground">
                    {(() => {
                      // Loader data can hand us NaN/Infinity/negative/null
                      // for min_rental_months; coerce to a safe positive
                      // integer so the label never reads "Min NaN mo".
                      const raw = Number(listing.min_rental_months);
                      const months = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 3;
                      return listing.buy_price != null ? `${months}-mo term` : `Min ${months} mo`;
                    })()}
                  </p>
                </div>
                <Button
                  asChild
                  size="sm"
                  variant={listing.buy_price == null ? "default" : "outline"}
                  className="cta-tap btn-trace-glow relative z-[2] w-28 shrink-0 justify-center gap-1.5"
                  style={{ ["--trace-delay" as string]: traceDelay(listing.domain, 3600, "rent") }}
                  disabled={pendingCta === "rent"}
                  data-loading={pendingCta === "rent" ? "true" : undefined}
                  aria-busy={pendingCta === "rent"}
                  aria-live="polite"
                onKeyDown={ctaKeyDown}
                >
                  <Link
                    {...domainPath}
                    onClick={ctaClick("rent")}
                    
                    aria-label={`Rent ${listing.domain}`}
                  >
                    {pendingCta === "rent" ? (
                      <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Opening…</>
                    ) : (
                      <><Repeat className="h-3.5 w-3.5" aria-hidden="true" /> Rent now</>
                    )}
                  </Link>
                </Button>
              </div>
            )}
            {listing.buy_price != null && (
              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {availabilityState && listing.monthly_price == null && (
                    <AvailabilityChip state={availabilityState} className="mb-1.5 leading-none" />
                  )}
                  <p className="text-[10px] font-mono uppercase leading-none tracking-[0.2em] text-muted-foreground">
                    Buy price
                  </p>
                  <p className="mt-1 truncate font-serif text-2xl leading-none text-foreground tabular-nums">
                    {formatPrice(listing.buy_price, listing.currency)}
                  </p>
                </div>
                <Button
                  asChild
                  size="sm"
                  className="cta-tap btn-trace-glow relative z-[2] w-28 shrink-0 justify-center gap-1.5"
                  style={{ ["--trace-delay" as string]: traceDelay(listing.domain, 3600, "buy") }}
                  disabled={pendingCta === "buy"}
                  data-loading={pendingCta === "buy" ? "true" : undefined}
                  aria-busy={pendingCta === "buy"}
                  aria-live="polite"
                onKeyDown={ctaKeyDown}
                >
                  <Link
                    {...domainPath}
                    onClick={ctaClick("buy")}
                    
                    aria-label={`Buy ${listing.domain}`}
                  >
                    {pendingCta === "buy" ? (
                      <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Opening…</>
                    ) : (
                      <><Tag className="h-3.5 w-3.5" aria-hidden="true" /> Buy now</>
                    )}
                  </Link>
                </Button>
              </div>
            )}

            {listing.buy_price == null && listing.monthly_price == null && (
              <p className="mt-1 truncate font-serif text-2xl leading-none text-muted-foreground tabular-nums">
                —
              </p>
            )}
          </>
        )}
        </div>
      </div>





      <FavoriteButton listingId={listing.id} variant="corner" />

      <div className="absolute right-3 top-12 z-[3] opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <DomainQuickView listing={listing} endsAt={endsAt} currentBid={currentBid} />
      </div>
    </article>
  );
}
