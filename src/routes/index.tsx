import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery, useQuery, queryOptions } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { useFocusGridOnRetry } from "@/lib/retry-focus";
import { motion } from "framer-motion";
import { ArrowRight, Gavel, Repeat, ShieldCheck, Sparkles, Tag, TrendingUp } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { HeroSearchWithFilters } from "@/components/site/HeroSearchWithFilters";
import { SiteFooter } from "@/components/site/SiteFooter";
import { AuctionCard, DomainCard } from "@/components/site/cards";
import {
  DomainCardGridEmpty,
  DomainCardGridError,
  DomainCardGridSkeleton,
} from "@/components/site/DomainCardSkeleton";
import { Countdown } from "@/components/site/Countdown";
import { Button } from "@/components/ui/button";
import { listPublicListings, listLiveAuctions } from "@/lib/marketplace.functions";
import { getHomepageHero, listPublishedPosts } from "@/lib/cms.functions";
import { getPageVisibility } from "@/lib/visibility.functions";
import { listDroppedDomains } from "@/lib/dropped-domains.functions";
import { getTickerSettings, recordTickerClick } from "@/lib/homepage-ticker.functions";
import { listCategoryDefs } from "@/lib/domain-categories.functions";
import { DropCard, type Drop } from "@/routes/drops";
import { ComingSoon } from "@/components/site/ComingSoon";
import { resolveCover, coverAlt } from "@/lib/default-covers";
import { formatPrice } from "@/lib/format";
import { identityForDomain as styleForDomain } from "@/lib/domain-category";
import { stevieSurface } from "@/components/site/StevieHeading";


const listingsQuery = queryOptions({
  queryKey: ["public-listings", "featured"],
  queryFn: () => listPublicListings({ data: { limit: 12, sort: "newest" } }),
});
const auctionsQuery = queryOptions({
  queryKey: ["live-auctions"],
  queryFn: () => listLiveAuctions(),
});
const heroQuery = queryOptions({
  queryKey: ["homepage-hero"],
  queryFn: () => getHomepageHero(),
});
const journalQuery = queryOptions({
  queryKey: ["homepage-journal"],
  queryFn: () => listPublishedPosts(),
});
const visibilityQuery = queryOptions({
  queryKey: ["page-visibility", "home"],
  queryFn: () => getPageVisibility({ data: { page: "home" } }),
});
const dropsHomeQuery = queryOptions({
  queryKey: ["homepage-drops", "featured-pool"],
  queryFn: () => listDroppedDomains({ data: { limit: 60 } }),
});
const dropsCategoriesQuery = queryOptions({
  queryKey: ["drop-categories"],
  queryFn: () => listCategoryDefs(),
});




export const Route = createFileRoute("/")({
  // Persist the hero market-type toggle in the URL so bouncing between
  // `/` and `/browse` (or reloading the home page) keeps the last choice.
  // Kept as a permissive string + fallback per tanstack-search-params guidance
  // and normalized in HeroSearchWithFilters.
  validateSearch: (raw: Record<string, unknown>): { type?: "sale" | "auction" | "all" } =>
    raw?.type === "sale" || raw?.type === "auction" || raw?.type === "all"
      ? { type: raw.type as "sale" | "auction" | "all" }
      : {},
  loader: async ({ context }) => {
    // Non-blocking: drops feed is decorative and may be slow (RDAP/valuations).
    // Prefetch without awaiting so a slow/failed drops query doesn't block
    // (or crash) the whole home route — the section renders its own skeleton
    // + retry UI via useQuery.
    context.queryClient.prefetchQuery(dropsHomeQuery);
    context.queryClient.prefetchQuery(dropsCategoriesQuery);
    await Promise.all([
      context.queryClient.ensureQueryData(listingsQuery),
      context.queryClient.ensureQueryData(auctionsQuery),
      context.queryClient.ensureQueryData(heroQuery),
      context.queryClient.ensureQueryData(journalQuery),
      context.queryClient.ensureQueryData(visibilityQuery),
    ]);
  },


  head: () => ({
    meta: [
      { title: "Premium Domain Names for Sale & Rent | Domainry" },
      { name: "description", content: "Buy, rent, or auction premium domain names at Domainry — a curated marketplace with monthly leases, secure escrow, and expert-vetted listings." },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Domainry" },
      { property: "og:title", content: "Domainry — Buy, rent, and auction premium domains" },
      { property: "og:description", content: "A private auction house for premium domain names. Buy outright, lease monthly, place a bid, or list your own." },
      { property: "og:url", content: "https://domainry.app/" },
      { property: "og:image", content: "https://domainry.app/og-image.jpg" },
      { property: "og:image:secure_url", content: "https://domainry.app/og-image.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: "Domainry — premium domain marketplace" },
      { property: "og:locale", content: "en_US" },
      { name: "impact-site-verification", content: "e2e6c020-3d78-4f13-bee4-c574c877b3b0" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: "@domainry" },
      { name: "twitter:creator", content: "@domainry" },
      { name: "twitter:title", content: "Domainry — Buy, rent, and auction premium domains" },
      { name: "twitter:description", content: "A private auction house for premium domain names. Buy outright, lease monthly, place a bid, or list your own." },
      { name: "twitter:image", content: "https://domainry.app/og-image.jpg" },
      { name: "twitter:image:alt", content: "Domainry — premium domain marketplace" },
      { name: "twitter:url", content: "https://domainry.app/" },
    ],
    links: [{ rel: "canonical", href: "https://domainry.app/" }],
  }),
  errorComponent: ({ error, reset }) => (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 md:px-8">
        <DomainCardGridError error={error} reset={reset} />
      </main>
      <SiteFooter />
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  pendingComponent: HomePendingSkeleton,
  pendingMs: 200,
  component: Home,
});

function HomePendingSkeleton() {
  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-16 md:px-8">
        <div className="mb-6 h-8 w-64 animate-pulse rounded bg-muted/60" />
        <DomainCardGridSkeleton label="Loading featured lots" />
      </main>
      <SiteFooter />
    </div>
  );
}

/**
 * Pick a random high-quality set of drops for the home feed.
 * Prefers domains with a real Humbleworth valuation and a score >= 65.
 * Falls back to any remaining drops when the pool is too small.
 * Seeded per-day so the selection is stable within a day (avoids SSR/CSR mismatch).
 */
function pickFeaturedDrops(all: Drop[], count: number, ribbonHours = 24): Drop[] {
  const hasValuation = (d: Drop) =>
    d.valuation_marketplace != null || d.valuation_auction != null || d.valuation_brokerage != null;
  const isNew = (d: Drop) => {
    if (!d.seen_at) return false;
    const t = new Date(d.seen_at).getTime();
    return Number.isFinite(t) && Date.now() - t < ribbonHours * 3_600_000;
  };
  const highQuality = all.filter((d) => (d.score ?? 0) >= 65 && hasValuation(d));
  const pool = highQuality.length >= count ? highQuality : all.filter(hasValuation).length >= count ? all.filter(hasValuation) : all;
  const day = Math.floor(Date.now() / 86_400_000);
  const decorated = pool.map((d, i) => {
    let h = day;
    const key = `${d.id}:${day}`;
    for (let k = 0; k < key.length; k++) h = (h * 31 + key.charCodeAt(k)) | 0;
    return { d, r: (h >>> 0) / 0xffffffff };
  });
  decorated.sort((a, b) => a.r - b.r);
  const ordered = decorated.map((x) => x.d);
  // Promote NEW drops to the top of the featured selection.
  const news = ordered.filter(isNew);
  const rest = ordered.filter((d) => !isNew(d));
  return [...news, ...rest].slice(0, count);
}

/**
 * Recent drops feed with its own loading / slow / error / empty UI, so a slow
 * or failing drops query never blocks or breaks the home page.
 */
function RecentDropsBody() {
  const dropsQ = useQuery(dropsHomeQuery);
  const catsQ = useQuery(dropsCategoriesQuery);
  const isLoading = dropsQ.isLoading || catsQ.isLoading;
  const error = dropsQ.error ?? catsQ.error;
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!isLoading) {
      setSlow(false);
      return;
    }
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, [isLoading]);

  if (isLoading) {
    return (
      <>
        {slow && (
          <p
            role="status"
            aria-live="polite"
            className="mt-6 text-center font-mono text-xs uppercase tracking-widest text-muted-foreground"
          >
            Still fetching fresh drops — this is taking a little longer than usual.
          </p>
        )}
        <DomainCardGridSkeleton count={6} label="Loading recent drops" />
      </>
    );
  }

  if (error) {
    return (
      <DomainCardGridError
        error={error instanceof Error ? error : new Error(String(error))}
        onRetry={async () => {
          await Promise.all([dropsQ.refetch(), catsQ.refetch()]);
        }}
      />
    );
  }

  const dropsData = dropsQ.data;
  const catsData = catsQ.data;
  if (!dropsData) return null;
  const ribbonHours = (dropsData as { ribbon_hours?: number }).ribbon_hours ?? 24;
  const drops = pickFeaturedDrops(dropsData.domains, 6, ribbonHours);
  const dropCatsList = catsData?.categories ?? null;

  if (drops.length === 0) {
    return (
      <div className="mt-10 rounded-lg border border-dashed border-hairline bg-background/60 p-10 text-center">
        <p className="font-serif text-2xl text-foreground">
          No fresh drops right now
        </p>
        <p className="mt-2 mx-auto max-w-xl text-sm text-muted-foreground">
          New domains land here the moment our watchers detect them. Check back shortly, or browse the full archive of previously dropped names.
        </p>
        <div className="mt-6">
          <Link
            to="/drops"
            className="inline-flex items-center justify-center rounded-md border border-hairline bg-background px-5 py-2 font-mono text-xs uppercase tracking-widest text-foreground transition hover:border-brass hover:text-brass"
          >
            Explore all drops
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <NextDropsRefreshLabel />
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {drops.map((d, i) => {
          const t = d.seen_at ? new Date(d.seen_at).getTime() : NaN;
          const isNew = Number.isFinite(t) && Date.now() - t < ribbonHours * 3_600_000;
          return <DropCard key={d.id} d={d} cats={dropCatsList} cardIndex={i} isNew={isNew} />;
        })}
      </div>
    </>
  );
}

/**
 * Small caption showing when the Recent drops selection will next rotate.
 * The home feed is seeded per UTC day, so the next refresh is next UTC midnight.
 * Ticks every minute; hidden during SSR to avoid hydration mismatch.
 */
function NextDropsRefreshLabel() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  if (now == null) return null;
  const nextUtcMidnight = Math.ceil(now / 86_400_000) * 86_400_000;
  const msLeft = Math.max(0, nextUtcMidnight - now);
  const hours = Math.floor(msLeft / 3_600_000);
  const minutes = Math.floor((msLeft % 3_600_000) / 60_000);
  const rel =
    hours > 0 ? `${hours}h ${minutes}m` : minutes > 0 ? `${minutes}m` : "moments";
  const localTime = new Date(nextUtcMidnight).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <p
      className="mt-6 font-mono text-[11px] uppercase tracking-widest text-muted-foreground"
      title={`Feed rotates at ${new Date(nextUtcMidnight).toLocaleString()}`}
    >
      Next refresh in {rel} · around {localTime} local
    </p>
  );
}




function Home() {
  const { data: listingsData } = useSuspenseQuery(listingsQuery);
  const gridRef = useRef<HTMLDivElement | null>(null);
  useFocusGridOnRetry(gridRef);
  const { data: auctionsData } = useSuspenseQuery(auctionsQuery);
  const { data: hero } = useSuspenseQuery(heroQuery);
  const { data: journalData } = useSuspenseQuery(journalQuery);
  const { data: visibility } = useSuspenseQuery(visibilityQuery);
  const listings = listingsData.listings;
  const auctions = auctionsData.auctions;
  const posts = journalData.posts.slice(0, 3);



  const sec = (key: string) => visibility.sections[key];
  const isOn = (key: string) => (sec(key) ? sec(key)!.enabled : true);

  if (!visibility.pageEnabled) {
    return (
      <div>
        <SiteHeader />
        <main>
          <ComingSoon
            title={visibility.pagePlaceholder.title}
            message={visibility.pagePlaceholder.message}
            graphic={visibility.pagePlaceholder.graphic}
            label="Home page coming soon"
          />
        </main>
        <SiteFooter />
      </div>
    );
  }


  return (
    <div>
      <SiteHeader />

      <main>
      {/* Ticker */}
      <TickerBar listings={listings} />

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="mx-auto max-w-7xl px-4 pb-16 pt-16 md:px-8 md:pb-24 md:pt-24">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, ease: "easeOut" }}
          >
            <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">
              {hero.eyebrow}
            </p>
            <h1 className="mt-6 max-w-4xl font-serif text-5xl leading-[1.05] tracking-tight md:text-7xl lg:text-8xl">
              {hero.title}{" "}
              <span className="italic text-brass">{hero.title_italic}</span>
            </h1>
            <p className="mt-6 max-w-xl text-base text-muted-foreground md:text-lg">
              {hero.subheading}
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg">
                <a href={hero.primary_cta_href}>
                  {hero.primary_cta_label}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </a>
              </Button>
              <Button asChild size="lg" variant="outline">
                <a href={hero.secondary_cta_href}>{hero.secondary_cta_label}</a>
              </Button>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.15 }}
            className="mt-10 max-w-2xl"
          >
            <HeroSearchWithFilters />
            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
              <span className="font-mono uppercase tracking-widest text-brass">Popular:</span>
              {["ai", "com", "io", "app", "xyz"].map((t) => (
                <Link
                  key={t}
                  to="/browse"
                  search={{ tld: t } as never}
                  className="hover:text-foreground"
                >
                  .{t}
                </Link>
              ))}
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.8, delay: 0.35 }}
            className="mt-16 grid gap-6 md:grid-cols-3"
          >
            <Pillar icon={Tag} title="Buy now" body="Instant transfer at a fixed price. Escrow-safe." paletteIndex={0} to="/browse" search={{ type: "buy" }} />
            <Pillar icon={Repeat} title="Rent monthly" body="Lease a premium name from $99/mo with option to buy." paletteIndex={1} to="/browse" search={{ type: "rent" }} />
            <Pillar icon={Gavel} title="Live auction" body="Bid on rare, expiring, and end-of-life inventory." paletteIndex={2} to="/browse" search={{ type: "auction" }} />
          </motion.div>
        </div>
      </section>

      {/* Live auctions */}
      {!isOn("on_the_block") ? (
        <ComingSoon
          variant="section"
          sectionName="On the block"
          title={sec("on_the_block")?.title}
          message={sec("on_the_block")?.message}
          graphic={sec("on_the_block")?.graphic}
          label="On the block coming soon"
        />

      ) : auctions.length > 0 && (
        <section className="border-y border-hairline bg-surface/40">
          <div className="mx-auto max-w-7xl px-4 py-16 md:px-8">
            <SectionHead
              eyebrow="Live now"
              title="On the block"
              cta={{ to: "/auctions", label: "All auctions" }}
            />
            <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {auctions.slice(0, 6).map((a) =>
                a.listings ? (
                  <AuctionCard
                    key={a.id}
                    listing={a.listings as never}
                    auction={{
                      starts_at: null,
                      ends_at: a.ends_at,
                      current_bid: a.current_bid,
                      starting_bid: a.starting_bid,
                      bid_count: a.bid_count,
                    }}
                  />
                ) : null
              )}
            </div>
          </div>
        </section>
      )}

      {/* Featured */}
      {!isOn("featured_lots") ? (
        <ComingSoon
          variant="section"
          sectionName="Featured lots"
          title={sec("featured_lots")?.title}
          message={sec("featured_lots")?.message}
          graphic={sec("featured_lots")?.graphic}
          label="Featured lots coming soon"
        />

      ) : (
        <section>
          <div className="mx-auto max-w-7xl px-4 py-16 md:px-8 md:py-24">
            <SectionHead
              eyebrow="The floor"
              title="Featured lots"
              cta={{ to: "/browse", label: "Browse all" }}
            />
            {listings.length === 0 ? (
              <DomainCardGridEmpty
                variant="none"
                title="The floor opens soon."
                description="No lots on the block yet. Be the first — list a domain and claim the front page."
              />
            ) : (
              <div ref={gridRef} aria-label="Featured domain listings" className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {listings.slice(0, 9).map((l) =>
                  (l as { listing_type?: string }).listing_type === "auction" ? (
                    <AuctionCard key={l.id} listing={l as never} />
                  ) : (
                    <DomainCard
                      key={l.id}
                      listing={l}
                      endsAt={(l as { auction_ends_at?: string | null }).auction_ends_at ?? null}
                      startsAt={(l as { auction_starts_at?: string | null }).auction_starts_at ?? null}
                      currentBid={(l as { auction_current_bid?: number | null }).auction_current_bid ?? null}
                      bidCount={(l as { auction_bid_count?: number | null }).auction_bid_count ?? 0}
                    />
                  )
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Recent drops */}
      {!isOn("recent_drops") ? (
        <ComingSoon
          variant="section"
          sectionName="Recent drops"
          title={sec("recent_drops")?.title ?? "Recent drops is paused"}
          message={
            sec("recent_drops")?.message ??
            "This is the feed of freshly dropped domains we surface on the home page. It's temporarily hidden while our team refreshes the drop pipeline. Expect it back within 24 hours — in the meantime, browse the full catalogue on the Drops page."
          }
          graphic={sec("recent_drops")?.graphic}
          label="Recent drops coming soon"
        />
      ) : (
        <section className="border-y border-hairline bg-surface/40">
          <div className="mx-auto max-w-7xl px-4 py-16 md:px-8">
            <SectionHead
              eyebrow="Just dropped"
              title="Recent drops"
              cta={{ to: "/drops", label: "All drops" }}
            />
            <RecentDropsBody />
          </div>
        </section>

      )}

      {/* Journal */}

      {!isOn("the_blog") ? (
        <ComingSoon
          variant="section"
          sectionName="From the Journal"
          title={sec("the_blog")?.title}
          message={sec("the_blog")?.message}
          graphic={sec("the_blog")?.graphic}
          label="From the Journal coming soon"
        />

      ) : posts.length > 0 && (
        <section className="border-t border-hairline bg-surface/40">
          <div className="mx-auto max-w-7xl px-4 py-16 md:px-8 md:py-24">
            <SectionHead
              eyebrow="From the Journal"
              title="Dispatches from the vault"
              cta={{ to: "/blog", label: "All posts" }}
            />
            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {posts.map((p) => {
                const c = resolveCover(
                  (p as { cover_image_url?: string | null }).cover_image_url,
                  p.slug,
                );
                return (
                <Link
                  key={p.id}
                  to="/blog/$slug"
                  params={{ slug: p.slug }}
                  className="group flex flex-col overflow-hidden rounded-lg border border-hairline bg-background/60 transition-all hover:border-brass hover:bg-background/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:border-brass"
                >
                  <div className="aspect-[16/9] w-full overflow-hidden border-b border-hairline bg-card/40">
                    <img
                      src={c.src}
                      alt={coverAlt(p.title, c.isFallback)}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] group-focus-visible:scale-[1.03]"
                    />
                  </div>
                  <div className="flex flex-1 flex-col p-6">
                    <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-brass">
                      {p.published_at ? new Date(p.published_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "New"}
                    </p>
                    <h3 className="mt-3 font-serif text-2xl leading-tight text-foreground group-hover:text-brass">
                      {p.title}
                    </h3>
                    {p.excerpt && (
                      <p className="mt-3 text-sm text-muted-foreground line-clamp-3">{p.excerpt}</p>
                    )}
                    <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground group-hover:text-foreground">
                      Read <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </Link>
                );
              })}

            </div>
          </div>
        </section>
      )}

      {/* Sell CTA */}
      <section className="border-t border-hairline">
        <div className="mx-auto max-w-7xl px-4 py-20 md:px-8 md:py-32">
          <div className="grid gap-12 md:grid-cols-2 md:items-center">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Consign</p>
              <h2 className="mt-4 font-serif text-4xl md:text-6xl">
                List your domain in the vault.
              </h2>
              <p className="mt-6 max-w-md text-muted-foreground">
                Verified sellers reach thousands of buyers. Choose buy, lease, or auction —
                keep 90% of every sale.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button size="lg" asChild>
                  <Link to="/auth" search={{ mode: "signup" } as never}>
                    List a domain <ArrowRight className="ml-2 h-4 w-4" />
                  </Link>
                </Button>
                <Button size="lg" variant="outline" asChild>
                  <Link to="/pricing">See fees</Link>
                </Button>
              </div>
            </div>
            <div className="grid gap-4">
              <Feature icon={ShieldCheck} title="DNS-verified ownership" body="Every listing proves control via a TXT record." />
              <Feature icon={TrendingUp} title="Priced by the market" body="Live auctions and offers surface true value." />
              <Feature icon={Sparkles} title="Editorial placement" body="Featured lots on the front floor." />
            </div>
          </div>
        </div>
      </section>
      </main>

      <SiteFooter />
    </div>
  );
}

// Shared "Stevie's style" — same visual language as marketplace cards:
// card-edge-glow, tinted gradient bg + hue-tinted border, hover lift.
// Kept as a single helper so Pillar/Feature can't drift from each other.
function stevieCardStyle(title: string) {
  const s = styleForDomain(title);
  return {
    background: `linear-gradient(135deg, ${s.tint}, transparent 70%)`,
    borderColor: s.border,
  };
}

function Pillar({ icon: Icon, title, body, paletteIndex, to, search }: { icon: typeof Tag; title: string; body: string; paletteIndex?: number; to?: string; search?: Record<string, unknown> }) {
  const s = stevieSurface(paletteIndex ?? title);
  const className = "card-edge-glow group relative flex h-full flex-col overflow-hidden rounded-lg border p-6 outline-none [transition:transform_200ms_ease,box-shadow_200ms_ease,border-color_200ms_ease] hover:-translate-y-0.5 focus-visible:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transform-none motion-reduce:transition-none";
  const style = {
    background: `linear-gradient(135deg, ${s.tint}, transparent 70%)`,
    borderColor: s.border,
    ["--tw-ring-color" as any]: s.ink,
  };
  const inner = (
    <>
      <div
        className="flex h-9 w-9 items-center justify-center rounded-md border"
        style={{ backgroundColor: s.tintStrong, borderColor: s.border, color: s.ink }}
      >
        <Icon className="h-4 w-4" />
      </div>
      <h2 className="mt-4 font-serif text-xl" style={{ color: s.ink }}>{title}</h2>
      <p className="mt-1.5 text-sm text-muted-foreground">{body}</p>
    </>
  );
  if (to) {
    return (
      <Link to={to as never} search={search as never} aria-label={`${title}: ${body}`} className={className} style={style}>
        {inner}
      </Link>
    );
  }
  return (
    <div tabIndex={0} role="group" aria-label={`${title}: ${body}`} className={className} style={style}>
      {inner}
    </div>
  );
}

function Feature({ icon: Icon, title, body }: { icon: typeof Tag; title: string; body: string }) {
  const s = styleForDomain(title);
  return (
    <div
      className="card-edge-glow group relative flex gap-4 overflow-hidden rounded-lg border p-5 [transition:transform_200ms_ease,box-shadow_200ms_ease,border-color_200ms_ease] hover:-translate-y-0.5 motion-reduce:transform-none motion-reduce:transition-none"
      style={stevieCardStyle(title)}
    >
      <div
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border"
        style={{ backgroundColor: s.tintStrong, borderColor: s.border, color: s.ink }}
      >
        <Icon className="h-5 w-5" />
      </div>
      <div>
        <h4 className="font-serif text-lg" style={{ color: s.ink }}>{title}</h4>
        <p className="mt-1 text-sm text-muted-foreground">{body}</p>
      </div>
    </div>
  );
}

function SectionHead({ eyebrow, title, cta }: { eyebrow: string; title: string; cta?: { to: string; label: string } }) {
  return (
    <div className="flex items-end justify-between gap-6">
      <div>
        <p className={`font-mono uppercase tracking-[0.3em] ${/^live\b/i.test(eyebrow) ? "inline-flex items-center gap-2 text-sm text-live" : "text-xs text-brass"}`}>
          {/^live\b/i.test(eyebrow) && (
            <span aria-hidden="true" className="relative inline-flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-live opacity-70" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-live" />
            </span>
          )}
          {eyebrow}
        </p>
        <h2 className="mt-3 font-serif text-4xl md:text-5xl" style={{ color: styleForDomain(title).ink }}>{title}</h2>
      </div>
      {cta && (
        <Link to={cta.to} className="group flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          {cta.label} <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </Link>
      )}
    </div>
  );
}

type AuctionEntry = { id: string; listing_id: string; ends_at: string; starting_bid: number; current_bid: number | null; bid_count: number; ended: boolean; listings: { id: string; domain: string; slug: string; tld: string; currency: string; status: string } | null };


function TickerBar({ listings }: { listings: Array<{ id: string; domain: string; buy_price: number | null; currency: string }> }) {
  const { data: settings } = useQuery({
    queryKey: ["ticker-settings"],
    queryFn: () => getTickerSettings(),
    staleTime: 60_000,
  });

  if (!settings || settings.enabled === false || settings.background === "hidden") return null;

  // Build the item list based on source.
  type Item =
    | { kind: "listing"; id: string; domain: string; buy_price: number | null; currency: string; href?: string }
    | { kind: "msg"; id: string; rawId: string; text: string; emphasis?: string | null; href?: string | null };

  const listingItems: Item[] = listings.map((l) => ({
    kind: "listing" as const,
    id: `l-${l.id}`,
    domain: l.domain,
    buy_price: l.buy_price,
    currency: l.currency,
  }));
  const msgItems: Item[] = settings.messages.map((m) => ({
    kind: "msg" as const,
    id: `m-${m.id}`,
    rawId: m.id,
    text: m.text,
    emphasis: m.emphasis,
    href: m.href,
  }));

  let items: Item[] = [];
  if (settings.source === "custom") items = msgItems;
  else if (settings.source === "listings") items = listingItems;
  else {
    // interleave listing + message
    const max = Math.max(listingItems.length, msgItems.length);
    for (let i = 0; i < max; i++) {
      if (listingItems[i]) items.push(listingItems[i]);
      if (msgItems[i]) items.push(msgItems[i]);
    }
  }

  items = items.slice(0, settings.max_items);
  if (items.length === 0) return null;

  const doubled = [...items, ...items];
  const bgClass =
    settings.background === "brass"
      ? "border-b border-hairline bg-brass/10"
      : settings.background === "dark"
      ? "border-b border-hairline bg-foreground text-background"
      : "border-b border-hairline bg-surface/30";
  const dirName = settings.direction === "right" ? "ticker-rtl" : "ticker";
  const playState = settings.pause_on_hover ? "group-hover:[animation-play-state:paused]" : "";

  return (
    <div className={`group ${bgClass} py-3 overflow-hidden`}>
      <div className="ticker-wrap">
        <div
          className={`flex gap-10 whitespace-nowrap ${playState}`}
          style={{ animation: `${dirName} ${settings.speed_seconds}s linear infinite` }}
        >
          {doubled.map((it, i) => {
            const key = `${it.id}-${i}`;
            if (it.kind === "listing") {
              const inner = (
                <>
                  <span className="h-1 w-1 rounded-full bg-brass" />
                  <span className="text-foreground">{it.domain}</span>
                  {settings.show_prices && (
                    <span className="text-brass">{formatPrice(it.buy_price, it.currency)}</span>
                  )}
                </>
              );
              return (
                <span key={key} className="flex items-center gap-3 font-mono text-xs uppercase tracking-widest text-muted-foreground">
                  {inner}
                </span>
              );
            }
            const body = (
              <span className="flex items-center gap-3 font-mono text-xs uppercase tracking-widest text-muted-foreground">
                <span className="h-1 w-1 rounded-full bg-brass" />
                <span className="text-foreground normal-case tracking-normal">{it.text}</span>
                {it.emphasis && <span className="text-brass">{it.emphasis}</span>}
              </span>
            );
            return it.href ? (
              <a
                key={key}
                href={it.href}
                className="hover:opacity-80"
                onClick={() => {
                  // fire-and-forget click tracking
                  void recordTickerClick({ data: { message_id: it.rawId, href: it.href ?? null } }).catch(() => {});
                }}
              >
                {body}
              </a>
            ) : (
              <span key={key}>{body}</span>
            );
          })}
        </div>
      </div>
      <style>{`
        @keyframes ticker { from { transform: translateX(0) } to { transform: translateX(-50%) } }
        @keyframes ticker-rtl { from { transform: translateX(-50%) } to { transform: translateX(0) } }
      `}</style>
    </div>
  );
}
