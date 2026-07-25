import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useState, useMemo } from "react";
import { Copy, ShieldCheck, Tag } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { getMyListing, verifyDomainOwnership, publishListing, updateListingPricing } from "@/lib/marketplace.functions";
import { formatPrice } from "@/lib/format";
import { StevieHeading } from "@/components/site/StevieHeading";

export const Route = createFileRoute("/_authenticated/listings/$id/edit")({
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: EditListing,
});

function EditListing() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const getFn = useServerFn(getMyListing);
  const verifyFn = useServerFn(verifyDomainOwnership);
  const publishFn = useServerFn(publishListing);

  const { data } = useSuspenseQuery({
    queryKey: ["my-listing", id],
    queryFn: () => getFn({ data: { id } }),
  });

  const updateFn = useServerFn(updateListingPricing);
  const [buyPrice, setBuyPrice] = useState<string>(data.listing?.buy_price != null ? String(data.listing.buy_price) : "");
  const [monthlyPrice, setMonthlyPrice] = useState<string>(data.listing?.monthly_price != null ? String(data.listing.monthly_price) : "");
  const [minMonths, setMinMonths] = useState<string>(String(data.listing?.min_rental_months ?? 3));

  const savePricing = useMutation({
    mutationFn: async () => {
      const buy = buyPrice.trim() === "" ? null : Number(buyPrice);
      const monthly = monthlyPrice.trim() === "" ? null : Number(monthlyPrice);
      const months = minMonths.trim() === "" ? 3 : Number(minMonths);
      if (buy !== null && !Number.isFinite(buy)) throw new Error("Invalid buy price");
      if (monthly !== null && !Number.isFinite(monthly)) throw new Error("Invalid monthly price");
      if (monthly !== null && months < 3) throw new Error("Rentals require a minimum of 3 months.");
      return updateFn({ data: { id, buy_price: buy, monthly_price: monthly, min_rental_months: months } });
    },
    onSuccess: () => {
      toast.success("Pricing updated");
      queryClient.invalidateQueries({ queryKey: ["my-listing", id] });
      queryClient.invalidateQueries({ queryKey: ["my-listings"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const suggestions = useMemo(() => {
    const buy = Number(buyPrice);
    if (!Number.isFinite(buy) || buy <= 0) return null;
    return { m3: Math.ceil(buy / 3), m6: Math.ceil(buy / 6), m12: Math.ceil(buy / 12) };
  }, [buyPrice]);


  const verify = useMutation({
    mutationFn: async () => verifyFn({ data: { id } }),
    onSuccess: (res) => {
      if (res.verified) toast.success("DNS verified");
      else toast.error("TXT record not found yet. DNS propagation can take a few minutes.");
      queryClient.invalidateQueries({ queryKey: ["my-listing", id] });
    },
    onError: (e) => toast.error(e.message),
  });

  const publish = useMutation({
    mutationFn: async () => publishFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Listing published!");
      queryClient.invalidateQueries();
      navigate({ to: "/domains/$slug", params: { slug: data.listing!.slug } });
    },
    onError: (e) => toast.error(e.message),
  });

  if (!data.listing) {
    return (
      <div>
        <SiteHeader />
        <div className="mx-auto max-w-3xl px-4 py-24 text-center">
          <StevieHeading as="h1" title="Listing not found" className="text-3xl" />
          <Button className="mt-4" asChild><Link to="/listings">Back to listings</Link></Button>
        </div>
        <SiteFooter />
      </div>
    );
  }

  const l = data.listing;

  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-3xl px-4 py-14 md:px-8">
        <Link to="/listings" className="font-mono text-xs uppercase tracking-widest text-muted-foreground hover:text-brass">← All listings</Link>
        <StevieHeading as="h1" title={l.domain} className="mt-4 text-5xl" />
        <div className="mt-2 flex gap-2">
          <Badge>{l.status}</Badge>
          <Badge variant="secondary">{l.listing_type}</Badge>
        </div>

        <section className="mt-10 rounded-lg border border-hairline bg-surface p-8">
          <StevieHeading as="h2" title="Step 1 · Verify DNS ownership" className="flex items-center gap-2 text-2xl">
            <><ShieldCheck className="h-5 w-5 text-brass" /> Step 1 · Verify DNS ownership</>
          </StevieHeading>
          <p className="mt-2 text-sm text-muted-foreground">
            Add a TXT record to <span className="font-mono text-foreground">{l.domain}</span> to prove you control it. The record value is:
          </p>
          <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-hairline bg-background px-4 py-3 font-mono text-sm">
            <span className="truncate">{l.verification_token}</span>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => {
                navigator.clipboard.writeText(l.verification_token ?? "");
                toast.success("Copied");
              }}
            ><Copy className="h-4 w-4" /></Button>
          </div>
          <ol className="mt-4 space-y-2 text-sm text-muted-foreground">
            <li>1. Log in to your registrar (Namecheap, GoDaddy, Cloudflare, etc.).</li>
            <li>2. Add a <span className="font-mono text-foreground">TXT</span> record on the root domain with the value above.</li>
            <li>3. Wait a minute or two for DNS to propagate, then verify.</li>
          </ol>
          <div className="mt-6 flex items-center gap-3">
            <Button onClick={() => verify.mutate()} disabled={verify.isPending}>
              {verify.isPending ? "Checking…" : "Verify now"}
            </Button>
            {l.verification === "verified" && (
              <span className="flex items-center gap-1 text-sm text-brass"><ShieldCheck className="h-4 w-4" /> Verified</span>
            )}
            {l.verification === "failed" && (
              <span className="text-sm text-destructive">Not found — check the record and try again.</span>
            )}
          </div>
        </section>

        <section className="mt-6 rounded-lg border border-hairline bg-surface p-8">
          <StevieHeading as="h2" title="Pricing" tintKey="Pricing settings" className="flex items-center gap-2 text-2xl">
            <><Tag className="h-5 w-5 text-brass" /> Pricing</>
          </StevieHeading>
          <p className="mt-2 text-sm text-muted-foreground">
            Update your buy price and optional monthly rental terms. Rentals require a minimum of 3 months.
          </p>
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <div>
              <Label htmlFor="buy_price">Buy price ({l.currency})</Label>
              <Input
                id="buy_price"
                inputMode="decimal"
                value={buyPrice}
                onChange={(e) => setBuyPrice(e.target.value.replace(/[^0-9.]/g, ""))}
                placeholder="e.g. 4500"
                className="mt-1.5"
              />
            </div>
            <div>
              <Label htmlFor="monthly_price">Monthly rent ({l.currency}) — optional</Label>
              <Input
                id="monthly_price"
                inputMode="decimal"
                value={monthlyPrice}
                onChange={(e) => setMonthlyPrice(e.target.value.replace(/[^0-9.]/g, ""))}
                placeholder="Leave blank for no rental"
                className="mt-1.5"
              />
            </div>
            <div>
              <Label htmlFor="min_months">Minimum rental (months)</Label>
              <Input
                id="min_months"
                inputMode="numeric"
                value={minMonths}
                onChange={(e) => setMinMonths(e.target.value.replace(/[^0-9]/g, ""))}
                min={3}
                placeholder="3"
                className="mt-1.5"
              />
              <p className="mt-1 text-[11px] text-muted-foreground">Minimum 3 months.</p>
            </div>
          </div>

          {suggestions && (
            <div className="mt-5 rounded-md border border-hairline bg-background p-4">
              <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
                Rent-to-own suggestions (buy price ÷ term)
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {([["3 months", suggestions.m3, 3], ["6 months", suggestions.m6, 6], ["12 months", suggestions.m12, 12]] as const).map(
                  ([label, val, months]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => { setMonthlyPrice(String(val)); setMinMonths(String(months)); }}
                      className="rounded border border-hairline px-3 py-2 text-left text-sm hover:border-brass hover:text-brass"
                    >
                      <div className="font-mono text-[11px] uppercase text-muted-foreground">{label}</div>
                      <div className="mt-0.5 font-serif text-lg tabular-nums">{formatPrice(val, l.currency)}/mo</div>
                    </button>
                  ),
                )}
              </div>
            </div>
          )}

          <div className="mt-6 flex items-center gap-3">
            <Button onClick={() => savePricing.mutate()} disabled={savePricing.isPending}>
              {savePricing.isPending ? "Saving…" : "Save pricing"}
            </Button>
            <span className="text-xs text-muted-foreground">
              Current: {formatPrice(l.buy_price, l.currency) || "—"}
              {l.monthly_price ? ` · ${formatPrice(l.monthly_price, l.currency)}/mo (min ${l.min_rental_months ?? 3} mo)` : ""}
            </span>
          </div>
        </section>



        <section className="mt-6 rounded-lg border border-hairline bg-surface p-8">
          <StevieHeading as="h2" title="Step 2 · Publish" className="text-2xl" />
          <p className="mt-2 text-sm text-muted-foreground">
            Once verified, publish to make the listing visible on the vault floor.
          </p>
          <Button
            className="mt-5"
            disabled={l.verification !== "verified" || l.status === "active" || publish.isPending}
            onClick={() => publish.mutate()}
          >
            {l.status === "active" ? "Already published" : publish.isPending ? "Publishing…" : "Publish listing"}
          </Button>
          {l.status === "active" && (
            <div className="mt-3">
              <Link to="/domains/$slug" params={{ slug: l.slug }} className="text-sm text-brass hover:underline">
                View on floor →
              </Link>
            </div>
          )}
        </section>
      </div>
      <SiteFooter />
    </div>
  );
}
