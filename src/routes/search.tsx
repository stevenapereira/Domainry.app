import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Search, ExternalLink, Loader2, Check, X, HelpCircle } from "lucide-react";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { searchDomains, type SearchCandidate, type MarketplaceMatch } from "@/lib/domain-search.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { StevieHeading } from "@/components/site/StevieHeading";

const searchSchema = z.object({
  q: fallback(z.string(), "").default(""),
});

export const Route = createFileRoute("/search")({
  validateSearch: zodValidator(searchSchema),
  head: () => ({
    meta: [
      { title: "Domain search & availability — Domainry" },
      {
        name: "description",
        content:
          "Search domains across .com, .io, .app and more. Check live availability, browse listed domains for sale or monthly rent, and register instantly.",
      },
      { property: "og:title", content: "Domain search & availability — Domainry" },
      {
        property: "og:description",
        content:
          "Instant availability across popular TLDs plus curated domains for sale and monthly rent.",
      },
    ],
  }),
  component: SearchPage,
});

type SearchResult = Awaited<ReturnType<typeof searchDomains>>;

function SearchPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [q, setQ] = useState(search.q);
  const autoRan = useRef<string | null>(null);

  const mutation = useMutation<SearchResult, Error, string>({
    mutationFn: (query: string) => searchDomains({ data: { q: query } }),
  });

  const runSearch = (query: string) => {
    const cleaned = query.trim();
    if (!cleaned) return;
    void navigate({ search: { q: cleaned }, replace: true });
    mutation.mutate(cleaned);
  };

  // Auto-run once when the page loads with ?q= in the URL.
  useEffect(() => {
    if (search.q && autoRan.current !== search.q) {
      autoRan.current = search.q;
      setQ(search.q);
      mutation.mutate(search.q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.q]);


  return (
    <div className="container max-w-5xl py-10 sm:py-14">
      <header className="mb-8 text-center">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Find your domain</p>
        <StevieHeading as="h1" title="Domain search & availability" className="mt-3 text-3xl sm:text-4xl" />
        <p className="mt-3 text-sm text-muted-foreground sm:text-base">
          Type a keyword or full domain. We'll check live availability across popular TLDs and show
          any matching listings for sale or monthly rent.
        </p>
      </header>

      <form
        className="mx-auto flex max-w-2xl flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          runSearch(q);
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g. mybrand or mybrand.com"
            aria-label="Domain or keyword"
            className="h-11 pl-9"
            maxLength={64}
            autoFocus
          />
        </div>


        <Button type="submit" size="lg" disabled={mutation.isPending || !q.trim()} className="h-11">
          {mutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
          Search
        </Button>
      </form>

      {mutation.error && (
        <p className="mx-auto mt-4 max-w-2xl rounded-md border border-destructive/30 bg-destructive/10 p-3 text-center text-sm text-destructive">
          {mutation.error.message}
        </p>
      )}

      {mutation.data && (
        <div className="mt-10 space-y-10">
          {mutation.data.listings.length > 0 && (
            <ListingMatchesSection listings={mutation.data.listings} />
          )}
          <CandidatesSection candidates={mutation.data.candidates} />
        </div>
      )}

      {!mutation.data && !mutation.isPending && (
        <div className="mx-auto mt-10 max-w-2xl rounded-lg border bg-card/40 p-6 text-center text-sm text-muted-foreground">
          Search a name to see live availability plus matching listings.
        </div>
      )}
    </div>
  );
}

function ListingMatchesSection({ listings }: { listings: MarketplaceMatch[] }) {
  return (
    <section>
      <h2 className="mb-3 font-serif text-xl">On our marketplace</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {listings.map((l) => (
          <li key={l.id} className="rounded-lg border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link
                  to="/domains/$slug"
                  params={{ slug: l.slug }}
                  className="block truncate font-mono text-base font-medium hover:underline"
                >
                  {l.domain}
                </Link>
                <div className="mt-1 flex flex-wrap gap-1">
                  {(l.listing_type === "buy" || l.listing_type === "sale") && l.buy_price != null && (
                    <Badge variant="secondary" className="text-[10px]">
                      Buy · {formatMoney(l.buy_price, l.currency)}
                    </Badge>
                  )}
                  {l.listing_type === "rent" && l.monthly_price != null && (
                    <Badge variant="secondary" className="text-[10px]">
                      Rent · {formatMoney(l.monthly_price, l.currency)} / mo
                    </Badge>
                  )}
                  {l.listing_type === "auction" && (
                    <Badge variant="secondary" className="text-[10px]">Auction</Badge>
                  )}
                </div>
              </div>
              <Link
                to="/domains/$slug"
                params={{ slug: l.slug }}
                className="shrink-0 text-xs font-medium text-brass hover:underline"
              >
                View →
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CandidatesSection({ candidates }: { candidates: SearchCandidate[] }) {
  if (candidates.length === 0) {
    return (
      <p className="text-center text-sm text-muted-foreground">
        No candidate domains generated. Try a shorter keyword.
      </p>
    );
  }
  return (
    <section>
      <h2 className="mb-3 font-serif text-xl">Availability</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {candidates.map((c) => (
          <li
            key={c.domain}
            className="flex items-center justify-between gap-3 rounded-lg border bg-card p-4"
          >
            <div className="min-w-0">
              <p className="truncate font-mono text-base">{c.domain}</p>
              <div className="mt-1"><StatusPill status={c.status} /></div>
            </div>
            {c.status === "available" ? (
              <a
                href={c.registerUrl}
                target="_blank"
                rel="noopener noreferrer nofollow sponsored"
                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-brass px-3 py-2 text-xs font-medium text-brass-foreground hover:opacity-90"
              >
                Register <ExternalLink className="h-3 w-3" />
              </a>
            ) : c.status === "taken" ? (
              <span className="shrink-0 text-xs text-muted-foreground">Taken</span>
            ) : (
              <span
                className="shrink-0 text-xs text-muted-foreground"
                title={c.error ?? c.rdapStatus}
              >
                Check manually
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-4 text-center text-[11px] text-muted-foreground">
        Availability via RDAP. Registration links go to our affiliate partner.
      </p>
    </section>
  );
}

function StatusPill({ status }: { status: SearchCandidate["status"] }) {
  if (status === "available") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-500">
        <Check className="h-3 w-3" /> Available
      </span>
    );
  }
  if (status === "taken") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
        <X className="h-3 w-3" /> Taken
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-500">
      <HelpCircle className="h-3 w-3" /> Unknown
    </span>
  );
}

function formatMoney(amount: number, currency: string | null | undefined) {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "USD",
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `$${amount}`;
  }
}
