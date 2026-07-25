import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { EmbeddedCheckoutProvider, EmbeddedCheckout } from "@stripe/react-stripe-js";
import {
  BarChart3,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Link as LinkIcon,
  AlertCircle,
} from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { formatPrice } from "@/lib/format";
import { getStripe, getStripeEnvironment } from "@/lib/stripe";
import { useSession } from "@/lib/session";
import { getSeoTeaser, getMySeoReport, startSeoReportCheckout, type SeoFullReport } from "@/lib/seo-reports.functions";
import { StevieHeading } from "@/components/site/StevieHeading";

export const Route = createFileRoute("/seo/$domain")({
  head: ({ params }) => {
    const d = params.domain.toLowerCase();
    return {
      meta: [
        { title: `SEO potential for ${d} — Domainry` },
        {
          name: "description",
          content: `Estimated traffic, keyword count, authority score, and backlink profile for ${d}. Unlock the full paid report before you buy or rent.`,
        },
        { property: "og:title", content: `SEO potential for ${d}` },
        {
          property: "og:description",
          content: `Preview traffic and keyword potential for ${d} before you buy or rent it.`,
        },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary" },
      ],
    };
  },
  component: SeoDomainPage,
});

function SeoDomainPage() {
  const { domain } = Route.useParams();
  const { user } = useSession();
  const normalized = domain.toLowerCase();

  const fetchTeaser = useServerFn(getSeoTeaser);
  const fetchMine = useServerFn(getMySeoReport);
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const teaserQuery = useQuery({
    queryKey: ["seo-teaser", normalized],
    queryFn: () => fetchTeaser({ data: { domain: normalized } }),
    retry: 1,
  });

  const ownedQuery = useQuery({
    queryKey: ["seo-owned", normalized, user?.id ?? "anon"],
    queryFn: () => fetchMine({ data: { domain: normalized } }),
    enabled: Boolean(user),
    retry: false,
  });

  const owned = ownedQuery.data?.owned && ownedQuery.data.report;

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 py-12 md:px-8 md:py-16">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">SEO preview</p>
        <StevieHeading as="h1" title={normalized} className="mt-2 text-4xl md:text-5xl">
          <span className="font-mono">{normalized}</span>
        </StevieHeading>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          A quick read on this domain's search potential — authority, traffic, keywords and backlinks.
          Buy the full report to see ranking keywords, backlink profile, and a 12-month trend before you commit.
        </p>

        {teaserQuery.isLoading ? (
          <div className="mt-10 flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Analysing…
          </div>
        ) : teaserQuery.isError || !teaserQuery.data ? (
          <div className="mt-10 rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-sm text-destructive">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4" />
              <div>
                <p className="font-medium">Couldn't load teaser</p>
                <Button size="sm" variant="outline" className="mt-3" onClick={() => teaserQuery.refetch()}>
                  Retry
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <TeaserGrid teaser={teaserQuery.data.teaser} />
            {teaserQuery.data.teaser.sampleDisclaimer ? (
              <p className="mt-4 max-w-2xl text-xs text-muted-foreground">
                {teaserQuery.data.teaser.sampleDisclaimer}
              </p>
            ) : null}

            {owned && ownedQuery.data?.report ? (
              <FullReportView report={ownedQuery.data.report} />
            ) : (
              <Paywall
                priceCents={teaserQuery.data.priceCents}
                currency={teaserQuery.data.currency}
                signedIn={Boolean(user)}
                onBuy={() => setCheckoutOpen(true)}
              />
            )}
          </>
        )}
      </main>
      <SiteFooter />

      {user ? (
        <SeoCheckoutDialog
          open={checkoutOpen}
          onOpenChange={setCheckoutOpen}
          domain={normalized}
          priceCents={teaserQuery.data?.priceCents ?? 900}
          currency={teaserQuery.data?.currency ?? "usd"}
        />
      ) : null}
    </div>
  );
}

function TeaserGrid({ teaser }: { teaser: { authorityScore: number; estMonthlyTraffic: number; organicKeywords: number; backlinks: number; referringDomains: number; topKeywordPreview: string } }) {
  const cards = [
    { label: "Authority score", value: teaser.authorityScore, icon: ShieldCheck, suffix: "/100" },
    { label: "Est. monthly traffic", value: teaser.estMonthlyTraffic.toLocaleString(), icon: TrendingUp },
    { label: "Ranking keywords", value: teaser.organicKeywords.toLocaleString(), icon: BarChart3 },
    { label: "Backlinks", value: teaser.backlinks.toLocaleString(), icon: LinkIcon },
    { label: "Referring domains", value: teaser.referringDomains.toLocaleString(), icon: LinkIcon },
    { label: "Top keyword preview", value: teaser.topKeywordPreview, icon: Sparkles },
  ];
  return (
    <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((c) => (
        <div key={c.label} className="rounded-lg border border-hairline bg-surface p-5">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <c.icon className="h-3.5 w-3.5 text-brass" /> {c.label}
          </div>
          <p className="mt-3 font-serif text-3xl">
            {c.value}
            {"suffix" in c && c.suffix ? <span className="text-base text-muted-foreground">{c.suffix}</span> : null}
          </p>
        </div>
      ))}
    </div>
  );
}

function Paywall({
  priceCents,
  currency,
  signedIn,
  onBuy,
}: {
  priceCents: number;
  currency: string;
  signedIn: boolean;
  onBuy: () => void;
}) {
  return (
    <div className="mt-12 rounded-xl border border-brass/40 bg-gradient-to-br from-surface to-background p-8">
      <div className="flex items-center gap-2 text-xs uppercase tracking-[0.3em] text-brass">
        <Lock className="h-4 w-4" /> Full report
      </div>
      <StevieHeading title="Unlock the full SEO breakdown" className="mt-3 text-3xl" />
      <ul className="mt-5 grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
        <li>• Top 15 ranking keywords with position, volume and CPC</li>
        <li>• Backlink profile: follow / nofollow split + top referring domains</li>
        <li>• 12-month traffic and keyword trend</li>
        <li>• Traffic + authority snapshot (locked in at purchase)</li>
      </ul>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <p className="font-serif text-3xl text-brass">
          {formatPrice(priceCents / 100, currency.toUpperCase())}
        </p>
        {signedIn ? (
          <Button size="lg" onClick={onBuy} className="cta-tap">
            Buy full report
          </Button>
        ) : (
          <Button size="lg" asChild className="cta-tap">
            <Link to="/auth" search={{ mode: "signin" }}>Sign in to buy</Link>
          </Button>
        )}
        <p className="text-xs text-muted-foreground">One-time. Yours forever in history.</p>
      </div>
    </div>
  );
}

function SeoCheckoutDialog({
  open,
  onOpenChange,
  domain,
  priceCents,
  currency,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  domain: string;
  priceCents: number;
  currency: string;
}) {
  const startCheckout = useServerFn(startSeoReportCheckout);
  const [error, setError] = useState<string | null>(null);

  const fetchClientSecret = useCallback(async () => {
    setError(null);
    const returnUrl = `${window.location.origin}/checkout/return?session_id={CHECKOUT_SESSION_ID}&type=seo_report`;
    const res = await startCheckout({
      data: {
        domain,
        environment: getStripeEnvironment(),
        returnUrl,
      },
    });
    if ("error" in res) {
      setError(res.error);
      throw new Error(res.error);
    }
    return res.clientSecret;
  }, [domain, startCheckout]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-serif text-2xl">
            SEO report · <span className="font-mono">{domain}</span>
          </DialogTitle>
          <DialogDescription>
            One-time {formatPrice(priceCents / 100, currency.toUpperCase())} — unlocks the full breakdown.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <div className="mb-3 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4" />
            <p>{error}</p>
          </div>
        ) : null}
        <div id="seo-checkout" className="min-h-[420px]">
          <EmbeddedCheckoutProvider stripe={getStripe()} options={{ fetchClientSecret }}>
            <EmbeddedCheckout />
          </EmbeddedCheckoutProvider>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FullReportView({ report }: { report: SeoFullReport }) {
  const maxTraffic = Math.max(...report.trend.map((t) => t.traffic), 1);
  return (
    <div className="mt-12 space-y-10">
      <div className="flex items-center gap-3">
        <Badge className="bg-brass text-background hover:bg-brass">Unlocked</Badge>
        <p className="text-sm text-muted-foreground">
          Generated {new Date(report.generatedAt).toLocaleString()}
        </p>
      </div>

      {/* Keywords */}
      <section>
        <StevieHeading title="Top ranking keywords" className="text-2xl" />
        <div className="mt-4 overflow-hidden rounded-lg border border-hairline">
          <table className="w-full text-sm">
            <thead className="bg-surface text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-left">Keyword</th>
                <th className="px-4 py-2 text-right">Position</th>
                <th className="px-4 py-2 text-right">Volume</th>
                <th className="px-4 py-2 text-right">CPC</th>
              </tr>
            </thead>
            <tbody>
              {report.keywords.map((k) => (
                <tr key={k.keyword} className="border-t border-hairline">
                  <td className="px-4 py-2 font-mono">{k.keyword}</td>
                  <td className="px-4 py-2 text-right">#{k.position}</td>
                  <td className="px-4 py-2 text-right">{k.volume.toLocaleString()}</td>
                  <td className="px-4 py-2 text-right">${k.cpc.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Backlinks */}
      <section>
        <StevieHeading title="Backlink profile" className="text-2xl" />
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-hairline bg-surface p-5">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Follow</p>
            <p className="mt-2 font-serif text-3xl">{report.backlinkProfile.follow.toLocaleString()}</p>
          </div>
          <div className="rounded-lg border border-hairline bg-surface p-5">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Nofollow</p>
            <p className="mt-2 font-serif text-3xl">{report.backlinkProfile.nofollow.toLocaleString()}</p>
          </div>
        </div>
        <div className="mt-4 overflow-hidden rounded-lg border border-hairline">
          <table className="w-full text-sm">
            <thead className="bg-surface text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-left">Referring domain</th>
                <th className="px-4 py-2 text-right">Authority</th>
                <th className="px-4 py-2 text-right">Links</th>
              </tr>
            </thead>
            <tbody>
              {report.backlinkProfile.topReferrers.map((r) => (
                <tr key={r.domain} className="border-t border-hairline">
                  <td className="px-4 py-2 font-mono">{r.domain}</td>
                  <td className="px-4 py-2 text-right">{r.authorityScore}</td>
                  <td className="px-4 py-2 text-right">{r.links}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Trend */}
      <section>
        <StevieHeading title="12-month trend" className="text-2xl" />
        <div className="mt-4 rounded-lg border border-hairline bg-surface p-5">
          <div className="flex h-40 items-end gap-2">
            {report.trend.map((t) => (
              <div key={t.month} className="flex flex-1 flex-col items-center gap-1">
                <div
                  className="w-full rounded-t bg-brass/70"
                  style={{ height: `${Math.round((t.traffic / maxTraffic) * 100)}%` }}
                  title={`${t.month}: ${t.traffic.toLocaleString()} visits`}
                />
                <span className="text-[10px] text-muted-foreground">{t.month.slice(5)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {report.source === "sample" ? (
        <p className="text-xs text-muted-foreground">
          Report generated from Domainry's sample projection model. Live Semrush data will backfill on future reports once the connector is enabled.
        </p>
      ) : null}
    </div>
  );
}
