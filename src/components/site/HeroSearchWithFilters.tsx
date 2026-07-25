import { useState } from "react";
import { getRouteApi, useNavigate } from "@tanstack/react-router";

// Hero lives at `/`, so we read the persisted `type` search param from that
// route to seed the toggle on load and sync selection changes back into the
// URL. Keeps the choice sticky across reloads and round-trips from /browse.
const homeRouteApi = getRouteApi("/");
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MarketTypeToggle, type MarketTypeKey } from "@/components/site/MarketTypeToggle";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const TLDS = ["com", "io", "ai", "app", "xyz", "co", "net"] as const;

/**
 * Prominent search bar with TLD, price range, availability, and market-type
 * (Buy & Rent vs Auction) filters that submits to the /browse route. Mirrors
 * the /browse filter set so the hero search feels like the same tool users
 * land on.
 */
export function HeroSearchWithFilters() {
  const navigate = useNavigate();
  const urlType = homeRouteApi.useSearch({ select: (s) => s.type });
  const [q, setQ] = useState("");
  const [type, setTypeState] = useState<MarketTypeKey>(urlType ?? "all");
  const [tld, setTld] = useState<string>("all");
  const [availability, setAvailability] = useState<"available" | "all">("available");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");

  // Mirror selection into the `/` URL so a refresh (or a back-nav from
  // /browse) restores it. Replace the history entry so the pill doesn't
  // pollute the back stack.
  function setType(next: MarketTypeKey) {
    setTypeState(next);
    navigate({
      to: "/",
      search: { type: next === "all" ? undefined : next },
      replace: true,
      resetScroll: false,
    });
  }

  function toNum(v: string, positiveOnly = false) {
    const n = Number(v);
    if (!v.trim() || !Number.isFinite(n)) return undefined;
    if (positiveOnly && n <= 0) return undefined;
    if (n < 0) return undefined;
    return n;
  }

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    try {
      sessionStorage.setItem("browse:scrollToResults", "1");
    } catch {
      // ignore storage failures (private mode, etc.)
    }
    navigate({
      to: "/browse",
      search: {
        q: q.trim() || undefined,
        // "all" is the /browse default — omit it so the URL stays clean and
        // shareable, matching how the browse page itself serializes filters.
        type: type === "all" ? undefined : type,
        tld: tld === "all" ? undefined : tld,
        availability: availability === "available" ? undefined : "all",
        minPrice: toNum(minPrice),
        maxPrice: toNum(maxPrice, true),
      } as never,
    });
  }


  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border border-hairline bg-surface/60 p-4 shadow-sm backdrop-blur"
      role="search"
      aria-label="Find a domain"
    >
      {/* Market-type pill toggle — bronze indicator slides between options
          for visual parity with /browse. */}
      <MarketTypeToggle value={type} onChange={setType} />



      <div className="mt-3 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search domains"
            placeholder="Search domains, keywords, or extensions…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-12 pl-9 text-base"
          />


        </div>
        <Button type="submit" size="lg" className="h-12 sm:w-40">
          Search
        </Button>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="flex flex-col gap-1">
          <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">TLD</Label>
          <Select value={tld} onValueChange={setTld}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All TLDs</SelectItem>
              {TLDS.map((t) => (
                <SelectItem key={t} value={t}>.{t}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="hero-min-price" className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Min price
          </Label>
          <Input
            id="hero-min-price"
            type="number"
            inputMode="numeric"
            min={0}
            placeholder="0"
            value={minPrice}
            onChange={(e) => setMinPrice(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="hero-max-price" className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Max price
          </Label>
          <Input
            id="hero-max-price"
            type="number"
            inputMode="numeric"
            min={0}
            placeholder="Any"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">Availability</Label>
          <Select value={availability} onValueChange={(v) => setAvailability(v as "available" | "all")}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="available">Available only</SelectItem>
              <SelectItem value="all">Include rented / pending</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </form>
  );
}
