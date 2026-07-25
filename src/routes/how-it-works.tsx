import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { Search, Gavel, ShieldCheck, ArrowRight, Info, ExternalLink } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Markdown } from "@/components/site/Markdown";
import { getMarketingPage } from "@/lib/cms.functions";
import { StevieHeading, stevieCardStyle, stevieInk } from "@/components/site/StevieHeading";

const hiwQuery = queryOptions({
  queryKey: ["marketing-page", "how-it-works"],
  queryFn: () => getMarketingPage({ data: { slug: "how-it-works" } }),
});

export const Route = createFileRoute("/how-it-works")({
  loader: ({ context }) => context.queryClient.ensureQueryData(hiwQuery),
  component: HowItWorks,
  head: () => ({
    meta: [
      { title: "How Domainry works — buy, rent, or auction domains" },
      { name: "description", content: "Discover the vault, choose your listing type, verify ownership via DNS, and transact safely on Domainry. Learn how our Drops feed and affiliate partners work." },
      { property: "og:title", content: "How Domainry works" },
      { property: "og:description", content: "The steps to buy, rent, or auction a premium domain on Domainry — plus how Drops and affiliate partners work." },
      { property: "og:url", content: "https://domainry.app/how-it-works" },
      { property: "og:type", content: "website" },
    ],
    links: [{ rel: "canonical", href: "https://domainry.app/how-it-works" }],
  }),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
});

function HowItWorks() {
  const { data: page } = useSuspenseQuery(hiwQuery);
  if (page && page.body.trim().length > 0) {
    return (
      <div>
        <SiteHeader />
        <main className="mx-auto max-w-3xl px-4 py-16 md:px-8 md:py-24">
          <header className="mb-10">
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Overview</p>
            <StevieHeading as="h1" title={page.title} className="mt-4 text-5xl md:text-7xl" />
            {page.subtitle && <p className="mt-6 max-w-xl text-muted-foreground">{page.subtitle}</p>}
          </header>
          <Markdown>{page.body}</Markdown>
        </main>
        <SiteFooter />
      </div>
    );
  }
  return <HowItWorksDefault />;
}

function HowItWorksDefault() {
  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 py-16 md:px-8 md:py-24">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Overview</p>
        <StevieHeading as="h1" title="How the vault works." tintKey={0} className="mt-4 text-5xl md:text-7xl" />

        <div className="mt-16 grid gap-6 md:grid-cols-3">
          <Step n="01" icon={Search} title="Discover the floor" tintIndex={0}>
            Browse the vault by extension, category, or listing type. Save favorites and get notified when auctions end.
          </Step>
          <Step n="02" icon={Gavel} title="Choose your path" tintIndex={1}>
            <strong>Buy</strong> for instant ownership. <strong>Rent</strong> monthly to lease with option to buy. <strong>Bid</strong> in a timed auction. Or <strong>make an offer</strong> at your price.
          </Step>
          <Step n="03" icon={ShieldCheck} title="Verify + transfer" tintIndex={2}>
            Every seller proves ownership via a DNS TXT record before a listing goes live. After payment, we coordinate registrar transfer within 3–7 days.
          </Step>
        </div>

        {/* Drops + affiliate disclosure */}
        <section id="drops-affiliate" className="mt-24">
          <StevieHeading as="h2" title="About the Drops feed" tintKey={0} className="text-3xl md:text-4xl" />
          <div
            className="mt-6 rounded-lg border p-6 md:p-8"
            style={stevieCardStyle(0)}
          >
            <p className="text-sm md:text-base text-muted-foreground">
              The <Link to="/drops" className="underline underline-offset-4" style={{ color: stevieInk(0) }}>Drops</Link>{" "}
              feed shows domain names that are dropping (expiring) each day. Domainry is{" "}
              <strong>not</strong> the registrar for these names — we curate the list, add
              valuations and quality scores, and hand you off to a partner registrar to
              actually catch and register the domain you want.
            </p>
            <p className="mt-4 text-sm md:text-base text-muted-foreground">
              When you click <em>Buy&nbsp;now</em> or any registration link on a drop, you
              are sent to one of our <strong>affiliated partner companies</strong> (the
              registrar). If you complete a purchase there, we may earn a commission at{" "}
              <strong>no extra cost to you</strong>. This is how the Drops feed stays free
              to browse.
            </p>
            <div
              className="mt-5 flex items-start gap-2 rounded-md border p-3 text-xs md:text-sm"
              style={{
                borderColor: `color-mix(in oklab, ${stevieInk(1)} 35%, transparent)`,
                background: `color-mix(in oklab, ${stevieInk(1)} 8%, transparent)`,
              }}
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0" style={{ color: stevieInk(1) }} />
              <p className="text-muted-foreground">
                <strong className="text-foreground">Disclaimer.</strong> Drop listings are
                provided for information only and are <strong>not</strong> offers by
                Domainry to sell or auction those domains. Availability, price, and any
                backorder or auction rules are set by the third-party registrar. Availability
                can change second-by-second — a name shown as available may be caught by
                someone else before your order completes. We rely on public WHOIS/RDAP data
                and reasonable checks, but we do not guarantee accuracy. By clicking through
                you agree that your relationship for the registration is with the partner
                registrar and is governed by their terms and pricing, not by Domainry.
                Nothing on this page is legal or financial advice.
              </p>
            </div>
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <div
              className="rounded-lg border p-5"
              style={stevieCardStyle(1)}
            >
              <p className="font-serif text-lg" style={{ color: stevieInk(1) }}>Who our partners are</p>
              <p className="mt-2 text-sm text-muted-foreground">
                We work with established ICANN-accredited registrars and backorder services.
                The specific partner may vary by TLD or by the offer that gives you the best
                chance of catching the name.
              </p>
            </div>
            <div
              className="rounded-lg border p-5"
              style={stevieCardStyle(2)}
            >
              <p className="font-serif text-lg" style={{ color: stevieInk(2) }}>How we track referrals</p>
              <p className="mt-2 text-sm text-muted-foreground">
                Click-throughs carry a Domainry affiliate identifier. This lets the partner
                credit the referral back to us and lets us show accurate conversion stats to
                our admin team. It does not change the price you pay.
              </p>
            </div>
          </div>

          <div className="mt-6">
            <Button asChild variant="outline" size="sm">
              <Link to="/drops">
                See today's drops <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </section>

        <div
          className="mt-24 rounded-lg border p-10 text-center"
          style={stevieCardStyle(2)}
        >
          <StevieHeading as="h2" title="Selling? Just as simple." tintKey={2} className="text-3xl" />
          <p className="mx-auto mt-3 max-w-md text-muted-foreground">Create an account, add a domain, verify DNS, publish. Keep 90% of every sale.</p>
          <Button className="mt-6" asChild>
            <Link to="/auth" search={{ mode: "signup" } as never}>
              List a domain <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function Step({ n, icon: Icon, title, tintIndex, children }: { n: string; icon: typeof Search; title: string; tintIndex?: number; children: React.ReactNode }) {
  const ink = tintIndex !== undefined ? stevieInk(tintIndex) : stevieInk(title);
  return (
    <div
      className="flex h-full flex-col rounded-lg border p-6 md:p-8"
      style={tintIndex !== undefined ? stevieCardStyle(tintIndex) : stevieCardStyle(title)}
    >
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs uppercase tracking-[0.3em]" style={{ color: ink }}>{n}</span>
        <div
          className="flex h-11 w-11 items-center justify-center rounded-full"
          style={{
            background: `color-mix(in oklab, ${ink} 15%, transparent)`,
            color: ink,
          }}
        >
          <Icon className="h-5 w-5" />
        </div>
      </div>
      <StevieHeading as="h2" title={title} tintKey={tintIndex} className="mt-6 text-2xl md:text-3xl" />
      <p className="mt-3 text-sm text-muted-foreground md:text-base">{children}</p>
    </div>
  );
}
