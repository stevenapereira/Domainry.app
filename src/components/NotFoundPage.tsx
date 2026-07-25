import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Search, Gavel, Home, Sparkles, Tag, TrendingUp, Flame } from "lucide-react";
import { resolveNotFoundMatches } from "@/lib/not-found-matches.functions";
import { listTrendingDomains } from "@/lib/trending-domains.functions";
import { resolveRedirect } from "@/lib/redirects.functions";
import { track } from "@/hooks/useTracker";
import {
  detectLocale, detectBcp47, getStrings, fmtNumber, fmtCurrency,
  type NFLocale,
} from "@/lib/i18n/not-found-locale";


export function NotFoundPage() {
  const router = useRouter();
  const navigate = useNavigate();
  const pathname = router.state.location.pathname;

  // SSR-safe locale: start with English, upgrade after mount to avoid hydration mismatch.
  const [locale, setLocale] = useState<NFLocale>("en");
  const [bcp47, setBcp47] = useState<string>("en-US");
  useEffect(() => {
    setLocale(detectLocale());
    setBcp47(detectBcp47());
    try {
      if (typeof document !== "undefined") document.documentElement.lang = detectLocale();
    } catch { /* noop */ }
  }, []);
  const t = getStrings(locale);

  const quip = useMemo(() => t.quips[Math.floor(Math.random() * t.quips.length)], [t]);
  const [tick, setTick] = useState(0);
  const [query, setQuery] = useState("");

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!q) return;
    track("not_found_search", { q, from_path: pathname, locale });
    navigate({ to: "/search", search: { q } as never });
  };

  useEffect(() => {
    const id = setInterval(() => setTick((t) => (t + 1) % 4), 900);
    return () => clearInterval(id);
  }, []);

  // Log the 404 hit once per mounted pathname — path, referrer, and any ?q=
  useEffect(() => {
    if (typeof window === "undefined") return;
    const search = window.location.search;
    const params = new URLSearchParams(search);
    track("not_found_view", {
      path: pathname,
      full_path: pathname + search,
      referrer: document.referrer || null,
      q: params.get("q") || null,
      locale: detectLocale(),
      language: detectBcp47(),
    });
  }, [pathname]);

  // Check for a configured redirect and follow it before rendering 404.
  const resolveRedirectFn = useServerFn(resolveRedirect);
  const [redirecting, setRedirecting] = useState(false);
  useEffect(() => {
    let cancelled = false;
    resolveRedirectFn({ data: { pathname } })
      .then((res) => {
        if (cancelled || !res) return;
        setRedirecting(true);
        if (typeof window !== "undefined") window.location.replace(res.to);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pathname, resolveRedirectFn]);



  const resolveFn = useServerFn(resolveNotFoundMatches);
  const matches = useQuery({
    queryKey: ["not-found-matches", pathname],
    queryFn: () => resolveFn({ data: { pathname } }),
    staleTime: 60_000,
  });

  const trendingFn = useServerFn(listTrendingDomains);
  const trending = useQuery({
    queryKey: ["trending-domains", 6],
    queryFn: () => trendingFn({ data: { limit: 6 } }),
    staleTime: 5 * 60_000,
  });

  const m = matches.data;
  const suggested = m?.candidateDomain ?? null;
  const hasDeepLinks = !!(m && (m.exactListing || m.exactDrop || m.similarListings.length || m.similarDrops.length));

  const fmtPrice = (v: number | null, currency?: string | null) => {
    if (v == null) return null;
    return fmtCurrency(v, currency || "USD", bcp47);
  };

  if (redirecting) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">{t.redirecting}</p>
      </main>

    );
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-16">
      {/* Deco backdrop */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0 opacity-[0.06] [background-image:repeating-linear-gradient(45deg,var(--brass)_0_1px,transparent_1px_14px)]" />
        <div className="absolute left-1/2 top-1/2 h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full [background:radial-gradient(circle,color-mix(in_oklab,var(--brass)_18%,transparent),transparent_65%)]" />
      </div>

      <div className="relative z-10 w-full max-w-3xl text-center">
        <p className="font-mono text-[11px] uppercase tracking-[0.4em] text-brass">
          {t.lot}
        </p>

        <div className="mx-auto mt-8 flex items-center justify-center gap-4">
          <span className="h-px w-16 bg-brass/50" />
          <div className="relative">
            <h1 className="font-serif text-[7rem] leading-none text-foreground sm:text-[9rem]">
              4<span className="text-brass">0</span>4
            </h1>
            <span aria-hidden className="absolute -inset-4 rounded-sm border border-brass/25" />
          </div>
          <span className="h-px w-16 bg-brass/50" />
        </div>

        <p className="mt-8 font-serif text-2xl text-foreground sm:text-3xl">{quip}</p>

        <div className="mx-auto mt-6 inline-flex max-w-full items-center gap-3 rounded-sm border border-hairline bg-surface-elevated/40 px-4 py-2">
          <Gavel className="h-3.5 w-3.5 text-brass" />
          <code className="truncate font-mono text-xs text-muted-foreground">
            {pathname}
            <span className="ml-0.5 inline-block w-1.5 text-brass">
              {tick % 2 === 0 ? "▍" : " "}
            </span>
          </code>
        </div>

        {/* Immediate search */}
        <form onSubmit={submitSearch} className="mx-auto mt-6 flex max-w-md items-center gap-2 rounded-sm border border-brass/40 bg-surface-elevated/60 p-1.5 focus-within:border-brass">
          <Search className="ml-2 h-4 w-4 shrink-0 text-brass" aria-hidden />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchAria}
            autoFocus
            className="w-full bg-transparent px-1 py-2 font-mono text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-brass px-3 py-2 font-mono text-[11px] uppercase tracking-widest text-brass-foreground transition-opacity hover:opacity-90"
          >
            {t.searchButton}
            <ArrowRight className="h-3 w-3" />
          </button>
        </form>

        {/* Exact deep-link match */}
        {m?.exactListing && (
          <div className="mx-auto mt-8 max-w-md rounded-sm border border-brass/40 bg-surface-elevated/70 p-5 text-left">
            <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-brass">
              {t.exactMatch}
            </p>
            <div className="mt-2 flex items-center justify-between gap-3">
              <code className="truncate font-mono text-base text-foreground">{m.exactListing.domain}</code>
              <Link
                to="/domains/$slug"
                params={{ slug: m.exactListing.slug }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-brass px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-brass-foreground transition-opacity hover:opacity-90"
              >
                <Tag className="h-3 w-3" />
                {t.viewListing}
              </Link>
            </div>
          </div>
        )}

        {m?.exactDrop && !m.exactListing && (
          <div className="mx-auto mt-8 max-w-md rounded-sm border border-brass/40 bg-surface-elevated/70 p-5 text-left">
            <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-brass">
              {t.foundInDrops}
            </p>
            <div className="mt-2 flex items-center justify-between gap-3">
              <code className="truncate font-mono text-base text-foreground">{m.exactDrop.domain}</code>
              <Link
                to="/drops"
                search={{ q: m.exactDrop.domain } as never}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-brass px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-brass-foreground transition-opacity hover:opacity-90"
              >
                <Sparkles className="h-3 w-3" />
                {t.openDrop}
              </Link>
            </div>
          </div>
        )}

        {/* Similar deep links */}
        {m && (m.similarListings.length > 0 || m.similarDrops.length > 0) && (
          <div className="mx-auto mt-6 max-w-md rounded-sm border border-hairline bg-surface-elevated/40 p-5 text-left">
            <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
              {t.similarInCatalogue}
            </p>
            <ul className="mt-3 space-y-1.5">
              {m.similarListings.map((l) => (
                <li key={`l-${l.slug}`}>
                  <Link
                    to="/domains/$slug"
                    params={{ slug: l.slug }}
                    className="group flex items-center justify-between gap-3 rounded-sm px-2 py-1.5 hover:bg-surface-elevated"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Tag className="h-3 w-3 shrink-0 text-brass" />
                      <code className="truncate font-mono text-sm text-foreground">{l.domain}</code>
                    </span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground group-hover:text-brass" />
                  </Link>
                </li>
              ))}
              {m.similarDrops.map((d) => (
                <li key={`d-${d.domain}`}>
                  <Link
                    to="/drops"
                    search={{ q: d.domain } as never}
                    className="group flex items-center justify-between gap-3 rounded-sm px-2 py-1.5 hover:bg-surface-elevated"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Sparkles className="h-3 w-3 shrink-0 text-brass" />
                      <code className="truncate font-mono text-sm text-foreground">{d.domain}</code>
                    </span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground group-hover:text-brass" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Fallback availability check when we have nothing to deep-link to */}
        {suggested && !hasDeepLinks && !matches.isLoading && (
          <div className="mx-auto mt-8 max-w-md rounded-sm border border-brass/25 bg-surface-elevated/60 p-5 text-left">
            <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
              {t.checkAvailability}
            </p>
            <div className="mt-2 flex items-center justify-between gap-3">
              <code className="truncate font-mono text-base text-foreground">{suggested}</code>
              <Link
                to="/search"
                search={{ q: suggested } as never}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-brass px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-brass-foreground transition-opacity hover:opacity-90"
              >
                <Search className="h-3 w-3" />
                {t.check}
              </Link>
            </div>
          </div>
        )}

        {/* Trending domains — real signal from drops/listings */}
        {(trending.isLoading || (trending.data && (trending.data.drops.length || trending.data.listings.length))) && (
          <section className="mt-12 text-left">
            <div className="mb-4 flex items-center justify-center gap-3">
              <span className="h-px w-8 bg-brass/40" />
              <div className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.4em] text-brass">
                <TrendingUp className="h-3 w-3" />
                {t.trending}
              </div>
              <span className="h-px w-8 bg-brass/40" />
            </div>

            {trending.isLoading && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-16 animate-pulse rounded-sm border border-hairline bg-surface-elevated/40" />
                ))}
              </div>
            )}

            {trending.data && trending.data.drops.length > 0 && (
              <div className="mb-3">
                <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                  {t.hotInDrops}
                </p>
                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {trending.data.drops.map((d) => {
                    const price = fmtPrice(d.premium_price_usd ?? d.valuation_marketplace, "USD");
                    const reasonStyles: Record<string, string> = {
                      hot_today: "border-rose-500/40 bg-rose-500/10 text-rose-300",
                      rising: "border-amber-400/40 bg-amber-400/10 text-amber-300",
                      new_drop: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
                      trending: "border-brass/40 bg-brass/10 text-brass",
                    };
                    const ReasonIcon = d.reason === "new_drop" ? Sparkles : d.reason === "rising" ? TrendingUp : Flame;
                    return (
                      <li key={d.id}>
                        <Link
                          to="/drops"
                          search={{ q: d.domain } as never}
                          className="group flex items-center justify-between gap-3 rounded-sm border border-hairline bg-surface-elevated/40 px-3 py-2.5 transition-colors hover:border-brass/40 hover:bg-surface-elevated"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <ReasonIcon className="h-3.5 w-3.5 shrink-0 text-brass" />
                            <code className="truncate font-mono text-sm text-foreground">{d.domain}</code>
                            <span
                              className={`hidden shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.2em] sm:inline ${reasonStyles[d.reason] ?? reasonStyles.trending}`}
                              title={`${d.clicks_24h} clicks today · ${d.clicks} in 7 days`}
                            >
                              {d.reason_label}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2 text-right">
                            {price && (
                              <span className="font-mono text-[11px] text-brass">{price}</span>
                            )}
                            {d.clicks > 0 && (
                              <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                                {t.views(d.clicks, fmtNumber(d.clicks, bcp47))}
                              </span>
                            )}
                            <ArrowRight className="h-3 w-3 text-muted-foreground group-hover:text-brass" />
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {trending.data && trending.data.listings.length > 0 && (
              <div>
                <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                  {t.featured}
                </p>
                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {trending.data.listings.map((l) => {
                    const price =
                      l.listing_type === "rent"
                        ? fmtPrice(l.monthly_price, l.currency)
                        : fmtPrice(l.buy_price, l.currency);
                    return (
                      <li key={l.slug}>
                        <Link
                          to="/domains/$slug"
                          params={{ slug: l.slug }}
                          className="group flex items-center justify-between gap-3 rounded-sm border border-hairline bg-surface-elevated/40 px-3 py-2.5 transition-colors hover:border-brass/40 hover:bg-surface-elevated"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <Tag className="h-3.5 w-3.5 shrink-0 text-brass" />
                            <code className="truncate font-mono text-sm text-foreground">{l.domain}</code>
                            {l.featured && (
                              <span className="rounded-sm border border-brass/40 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-brass">
                                {t.featuredBadge}
                              </span>
                            )}
                          </span>
                          <span className="flex shrink-0 items-center gap-2 text-right">
                            {price && (
                              <span className="font-mono text-[11px] text-brass">
                                {price}
                                {l.listing_type === "rent" && <span className="text-muted-foreground">{t.perMo}</span>}
                              </span>
                            )}
                            <ArrowRight className="h-3 w-3 text-muted-foreground group-hover:text-brass" />
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>
        )}


        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-sm bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Home className="h-4 w-4" />
            {t.returnHome}
          </Link>
          <Link
            to="/drops"
            className="inline-flex items-center gap-2 rounded-sm border border-brass/40 bg-transparent px-5 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-elevated"
          >
            {t.browseDrops}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-14 flex items-center justify-center gap-3 text-brass/60">
          <span className="h-px w-8 bg-brass/40" />
          <span className="font-mono text-[10px] uppercase tracking-[0.5em]">Domainry</span>
          <span className="h-px w-8 bg-brass/40" />
        </div>
      </div>
    </main>
  );
}
