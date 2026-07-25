import { useState, useCallback, useEffect, useMemo } from "react";
import { EmbeddedCheckoutProvider, EmbeddedCheckout } from "@stripe/react-stripe-js";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Loader2, Rocket, AlertCircle, LogIn, Calendar, Clock } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { getStripe, getStripeEnvironment } from "@/lib/stripe";
import { listActiveAddons } from "@/lib/pricing.functions";
import { startPromotionCheckout } from "@/lib/promotions.functions";
import { formatPrice } from "@/lib/format";
import { useSession } from "@/lib/session";

export function BoostListingDialog({
  open,
  onOpenChange,
  listingId,
  listingDomain,
  activePromotions,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  listingId: string;
  listingDomain: string;
  /**
   * Currently active promotions on this listing, used to preview whether
   * the selected add-on will extend an existing boost or create a new one.
   */
  activePromotions?: Array<{ addon_slug: string; ends_at: string }>;
}) {
  const listAddons = useServerFn(listActiveAddons);
  const startCheckout = useServerFn(startPromotionCheckout);
  const { user, loading: sessionLoading } = useSession();
  const isAuthed = !!user;
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSelectedSlug(null);
      setConfirmed(false);
      setError(null);
    }
  }, [open]);

  const { data: addons, isLoading } = useQuery({
    queryKey: ["promotion-addons-public"],
    queryFn: () => listAddons(),
    enabled: open && isAuthed,
  });

  const selectedAddon = useMemo(
    () => (addons ?? []).find((a) => a.slug === selectedSlug) ?? null,
    [addons, selectedSlug],
  );

  const existing = useMemo(
    () => (activePromotions ?? []).find((p) => p.addon_slug === selectedSlug) ?? null,
    [activePromotions, selectedSlug],
  );

  const preview = useMemo(() => {
    if (!selectedAddon) return null;
    const durationMs = selectedAddon.duration_days * 24 * 60 * 60 * 1000;
    const isExtension = !!existing;
    const startFrom = isExtension && existing
      ? new Date(existing.ends_at).getTime()
      : Date.now();
    const newEnd = new Date(startFrom + durationMs);
    return { isExtension, newEnd, durationMs };
  }, [selectedAddon, existing]);

  const fetchClientSecret = useCallback(async () => {
    setError(null);
    const returnUrl = `${window.location.origin}/checkout/return?session_id={CHECKOUT_SESSION_ID}&type=bump`;
    const res = await startCheckout({
      data: {
        addon_slug: selectedSlug!,
        listing_id: listingId,
        environment: getStripeEnvironment(),
        returnUrl,
      },
    });
    if ("error" in res) {
      setError(res.error);
      throw new Error(res.error);
    }
    return res.clientSecret;
  }, [selectedSlug, listingId, startCheckout]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-serif text-2xl">
            <Rocket className="h-5 w-5 text-brass" /> Boost {listingDomain}
          </DialogTitle>
          <DialogDescription>
            Pin your listing to the top of Browse or the home page for a set period.
          </DialogDescription>
        </DialogHeader>

        {!isAuthed && !sessionLoading ? (
          <div className="grid gap-4 py-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-brass/40 bg-brass/10 text-brass">
              <LogIn className="h-5 w-5" />
            </div>
            <div>
              <p className="font-serif text-lg">Sign in to boost this listing</p>
              <p className="mt-1 text-sm text-muted-foreground">
                You need an account to purchase or extend a promotion.
              </p>
            </div>
            <div className="flex justify-center gap-2">
              <Button asChild variant="outline">
                <Link to="/auth" search={{ redirect: typeof window !== "undefined" ? window.location.pathname + window.location.search : "/" }}>
                  Sign in
                </Link>
              </Button>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            </div>
          </div>
        ) : !selectedSlug ? (
          <div className="grid gap-3">
            {isLoading ? (
              <div className="flex items-center justify-center py-10 text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading add-ons…
              </div>
            ) : (addons ?? []).length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No boost add-ons are available right now.
              </p>
            ) : (
              (addons ?? []).map((a) => {
                const alreadyActive = (activePromotions ?? []).some(
                  (p) => p.addon_slug === a.slug,
                );
                return (
                  <button
                    key={a.slug}
                    type="button"
                    onClick={() => setSelectedSlug(a.slug)}
                    className="flex items-center justify-between rounded-lg border border-hairline bg-surface p-4 text-left transition hover:border-brass"
                  >
                    <div>
                      <p className="font-serif text-lg">
                        {a.name}
                        {alreadyActive && (
                          <span className="ml-2 rounded-full border border-brass/40 bg-brass/10 px-2 py-0.5 align-middle text-[10px] uppercase tracking-widest text-brass">
                            Active · will extend
                          </span>
                        )}
                      </p>
                      {a.description ? (
                        <p className="mt-1 text-xs text-muted-foreground">{a.description}</p>
                      ) : null}
                      <p className="mt-1 text-xs text-muted-foreground">
                        {a.duration_days} day{a.duration_days === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div className="font-serif text-xl text-brass">
                      {formatPrice(a.price_cents / 100, "USD")}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        ) : !confirmed ? (
          <div className="grid gap-4">
            {selectedAddon && preview && (
              <div className="rounded-lg border border-brass/40 bg-brass/5 p-5">
                <p className="font-mono text-xs uppercase tracking-widest text-brass">
                  {preview.isExtension ? "Extension summary" : "Boost summary"}
                </p>
                <p className="mt-2 font-serif text-2xl">{selectedAddon.name}</p>
                {selectedAddon.description && (
                  <p className="mt-1 text-sm text-muted-foreground">{selectedAddon.description}</p>
                )}

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-md border border-hairline bg-surface p-3">
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                      Total price
                    </p>
                    <p className="mt-1 font-serif text-2xl text-brass">
                      {formatPrice(selectedAddon.price_cents / 100, "USD")}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      One-time charge · taxes calculated at checkout
                    </p>
                  </div>
                  <div className="rounded-md border border-hairline bg-surface p-3">
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                      Duration
                    </p>
                    <p className="mt-1 flex items-center gap-1.5 font-serif text-2xl">
                      <Clock className="h-5 w-5 text-brass" />
                      {selectedAddon.duration_days} day
                      {selectedAddon.duration_days === 1 ? "" : "s"}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {preview.isExtension
                        ? "Added on top of your current end date"
                        : "Starts immediately on payment"}
                    </p>
                  </div>
                </div>

                {preview.isExtension && existing && (
                  <div className="mt-3 flex items-start gap-2 rounded-md border border-hairline bg-surface p-3 text-sm">
                    <Calendar className="mt-0.5 h-4 w-4 text-brass" />
                    <div>
                      <p className="text-muted-foreground">Currently ends</p>
                      <p className="text-foreground">
                        {new Date(existing.ends_at).toLocaleString()}
                      </p>
                    </div>
                  </div>
                )}
                <div className="mt-3 flex items-start gap-2 rounded-md border border-brass/40 bg-brass/10 p-3 text-sm">
                  <Calendar className="mt-0.5 h-4 w-4 text-brass" />
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-widest text-brass">
                      {preview.isExtension ? "New end date" : "Ends"}
                    </p>
                    <p className="mt-0.5 font-serif text-lg">
                      {preview.newEnd.toLocaleString()}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-between gap-2">
              <Button variant="ghost" onClick={() => setSelectedSlug(null)}>
                Back
              </Button>
              <Button
                className="cta-tap bg-brass text-brass-foreground hover:bg-brass/90"
                onClick={() => setConfirmed(true)}
              >
                Continue to payment
              </Button>
            </div>
          </div>
        ) : (
          <div>
            {error ? (
              <div className="mb-3 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle className="mt-0.5 h-4 w-4" />
                <div>
                  <p className="font-medium">Couldn't start checkout</p>
                  <p>{error}</p>
                </div>
              </div>
            ) : null}
            <div id="boost-checkout" className="min-h-[400px]">
              <EmbeddedCheckoutProvider stripe={getStripe()} options={{ fetchClientSecret }}>
                <EmbeddedCheckout />
              </EmbeddedCheckoutProvider>
            </div>
            <div className="mt-3 flex justify-between">
              <Button variant="ghost" size="sm" onClick={() => { setConfirmed(false); }}>
                Back to summary
              </Button>
              <Button variant="ghost" size="sm" onClick={() => { setSelectedSlug(null); setConfirmed(false); }}>
                Choose another add-on
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
