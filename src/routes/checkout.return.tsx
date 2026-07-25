import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, queryOptions } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { AlertCircle, CheckCircle2, Clock, XCircle, Loader2 } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getCheckoutSessionStatus } from "@/lib/payments.functions";
import { activatePromotionFromSession } from "@/lib/promotions.functions";
import { activateSeoReportFromSession } from "@/lib/seo-reports.functions";
import { getStripeEnvironment } from "@/lib/stripe";


export const Route = createFileRoute("/checkout/return")({
  head: () => ({ meta: [{ title: "Checkout status · Domainry" }] }),
  validateSearch: (search: Record<string, unknown>): { session_id?: string; type?: string } => ({
    session_id: typeof search.session_id === "string" ? search.session_id : undefined,
    type: typeof search.type === "string" ? search.type : undefined,
  }),
  component: CheckoutReturn,
});

function CheckoutReturn() {
  const { session_id, type } = Route.useSearch();
  const isBump = type === "bump";
  const isSeoReport = type === "seo_report";
  const fetchStatus = useServerFn(getCheckoutSessionStatus);
  const activateBump = useServerFn(activatePromotionFromSession);
  const activateSeo = useServerFn(activateSeoReportFromSession);

  const options = queryOptions({
    queryKey: ["checkout-status", session_id, type ?? null],
    enabled: Boolean(session_id),
    queryFn: async () => {
      if (isBump) {
        const res = await activateBump({ data: { session_id: session_id!, environment: getStripeEnvironment() } });
        if (!res.ok) return { error: res.error ?? "Failed to activate boost" } as const;
        return {
          state: "complete" as const,
          payment_status: "paid" as const,
          mode: "payment" as const,
          amount_total: null,
          currency: "usd",
          domain: res.domain ?? null,
          slug: null,
          customer_email: null,
          listing_id: null,
          bump: { extended: res.extended ?? false, ends_at: res.ends_at ?? null, addon_name: res.addon_name ?? null, addon_slug: res.addon_slug ?? null, already: res.already ?? false },
        };
      }

      if (isSeoReport) {
        const res = await activateSeo({ data: { session_id: session_id!, environment: getStripeEnvironment() } });
        if (!res.ok) return { error: res.error ?? "Failed to unlock SEO report" } as const;
        return {
          state: "complete" as const,
          payment_status: "paid" as const,
          mode: "payment" as const,
          amount_total: null,
          currency: "usd",
          domain: res.domain ?? null,
          slug: null,
          customer_email: null,
          listing_id: null,
        };
      }
      return fetchStatus({ data: { session_id: session_id!, environment: getStripeEnvironment() } });
    },

    retry: 1,
    refetchOnWindowFocus: false,
  });

  const { data, isLoading, isError, refetch, isFetching } = useQuery(options);

  const resolved = resolveState({ session_id, isLoading, isError, data });


  const toasted = useRef<string | null>(null);
  useEffect(() => {
    if (!resolved || resolved === "loading" || toasted.current === resolved) return;
    toasted.current = resolved;
    const bump = data && "bump" in data ? (data as { bump?: { extended: boolean; ends_at: string | null; addon_name: string | null; addon_slug: string | null; already: boolean } }).bump : undefined;
    switch (resolved) {
      case "success":
        if (isBump && bump) {
          const target = (data as { domain?: string | null }).domain ?? "your listing";
          const endsLabel = bump.ends_at ? new Date(bump.ends_at).toLocaleString() : null;
          const promoType = bump.already ? "Promotion already active" : bump.extended ? "Promotion extended" : "Promotion activated";
          const addonLabel = bump.addon_name ?? bump.addon_slug ?? "Boost";
          const parts: string[] = [];
          parts.push(`Add-on: ${addonLabel}`);
          if (bump.addon_slug && bump.addon_slug !== addonLabel) parts.push(`(${bump.addon_slug})`);
          if (endsLabel) parts.push(`Expires ${endsLabel}`);
          toast.success(`${promoType} on ${target}`, {
            description: parts.join(" · "),
            duration: 8000,
          });
        } else {
          toast.success("Payment confirmed", { description: "Check your inbox for the transfer thread." });
        }
        break;
      case "unpaid":
        toast.error("Payment failed", { description: "No charge was completed. Try another card." });
        break;
      case "expired":
        toast("Checkout expired", { description: "The session timed out. No charge was made." });
        break;
      case "open":
        toast("Checkout not completed", { description: "The window closed before payment finished." });
        break;
      case "network":
        toast.error("Couldn't verify payment", { description: "We'll keep trying — check history in a minute." });
        break;
      case "empty":
        toast("No checkout session", { description: "We didn't receive a session reference." });
        break;
    }
  }, [resolved, data, isBump]);


  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-4 py-24 text-center">
        <InlineBanner state={resolved} />
        {!session_id ? (
          <EmptyState />
        ) : isLoading ? (
          <LoadingState />
        ) : isError || !data ? (
          <NetworkErrorState onRetry={() => refetch()} pending={isFetching} />
        ) : "error" in data ? (
          <NetworkErrorState message={data.error} onRetry={() => refetch()} pending={isFetching} />
        ) : data.state === "complete" && data.payment_status !== "unpaid" ? (
          <SuccessState
            domain={data.domain}
            amount={data.amount_total}
            currency={data.currency}
            mode={data.mode}
          />
        ) : data.state === "expired" ? (
          <ExpiredState slug={data.slug} />
        ) : data.state === "open" ? (
          <OpenState slug={data.slug} />
        ) : (
          <UnpaidState slug={data.slug} paymentStatus={data.payment_status} />
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

export type ResolvedState = "loading" | "empty" | "network" | "success" | "unpaid" | "expired" | "open";

export function resolveState({
  session_id,
  isLoading,
  isError,
  data,
}: {
  session_id?: string;
  isLoading: boolean;
  isError: boolean;
  data: Awaited<ReturnType<typeof getCheckoutSessionStatus>> | undefined;
}): ResolvedState {
  if (!session_id) return "empty";
  if (isLoading) return "loading";
  if (isError || !data) return "network";
  if ("error" in data) return "network";
  if (data.state === "complete" && data.payment_status !== "unpaid") return "success";
  if (data.state === "expired") return "expired";
  if (data.state === "open") return "open";
  return "unpaid";
}

export function InlineBanner({ state }: { state: ResolvedState }) {
  if (state === "loading") return null;
  const config: Record<Exclude<ResolvedState, "loading">, { variant: "default" | "destructive"; title: string; body: string }> = {
    success: { variant: "default", title: "Payment confirmed", body: "Your transaction is complete and a transfer thread is open." },
    unpaid: { variant: "destructive", title: "Payment failed", body: "Stripe reported the payment as unpaid. No charge was completed." },
    expired: { variant: "default", title: "Checkout expired", body: "The session timed out before payment. No charge was made." },
    open: { variant: "default", title: "Checkout cancelled", body: "The checkout closed before payment finished. No charge was made." },
    network: { variant: "destructive", title: "Verification issue", body: "We couldn't reach Stripe to confirm this session." },
    empty: { variant: "destructive", title: "Missing session", body: "No checkout reference was provided in the return URL." },
  };
  const c = config[state];
  return (
    <Alert variant={c.variant} className="mb-8 text-left">
      <AlertTitle>{c.title}</AlertTitle>
      <AlertDescription>{c.body}</AlertDescription>
    </Alert>
  );
}

export function LoadingState() {

  return (
    <div>
      <Loader2 className="mx-auto h-10 w-10 animate-spin text-muted-foreground" />
      <h1 className="mt-6 font-serif text-3xl">Confirming payment…</h1>
      <p className="mt-3 text-muted-foreground">Hang tight while we verify the transaction with Stripe.</p>
    </div>
  );
}

export function EmptyState() {
  return (
    <div>
      <AlertCircle className="mx-auto h-12 w-12 text-muted-foreground" />
      <h1 className="mt-6 font-serif text-3xl">No checkout session</h1>
      <p className="mt-3 text-muted-foreground">
        We didn't receive a session reference. If you were mid-checkout, head back and try again.
      </p>
      <Actions showHistory />
    </div>
  );
}

export function NetworkErrorState({
  message,
  onRetry,
  pending,
}: {
  message?: string;
  onRetry: () => void;
  pending: boolean;
}) {
  return (
    <div>
      <AlertCircle className="mx-auto h-12 w-12 text-destructive" />
      <h1 className="mt-6 font-serif text-3xl">Couldn't verify payment</h1>
      <p className="mt-3 text-muted-foreground">
        {message ?? "We couldn't reach Stripe to confirm this session. Your card may still have been charged."}
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        Check your history in a minute — the webhook will finalize automatically. If nothing appears, contact support.
      </p>
      <div className="mt-8 flex justify-center gap-3">
        <Button onClick={onRetry} disabled={pending}>
          {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Retry check
        </Button>
        <Button variant="outline" asChild>
          <Link to="/history">Go to history</Link>
        </Button>
      </div>
    </div>
  );
}

export function SuccessState({
  domain,
  amount,
  currency,
  mode,
}: {
  domain: string | null;
  amount: number | null;
  currency: string | null;
  mode: "payment" | "subscription" | "setup" | null;
}) {
  const total = amount != null && currency ? new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100) : null;
  return (
    <div>
      <CheckCircle2 className="mx-auto h-14 w-14 text-brass" />
      <h1 className="mt-6 font-serif text-4xl">
        {mode === "subscription" ? "Lease started" : "Payment received"}
      </h1>
      <p className="mt-3 text-muted-foreground">
        {domain ? <>Your {mode === "subscription" ? "lease of" : "purchase of"} <span className="font-mono">{domain}</span> is confirmed{total ? ` for ${total}` : ""}.</> : "Your transaction is confirmed."}
        {" "}The seller has been notified — a transfer thread is now open in your inbox with next steps.
      </p>
      <Actions primary={{ to: "/history", label: "View history" }} />
    </div>
  );
}

export function ExpiredState({ slug }: { slug: string | null }) {
  return (
    <div>
      <Clock className="mx-auto h-12 w-12 text-muted-foreground" />
      <h1 className="mt-6 font-serif text-3xl">Checkout expired</h1>
      <p className="mt-3 text-muted-foreground">
        The checkout session timed out before payment completed. No charge was made — you can start a new checkout below.
      </p>
      <Actions primary={slug ? { to: "/domains/$slug", params: { slug }, label: "Return to listing" } : undefined} showHistory />
    </div>
  );
}

export function OpenState({ slug }: { slug: string | null }) {
  return (
    <div>
      <Clock className="mx-auto h-12 w-12 text-muted-foreground" />
      <h1 className="mt-6 font-serif text-3xl">Checkout not completed</h1>
      <p className="mt-3 text-muted-foreground">
        It looks like the checkout window closed before payment finished. No charge was made.
      </p>
      <Actions primary={slug ? { to: "/domains/$slug", params: { slug }, label: "Return to listing" } : undefined} showHistory />
    </div>
  );
}

export function UnpaidState({ slug, paymentStatus }: { slug: string | null; paymentStatus: string | null }) {
  return (
    <div>
      <XCircle className="mx-auto h-12 w-12 text-destructive" />
      <h1 className="mt-6 font-serif text-3xl">Payment failed</h1>
      <p className="mt-3 text-muted-foreground">
        Stripe reported the payment status as <span className="font-mono">{paymentStatus ?? "unknown"}</span>. Please try again with a different card or contact your bank.
      </p>
      <Actions primary={slug ? { to: "/domains/$slug", params: { slug }, label: "Try again" } : undefined} showHistory />
    </div>
  );
}

function Actions({
  primary,
  showHistory,
}: {
  primary?: { to: "/domains/$slug"; params: { slug: string }; label: string } | { to: "/history"; label: string };
  showHistory?: boolean;
}) {
  return (
    <div className="mt-8 flex flex-wrap justify-center gap-3">
      {primary && "params" in primary ? (
        <Button asChild>
          <Link to={primary.to} params={primary.params}>{primary.label}</Link>
        </Button>
      ) : primary ? (
        <Button asChild>
          <Link to={primary.to}>{primary.label}</Link>
        </Button>
      ) : null}
      {showHistory ? (
        <Button variant="secondary" asChild>
          <Link to="/history">View history</Link>
        </Button>
      ) : null}
      <Button variant="outline" asChild>
        <Link to="/browse">Keep browsing</Link>
      </Button>
    </div>
  );
}

