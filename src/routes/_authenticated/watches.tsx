import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, Plus, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { StevieHeading } from "@/components/site/StevieHeading";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatPrice } from "@/lib/format";
import {
  listMyWatches,
  createWatch,
  updateWatch,
  deleteWatch,
  suggestListings,
} from "@/lib/marketplace.functions";

export const Route = createFileRoute("/_authenticated/watches")({
  head: () => ({ meta: [{ title: "Watchlist · Domainry" }] }),
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: WatchesPage,
});

type WatchRow = {
  id: string;
  listing_id: string;
  notify_available: boolean;
  max_buy_price: number | null;
  max_monthly_price: number | null;
  active: boolean;
  last_alerted_at: string | null;
  created_at: string;
  listings: {
    id: string;
    domain: string;
    slug: string;
    tld: string | null;
    listing_type: "buy" | "rent" | "auction";
    buy_price: number | null;
    monthly_price: number | null;
    currency: string;
    status: string | null;
  } | null;
};

function WatchesPage() {
  const listFn = useServerFn(listMyWatches);
  const updateFn = useServerFn(updateWatch);
  const deleteFn = useServerFn(deleteWatch);
  const qc = useQueryClient();

  const { data } = useSuspenseQuery({
    queryKey: ["my-watches"],
    queryFn: () => listFn(),
  });
  const watches = (data.watches ?? []) as WatchRow[];

  const toggleActive = useMutation({
    mutationFn: (vars: { id: string; active: boolean }) => updateFn({ data: vars }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-watches"] }),
    onError: (e) => toast.error(e.message),
  });

  const removeWatch = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Watch removed");
      qc.invalidateQueries({ queryKey: ["my-watches"] });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-6 py-10">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div>
            <StevieHeading as="h1" title="Watchlist" tintKey="Watchlist alerts" className="text-3xl" />
            <p className="mt-1 text-sm text-muted-foreground">
              Get alerted when a domain becomes available or hits your target price.
            </p>
          </div>
          <NewWatchDialog />
        </div>

        {watches.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-10 text-center">
            <Bell className="mx-auto h-8 w-8 text-muted-foreground" />
            <p className="mt-3 font-serif text-lg">No watches yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Add a watch to be notified when the price drops or the domain frees up.
            </p>
            <div className="mt-4 flex justify-center">
              <NewWatchDialog />
            </div>
          </div>
        ) : (
          <ul className="space-y-3">
            {watches.map((w) => {
              const l = w.listings;
              if (!l) return null;
              return (
                <li
                  key={w.id}
                  className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Link
                        to="/domains/$slug"
                        params={{ slug: l.slug }}
                        className="break-all font-mono text-lg text-foreground hover:text-brass"
                      >
                        {l.domain}
                      </Link>
                      <Badge variant="outline" className="text-[10px] uppercase">
                        {l.listing_type}
                      </Badge>
                      <Badge
                        variant={l.status === "active" ? "default" : "secondary"}
                        className="text-[10px] uppercase"
                      >
                        {l.status ?? "unknown"}
                      </Badge>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {w.notify_available && (
                        <span>Alert when available</span>
                      )}
                      {w.max_buy_price != null && (
                        <span>
                          Buy ≤{" "}
                          <span className="text-foreground">
                            {formatPrice(Number(w.max_buy_price), l.currency)}
                          </span>
                        </span>
                      )}
                      {w.max_monthly_price != null && (
                        <span>
                          Rent ≤{" "}
                          <span className="text-foreground">
                            {formatPrice(Number(w.max_monthly_price), l.currency)}
                          </span>
                          /mo
                        </span>
                      )}
                      {w.last_alerted_at && (
                        <span>
                          Last alert{" "}
                          {new Date(w.last_alerted_at).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="flex items-center gap-2">
                      <Switch
                        id={`active-${w.id}`}
                        checked={w.active}
                        onCheckedChange={(v) =>
                          toggleActive.mutate({ id: w.id, active: v })
                        }
                      />
                      <Label htmlFor={`active-${w.id}`} className="text-xs">
                        {w.active ? "Active" : "Paused"}
                      </Label>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => removeWatch.mutate(w.id)}
                      disabled={removeWatch.isPending}
                      aria-label={`Remove watch on ${l.domain}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

type Suggestion = {
  id: string;
  domain: string;
  slug: string;
  listing_type: "buy" | "rent" | "auction";
  buy_price: number | null;
  monthly_price: number | null;
  currency: string;
};

function NewWatchDialog() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [picked, setPicked] = useState<Suggestion | null>(null);
  const [notifyAvailable, setNotifyAvailable] = useState(true);
  const [maxBuy, setMaxBuy] = useState("");
  const [maxMonthly, setMaxMonthly] = useState("");
  const debounceRef = useRef<number | null>(null);

  const suggestFn = useServerFn(suggestListings);
  const createFn = useServerFn(createWatch);
  const qc = useQueryClient();

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSuggestions([]);
      setPicked(null);
      setNotifyAvailable(true);
      setMaxBuy("");
      setMaxMonthly("");
    }
  }, [open]);

  useEffect(() => {
    if (picked || query.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(async () => {
      try {
        const res = await suggestFn({ data: { q: query.trim(), availability: "all" } });
        setSuggestions((res.suggestions ?? []) as Suggestion[]);
      } catch {
        setSuggestions([]);
      }
    }, 200);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [query, picked, suggestFn]);

  const showRent = picked?.listing_type !== "buy";
  const showBuy = picked?.listing_type !== "rent";

  const create = useMutation({
    mutationFn: async () => {
      if (!picked) throw new Error("Pick a domain first");
      const parsedBuy = maxBuy.trim() ? Number(maxBuy) : null;
      const parsedMonthly = maxMonthly.trim() ? Number(maxMonthly) : null;
      if (parsedBuy != null && (!Number.isFinite(parsedBuy) || parsedBuy <= 0)) {
        throw new Error("Max buy price must be a positive number");
      }
      if (parsedMonthly != null && (!Number.isFinite(parsedMonthly) || parsedMonthly <= 0)) {
        throw new Error("Max monthly price must be a positive number");
      }
      if (!notifyAvailable && parsedBuy == null && parsedMonthly == null) {
        throw new Error("Set at least one alert condition");
      }
      return createFn({
        data: {
          listing_id: picked.id,
          notify_available: notifyAvailable,
          max_buy_price: parsedBuy,
          max_monthly_price: parsedMonthly,
        },
      });
    },
    onSuccess: () => {
      toast.success("Watch added");
      qc.invalidateQueries({ queryKey: ["my-watches"] });
      setOpen(false);
    },
    onError: (e) => toast.error(e.message),
  });

  const suggestedList = useMemo(() => suggestions.slice(0, 8), [suggestions]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="mr-1.5 h-4 w-4" /> New watch
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Watch a domain</DialogTitle>
          <DialogDescription>
            We'll email you when your conditions are met.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label htmlFor="watch-search">Domain</Label>
            {picked ? (
              <div className="mt-1 flex items-center justify-between rounded-md border border-border bg-muted/40 px-3 py-2">
                <div className="min-w-0">
                  <div className="break-all font-mono text-sm">{picked.domain}</div>
                  <div className="text-[11px] uppercase text-muted-foreground">
                    {picked.listing_type}
                    {picked.buy_price != null &&
                      ` · ${formatPrice(Number(picked.buy_price), picked.currency)}`}
                    {picked.monthly_price != null &&
                      ` · ${formatPrice(Number(picked.monthly_price), picked.currency)}/mo`}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setPicked(null)}
                  aria-label="Change domain"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <div className="relative mt-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="watch-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search listings…"
                  className="pl-9"
                  autoComplete="off"
                />
                {suggestedList.length > 0 && (
                  <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-md border border-border bg-popover shadow-md">
                    {suggestedList.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted"
                          onClick={() => {
                            setPicked(s);
                            setQuery("");
                          }}
                        >
                          <span className="break-all font-mono text-sm">{s.domain}</span>
                          <span className="text-[11px] uppercase text-muted-foreground">
                            {s.listing_type}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
            <div className="min-w-0">
              <Label htmlFor="notify-avail" className="text-sm">
                Notify when available
              </Label>
              <p className="text-xs text-muted-foreground">
                Fires when the listing status flips to active.
              </p>
            </div>
            <Switch
              id="notify-avail"
              checked={notifyAvailable}
              onCheckedChange={setNotifyAvailable}
            />
          </div>

          {showBuy && (
            <div>
              <Label htmlFor="max-buy">Alert when buy price is at or below</Label>
              <Input
                id="max-buy"
                type="number"
                inputMode="decimal"
                min="1"
                step="1"
                value={maxBuy}
                onChange={(e) => setMaxBuy(e.target.value)}
                placeholder="e.g. 5000"
                className="mt-1"
              />
            </div>
          )}

          {showRent && (
            <div>
              <Label htmlFor="max-monthly">Alert when monthly rent is at or below</Label>
              <Input
                id="max-monthly"
                type="number"
                inputMode="decimal"
                min="1"
                step="1"
                value={maxMonthly}
                onChange={(e) => setMaxMonthly(e.target.value)}
                placeholder="e.g. 250"
                className="mt-1"
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={() => create.mutate()} disabled={create.isPending || !picked}>
            {create.isPending ? "Adding…" : "Add watch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
