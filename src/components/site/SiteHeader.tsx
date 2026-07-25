import { useEffect, useRef, useState } from "react";
import { suggestListings } from "@/lib/marketplace.functions";

import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { Search, Gavel, User2, LogOut, Menu, Sparkles, Bell } from "lucide-react";
import { getUnreadWatchAlertCount } from "@/lib/marketplace.functions";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/lib/session";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ThemeToggle } from "@/components/site/ThemeToggle";
import { checkIsAdmin } from "@/lib/admin.functions";
import { getFeatureFlags } from "@/lib/feature-flags.functions";
import { DomainSearchAutocomplete } from "@/components/site/DomainSearchAutocomplete";
import { TopBanner } from "@/components/site/TopBanner";



const NAV = [
  { to: "/browse", label: "Browse" },
  { to: "/auctions", label: "Auctions" },
  { to: "/drops", label: "Drops" },
  { to: "/pricing", label: "Sell" },
  { to: "/advertise", label: "Advertise" },
  { to: "/how-it-works", label: "How it works" },
  { to: "/blog", label: "Journal" },
] as const;

export function SiteHeader() {
  const { user } = useSession();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { data: adminAccess } = useQuery({
    queryKey: ["admin-access", user?.id ?? null],
    queryFn: () => checkIsAdmin(),
    enabled: Boolean(user),
    staleTime: 5 * 60 * 1000,
  });
  const canAccessAdmin = Boolean(adminAccess?.canAccessAdmin);
  const { data: alertsData } = useQuery({
    queryKey: ["watch-alerts-unread", user?.id ?? null],
    queryFn: () => getUnreadWatchAlertCount(),
    enabled: Boolean(user),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const unreadAlerts = alertsData?.unread_count ?? 0;
  const { data: flags } = useQuery({
    queryKey: ["feature-flags"],
    queryFn: () => getFeatureFlags(),
    staleTime: 60_000,
  });
  const signupsEnabled = flags?.signups_enabled !== false;


  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    router.invalidate();
    navigate({ to: "/", replace: true });
  }

  return (
    <header
      className={`sticky top-0 z-50 transition-all ${
        scrolled ? "border-b border-hairline bg-background/85 backdrop-blur-xl" : ""
      }`}
    >
      <div className="mx-auto flex h-20 w-full max-w-7xl items-center gap-6 px-4 md:gap-8 md:px-8">
        <Link to="/" className="flex shrink-0 items-center gap-2.5 mr-2 md:mr-6">
          <span className="grid h-9 w-9 place-items-center rounded-sm bg-brass text-brass-foreground">
            <Gavel className="h-4 w-4" />
          </span>
          <span className="font-serif text-2xl tracking-tight text-foreground">Domainry</span>
        </Link>

        <nav className="hidden items-center gap-7 md:flex">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className="whitespace-nowrap text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
              activeProps={{ className: "text-foreground" }}
            >
              {n.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto hidden lg:block lg:w-80 xl:w-[26rem]">
          <DomainSearchAutocomplete
            availability="available"
            onSubmit={(q) => navigate({ to: "/browse", search: (q ? { q } : {}) as never })}
          />
        </div>

        <div className="hidden items-center gap-3 md:flex md:pl-6 md:ml-auto lg:ml-4 md:border-l md:border-hairline">

          <ThemeToggle className="mr-1" />
          {user && (
            <Button asChild variant="ghost" size="icon" className="relative" aria-label={`Watch alerts${unreadAlerts ? ` (${unreadAlerts} unread)` : ""}`}>
              <Link to="/alerts">
                <Bell className="h-4 w-4" />
                {unreadAlerts > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 grid min-w-[16px] h-4 place-items-center rounded-full bg-brass px-1 text-[10px] font-semibold text-brass-foreground">
                    {unreadAlerts > 9 ? "9+" : unreadAlerts}
                  </span>
                )}
              </Link>
            </Button>
          )}
          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="gap-2">
                  <User2 className="h-4 w-4" />
                  <span className="max-w-[140px] truncate">{user.email}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem asChild>
                  <Link to="/dashboard">Dashboard</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/listings">My listings</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/offers">Offers</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/bids">Bids</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/messages">Messages</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/favorites">Favorites</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/alerts">Watch alerts{unreadAlerts > 0 ? ` (${unreadAlerts})` : ""}</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/watches">Watchlist</Link>
                </DropdownMenuItem>

                <DropdownMenuItem asChild>
                  <Link to="/history">History</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/settings">Settings</Link>
                </DropdownMenuItem>
                {canAccessAdmin && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild>
                      <Link to="/admin">Admin</Link>
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />

                <DropdownMenuItem onClick={signOut} className="text-destructive focus:text-destructive">
                  <LogOut className="mr-2 h-4 w-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <>
              <Button variant="ghost" size="sm" asChild>
                <Link to="/auth">Sign in</Link>
              </Button>
              {signupsEnabled && (
                <Button variant="outline" size="sm" asChild>
                  <Link to="/auth" search={{ mode: "signup" } as never}>Sign up</Link>
                </Button>
              )}
              <Button size="sm" asChild className="gap-1.5">
                <Link to="/auth" search={{ mode: signupsEnabled ? "signup" : "signin" } as never}>
                  <Sparkles className="h-3.5 w-3.5" /> List a domain
                </Link>
              </Button>
            </>

          )}
        </div>

        <div className="flex items-center gap-1 md:hidden">
          <ThemeToggle />
          <button
            className="grid h-9 w-9 place-items-center rounded-md border border-hairline"
            onClick={() => setOpen((v) => !v)}
            aria-label="Menu"
          >
            <Menu className="h-4 w-4" />
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-hairline bg-surface md:hidden">
          <div className="flex flex-col gap-1 px-4 py-3">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                onClick={() => setOpen(false)}
                className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-surface-elevated hover:text-foreground"
              >
                {n.label}
              </Link>
            ))}
            <div className="mt-2 flex gap-2 border-t border-hairline pt-3">
              {user ? (
                <>
                  <Button asChild size="sm" className="flex-1" onClick={() => setOpen(false)}>
                    <Link to="/dashboard">Dashboard</Link>
                  </Button>
                  <Button variant="outline" size="sm" onClick={signOut}>
                    <LogOut className="h-4 w-4" />
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" asChild size="sm" className="flex-1" onClick={() => setOpen(false)}>
                    <Link to="/auth">Sign in</Link>
                  </Button>
                  {signupsEnabled && (
                    <Button asChild size="sm" className="flex-1" onClick={() => setOpen(false)}>
                      <Link to="/auth" search={{ mode: "signup" } as never}>Sign up</Link>
                    </Button>
                  )}
                </>

              )}
            </div>
          </div>
        </div>
      )}
      <TopBanner />
    </header>

  );
}

export function GlobalSearch() {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Array<{ id: string; domain: string; slug: string; listing_type: string; buy_price: number | null; monthly_price: number | null; currency: string | null; status: string }>>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const wrapRef = useRef<HTMLFormElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listboxId = "global-search-listbox";

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const term = q.trim();
    if (term.length < 2) { setItems([]); setOpen(false); return; }
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await suggestListings({ data: { q: term, availability: "available", limit: 8 } });
        setItems((res.suggestions ?? []) as typeof items);
        setOpen(true);
        setActive(-1);
      } catch {
        setItems([]);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [q]);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  function choose(s: (typeof items)[number]) {
    setOpen(false);
    setQ(s.domain);
    navigate({ to: "/domains/$slug", params: { slug: s.slug } });
  }

  function submit(term: string) {
    setOpen(false);
    navigate({ to: "/browse", search: { q: term } as never });
  }

  return (
    <form
      ref={wrapRef}
      onSubmit={(e) => { e.preventDefault(); submit(q); }}
      className="group relative flex w-full items-center overflow-visible rounded-full border border-hairline bg-surface/70 backdrop-blur transition-colors focus-within:border-brass"
      role="search"
    >
      <Search className="ml-5 h-5 w-5 text-muted-foreground" aria-hidden="true" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => items.length > 0 && setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, items.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          else if (e.key === "Enter") {
            if (open && active >= 0 && items[active]) { e.preventDefault(); choose(items[active]); }
          } else if (e.key === "Escape") { setOpen(false); }
        }}
        placeholder="Search available domains to buy or rent…"
        aria-label="Search available domains to buy or rent"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-activedescendant={active >= 0 && items[active] ? `${listboxId}-${items[active].id}` : undefined}
        className="w-full bg-transparent px-4 py-4 text-base text-foreground placeholder:text-muted-foreground focus:outline-none md:text-lg"
      />
      <Button type="submit" className="m-1.5 rounded-full px-5">Search</Button>
      {open && (items.length > 0 || loading) && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute left-3 right-3 top-full z-50 mt-2 max-h-96 overflow-auto rounded-2xl border border-hairline bg-popover shadow-xl"
        >
          {loading && items.length === 0 && (
            <div className="px-4 py-3 text-sm text-muted-foreground">Searching…</div>
          )}
          {items.map((s, i) => {
            const isRent = s.listing_type === "rent";
            const price = isRent && s.monthly_price
              ? `${s.currency ?? "USD"} ${s.monthly_price}/mo`
              : s.buy_price ? `${s.currency ?? "USD"} ${s.buy_price}` : "—";
            return (
              <button
                key={s.id}
                id={`${listboxId}-${s.id}`}
                role="option"
                aria-selected={active === i}
                type="button"
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(s)}
                className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm hover:bg-accent ${active === i ? "bg-accent" : ""}`}
              >
                <span className="truncate font-mono">{s.domain}</span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className={`rounded-full border px-2 py-0.5 uppercase tracking-wide ${isRent ? "border-brass/50 text-brass" : "border-hairline"}`}>
                    {isRent ? "Rent" : s.listing_type === "auction" ? "Auction" : "Buy"}
                  </span>
                  <span className="tabular-nums">{price}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </form>
  );
}

