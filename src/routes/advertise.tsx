import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Repeat, ShieldCheck, Sparkles, Wallet } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/session";
import { StevieHeading, stevieInk, stevieSurface } from "@/components/site/StevieHeading";

export const Route = createFileRoute("/advertise")({
  head: () => ({
    meta: [
      { title: "Advertise your domain — Rent it out on Domainry" },
      {
        name: "description",
        content:
          "List your idle domain names for monthly rent. Set your price, minimum term, and reach buyers browsing Domainry's marketplace.",
      },
      { property: "og:title", content: "Advertise your domain — Rent it out on Domainry" },
      {
        property: "og:description",
        content:
          "List your idle domain names for monthly rent. Set your price and minimum term.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AdvertisePage,
});

function AdvertisePage() {
  const { user } = useSession();
  const listHref = user ? "/listings/new" : "/auth";
  const listSearch = user ? ({ type: "rent" } as const) : ({ mode: "signup" } as const);

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main>
        <section className="mx-auto max-w-4xl px-4 py-16 md:px-8 md:py-24">
          <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Advertise</p>
          <StevieHeading
            as="h1"
            title="Rent your domain to the buyers already browsing."
            className="mt-3 text-4xl md:text-6xl"
          />
          <p className="mt-5 max-w-2xl text-lg text-muted-foreground">
            Turn parked domains into monthly income. Set the rent, pick a minimum term, and your
            listing appears alongside the rest of the Domainry marketplace — same cards, same
            trust badges, same Humbleworth valuation.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg" className="cta-tap">
              <Link to={listHref} search={listSearch as never}>
                <Sparkles className="mr-1.5 h-4 w-4" />
                Advertise my domain
                <ArrowRight className="ml-1.5 h-4 w-4" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg" className="cta-tap">
              <Link to="/browse">Browse the marketplace</Link>
            </Button>
          </div>
        </section>

        <section className="border-y border-hairline bg-surface/60">
          <div className="mx-auto grid max-w-5xl gap-6 px-4 py-16 md:grid-cols-3 md:px-8">
            {[
              {
                icon: Wallet,
                title: "Recurring income",
                body: "Charge a monthly fee instead of a one-time sale. Ideal for premium brandables you're not ready to part with.",
                tint: 0,
              },
              {
                icon: Repeat,
                title: "Minimum term you set",
                body: "Choose 3, 6, 12, or 24 months. Renters commit to that window before they can cancel.",
                tint: 1,
              },
              {
                icon: ShieldCheck,
                title: "DNS-verified only",
                body: "Every listing must pass DNS ownership before it goes public — no squatter listings.",
                tint: 2,
              },
            ].map((f) => {
              const s = stevieSurface(f.tint);
              return (
                <div
                  key={f.title}
                  className="group relative overflow-hidden rounded-2xl border bg-background p-6 shadow-sm transition-all duration-300 hover:-translate-y-1"
                  style={{
                    borderColor: s.border,
                    boxShadow: `0 1px 0 0 ${s.border} inset, 0 20px 40px -24px ${s.surfaceStrong}`,
                  }}
                >
                  {/* Jewel gradient wash */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 opacity-90"
                    style={{
                      background: `linear-gradient(135deg, ${s.tintStrong} 0%, ${s.tint} 45%, transparent 80%)`,
                    }}
                  />
                  {/* Corner glow */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full blur-3xl transition-opacity duration-500 group-hover:opacity-100"
                    style={{ background: s.surfaceStrong, opacity: 0.7 }}
                  />
                  {/* Top accent bar */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute left-6 right-6 top-0 h-[2px] rounded-b-full"
                    style={{
                      background: `linear-gradient(90deg, transparent, ${s.ink}, transparent)`,
                    }}
                  />

                  <div className="relative">
                    <div
                      className="inline-flex h-12 w-12 items-center justify-center rounded-xl border shadow-inner"
                      style={{
                        background: `linear-gradient(135deg, ${s.surfaceStrong}, ${s.tint})`,
                        borderColor: s.border,
                      }}
                    >
                      <f.icon className="h-5 w-5" style={{ color: s.ink }} />
                    </div>
                    <StevieHeading
                      as="p"
                      title={f.title}
                      tintKey={f.tint}
                      className="mt-5 text-xl"
                    />
                    <p className="mt-3 text-sm text-muted-foreground">{f.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="mx-auto max-w-5xl px-4 py-16 md:px-8">
          <StevieHeading as="h2" title="How it works" className="text-3xl md:text-4xl" />
          <ol className="relative mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
            <span
              aria-hidden
              className="pointer-events-none absolute left-6 top-4 hidden h-[2px] md:block"
              style={{
                right: "1.5rem",
                background:
                  "linear-gradient(90deg, hsl(var(--border)) 0%, hsl(var(--border)) 50%, transparent 100%)",
              }}
            />
            {[
              {
                n: "01",
                t: "Enter your domain",
                b: "Start a new listing and pick 'Rent monthly'. You choose the rent, currency, and minimum term.",
                tint: 0,
              },
              {
                n: "02",
                t: "Verify ownership",
                b: "Add a short DNS TXT record we generate for you. Verification unlocks the public listing.",
                tint: 1,
              },
              {
                n: "03",
                t: "Get paid monthly",
                b: "Renters check out through Stripe. Payouts land automatically for the duration of the term.",
                tint: 2,
              },
            ].map((s) => {
              const ink = stevieInk(s.tint);
              return (
                <li key={s.n} className="relative pl-0">
                  <span
                    className="relative z-10 inline-flex h-9 w-9 items-center justify-center rounded-full border bg-background font-mono text-xs"
                    style={{ borderColor: ink, color: ink }}
                  >
                    {s.n}
                  </span>
                  <StevieHeading as="p" title={s.t} tintKey={s.tint} className="mt-5 text-2xl" />
                  <p className="mt-3 text-sm text-muted-foreground md:text-base">{s.b}</p>
                </li>
              );
            })}
          </ol>
          <div className="mt-10">
            <Button asChild size="lg" className="cta-tap">
              <Link to={listHref} search={listSearch as never}>
                Start advertising <ArrowRight className="ml-1.5 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
