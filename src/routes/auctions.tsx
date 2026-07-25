import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { listLiveAuctions } from "@/lib/marketplace.functions";
import { AuctionCard } from "@/components/site/cards";
import { getPageVisibility } from "@/lib/visibility.functions";
import { ComingSoon } from "@/components/site/ComingSoon";

import { StevieHeading } from "@/components/site/StevieHeading";
import { getSeoOverride, type SeoOverride } from "@/lib/seo-overrides.functions";
import { buildSeoHead } from "@/lib/seo-head";

const q = queryOptions({
  queryKey: ["live-auctions", "all"],
  queryFn: () => listLiveAuctions(),
});

const visibilityQuery = queryOptions({
  queryKey: ["page-visibility", "auctions"],
  queryFn: () => getPageVisibility({ data: { page: "auctions" } }),
});

const auctionsSeoQuery = queryOptions({
  queryKey: ["seo-override", "route", "/auctions"],
  queryFn: () => getSeoOverride({ data: { scope: "route", key: "/auctions" } }),
  staleTime: 60_000,
});

export const Route = createFileRoute("/auctions")({
  loader: async ({ context }) => {
    const [, , seo] = await Promise.all([
      context.queryClient.ensureQueryData(q),
      context.queryClient.ensureQueryData(visibilityQuery),
      context.queryClient.ensureQueryData(auctionsSeoQuery),
    ]);
    return { seo };
  },
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: Auctions,
  head: ({ loaderData }) => {
    const seo = (loaderData as { seo?: SeoOverride | null } | undefined)?.seo ?? null;
    return buildSeoHead({
      url: "https://domainry.app/auctions",
      override: seo,
      defaults: {
        title: "Live domain auctions — bid on premium names | Domainry",
        description:
          "Watch live countdowns and place bids on premium domain names in Domainry's auction hall. New lots added weekly with transparent pricing and bid history.",
        ogTitle: "Live domain auctions — Domainry",
        ogDescription:
          "Bid on premium domains in real time. Countdown timers, bid history, transparent pricing.",
        keywords: "domain auctions, live domain bidding, buy premium domains, domain marketplace auctions",
      },
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "Live domain auctions",
          url: "https://domainry.app/auctions",
        },
      ],
    });
  },
});

function Auctions() {
  const { data } = useSuspenseQuery(q);
  const { data: visibility } = useSuspenseQuery(visibilityQuery);

  if (!visibility.pageEnabled) {
    return (
      <div className="min-h-screen flex flex-col">
        <SiteHeader />
        <main className="flex-1">
          <ComingSoon
            sectionName="Auctions"
            title={visibility.pagePlaceholder.title}
            message={visibility.pagePlaceholder.message}
            graphic={visibility.pagePlaceholder.graphic}
          />
        </main>
        <SiteFooter />
      </div>
    );
  }

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 py-14 md:px-8">
        <p className="inline-flex items-center gap-2 font-mono text-sm uppercase tracking-[0.3em] text-live">
          <span aria-hidden="true" className="relative inline-flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-live opacity-70" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-live" />
          </span>
          Live now
        </p>
        <StevieHeading as="h1" title="The auction hall" className="mt-3 text-5xl md:text-7xl" />
        <p className="mt-4 max-w-xl text-muted-foreground">
          Watch the countdowns. Place a bid. When the timer hits zero, the domain is yours.
        </p>

        {data.auctions.length === 0 ? (
          <div className="mt-14 rounded-lg border border-dashed border-hairline p-16 text-center">
            <p className="font-serif text-2xl">No auctions running right now.</p>
            <p className="mt-2 text-muted-foreground">Check back soon — new lots are added weekly.</p>
          </div>
        ) : (
          <div className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {data.auctions.map((a) => {
              const l = a.listings;
              if (!l) return null;
              return (
                <AuctionCard
                  key={a.id}
                  listing={{
                    id: l.id,
                    domain: l.domain,
                    slug: l.slug,
                    tld: l.tld,
                    currency: l.currency,
                    status: l.status,
                    reserve_price: a.starting_bid,
                  }}
                  auction={{
                    starts_at: a.starts_at,
                    ends_at: a.ends_at,
                    current_bid: a.current_bid,
                    starting_bid: a.starting_bid,
                    bid_count: a.bid_count ?? 0,
                  }}
                />
              );
            })}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
