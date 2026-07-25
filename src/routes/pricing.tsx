import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { Check, Sparkles, Link2, ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Autoplay from "embla-carousel-autoplay";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious, type CarouselApi } from "@/components/ui/carousel";
import { listPublishedTiers, listActiveAddons, type MembershipTier, type PromotionAddon } from "@/lib/pricing.functions";
import { getPageVisibility } from "@/lib/visibility.functions";
import { getFeatureFlags } from "@/lib/feature-flags.functions";
import { stevieSurface } from "@/components/site/StevieHeading";
import { isPreviewHost } from "@/lib/preview-host";

const tiersQuery = queryOptions({
  queryKey: ["pricing", "tiers"],
  queryFn: () => listPublishedTiers(),
});
const addonsQuery = queryOptions({
  queryKey: ["pricing", "addons"],
  queryFn: () => listActiveAddons(),
});
const visibilityQuery = queryOptions({
  queryKey: ["visibility", "pricing"],
  queryFn: () => getPageVisibility({ data: { page: "pricing" } }),
});
const featureFlagsQuery = queryOptions({
  queryKey: ["feature-flags", "public"],
  queryFn: () => getFeatureFlags(),
});

export const Route = createFileRoute("/pricing")({
  loader: async ({ context }) => {
    const [, , visibility] = await Promise.all([
      context.queryClient.ensureQueryData(tiersQuery),
      context.queryClient.ensureQueryData(addonsQuery),
      context.queryClient.ensureQueryData(visibilityQuery),
      context.queryClient.ensureQueryData(featureFlagsQuery),
    ]);
    return { pageEnabled: visibility.pageEnabled };
  },
  component: Pricing,
  head: ({ loaderData }) => {
    const disabled = loaderData?.pageEnabled === false;
    const title = disabled ? "Pricing coming soon — Domainry" : "Pricing for sellers — Domainry";
    const description = disabled
      ? "Domainry pricing is being finalised — check back shortly."
      : "Free to list on Domainry. Keep 90% of every sale with a flat closing fee. Broker and House tiers plus paid bumps for premium placement.";
    const meta = [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:url", content: "https://domainry.app/pricing" },
      { property: "og:type", content: "website" },
    ];
    if (disabled) {
      meta.push({ name: "robots", content: "noindex, nofollow" });
      meta.push({ name: "googlebot", content: "noindex, nofollow" });
    }
    return {
      meta,
      links: disabled ? [] : [{ rel: "canonical", href: "https://domainry.app/pricing" }],
    };
  },

  errorComponent: PricingErrorBoundary,
  notFoundComponent: PricingNotFound,
});

function PricingErrorBoundary({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  const isDev = import.meta.env.DEV;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const isPreview = isPreviewHost(window.location.hostname);
    if (!isDev && !isPreview) return;
    const msg = error?.message || "Unknown error";
    toast.error("Pricing page failed to load", {
      description: msg.length > 240 ? `${msg.slice(0, 240)}…` : msg,
      duration: 10000,
    });
  }, [error, isDev]);


  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main className="flex-1">
        <section className="mx-auto max-w-2xl px-6 py-24 text-center">
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
            Pricing · temporary hiccup
          </p>
          <h1 className="mt-4 font-serif text-4xl md:text-5xl">We couldn't load the packages</h1>
          <p className="mt-4 text-muted-foreground">
            Something went wrong on our end while fetching the membership tiers.
            Give it another go — this is usually a passing network blip.
          </p>
          {isDev && error?.message && (
            <pre className="mt-6 max-h-40 overflow-auto rounded-md border bg-muted/40 p-3 text-left text-xs text-muted-foreground">
              {error.message}
            </pre>
          )}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Button
              onClick={() => {
                router.invalidate();
                reset();
              }}
            >
              Try again
            </Button>
            <Button asChild variant="outline">
              <Link to="/">Back to home</Link>
            </Button>
            <Button asChild variant="ghost">
              <a href="mailto:support@domainry.app">Contact support</a>
            </Button>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

function PricingNotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main className="flex-1">
        <section className="mx-auto max-w-2xl px-6 py-24 text-center">
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
            Pricing
          </p>
          <h1 className="mt-4 font-serif text-4xl md:text-5xl">That package doesn't exist</h1>
          <p className="mt-4 text-muted-foreground">
            The tier you were looking for may have been renamed or retired.
            Browse the current membership packages below.
          </p>
          <div className="mt-8">
            <Button asChild>
              <Link to="/pricing">See all packages</Link>
            </Button>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

export type BillingPeriod = "monthly" | "annual";

const ANNUAL_MONTHS_PAID = 10;

function priceLabel(t: MembershipTier, period: BillingPeriod = "monthly"): string {
  if (t.price_cents === 0) return "Free";
  const fmt = (cents: number) =>
    `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
  if (period === "annual") {
    return `${fmt(t.price_cents * ANNUAL_MONTHS_PAID)}/yr`;
  }
  return `${fmt(t.price_cents)}/mo`;
}

function annualSubLabel(t: MembershipTier): string | null {
  if (t.price_cents === 0) return null;
  const perMonth = (t.price_cents * ANNUAL_MONTHS_PAID) / 12;
  return `$${(perMonth / 100).toFixed(2)} / month, billed yearly`;
}

function feeLabel(t: MembershipTier): string {
  return `${(t.closing_fee_bps / 100).toFixed(t.closing_fee_bps % 100 === 0 ? 0 : 1)}% closing fee`;
}

function addonPriceLabel(a: PromotionAddon): string {
  return `$${(a.price_cents / 100).toFixed(a.price_cents % 100 === 0 ? 0 : 2)}`;
}

function Pricing() {
  const { data: tiers } = useSuspenseQuery(tiersQuery);
  const { data: addons } = useSuspenseQuery(addonsQuery);
  const { data: visibility } = useSuspenseQuery(visibilityQuery);
  const { data: flags } = useSuspenseQuery(featureFlagsQuery);
  const coverflow = flags?.pricing_coverflow_carousel === true;

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-16 md:px-8 md:py-24">
        {!visibility.pageEnabled && (
          <div className="mb-12 rounded-2xl border-2 border-brass/60 bg-surface/80 p-10 md:p-14 text-center shadow-brass">
            <p className="font-mono text-[11px] uppercase tracking-[0.35em] text-brass inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              In the workshop
            </p>
            <h2 className="mt-4 font-serif text-4xl md:text-6xl leading-tight">
              {visibility.pagePlaceholder.title || "Pricing is coming soon"}
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-muted-foreground text-lg">
              {visibility.pagePlaceholder.message ||
                "Our membership tiers and promotion add-ons are being finalised. The details below are a preview — sign-ups will open shortly."}
            </p>
          </div>
        )}
        <div className="text-center">
          <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Pricing</p>
          <h1 className="mt-4 font-serif text-5xl md:text-7xl">Free to list. Fair to sell.</h1>
          <p className="mx-auto mt-6 max-w-xl text-muted-foreground">
            Pick a membership tier for ongoing placement, or boost any listing with a one-off promotion add-on.
          </p>
        </div>


        {tiers.length === 0 ? (
          <p className="mt-16 text-center text-muted-foreground">No membership tiers published yet.</p>
        ) : (
          <BillingAwareTiers tiers={tiers} coverflow={coverflow} />
        )}

        {addons.length > 0 && (
          <section className="mt-24">
            <div className="text-center">
              <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Promotion add-ons</p>
              <h2 className="mt-3 font-serif text-3xl md:text-5xl">Boost a single listing</h2>
              <p className="mx-auto mt-4 max-w-xl text-muted-foreground">
                One-time payments. Applies to any of your live listings for the duration shown.
              </p>
            </div>
            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {addons.map((a, i) => {
                const surfacePalette = [
                  { h: 262, s: 68, l: 55 },
                  { h: 32,  s: 82, l: 58 },
                  { h: 188, s: 70, l: 48 },
                  { h: 342, s: 75, l: 60 },
                  { h: 92,  s: 55, l: 50 },
                  { h: 218, s: 72, l: 58 },
                  { h: 14,  s: 78, l: 55 },
                  { h: 158, s: 60, l: 45 },
                  { h: 298, s: 62, l: 60 },
                ];
                const p = surfacePalette[i % surfacePalette.length];
                const base = `hsl(${p.h} ${p.s}% ${p.l}%)`;
                const ink = `hsl(${p.h} ${Math.min(90, p.s + 10)}% ${Math.min(78, p.l + 18)}%)`;
                const cardBg = `color-mix(in oklab, ${base} 8%, transparent)`;
                const cardBorder = `color-mix(in oklab, ${base} 30%, transparent)`;
                return (
                <div
                  key={a.id}
                  tabIndex={0}
                  role="group"
                  aria-label={`${a.name} promotion add-on`}
                  className="card-edge-glow group relative rounded-lg border p-6 flex flex-col text-center outline-none overflow-hidden [transition:transform_200ms_ease,box-shadow_200ms_ease,border-color_200ms_ease] hover:-translate-y-0.5 hover:border-[color:var(--promo-ink)] focus-visible:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:ring-[color:var(--promo-ink)] motion-reduce:transform-none motion-reduce:transition-none"
                  style={{ background: `linear-gradient(135deg, ${cardBg}, transparent 70%)`, borderColor: cardBorder, ["--promo-ink" as any]: ink }}
                >
                  <Badge
                    variant="secondary"
                    className="absolute right-3 top-3 shrink-0 border"
                    style={{ borderColor: cardBorder }}
                  >
                    {a.duration_days}d
                  </Badge>

                  <h3 className="font-serif text-xl" style={{ color: ink }}>{a.name}</h3>

                  <div
                    className="mx-auto mt-3 h-px w-10"
                    style={{ backgroundColor: ink, opacity: 0.5 }}
                    aria-hidden
                  />

                  {a.description && (
                    <p className="mt-3 text-sm text-muted-foreground">{a.description}</p>
                  )}

                  <div className="mt-6 flex flex-col items-center">
                    <p className="font-serif text-4xl leading-none" style={{ color: ink }}>
                      {addonPriceLabel(a)}
                    </p>
                    <p className="mt-1 text-xs uppercase tracking-wider text-muted-foreground">
                      one-time · {a.duration_days} days
                    </p>
                  </div>

                  <Button className="mt-6 mx-auto" size="sm" asChild>
                    <Link to="/dashboard" search={{ promote: a.slug } as never}>
                      Apply to a listing
                    </Link>
                  </Button>
                </div>
                );
              })}
            </div>
          </section>
        )}

        <div className="mt-20 text-center">
          <h2 className="font-serif text-3xl">Ready to list?</h2>
          <p className="mt-3 text-muted-foreground">Create a free account and add your first domain in under a minute.</p>
          <Button size="lg" className="mt-6" asChild>
            <Link to="/auth" search={{ mode: "signup" } as never}>Start selling</Link>
          </Button>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function BillingAwareTiers({ tiers, coverflow }: { tiers: MembershipTier[]; coverflow: boolean }) {
  const [period, setPeriod] = useState<BillingPeriod>("monthly");
  const anyPaid = tiers.some((t) => t.price_cents > 0);

  return (
    <div>
      {anyPaid && (
        <div className="mt-10 flex justify-center">
          <div
            role="radiogroup"
            aria-label="Billing period"
            className="inline-flex items-center gap-1 rounded-full border border-brass/40 bg-surface/60 p-1"
          >
            {(["monthly", "annual"] as const).map((p) => {
              const active = period === p;
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setPeriod(p)}
                  className={`relative rounded-full px-4 py-1.5 text-sm font-mono uppercase tracking-[0.2em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                    active ? "bg-brass text-background" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {p === "monthly" ? "Monthly" : "Annual"}
                  {p === "annual" && (
                    <span
                      className={`ml-2 rounded-full px-1.5 py-0.5 text-[9px] tracking-[0.15em] ${
                        active ? "bg-background/20 text-background" : "bg-brass/15 text-brass"
                      }`}
                    >
                      SAVE 17%
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {coverflow ? (
        <CoverflowTiers tiers={tiers} period={period} />
      ) : (
        <TiersCarousel tiers={tiers} period={period} />
      )}
    </div>
  );
}

/**
 * Circular / coverflow-style carousel: tiers arc around a virtual cylinder,
 * front card faces the viewer, older cards recede back and to the sides.
 * Auto-rotates front-to-back every ~4.5s. Prefers-reduced-motion disables
 * autoplay and drops the 3D transitions to instant.
 */
function CoverflowTiers({ tiers, period }: { tiers: MembershipTier[]; period: BillingPeriod }) {
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(mql.matches);
    update();
    mql.addEventListener?.("change", update);
    return () => mql.removeEventListener?.("change", update);
  }, []);

  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const total = tiers.length;

  const advance = useCallback((dir: 1 | -1) => {
    setActive((i) => (i + dir + total) % total);
  }, [total]);

  // Deep-link support: #slug jumps to that tier.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const jump = () => {
      const raw = window.location.hash.replace(/^#/, "").replace(/^tier-/, "");
      if (!raw) return;
      const idx = tiers.findIndex((t) => t.slug === raw);
      if (idx >= 0) {
        setActive(idx);
        setPaused(true);
      }
    };
    jump();
    window.addEventListener("hashchange", jump);
    return () => window.removeEventListener("hashchange", jump);
  }, [tiers]);

  useEffect(() => {
    if (reducedMotion || paused || total <= 1) return;
    const id = window.setInterval(() => advance(1), 4500);
    return () => window.clearInterval(id);
  }, [reducedMotion, paused, total, advance]);

  // Update hash on active change (throttle via ref to avoid clobbering user).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const slug = tiers[active]?.slug;
    if (!slug) return;
    const next = `#${slug}`;
    if (window.location.hash !== next) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${next}`);
    }
  }, [active, tiers]);

  return (
    <div
      className="relative mt-16"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setPaused(false);
      }}
      aria-roledescription="carousel"
      aria-label="Membership tiers (circular)"
    >
      <div
        className="relative mx-auto"
        style={{
          perspective: "1400px",
          height: "620px",
          maxWidth: "980px",
        }}
      >
        <div
          className="relative h-full w-full"
          style={{ transformStyle: "preserve-3d" }}
        >
          {tiers.map((t, i) => {
            // Signed offset in range (-total/2, total/2]
            let offset = i - active;
            if (offset > total / 2) offset -= total;
            if (offset < -total / 2) offset += total;

            const abs = Math.abs(offset);
            const angle = offset * 45; // degrees around the Y axis
            const translateZ = abs === 0 ? 0 : -180 * abs;
            const translateX = offset * 220;
            const scale = abs === 0 ? 1 : Math.max(0.62, 1 - abs * 0.18);
            const opacity = abs > 2 ? 0 : abs === 0 ? 1 : 0.55 - (abs - 1) * 0.18;
            const zIndex = 100 - abs;
            const pointer = abs === 0 ? "auto" : "none";

            return (
              <div
                key={t.id}
                id={`tier-slide-${t.id}`}
                aria-hidden={abs !== 0}
                aria-current={abs === 0 ? "true" : undefined}
                aria-label={`${t.name} — slide ${i + 1} of ${total}`}
                className="absolute left-1/2 top-1/2 w-[320px] md:w-[360px] motion-reduce:!transition-none"
                style={{
                  transform: `translate(-50%, -50%) translateX(${translateX}px) translateZ(${translateZ}px) rotateY(${-angle}deg) scale(${scale})`,
                  transition: reducedMotion
                    ? "none"
                    : "transform 700ms cubic-bezier(.22,.9,.29,1), opacity 500ms ease",
                  opacity,
                  zIndex,
                  pointerEvents: pointer,
                  transformStyle: "preserve-3d",
                  willChange: "transform, opacity",
                }}
              >
                <TierCard tier={t} paletteIndex={i} period={period} />
              </div>
            );
          })}
        </div>
      </div>

      {/* Controls */}
      {total > 1 && (
        <>
          <button
            type="button"
            onClick={() => advance(-1)}
            aria-label="Previous tier"
            className="absolute left-2 top-1/2 -translate-y-1/2 z-10 h-11 w-11 rounded-full border border-brass/40 bg-surface/70 backdrop-blur flex items-center justify-center text-brass hover:bg-surface transition"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => advance(1)}
            aria-label="Next tier"
            className="absolute right-2 top-1/2 -translate-y-1/2 z-10 h-11 w-11 rounded-full border border-brass/40 bg-surface/70 backdrop-blur flex items-center justify-center text-brass hover:bg-surface transition"
          >
            <ChevronRight className="h-5 w-5" />
          </button>

          <div
            className="mt-6 flex items-center justify-center gap-2"
            role="tablist"
            aria-label="Select membership tier"
          >
            {tiers.map((t, i) => {
              const isActive = i === active;
              const s = stevieSurface(i);
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`tier-slide-${t.id}`}
                  aria-label={`Show ${t.name} (${i + 1} of ${total})`}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => setActive(i)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight") { e.preventDefault(); advance(1); }
                    else if (e.key === "ArrowLeft") { e.preventDefault(); advance(-1); }
                    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
                    else if (e.key === "End") { e.preventDefault(); setActive(total - 1); }
                  }}
                  className={`h-2.5 rounded-full transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background ${isActive ? "w-8" : "w-2.5 opacity-40 hover:opacity-70"}`}
                  style={{
                    backgroundColor: isActive ? s.ink : s.border,
                    ["--tw-ring-color" as never]: s.ink,
                  }}
                />
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function TiersCarousel({ tiers, period }: { tiers: MembershipTier[]; period: BillingPeriod }) {
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(mql.matches);
    update();
    mql.addEventListener?.("change", update);
    return () => mql.removeEventListener?.("change", update);
  }, []);

  const autoplay = useRef(Autoplay({
    delay: 4500,
    stopOnInteraction: false,
    stopOnMouseEnter: true,
    stopOnFocusIn: false,
    playOnInit: true,
  }));
  const [api, setApi] = useState<CarouselApi>();
  const safePlay = () => { if (api) { try { autoplay.current?.play?.(); } catch { /* not attached yet */ } } };
  const safeStop = () => { if (api) { try { autoplay.current?.stop?.(); } catch { /* not attached yet */ } } };
  useEffect(() => {
    if (!api) return;
    if (reducedMotion) { safeStop(); return; }
    const embAutoplay = (api as unknown as { plugins?: () => { autoplay?: { play?: () => void } } })
      .plugins?.().autoplay;
    const t = window.setTimeout(() => {
      try { embAutoplay?.play?.(); } catch { /* swallow */ }
      safePlay();
    }, 0);
    return () => window.clearTimeout(t);
     
  }, [reducedMotion, api]);

  const [selected, setSelected] = useState(0);
  const programmaticNav = useRef(false);

  const writeHash = useCallback((slug: string) => {
    if (typeof window === "undefined") return;
    const next = `#${slug}`;
    if (window.location.hash === next) return;
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${next}`);
  }, []);

  const goToTier = useCallback((idx: number, opts?: { updateHash?: boolean; scrollIntoView?: boolean }) => {
    if (idx < 0 || idx >= tiers.length) return;
    const { updateHash = true, scrollIntoView = true } = opts ?? {};
    const slug = tiers[idx]?.slug;

    programmaticNav.current = true;
    startTransition(() => {
      setSelected(idx);
      if (updateHash && slug) writeHash(slug);
    });

    try { api?.scrollTo(idx); } catch { /* api not ready */ }

    if (scrollIntoView && typeof window !== "undefined") {
      const behavior: ScrollBehavior = reducedMotion ? "auto" : "smooth";
      const id = tiers[idx].id;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const el = document.getElementById(`tier-slide-${id}`);
          if (!el) return;
          const rect = el.getBoundingClientRect();
          const vw = window.innerWidth || document.documentElement.clientWidth;
          const vh = window.innerHeight || document.documentElement.clientHeight;
          const fullyVisible = rect.left >= 0 && rect.right <= vw && rect.top >= 0 && rect.bottom <= vh;
          if (!fullyVisible) el.scrollIntoView({ behavior, block: "nearest", inline: "center" });
        });
      });
    }

    if (typeof window !== "undefined") {
      window.setTimeout(() => { programmaticNav.current = false; }, 250);
    } else {
      programmaticNav.current = false;
    }
  }, [api, tiers, reducedMotion, writeHash]);

  useEffect(() => {
    if (!api) return;
    const sync = () => {
      if (api.scrollSnapList().length <= 1) return;
      if (programmaticNav.current) return;
      const idx = api.selectedScrollSnap();
      const slug = tiers[idx]?.slug;
      startTransition(() => {
        setSelected(idx);
        if (slug) writeHash(slug);
      });
    };
    sync();
    api.on("select", sync);
    api.on("reInit", sync);
    return () => {
      api.off("select", sync);
      api.off("reInit", sync);
    };
  }, [api, tiers, writeHash]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const jumpFromHash = () => {
      const raw = window.location.hash.replace(/^#/, "").replace(/^tier-/, "");
      if (!raw) return;
      const idx = tiers.findIndex((t) => t.slug === raw);
      if (idx >= 0) {
        goToTier(idx, { updateHash: false, scrollIntoView: true });
        safeStop();
      }
    };
    jumpFromHash();
    window.addEventListener("hashchange", jumpFromHash);
    return () => window.removeEventListener("hashchange", jumpFromHash);
     
  }, [api, tiers, goToTier]);


  const total = tiers.length;
  const pauseAutoplay = safeStop;
  const resumeAutoplay = () => { if (!reducedMotion) safePlay(); };

  return (
    <div
      className="mt-16"
      onFocusCapture={pauseAutoplay}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) resumeAutoplay();
      }}
    >
      <Carousel
        setApi={setApi}
        opts={useMemo(() => ({
          loop: true,
          align: "start" as const,
          dragFree: false,
          watchDrag: true,
          slidesToScroll: 1,
          duration: reducedMotion ? 0 : 25,
        }), [reducedMotion])}
        plugins={useMemo(
          () => (reducedMotion ? [] : [autoplay.current]),
          [reducedMotion],
        )}
        className="w-full"
        aria-label="Membership tiers carousel"
      >
        <CarouselContent
          className="-ml-4 touch-pan-y cursor-grab active:cursor-grabbing select-none"
          aria-live="polite"
          aria-atomic="false"
        >
          {tiers.map((t, i) => (
            <CarouselItem
              key={t.id}
              id={`tier-slide-${t.id}`}
              className="pl-4 basis-4/5 sm:basis-1/2 lg:basis-[36%]"
              aria-label={`${t.name} — ${period === "annual" ? "annual" : "monthly"} — slide ${i + 1} of ${total}`}
              aria-current={i === selected ? "true" : undefined}
            >
              <TierCard tier={t} paletteIndex={i} period={period} />
            </CarouselItem>
          ))}
        </CarouselContent>
        <CarouselPrevious
          className="hidden md:flex focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          aria-label="Previous tier"
        />
        <CarouselNext
          className="hidden md:flex focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          aria-label="Next tier"
        />
      </Carousel>
      {tiers.length > 1 && (
        <div
          className="mt-6 flex items-center justify-center gap-2"
          role="tablist"
          aria-label="Select membership tier"
        >
          {tiers.map((t, i) => {
            const active = i === selected;
            const s = stevieSurface(i);
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`tier-slide-${t.id}`}
                aria-label={`Show ${t.name} (${i + 1} of ${total})`}
                tabIndex={active ? 0 : -1}
                onClick={() => goToTier(i)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") { e.preventDefault(); goToTier((selected + 1) % total); }
                  else if (e.key === "ArrowLeft") { e.preventDefault(); goToTier((selected - 1 + total) % total); }
                  else if (e.key === "Home") { e.preventDefault(); goToTier(0); }
                  else if (e.key === "End") { e.preventDefault(); goToTier(total - 1); }
                }}
                className={`h-2.5 rounded-full transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background ${active ? "w-8" : "w-2.5 opacity-40 hover:opacity-70"}`}
                style={{
                  backgroundColor: active ? s.ink : s.border,
                  ["--tw-ring-color" as never]: s.ink,
                }}
              />
            );
          })}
        </div>
      )}
    </div>
  );

}

function TierCard({ tier: t, paletteIndex, period }: { tier: MembershipTier; paletteIndex: number; period: BillingPeriod }) {
  const highlight = t.most_popular;
  const s = stevieSurface(paletteIndex);
  const caps = [
    t.can_sell && "Buy",
    t.can_rent && "Rent",
    t.can_auction && "Auction",
  ].filter(Boolean) as string[];
  const surfaces = [
    t.show_in_browse && "Browse placement",
    t.show_on_home && "Homepage placement",
  ].filter(Boolean) as string[];
  const perks = [
    t.perk_editorial_curation && "Editorial curation",
    t.perk_priority_support && "Priority support",
    t.perk_verified_badge && "Verified seller badge",
  ].filter(Boolean) as string[];
  const rows = [
    caps.length ? `Listing types: ${caps.join(" / ")}` : "No listings",
    ...surfaces,
    feeLabel(t),
    t.max_active_listings != null ? `Up to ${t.max_active_listings} active listings` : "Unlimited listings",
    ...perks,
    ...t.feature_bullets,
  ];
  return (
    <div
      className="card-edge-glow relative rounded-lg border p-8 flex flex-col h-full [transition:transform_200ms_ease,box-shadow_200ms_ease,border-color_200ms_ease] hover:-translate-y-0.5 motion-reduce:transform-none motion-reduce:transition-none"
      style={{
        background: `linear-gradient(160deg, color-mix(in oklab, ${s.ink} 16%, transparent), color-mix(in oklab, ${s.ink} 8%, transparent) 55%, transparent 100%)`,
        borderColor: `color-mix(in oklab, ${s.ink} 28%, transparent)`,
      }}
    >
      {highlight && (
        <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.3em]" style={{ color: s.ink }}>Most popular</p>
      )}
      <h2 className="font-serif text-3xl" style={{ color: s.ink }}>{t.name}</h2>
      <p className="mt-4 font-serif text-5xl" style={{ color: s.ink }}>{priceLabel(t, period)}</p>
      {period === "annual" && annualSubLabel(t) && (
        <p className="mt-1 text-xs text-muted-foreground">{annualSubLabel(t)}</p>
      )}
      {t.tagline && <p className="mt-1 text-xs text-muted-foreground">{t.tagline}</p>}
      <ul className="mt-8 space-y-3 flex-1">
        {rows.map((f, i) => (
          <li key={i} className="flex items-start gap-2 text-sm">
            <Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: s.ink }} />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      <div className="mt-8 flex items-center gap-2">
        <Button className="flex-1" asChild variant={highlight ? "default" : "outline"}>
          <Link to="/auth" search={{ mode: "signup" } as never}>Get {t.name}</Link>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Copy shareable link to ${t.name}`}
          title="Copy link to this tier"
          onClick={async () => {
            if (typeof window === "undefined") return;
            const url = `${window.location.origin}${window.location.pathname}#${t.slug}`;
            try {
              await navigator.clipboard.writeText(url);
              window.history.replaceState(null, "", `${window.location.pathname}#${t.slug}`);
              toast.success("Link copied", { description: url });
            } catch {
              toast.error("Couldn't copy link");
            }
          }}
          style={{ color: s.ink }}
        >
          <Link2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
