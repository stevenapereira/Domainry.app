import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, Heart, HeartOff, Search, Trash2 } from "lucide-react";
import { StevieHeading } from "@/components/site/StevieHeading";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { formatPrice } from "@/lib/format";
import {
  listMyFavorites,
  toggleFavorite,
  removeFavorites,
  updateFavoriteNotifications,
} from "@/lib/marketplace.functions";


export const Route = createFileRoute("/_authenticated/favorites")({
  head: () => ({ meta: [{ title: "Favorites · Domainry" }] }),
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: FavoritesPage,
});

type FavRow = {
  listing_id: string;
  created_at: string;
  notify_availability: boolean;
  notify_price: boolean;
  listings: {
    id: string;
    domain: string;
    slug: string;
    tld?: string | null;
    listing_type: "buy" | "rent" | "auction";
    buy_price: number | null;
    monthly_price: number | null;
    currency: string;
  } | null;
};


type SortKey =
  | "recent"
  | "oldest"
  | "price_asc"
  | "price_desc"
  | "length_asc"
  | "length_desc"
  | "domain_az";

type TypeFilter = "all" | "buy" | "rent" | "auction";

const sld = (domain: string) => domain.split(".")[0] ?? domain;
const priceOf = (l: NonNullable<FavRow["listings"]>) =>
  l.listing_type === "rent" ? l.monthly_price : l.buy_price;

function FavoritesPage() {
  const listFn = useServerFn(listMyFavorites);
  const toggleFn = useServerFn(toggleFavorite);
  const bulkRemoveFn = useServerFn(removeFavorites);
  const updatePrefsFn = useServerFn(updateFavoriteNotifications);
  const qc = useQueryClient();


  const { data } = useSuspenseQuery({
    queryKey: ["my-favorites"],
    queryFn: () => listFn(),
  });

  const remove = useMutation({
    mutationFn: async (listing_id: string) => toggleFn({ data: { listing_id } }),
    onSuccess: () => {
      toast.success("Removed from favorites");
      qc.invalidateQueries({ queryKey: ["my-favorites"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const bulkRemove = useMutation({
    mutationFn: async (listing_ids: string[]) => bulkRemoveFn({ data: { listing_ids } }),
    onSuccess: (res) => {
      toast.success(`Removed ${res.removed} favorite${res.removed === 1 ? "" : "s"}`);
      setSelected(new Set());
      setConfirmOpen(false);
      qc.invalidateQueries({ queryKey: ["my-favorites"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const updatePrefs = useMutation({
    mutationFn: async (vars: {
      listing_id: string;
      notify_availability?: boolean;
      notify_price?: boolean;
    }) => updatePrefsFn({ data: vars }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ["my-favorites"] });
      const prev = qc.getQueryData<{ favorites: FavRow[] }>(["my-favorites"]);
      if (prev) {
        qc.setQueryData(["my-favorites"], {
          ...prev,
          favorites: prev.favorites.map((f) =>
            f.listing_id === vars.listing_id
              ? {
                  ...f,
                  notify_availability:
                    vars.notify_availability ?? f.notify_availability,
                  notify_price: vars.notify_price ?? f.notify_price,
                }
              : f,
          ),
        });
      }
      return { prev };
    },
    onError: (e, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(["my-favorites"], ctx.prev);
      toast.error(e.message);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["my-favorites"] }),
  });



  const favs = (data.favorites ?? []) as FavRow[];

  const [query, setQuery] = useState("");
  const [type, setType] = useState<TypeFilter>("all");
  const [tld, setTld] = useState<string>("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);


  const tlds = useMemo(() => {
    const set = new Set<string>();
    for (const f of favs) {
      const l = f.listings;
      if (!l) continue;
      const t = (l.tld ?? l.domain.split(".").slice(1).join(".")).toLowerCase();
      if (t) set.add(t);
    }
    return Array.from(set).sort();
  }, [favs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = favs.filter((f) => {
      const l = f.listings;
      if (!l) return false;
      if (type !== "all" && l.listing_type !== type) return false;
      const domTld = (l.tld ?? l.domain.split(".").slice(1).join(".")).toLowerCase();
      if (tld !== "all" && domTld !== tld) return false;
      if (q && !l.domain.toLowerCase().includes(q)) return false;
      return true;
    });
    const dir = (n: number) => n;
    rows.sort((a, b) => {
      const la = a.listings!;
      const lb = b.listings!;
      switch (sort) {
        case "recent":
          return b.created_at.localeCompare(a.created_at);
        case "oldest":
          return a.created_at.localeCompare(b.created_at);
        case "price_asc":
          return dir((priceOf(la) ?? Infinity) - (priceOf(lb) ?? Infinity));
        case "price_desc":
          return dir((priceOf(lb) ?? -Infinity) - (priceOf(la) ?? -Infinity));
        case "length_asc":
          return sld(la.domain).length - sld(lb.domain).length;
        case "length_desc":
          return sld(lb.domain).length - sld(la.domain).length;
        case "domain_az":
          return la.domain.localeCompare(lb.domain);
      }
    });
    return rows;
  }, [favs, query, type, tld, sort]);

  // Infinite scroll: render in pages of 24, reveal more via IntersectionObserver.
  const PAGE_SIZE = 24;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query, type, tld, sort, favs.length]);
  const visible = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const hasMore = visibleCount < filtered.length;
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!hasMore) return;
    const node = sentinelRef.current;
    if (!node) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((c) => Math.min(c + PAGE_SIZE, filtered.length));
        }
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [hasMore, filtered.length]);


  const resetFilters = () => {
    setQuery("");
    setType("all");
    setTld("all");
    setSort("recent");
  };
  const filtersActive = query || type !== "all" || tld !== "all" || sort !== "recent";

  const filteredIds = filtered.map((f) => f.listing_id);
  const selectedVisibleCount = filteredIds.filter((id) => selected.has(id)).length;
  const allVisibleSelected = filteredIds.length > 0 && selectedVisibleCount === filteredIds.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;
  const toggleAllVisible = (checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) filteredIds.forEach((id) => next.add(id));
      else filteredIds.forEach((id) => next.delete(id));
      return next;
    });
  };
  const toggleOne = (id: string, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const clearSelection = () => setSelected(new Set());

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 py-14 md:px-8">
        <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 sm:flex sm:flex-wrap sm:items-end sm:justify-between">
          <div className="min-w-0">
            <StevieHeading as="h1" title="Watchlist" className="flex items-center gap-2 text-4xl">
              <><Heart className="h-6 w-6 shrink-0 text-brass" /> Watchlist</>
            </StevieHeading>
            <p className="mt-2 text-sm text-muted-foreground">
              {favs.length} saved · showing {filtered.length}
            </p>
          </div>
          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              Reset filters
            </Button>
          )}
        </header>

        {favs.length > 0 && (
          <div className="mt-6 grid gap-3 rounded-lg border border-hairline bg-surface p-4 sm:grid-cols-[1fr_auto_auto_auto]">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search saved domains…"
                className="pl-9"
                aria-label="Search saved domains"
              />
            </div>

            <Select value={type} onValueChange={(v) => setType(v as TypeFilter)}>
              <SelectTrigger className="sm:w-[140px]" aria-label="Filter by type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                <SelectItem value="buy">Buy</SelectItem>
                <SelectItem value="rent">Rent</SelectItem>
                <SelectItem value="auction">Auction</SelectItem>
              </SelectContent>
            </Select>

            <Select value={tld} onValueChange={setTld}>
              <SelectTrigger className="sm:w-[130px]" aria-label="Filter by TLD">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All TLDs</SelectItem>
                {tlds.map((t) => (
                  <SelectItem key={t} value={t}>.{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
              <SelectTrigger className="sm:w-[200px]" aria-label="Sort">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="recent">Recently saved</SelectItem>
                <SelectItem value="oldest">Oldest saved</SelectItem>
                <SelectItem value="price_asc">Price · low to high</SelectItem>
                <SelectItem value="price_desc">Price · high to low</SelectItem>
                <SelectItem value="length_asc">Length · short to long</SelectItem>
                <SelectItem value="length_desc">Length · long to short</SelectItem>
                <SelectItem value="domain_az">Domain · A to Z</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}

        {favs.length === 0 ? (
          <div className="mt-12 rounded-lg border border-hairline bg-surface p-10 text-center">
            <p className="text-muted-foreground">No favorites yet.</p>
            <Button asChild className="mt-4"><Link to="/browse">Browse the floor</Link></Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="mt-8 rounded-lg border border-hairline bg-surface p-10 text-center">
            <p className="text-muted-foreground">No favorites match those filters.</p>
            <Button variant="ghost" className="mt-4" onClick={resetFilters}>Reset filters</Button>
          </div>
        ) : (
          <>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-hairline bg-surface px-4 py-3">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={allVisibleSelected ? true : someVisibleSelected ? "indeterminate" : false}
                  onCheckedChange={(v) => toggleAllVisible(v === true)}
                  aria-label="Select all visible favorites"
                />
                <span className="text-muted-foreground">
                  {selected.size > 0
                    ? `${selected.size} selected`
                    : `Select all (${filtered.length})`}
                </span>
              </label>
              <div className="flex items-center gap-2">
                {selected.size > 0 && (
                  <Button variant="ghost" size="sm" onClick={clearSelection}>
                    Clear
                  </Button>
                )}
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={selected.size === 0 || bulkRemove.isPending}
                  onClick={() => setConfirmOpen(true)}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Remove selected
                </Button>
              </div>
            </div>
            <div className="mt-4 grid gap-3">
            {visible.map((f) => {
              const l = f.listings;
              if (!l) return null;
              const price = priceOf(l);
              return (
                <div
                  key={f.listing_id}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 rounded-lg border border-hairline bg-surface px-5 py-4"
                >
                  <Checkbox
                    checked={selected.has(f.listing_id)}
                    onCheckedChange={(v) => toggleOne(f.listing_id, v === true)}
                    aria-label={`Select ${l.domain}`}
                  />
                  <div className="min-w-0">
                    <Link
                      to="/domains/$slug"
                      params={{ slug: l.slug }}
                      className="break-all font-mono text-lg text-foreground hover:text-brass"
                    >
                      {l.domain}
                    </Link>
                    <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                      {l.listing_type} · saved {new Date(f.created_at).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <span className="font-serif text-lg tabular-nums">
                      {price ? formatPrice(Number(price), l.currency) : "—"}
                      {l.listing_type === "rent" && price ? (
                        <span className="ml-1 text-xs text-muted-foreground">/mo</span>
                      ) : null}
                    </span>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Notification settings for ${l.domain}`}
                          title={
                            f.notify_availability || f.notify_price
                              ? "Alerts on · configure"
                              : "Alerts off · configure"
                          }
                        >
                          {f.notify_availability || f.notify_price ? (
                            <Bell className="h-4 w-4 text-brass" />
                          ) : (
                            <BellOff className="h-4 w-4 text-muted-foreground" />
                          )}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-72" align="end">
                        <div className="space-y-4">
                          <div>
                            <p className="text-sm font-medium">Notify me when</p>
                            <p className="text-xs text-muted-foreground">
                              We'll email you and add an alert to your inbox.
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <Label
                                htmlFor={`avail-${f.listing_id}`}
                                className="text-sm"
                              >
                                Availability changes
                              </Label>
                              <p className="text-xs text-muted-foreground">
                                Listed, sold, rented, or relisted.
                              </p>
                            </div>
                            <Switch
                              id={`avail-${f.listing_id}`}
                              checked={f.notify_availability}
                              onCheckedChange={(v) =>
                                updatePrefs.mutate({
                                  listing_id: f.listing_id,
                                  notify_availability: v,
                                })
                              }
                            />
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <Label
                                htmlFor={`price-${f.listing_id}`}
                                className="text-sm"
                              >
                                Price changes
                              </Label>
                              <p className="text-xs text-muted-foreground">
                                Buy price or monthly rent moves up or down.
                              </p>
                            </div>
                            <Switch
                              id={`price-${f.listing_id}`}
                              checked={f.notify_price}
                              onCheckedChange={(v) =>
                                updatePrefs.mutate({
                                  listing_id: f.listing_id,
                                  notify_price: v,
                                })
                              }
                            />
                          </div>
                        </div>
                      </PopoverContent>
                    </Popover>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => remove.mutate(f.listing_id)}
                      disabled={remove.isPending && remove.variables === f.listing_id}
                      aria-label={`Unfavorite ${l.domain}`}
                    >
                      <HeartOff className="mr-1.5 h-4 w-4" />
                      {remove.isPending && remove.variables === f.listing_id ? "Removing…" : "Unfavorite"}
                    </Button>
                  </div>

                </div>
              );
            })}
            </div>
            {hasMore && (
              <div
                ref={sentinelRef}
                className="mt-4 flex items-center justify-center py-6 text-xs font-mono uppercase tracking-widest text-muted-foreground"
                aria-hidden="true"
              >
                Loading more…
              </div>
            )}
            {!hasMore && filtered.length > PAGE_SIZE && (
              <p className="mt-4 text-center text-xs font-mono uppercase tracking-widest text-muted-foreground">
                End of watchlist · {filtered.length} shown
              </p>
            )}

          </>
        )}

        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {selected.size} favorite{selected.size === 1 ? "" : "s"}?</AlertDialogTitle>
              <AlertDialogDescription>
                This removes the selected domains from your watchlist. You can re-save them anytime.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={bulkRemove.isPending}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={bulkRemove.isPending}
                onClick={(e) => {
                  e.preventDefault();
                  bulkRemove.mutate(Array.from(selected));
                }}
              >
                {bulkRemove.isPending ? "Removing…" : "Remove"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </main>
      <SiteFooter />
    </div>
  );
}
