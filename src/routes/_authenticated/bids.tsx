import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { listMyBids } from "@/lib/marketplace.functions";
import { formatPrice } from "@/lib/format";
import { Countdown } from "@/components/site/Countdown";
import { StevieHeading } from "@/components/site/StevieHeading";
import { stevieInk } from "@/components/site/StevieHeading";

export const Route = createFileRoute("/_authenticated/bids")({
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: Bids,
});

function Bids() {
  const fn = useServerFn(listMyBids);
  const { data } = useSuspenseQuery({ queryKey: ["my-bids"], queryFn: () => fn() });

  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-5xl px-4 py-14 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Auctions</p>
        <StevieHeading as="h1" title="My bids" className="mt-3 text-5xl" />
        {data.bids.length === 0 ? (
          <div className="mt-10 rounded-lg border border-dashed border-hairline p-16 text-center">
            <p className="font-serif text-2xl">No bids placed yet.</p>
            <Link to="/auctions" className="mt-4 inline-block text-sm text-brass hover:underline">Browse live auctions →</Link>
          </div>
        ) : (
          <ul className="mt-10 divide-y divide-hairline overflow-hidden rounded-lg border border-hairline bg-surface">
            {data.bids.map((b) => {
              /* eslint-disable @typescript-eslint/no-explicit-any */
              const a = (b as any).auctions;
              const l = a?.listings;
              const leading = a?.current_bid && Number(a.current_bid) === Number(b.amount);
              /* eslint-enable */
              return (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div>
                    <p className="font-mono" style={{ color: l?.domain ? stevieInk(l.domain) : undefined }}>{l?.domain}</p>
                    <p className="text-xs text-muted-foreground">Your bid: {formatPrice(Number(b.amount))}</p>
                  </div>
                  <div>{a?.ends_at && !a.ended && <Countdown endsAt={a.ends_at} compact />}</div>
                  <span className={leading ? "text-brass" : "text-muted-foreground"}>{leading ? "Leading" : "Outbid"}</span>
                  {l?.slug && <Link to="/domains/$slug" params={{ slug: l.slug }} className="text-xs text-brass hover:underline">View →</Link>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <SiteFooter />
    </div>
  );
}
