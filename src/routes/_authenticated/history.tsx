import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Badge } from "@/components/ui/badge";
import { getMyHistory, type OrderRow, type RentalRow } from "@/lib/history.functions";
import { StevieHeading } from "@/components/site/StevieHeading";

const historyQuery = queryOptions({
  queryKey: ["my-history"],
  queryFn: () => getMyHistory(),
});

export const Route = createFileRoute("/_authenticated/history")({
  head: () => ({ meta: [{ title: "Order & rental history — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(historyQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: HistoryPage,
});

function fmtMoney(n: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

function fmtDate(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString() : "—";
}

function statusTone(s: string) {
  if (["paid", "active"].includes(s)) return "default";
  if (["pending", "past_due"].includes(s)) return "secondary";
  return "outline";
}

function OrderCard({ o }: { o: OrderRow }) {
  return (
    <div className="rounded-lg border p-4 flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          {o.listing?.slug ? (
            <Link to="/domains/$slug" params={{ slug: o.listing.slug }} className="font-mono font-medium hover:underline">
              {o.listing.domain}
            </Link>
          ) : (
            <span className="font-mono font-medium">{o.listing?.domain ?? "Deleted listing"}</span>
          )}
          <div className="text-xs text-muted-foreground mt-0.5">
            {o.role === "buyer" ? "You purchased" : "Sold by you"} · {fmtDate(o.created_at)}
          </div>
        </div>
        <Badge variant={statusTone(o.status)}>{o.status}</Badge>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">{fmtMoney(o.amount, o.currency)}</span>
        {o.role === "seller" && o.seller_net != null && (
          <span className="text-muted-foreground">Net: {fmtMoney(o.seller_net, o.currency)}</span>
        )}
        {o.rent_credit_applied ? (
          <span className="text-muted-foreground">Rent credit: −{fmtMoney(o.rent_credit_applied, o.currency)}</span>
        ) : null}
      </div>
    </div>
  );
}

function RentalCard({ r }: { r: RentalRow }) {
  return (
    <div className="rounded-lg border p-4 flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          {r.listing?.slug ? (
            <Link to="/domains/$slug" params={{ slug: r.listing.slug }} className="font-mono font-medium hover:underline">
              {r.listing.domain}
            </Link>
          ) : (
            <span className="font-mono font-medium">{r.listing?.domain ?? "Deleted listing"}</span>
          )}
          <div className="text-xs text-muted-foreground mt-0.5">
            {r.role === "renter" ? "You rent" : "Rented from you"} · started {fmtDate(r.created_at)}
          </div>
        </div>
        <Badge variant={statusTone(r.status)}>{r.status}</Badge>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">{fmtMoney(r.monthly_amount, r.currency)}/mo</span>
        <span className="text-muted-foreground">Paid to date: {fmtMoney(r.total_paid, r.currency)}</span>
        <span className="text-muted-foreground">Renews: {fmtDate(r.current_period_end)}</span>
        {r.grace_until && r.status !== "active" && (
          <span className="text-amber-600 dark:text-amber-400">
            Grace ends {fmtDate(r.grace_until)}
          </span>
        )}
      </div>
    </div>
  );
}

function HistoryPage() {
  const { data } = useSuspenseQuery(historyQuery);
  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-4xl py-10">
        <StevieHeading as="h1" title="History" className="text-3xl tracking-tight mb-2" />
        <p className="text-muted-foreground mb-8">
          Your purchases, sales, and active rentals across Domainry.
        </p>

        <section className="mb-10">
          <StevieHeading as="h2" title="Orders" className="text-xl mb-3" />
          {data.orders.length === 0 ? (
            <p className="text-sm text-muted-foreground rounded-lg border p-6 text-center">
              No orders yet.
            </p>
          ) : (
            <div className="grid gap-3">
              {data.orders.map((o) => <OrderCard key={o.id} o={o} />)}
            </div>
          )}
        </section>

        <section>
          <StevieHeading as="h2" title="Rentals & subscriptions" className="text-xl mb-3" />
          {data.rentals.length === 0 ? (
            <p className="text-sm text-muted-foreground rounded-lg border p-6 text-center">
              No rentals yet.
            </p>
          ) : (
            <div className="grid gap-3">
              {data.rentals.map((r) => <RentalCard key={r.id} r={r} />)}
            </div>
          )}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
