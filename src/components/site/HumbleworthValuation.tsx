// Humbleworth valuation display for marketplace surfaces.
// - <ValuationLine /> — compact one-liner for domain cards.
// - <ValuationRect /> — three-tile rectangle mirroring /drops cards.
// - <ValuationBlock /> — full three-tile panel for Quick View & detail pages.
// All share the same query cache so hovering a card preloads the block.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Gauge, Loader2, RefreshCw, TrendingUp } from "lucide-react";

import { toast } from "sonner";
import {
  getListingValuations,
  requestListingValuations,
  type ListingValuationRow,
} from "@/lib/listing-valuations.functions";
import { formatPrice } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

const STALE_MS = 5 * 60 * 1000;

function bestValue(v: ListingValuationRow | undefined) {
  if (!v) return null;
  return v.marketplace ?? v.brokerage ?? v.auction ?? null;
}

export function useListingValuation(domain: string) {
  const key = domain.toLowerCase();
  const getFn = useServerFn(getListingValuations);
  return useQuery({
    queryKey: ["listing-valuation", key],
    queryFn: async (): Promise<ListingValuationRow | null> => {
      const res = await getFn({ data: { domains: [key] } });
      return res.valuations[0] ?? null;
    },
    staleTime: STALE_MS,
    gcTime: 30 * 60 * 1000,
  });
}

function useRequestValuation(domain: string, currency: string) {
  const key = domain.toLowerCase();
  const requestFn = useServerFn(requestListingValuations);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => requestFn({ data: { domains: [key] } }),
    onSuccess: (res) => {
      const row = res.valuations[0];
      if (row) {
        qc.setQueryData(["listing-valuation", key], row);
        const best = bestValue(row);
        toast.success(
          best != null
            ? `Humbleworth values ${domain} at ~${formatPrice(best, currency)}`
            : `Humbleworth has no estimate for ${domain} yet.`,
        );
      } else if (res.error) {
        toast.warning(res.error);
      } else {
        toast.info("Humbleworth returned no estimate.");
      }
    },
    onError: (e: Error) => toast.error(e.message ?? "Couldn't fetch valuation."),
  });
}

export function ValuationLine({
  domain,
  currency = "USD",
  className = "",
}: {
  domain: string;
  currency?: string;
  className?: string;
}) {
  const { data, isLoading } = useListingValuation(domain);
  const best = bestValue(data ?? undefined);
  if (isLoading) {
    return (
      <p className={`h-3 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground ${className}`}>
        <span className="inline-block h-2 w-16 animate-pulse rounded bg-muted/60 align-middle" />
      </p>
    );
  }
  if (best == null) {
    return <p aria-hidden="true" className={`h-3 ${className}`} />;
  }

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <p
            tabIndex={0}
            className={`inline-flex cursor-help items-center gap-1 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-brass ${className}`}
            onClick={(e) => e.stopPropagation()}
          >
            <TrendingUp className="h-3 w-3 text-brass" aria-hidden="true" />
            Humbleworth ~ {formatPrice(best, currency)}
          </p>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-[220px] text-center">
          Estimated {data?.source === "humbleworth" ? "by Humbleworth" : "via backup model"} — marketplace comparable.
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function ValuationRect({
  domain,
  currency = "USD",
  className = "",
  inkColor,
}: {
  domain: string;
  currency?: string;
  className?: string;
  inkColor?: string;
}) {
  const { data, isLoading } = useListingValuation(domain);
  const tiles: { label: string; value: number | null }[] = [
    { label: "Marketplace", value: data?.marketplace ?? null },
    { label: "Auction", value: data?.auction ?? null },
    { label: "Brokerage", value: data?.brokerage ?? null },
  ];
  const hasAny = tiles.some((t) => t.value != null);
  const status: "pending" | "unavailable" | "ok" | "backup" = isLoading
    ? "pending"
    : hasAny
      ? data?.source === "humbleworth"
        ? "ok"
        : "backup"
      : "unavailable";
  const statusMeta = {
    pending: { label: "Pending", tone: "text-muted-foreground", dot: "bg-muted-foreground/60 animate-pulse" },
    unavailable: { label: "Unavailable", tone: "text-muted-foreground/70", dot: "bg-muted-foreground/40" },
    backup: { label: "Estimate", tone: "text-muted-foreground", dot: "bg-muted-foreground/60" },
    ok: { label: "Fetched", tone: "text-emerald-500/80", dot: "bg-emerald-500/80" },
  }[status];
  const placeholder = status === "pending" ? "…" : status === "unavailable" ? "n/a" : "—";
  return (
    <div className={`relative z-[1] rounded-md border border-hairline/70 bg-background/40 px-3 py-2 ${className}`}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-muted-foreground">
          <Gauge className="mr-1 inline h-2.5 w-2.5" /> Humbleworth
        </span>
        <span className={`inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-widest ${statusMeta.tone}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
          {statusMeta.label}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1 text-center">
        {tiles.map((t) => (
          <div key={t.label} className="flex flex-col">
            <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              {t.label}
            </span>
            <span
              className={`font-serif text-sm ${t.value != null ? "" : "text-muted-foreground/60"}`}
              style={{ color: t.value != null ? inkColor : undefined }}
            >
              {t.value != null ? formatPrice(t.value, currency) : placeholder}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}


export function ValuationBlock({
  domain,
  currency = "USD",
}: {
  domain: string;
  currency?: string;
}) {
  const key = domain.toLowerCase();
  const { data, isLoading, refetch, isFetching } = useListingValuation(key);
  const req = useRequestValuation(key, currency);

  const tiles: { label: string; value: number | null }[] = [
    { label: "Marketplace", value: data?.marketplace ?? null },
    { label: "Auction", value: data?.auction ?? null },
    { label: "Brokerage", value: data?.brokerage ?? null },
  ];
  const hasAny = tiles.some((t) => t.value != null);

  return (
    <section
      aria-label="Humbleworth valuation"
      className="rounded-lg border border-hairline bg-surface p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
          <TrendingUp className="h-3 w-3 text-brass" aria-hidden="true" /> Humbleworth valuation
        </h3>
        <div className="flex items-center gap-1">
          {hasAny && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[10px]"
              onClick={(e) => {
                e.stopPropagation();
                void refetch();
              }}
              disabled={isFetching}
              aria-label="Refresh valuation"
            >
              <RefreshCw className={"h-3 w-3 " + (isFetching ? "animate-spin" : "")} aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={hasAny ? "outline" : "default"}
            className="h-6 px-2 text-[10px]"
            onClick={(e) => {
              e.stopPropagation();
              req.mutate();
            }}
            disabled={req.isPending}
            aria-busy={req.isPending}
          >
            {req.isPending ? (
              <><Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" /> Fetching…</>
            ) : hasAny ? "Re-value" : "Get valuation"}
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded border border-hairline bg-background p-2">
              <div className="h-2 w-14 animate-pulse rounded bg-muted/60" />
              <div className="mt-2 h-4 w-16 animate-pulse rounded bg-muted/60" />
            </div>
          ))}
        </div>
      ) : hasAny ? (
        <>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {tiles.map((t) => (
              <div key={t.label} className="rounded border border-hairline bg-background p-2">
                <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
                  {t.label}
                </p>
                <p className="mt-1 font-serif text-base text-foreground tabular-nums">
                  {t.value != null ? formatPrice(t.value, currency) : "—"}
                </p>
              </div>
            ))}
          </div>
          {data?.recorded_at && (
            <p className="mt-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {data.source === "humbleworth" ? "Humbleworth" : "Backup estimate"} · {new Date(data.recorded_at).toLocaleDateString()}
            </p>
          )}
        </>
      ) : (
        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          No valuation on file yet. Fetch one to see marketplace, auction, and brokerage estimates.
        </p>
      )}
    </section>
  );
}
