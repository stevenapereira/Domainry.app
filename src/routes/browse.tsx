import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { fallback } from "@tanstack/zod-adapter";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { AuctionCard, DomainCard } from "@/components/site/cards";
import {
  DomainCardGridEmpty,
  DomainCardGridError,
  DomainCardGridSkeleton,
} from "@/components/site/DomainCardSkeleton";
import { DomainSearchAutocomplete } from "@/components/site/DomainSearchAutocomplete";
import { MarketTypeToggle } from "@/components/site/MarketTypeToggle";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { SlidersHorizontal } from "lucide-react";
import { listPublicListings } from "@/lib/marketplace.functions";
import { getPageVisibility } from "@/lib/visibility.functions";
import { ComingSoon } from "@/components/site/ComingSoon";
import { LISTING_CATEGORIES, type ListingCategoryKey } from "@/lib/listing-categories";
import { useFocusGridOnRetry } from "@/lib/retry-focus";


import { StevieHeading } from "@/components/site/StevieHeading";
const searchSchema = z.object({
  q: z.string().optional(),
  type: z.enum(["buy", "rent", "auction", "sale"]).optional(),
  tld: z.preprocess(
    (val) => (Array.isArray(val) ? val : val != null ? [val] : undefined),
    z.array(z.string()).optional()
  ),
  availability: z.enum(["available", "all"]).optional(),
  outcome: z.enum(["active", "sold", "ended_unsold", "rented", "pending", "any"]).optional(),
  listedWithin: z.enum(["24h", "7d", "30d", "all"]).optional(),
  sort: z.enum(["best_match", "newest", "price_asc", "price_desc", "buy_price_asc", "buy_price_desc", "monthly_price_asc", "monthly_price_desc", "ending_soon", "length_asc", "length_desc", "score_desc", "age_desc", "age_asc", "premium_first", "promotion_expiry_asc", "promotion_expiry_desc", "boosted_rank"]).optional(),
  minPrice: fallback(z.number().nonnegative().optional(), undefined),
  maxPrice: fallback(z.number().positive().optional(), undefined),
  minLen: fallback(z.number().int().positive().optional(), undefined),
  maxLen: fallback(z.number().int().positive().optional(), undefined),
  premium: fallback(z.boolean().optional(), undefined),
  promotedOnly: fallback(z.boolean().optional(), undefined),
  officialPremium: fallback(z.enum(["only", "exclude"]).optional(), undefined),
  categories: z.preprocess(
    (val) => (Array.isArray(val) ? val : val != null ? [val] : undefined),
    z.array(z.enum(["business", "brandable", "keyword", "short", "numeric", "tech"])).optional(),
  ),
});

type BrowseSearch = z.infer<typeof searchSchema>;

export const Route = createFileRoute("/browse")({
  validateSearch: (s) => searchSchema.parse(s),
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(browseQuery(deps)),
      context.queryClient.ensureQueryData(visibilityQuery),
    ]);
  },

  head: () => ({
    meta: [
      { title: "Browse premium domains — Domainry" },
      { name: "description", content: "Search Domainry's full vault of premium domain names. Filter by extension, listing type, and price. Buy, rent, or bid." },
      { property: "og:title", content: "Browse premium domains — Domainry" },
      { property: "og:description", content: "Every active listing on Domainry. Filter by TLD, sort by price, save what you love." },
      { property: "og:url", content: "https://domainry.app/browse" },
      { property: "og:type", content: "website" },
    ],
    links: [{ rel: "canonical", href: "https://domainry.app/browse" }],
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
  notFoundComponent: () => <div className="p-10">Not found</div>,
  pendingComponent: BrowsePendingSkeleton,
  pendingMs: 200,
  component: Browse,
});

function BrowsePendingSkeleton() {
  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 md:px-8">
        <div className="mb-6 h-8 w-48 animate-pulse rounded bg-muted/60" />
        <DomainCardGridSkeleton label="Loading marketplace listings" />
      </main>
      <SiteFooter />
    </div>
  );
}

const browseQuery = (deps: BrowseSearch) =>
  queryOptions({
    queryKey: ["public-listings", "browse", deps],
    queryFn: () =>
      listPublicListings({
        data: {
          type: deps.type,
          tld: deps.tld,
          search: deps.q,
          minPrice: deps.minPrice,
          maxPrice: deps.maxPrice,
          minLen: deps.minLen,
          maxLen: deps.maxLen,
          premium: deps.premium,
          promotedOnly: deps.promotedOnly,
          officialPremium: deps.officialPremium,
          categories: deps.categories,
          availability: deps.availability ?? "available",
          outcome: deps.outcome,
          listedWithin: deps.listedWithin,
          sort: deps.sort ?? "best_match",
          limit: 48,
        },
      }),
  });

const visibilityQuery = queryOptions({
  queryKey: ["page-visibility", "browse"],
  queryFn: () => getPageVisibility({ data: { page: "browse" } }),
});

function Browse() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const { data } = useSuspenseQuery(browseQuery(search));
  const { data: visibility } = useSuspenseQuery(visibilityQuery);
  const gridRef = useRef<HTMLDivElement | null>(null);
  useFocusGridOnRetry(gridRef);

  useEffect(() => {
    let flagged = false;
    try {
      flagged = sessionStorage.getItem("browse:scrollToResults") === "1";
      if (flagged) sessionStorage.removeItem("browse:scrollToResults");
    } catch {
      // ignore
    }
    if (!flagged) return;
    // Wait for layout to settle before smooth-scrolling to the grid.
    const id = window.requestAnimationFrame(() => {
      const el = gridRef.current;
      if (!el) return;
      const y = el.getBoundingClientRect().top + window.scrollY - 96;
      window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(id);
  }, []);


  if (!visibility.pageEnabled) {
    return (
      <div className="min-h-screen flex flex-col">
        <SiteHeader />
        <main className="flex-1">
          <ComingSoon
            sectionName="Browse"
            title={visibility.pagePlaceholder.title}
            message={visibility.pagePlaceholder.message}
            graphic={visibility.pagePlaceholder.graphic}
          />
        </main>
        <SiteFooter />
      </div>
    );
  }


  function updateSearch(patch: Partial<BrowseSearch>) {
    navigate({ to: "/browse", search: { ...search, ...patch } });
  }

  // Local, debounced state for the price range inputs so we don't push a new
  // URL on every keystroke.
  const [minPrice, setMinPrice] = useState<string>(search.minPrice?.toString() ?? "");
  const [maxPrice, setMaxPrice] = useState<string>(search.maxPrice?.toString() ?? "");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [minLen, setMinLen] = useState<string>(search.minLen?.toString() ?? "");
  const [maxLen, setMaxLen] = useState<string>(search.maxLen?.toString() ?? "");
  useEffect(() => setMinPrice(search.minPrice?.toString() ?? ""), [search.minPrice]);
  useEffect(() => setMaxPrice(search.maxPrice?.toString() ?? ""), [search.maxPrice]);
  useEffect(() => setMinLen(search.minLen?.toString() ?? ""), [search.minLen]);
  useEffect(() => setMaxLen(search.maxLen?.toString() ?? ""), [search.maxLen]);

  useEffect(() => {
    const handle = setTimeout(() => {
      const nextMin = minPrice.trim() === "" ? undefined : Number(minPrice);
      const nextMax = maxPrice.trim() === "" ? undefined : Number(maxPrice);
      const nextMinLen = minLen.trim() === "" ? undefined : Number(minLen);
      const nextMaxLen = maxLen.trim() === "" ? undefined : Number(maxLen);
      const validMin = nextMin != null && Number.isFinite(nextMin) && nextMin >= 0 ? nextMin : undefined;
      const validMax = nextMax != null && Number.isFinite(nextMax) && nextMax > 0 ? nextMax : undefined;
      const validMinLen = nextMinLen != null && Number.isInteger(nextMinLen) && nextMinLen > 0 ? nextMinLen : undefined;
      const validMaxLen = nextMaxLen != null && Number.isInteger(nextMaxLen) && nextMaxLen > 0 ? nextMaxLen : undefined;
      if (
        validMin !== search.minPrice ||
        validMax !== search.maxPrice ||
        validMinLen !== search.minLen ||
        validMaxLen !== search.maxLen
      ) {
        updateSearch({ minPrice: validMin, maxPrice: validMax, minLen: validMinLen, maxLen: validMaxLen });
      }
    }, 400);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minPrice, maxPrice, minLen, maxLen]);

  // Derive summary + count from the same source so URL changes, back/forward,
  // and reloads stay in sync. `Route.useSearch()` re-parses on every URL
  // change, so this recomputes automatically without extra state.
  const activeFilterSummary: { label: string; value: string }[] = [];
  if (search.q && search.q.trim() !== "") {
    activeFilterSummary.push({ label: "Search", value: `"${search.q}"` });
  }
  if (search.type) activeFilterSummary.push({ label: "Type", value: search.type });
  if (Array.isArray(search.tld) ? search.tld.length > 0 : Boolean(search.tld)) {
    const tlds = [search.tld].flat().filter((t): t is string => typeof t === "string");
    activeFilterSummary.push({
      label: "TLD",
      value: tlds.map((t: string) => `.${String(t).replace(/^\./, "")}`).join(", "),
    });
  }
  if (search.availability) activeFilterSummary.push({ label: "Availability", value: String(search.availability) });
  if (search.outcome) {
    const map: Record<string, string> = {
      active: "Active", sold: "Sold", ended_unsold: "Ended · unsold",
      rented: "Rented", pending: "Pending", any: "Any",
    };
    activeFilterSummary.push({ label: "Status", value: map[search.outcome] ?? search.outcome });
  }
  if (search.listedWithin && search.listedWithin !== "all") {
    activeFilterSummary.push({ label: "Listed", value: search.listedWithin });
  }
  if (search.minPrice != null || search.maxPrice != null) {
    const min = search.minPrice != null ? String(search.minPrice) : "…";
    const max = search.maxPrice != null ? String(search.maxPrice) : "…";
    activeFilterSummary.push({ label: "Price", value: `${min} – ${max}` });
  }
  if (search.minLen != null || search.maxLen != null) {
    const min = search.minLen != null ? String(search.minLen) : "…";
    const max = search.maxLen != null ? String(search.maxLen) : "…";
    activeFilterSummary.push({ label: "SLD length", value: `${min} – ${max}` });
  }
  if (search.premium) activeFilterSummary.push({ label: "Premium", value: "on" });
  if (search.promotedOnly) activeFilterSummary.push({ label: "Promoted", value: "only" });
  if (search.officialPremium === "only") activeFilterSummary.push({ label: "Official premium", value: "only" });
  else if (search.officialPremium === "exclude") activeFilterSummary.push({ label: "Official premium", value: "excluded" });
  if (search.categories && search.categories.length > 0) {
    activeFilterSummary.push({
      label: "Categories",
      value: search.categories
        .map((c: ListingCategoryKey) => LISTING_CATEGORIES.find((x) => x.key === c)?.label ?? c)
        .join(", "),
    });
  }

  const activeFilterCount = activeFilterSummary.length;
  const hasFilters = activeFilterCount > 0;


  const priceLabel = search.type === "rent" ? "Monthly price" : "Buy price";

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 py-14 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Browse</p>
        <StevieHeading as="h1" title="The vault floor" className="mt-3 text-5xl md:text-6xl" />
        <p className="mt-4 max-w-xl text-muted-foreground">
          Every active listing, all listing types. Filter by extension, sort by price, save what you love.
        </p>

        {(() => {
          const filtersBody = (
            <>
              <MarketTypeToggle
                value={
                  search.type === "auction"
                    ? "auction"
                    : (search.type === "sale" || search.type === "buy" || search.type === "rent")
                      ? "sale"
                      : "all"
                }
                onChange={(v) => updateSearch({ type: v === "all" ? undefined : v })}
                fullWidthClass="md:w-auto"
                minWidthClass="md:min-w-[7rem]"
              />


              <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
                <DomainSearchAutocomplete
                  defaultValue={search.q ?? ""}
                  type={search.type === "sale" ? undefined : search.type}
                  availability={search.availability ?? "available"}
                  className="w-full md:w-72"
                  onSubmit={(q) => updateSearch({ q })}
                />
                <Select value={search.type ?? "all"} onValueChange={(v) => updateSearch({ type: v === "all" ? undefined : (v as "buy" | "rent" | "auction" | "sale") })}>
                  <SelectTrigger className="w-full md:w-40"><SelectValue placeholder="Type" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    <SelectItem value="sale">Buy & Rent</SelectItem>
                    <SelectItem value="buy">Buy now</SelectItem>
                    <SelectItem value="rent">Rent monthly</SelectItem>
                    <SelectItem value="auction">Auctions</SelectItem>
                  </SelectContent>
                </Select>
                <div className="flex flex-wrap items-center gap-1.5 md:gap-1" role="group" aria-label="Filter by TLD">
                  {["com", "io", "ai", "app", "xyz", "co", "net"].map((t) => {
                    const selected = (search.tld ?? []).includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          const current: string[] = search.tld ?? [];
                          const next = selected ? current.filter((x) => x !== t) : [...current, t];
                          updateSearch({ tld: next.length === 0 ? undefined : next });
                        }}
                        className={
                          "rounded-full border px-3 py-1 text-xs transition " +
                          (selected
                            ? "border-brass bg-brass/15 text-brass"
                            : "border-hairline text-muted-foreground hover:border-brass hover:text-foreground")
                        }
                      >
                        .{t}
                      </button>
                    );
                  })}
                </div>
                <Select value={search.availability ?? "available"} onValueChange={(v) => updateSearch({ availability: v === "available" ? undefined : (v as "available" | "all") })}>
                  <SelectTrigger className="w-full md:w-44"><SelectValue placeholder="Availability" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="available">Available only</SelectItem>
                    <SelectItem value="all">Include rented / pending</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={search.outcome ?? "any"} onValueChange={(v) => updateSearch({ outcome: v === "any" ? undefined : (v as NonNullable<BrowseSearch["outcome"]>) })}>
                  <SelectTrigger className="w-full md:w-44" aria-label="Outcome"><SelectValue placeholder="Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">Any status</SelectItem>
                    <SelectItem value="active">Active only</SelectItem>
                    <SelectItem value="sold">Sold</SelectItem>
                    <SelectItem value="ended_unsold">Ended · unsold</SelectItem>
                    <SelectItem value="rented">Rented</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={search.listedWithin ?? "all"} onValueChange={(v) => updateSearch({ listedWithin: v === "all" ? undefined : (v as NonNullable<BrowseSearch["listedWithin"]>) })}>
                  <SelectTrigger className="w-full md:w-40" aria-label="Listed within"><SelectValue placeholder="Listed" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any time</SelectItem>
                    <SelectItem value="24h">Last 24 hours</SelectItem>
                    <SelectItem value="7d">Last 7 days</SelectItem>
                    <SelectItem value="30d">Last 30 days</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={search.sort ?? "best_match"} onValueChange={(v) => updateSearch({ sort: v as BrowseSearch["sort"] })}>
                  <SelectTrigger className="w-full md:w-56"><SelectValue placeholder="Sort" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="best_match">Best match</SelectItem>
                    <SelectItem value="newest">Newest listed</SelectItem>
                    <SelectItem value="score_desc">Quality score · high to low</SelectItem>
                    <SelectItem value="age_desc">Registration age · oldest first</SelectItem>
                    <SelectItem value="age_asc">Registration age · newest first</SelectItem>
                    <SelectItem value="premium_first">Premium first</SelectItem>
                    <SelectItem value="boosted_rank">Boosted rank · promoted first</SelectItem>
                    <SelectItem value="promotion_expiry_asc">Promotion expiry · soonest</SelectItem>
                    <SelectItem value="promotion_expiry_desc">Promotion expiry · latest</SelectItem>
                    {/* Contextual price sorts — labels reflect the active toggle */}
                    {search.type === "rent" && (<>
                      <SelectItem value="monthly_price_asc">Monthly rent · low to high</SelectItem>
                      <SelectItem value="monthly_price_desc">Monthly rent · high to low</SelectItem>
                    </>)}
                    {search.type === "auction" && (<>
                      <SelectItem value="price_asc">Reserve price · low to high</SelectItem>
                      <SelectItem value="price_desc">Reserve price · high to low</SelectItem>
                    </>)}
                    {(search.type === "buy" || !search.type) && (<>
                      <SelectItem value="price_asc">Buy price · low to high</SelectItem>
                      <SelectItem value="price_desc">Buy price · high to low</SelectItem>
                    </>)}
                    {search.type === "sale" && (<>
                      <SelectItem value="buy_price_asc">Buy price · low to high</SelectItem>
                      <SelectItem value="buy_price_desc">Buy price · high to low</SelectItem>
                      <SelectItem value="monthly_price_asc">Monthly rent · low to high</SelectItem>
                      <SelectItem value="monthly_price_desc">Monthly rent · high to low</SelectItem>
                    </>)}
                    <SelectItem value="length_asc">Length · short to long</SelectItem>
                    <SelectItem value="length_desc">Length · long to short</SelectItem>
                    <SelectItem value="ending_soon">Auction ending soonest</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 md:gap-1" role="group" aria-label="Filter by category">
                <span className="mr-1 text-xs uppercase tracking-widest text-muted-foreground">Category</span>
                {LISTING_CATEGORIES.map((c) => {
                  const selected = (search.categories ?? []).includes(c.key);
                  return (
                    <button
                      key={c.key}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        const current: ListingCategoryKey[] = search.categories ?? [];
                        const next = selected
                          ? current.filter((x) => x !== c.key)
                          : [...current, c.key];
                        updateSearch({ categories: next.length === 0 ? undefined : next });
                      }}
                      className={
                        "rounded-full border px-3 py-1 text-xs transition " +
                        (selected
                          ? "border-brass bg-brass/15 text-brass"
                          : "border-hairline text-muted-foreground hover:border-brass hover:text-foreground")
                      }
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>


              <div className="grid grid-cols-2 gap-4 md:flex md:flex-wrap md:items-end">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="min-price" className="text-xs uppercase tracking-widest text-muted-foreground">
                    Min {priceLabel.toLowerCase()}
                  </Label>
                  <Input id="min-price" inputMode="numeric" type="number" min={0} placeholder="0" value={minPrice} onChange={(e) => setMinPrice(e.target.value)} className="w-full md:w-32" />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="max-price" className="text-xs uppercase tracking-widest text-muted-foreground">
                    Max {priceLabel.toLowerCase()}
                  </Label>
                  <Input id="max-price" inputMode="numeric" type="number" min={0} placeholder="Any" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} className="w-full md:w-32" />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="min-len" className="text-xs uppercase tracking-widest text-muted-foreground">
                    Min length (SLD)
                  </Label>
                  <Input id="min-len" inputMode="numeric" type="number" min={1} placeholder="1" value={minLen} onChange={(e) => setMinLen(e.target.value)} className="w-full md:w-28" />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="max-len" className="text-xs uppercase tracking-widest text-muted-foreground">
                    Max length (SLD)
                  </Label>
                  <Input id="max-len" inputMode="numeric" type="number" min={1} placeholder="Any" value={maxLen} onChange={(e) => setMaxLen(e.target.value)} className="w-full md:w-28" />
                </div>
                <div className="col-span-2 flex items-center gap-2 pb-2">
                  <Switch id="premium-only" checked={!!search.premium} onCheckedChange={(v) => updateSearch({ premium: v ? true : undefined })} />
                  <Label htmlFor="premium-only" className="cursor-pointer text-sm">Premium (featured) only</Label>
                </div>
                <div className="col-span-2 flex items-center gap-2 pb-2">
                  <Switch id="promoted-only" checked={!!search.promotedOnly} onCheckedChange={(v) => updateSearch({ promotedOnly: v ? true : undefined })} />
                  <Label htmlFor="promoted-only" className="cursor-pointer text-sm">Promoted only (active boosts)</Label>
                </div>
                <div className="col-span-2 flex flex-col gap-1">
                  <Label htmlFor="official-premium" className="text-xs uppercase tracking-widest text-muted-foreground">
                    Official premium
                  </Label>
                  <Select
                    value={search.officialPremium ?? "any"}
                    onValueChange={(v) =>
                      updateSearch({ officialPremium: v === "any" ? undefined : (v as "only" | "exclude") })
                    }
                  >
                    <SelectTrigger id="official-premium" className="w-full md:w-52">
                      <SelectValue placeholder="Any" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="any">Any (include all)</SelectItem>
                      <SelectItem value="only">Official premium only</SelectItem>
                      <SelectItem value="exclude">Hide official premium</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="col-span-2 md:ml-auto md:col-span-1"
                  disabled={!hasFilters && (search.sort ?? "best_match") === "best_match"}
                  onClick={() => navigate({ to: "/browse", search: {} })}
                >
                  Clear all filters
                </Button>
              </div>
            </>
          );

          return (
            <>
              {/* Mobile: filter drawer trigger */}
              <div className="mt-10 flex items-center justify-between gap-3 border-y border-hairline py-4 md:hidden">
                <p className="text-xs uppercase tracking-widest text-muted-foreground">
                  {hasFilters ? "Filters active" : "All listings"}
                </p>
                <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
                  <SheetTrigger asChild>
                    <Button variant="outline" size="sm" className="relative gap-2">
                      <SlidersHorizontal className="h-4 w-4" />
                      Filters & sort
                      {activeFilterCount > 0 && (
                        <TooltipProvider delayDuration={150}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span
                                role="button"
                                tabIndex={0}
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); }}
                                aria-label={`${activeFilterCount} active filter${activeFilterCount === 1 ? "" : "s"}. Show details.`}
                                className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brass px-1.5 text-[10px] font-semibold text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
                              >
                                {activeFilterCount}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" align="end" className="max-w-xs">
                              <p className="mb-1 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                                Active filters
                              </p>
                              <ul className="space-y-0.5 text-xs">
                                {activeFilterSummary.map((f) => (
                                  <li key={f.label}>
                                    <span className="text-muted-foreground">{f.label}:</span>{" "}
                                    <span className="font-medium">{f.value}</span>
                                  </li>
                                ))}
                              </ul>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      )}
                    </Button>
                  </SheetTrigger>
                  <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto">
                    <SheetHeader>
                      <SheetTitle>Filters & sort</SheetTitle>
                    </SheetHeader>
                    <div className="mt-6 space-y-6 pb-6">
                      {filtersBody}
                      <Button className="w-full" onClick={() => setFiltersOpen(false)}>
                        Show results
                      </Button>
                    </div>
                  </SheetContent>
                </Sheet>
              </div>

              {/* Desktop: inline filters */}
              <div className="mt-10 hidden space-y-4 border-y border-hairline py-4 md:block">
                {filtersBody}
              </div>
            </>
          );
        })()}


        {hasFilters && (
          <FilterChips
            search={search}
            onRemove={(patch) => updateSearch(patch)}
            onClear={() => navigate({ to: "/browse", search: {} })}
          />
        )}

        {(() => {
          const count = data.listings.length;
          const typeLabel =
            search.type === "auction"
              ? "auction"
              : search.type === "buy"
                ? "buy"
                : search.type === "rent"
                  ? "rent"
                  : search.type === "sale"
                    ? "buy & rent"
                    : "all";
          const noun = count === 1 ? "listing" : "listings";
          return (
            <>
              <p className="mt-4 text-xs uppercase tracking-widest text-muted-foreground" aria-hidden="true">
                {count} {noun}
              </p>
              {/* Screen-reader-only live region: announces the active market
                  type together with the result count whenever filters change. */}
              <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                Showing {count} {typeLabel} {noun}.
              </div>
            </>
          );
        })()}


        {data.listings.length === 0 ? (
          <DomainCardGridEmpty
            variant={hasFilters ? "filtered" : "none"}
            onClearFilters={hasFilters ? () => navigate({ to: "/browse", search: {} }) : undefined}
          />
        ) : (
          <div ref={gridRef} aria-label="Domain listings" className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {data.listings.map((l) =>
              l.listing_type === "auction" ? (
                <AuctionCard key={l.id} listing={l as never} />
              ) : (
                <DomainCard key={l.id} listing={l} />
              ),
            )}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

type ChipDef = { key: string; label: string; patch: Partial<BrowseSearch> };

function FilterChips({
  search,
  onRemove,
  onClear,
}: {
  search: BrowseSearch;
  onRemove: (patch: Partial<BrowseSearch>) => void;
  onClear: () => void;
}) {
  const typeLabels: Record<string, string> = { buy: "Buy now", rent: "Rent monthly", auction: "Auctions", sale: "Buy & Rent" };
  const sortLabels: Record<string, string> = {
    best_match: "Best match",
    newest: "Newest",
    price_asc: "Price ↑",
    price_desc: "Price ↓",
    buy_price_asc: "Buy price ↑",
    buy_price_desc: "Buy price ↓",
    monthly_price_asc: "Monthly rent ↑",
    monthly_price_desc: "Monthly rent ↓",
    length_asc: "Length ↑",
    length_desc: "Length ↓",
    score_desc: "Quality score",
    age_desc: "Oldest reg first",
    age_asc: "Newest reg first",
    premium_first: "Premium first",
    ending_soon: "Ending soon",
  };
  const chips: ChipDef[] = [];
  if (search.q) chips.push({ key: "q", label: `Search: "${search.q}"`, patch: { q: undefined } });
  if (search.type) chips.push({ key: "type", label: typeLabels[search.type] ?? search.type, patch: { type: undefined } });
  if (search.tld && search.tld.length > 0) {
    for (const t of search.tld) {
      chips.push({
        key: `tld:${t}`,
        label: `.${t}`,
        patch: { tld: (search.tld ?? []).filter((x) => x !== t).length === 0 ? undefined : (search.tld ?? []).filter((x) => x !== t) },
      });
    }
  }
  if (search.availability && search.availability !== "available")
    chips.push({ key: "availability", label: "Include rented / pending", patch: { availability: undefined } });
  if (search.outcome) {
    const outcomeLabels: Record<string, string> = {
      active: "Active only", sold: "Sold", ended_unsold: "Ended · unsold",
      rented: "Rented", pending: "Pending", any: "Any status",
    };
    chips.push({ key: "outcome", label: outcomeLabels[search.outcome] ?? search.outcome, patch: { outcome: undefined } });
  }
  if (search.listedWithin && search.listedWithin !== "all") {
    const l = search.listedWithin;
    const label = l === "24h" ? "Listed · last 24h" : l === "7d" ? "Listed · last 7d" : "Listed · last 30d";
    chips.push({ key: "listedWithin", label, patch: { listedWithin: undefined } });
  }
  if (search.sort && search.sort !== "best_match")
    chips.push({ key: "sort", label: `Sort: ${sortLabels[search.sort] ?? search.sort}`, patch: { sort: undefined } });
  if (search.minPrice != null) chips.push({ key: "minPrice", label: `Min $${search.minPrice}`, patch: { minPrice: undefined } });
  if (search.maxPrice != null) chips.push({ key: "maxPrice", label: `Max $${search.maxPrice}`, patch: { maxPrice: undefined } });
  if (search.minLen != null) chips.push({ key: "minLen", label: `Min length ${search.minLen}`, patch: { minLen: undefined } });
  if (search.maxLen != null) chips.push({ key: "maxLen", label: `Max length ${search.maxLen}`, patch: { maxLen: undefined } });
  if (search.premium) chips.push({ key: "premium", label: "Premium only", patch: { premium: undefined } });
  if (search.categories && search.categories.length > 0) {
    for (const c of search.categories) {
      const label = LISTING_CATEGORIES.find((x) => x.key === c)?.label ?? c;
      chips.push({
        key: `cat:${c}`,
        label,
        patch: {
          categories: (search.categories ?? []).filter((x: ListingCategoryKey) => x !== c).length === 0
            ? undefined
            : (search.categories ?? []).filter((x: ListingCategoryKey) => x !== c),
        },
      });
    }
  }

  if (chips.length === 0) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2" aria-label="Active filters">
      {chips.map((c) => (
        <button
          key={c.key}
          type="button"
          onClick={() => onRemove(c.patch)}
          className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-background/60 px-3 py-1 text-xs text-foreground transition hover:border-brass hover:text-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass"
          aria-label={`Remove filter: ${c.label}`}
        >
          <span>{c.label}</span>
          <span aria-hidden className="text-muted-foreground">×</span>
        </button>
      ))}
      <button
        type="button"
        onClick={onClear}
        className="ml-1 text-xs uppercase tracking-widest text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Clear all
      </button>
    </div>
  );
}

