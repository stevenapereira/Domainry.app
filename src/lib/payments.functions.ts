import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createStripeClient, type StripeEnv } from "@/lib/stripe.server";
import { toCheckoutError, type CheckoutError } from "@/lib/checkout-errors";

type CheckoutResult = { clientSecret: string } | CheckoutError;

const buyInput = z.object({
  listing_id: z.string().uuid(),
  environment: z.enum(["sandbox", "live"]),
  returnUrl: z.string().url(),
});

const rentInput = buyInput;

async function resolveOrCreateCustomer(
  stripe: ReturnType<typeof createStripeClient>,
  userId: string,
  email?: string,
): Promise<string> {
  if (!/^[a-zA-Z0-9_-]+$/.test(userId)) throw new Error("Invalid userId");
  const found = await stripe.customers.search({
    query: `metadata['userId']:'${userId}'`,
    limit: 1,
  });
  if (found.data.length) return found.data[0].id;
  if (email) {
    const existing = await stripe.customers.list({ email, limit: 1 });
    if (existing.data.length) {
      const c = existing.data[0];
      if (c.metadata?.userId !== userId) {
        await stripe.customers.update(c.id, { metadata: { ...c.metadata, userId } });
      }
      return c.id;
    }
  }
  const created = await stripe.customers.create({
    ...(email && { email }),
    metadata: { userId },
  });
  return created.id;
}

export const buyListingCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => buyInput.parse(d))
  .handler(async ({ data, context }): Promise<CheckoutResult> => {
    try {
      const { supabase, userId } = context;
      const { data: listing, error } = await supabase
        .from("listings")
        .select("id, domain, seller_id, buy_price, currency, listing_type, status")
        .eq("id", data.listing_id)
        .maybeSingle();
      if (error || !listing) throw new Error("Listing not found");
      if (listing.seller_id === userId) throw new Error("You cannot buy your own listing");
      if (!listing.buy_price || Number(listing.buy_price) <= 0) throw new Error("Listing has no buy price");

      // Block if a paid order already exists for this listing (webhook lag safety)
      const { data: paidOrders } = await supabase
        .from("orders")
        .select("id")
        .eq("listing_id", listing.id)
        .eq("status", "paid")
        .limit(1);
      if ((paidOrders ?? []).length > 0) throw new Error("This domain has already been sold");

      // Compute rent-to-own credit from this buyer's prior rentals on this listing
      const { data: prior } = await supabase
        .from("rentals")
        .select("total_paid, status, renter_id")
        .eq("listing_id", listing.id);
      const buyerPrior = (prior ?? []).filter((r) => r.renter_id === userId);
      const rentCredit = buyerPrior.reduce((s, r) => s + Number(r.total_paid ?? 0), 0);
      const isCurrentRenter = buyerPrior.some((r) =>
        ["active", "past_due", "pending"].includes(String(r.status)),
      );
      // Block if someone else has an active/past_due/pending rental on this listing
      const someoneElseRenting = (prior ?? []).some(
        (r) =>
          r.renter_id !== userId &&
          ["active", "past_due", "pending"].includes(String(r.status)),
      );
      if (someoneElseRenting) throw new Error("This domain is currently leased by another user");

      // Allow buy when listing is active OR the buyer is the current renter (rent-to-own)
      if (listing.status !== "active" && !(listing.status === "rented" && isCurrentRenter)) {
        throw new Error("Listing is not available");
      }

      const grossCents = Math.round(Number(listing.buy_price) * 100);
      const creditCents = Math.min(Math.round(rentCredit * 100), grossCents - 50); // keep at least $0.50 charge
      const chargeCents = Math.max(grossCents - Math.max(creditCents, 0), 50);

      const { data: user } = await supabase.auth.getUser();
      const stripe = createStripeClient(data.environment as StripeEnv);
      const customerId = await resolveOrCreateCustomer(stripe, userId, user.user?.email ?? undefined);

      const priceLabel = creditCents > 0
        ? `Domain: ${listing.domain} (rent credit applied: ${(creditCents / 100).toFixed(2)})`
        : `Domain: ${listing.domain}`;

      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        ui_mode: "embedded_page",
        return_url: data.returnUrl,
        customer: customerId,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: (listing.currency ?? "USD").toLowerCase(),
              product_data: { name: priceLabel },
              unit_amount: chargeCents,
            },
          },
        ],
        payment_intent_data: { description: `Domain purchase — ${listing.domain}` },
        metadata: {
          userId,
          listing_id: listing.id,
          seller_id: listing.seller_id,
          kind: "buy",
        },
      });

      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "payment",
        action: "checkout.buy.created",
        actor_id: userId,
        target_type: "listing",
        target_id: listing.id,
        details: { domain: listing.domain, charge_cents: chargeCents, credit_cents: creditCents, session_id: session.id },
      });

      return { clientSecret: session.client_secret ?? "" };
    } catch (error) {
      return toCheckoutError(error);
    }
  });

export const rentListingCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => rentInput.parse(d))
  .handler(async ({ data, context }): Promise<CheckoutResult> => {
    try {
      const { supabase, userId } = context;
      const { data: listing, error } = await supabase
        .from("listings")
        .select("id, domain, seller_id, monthly_price, currency, listing_type, status")
        .eq("id", data.listing_id)
        .maybeSingle();
      if (error || !listing) throw new Error("Listing not found");
      if (listing.status !== "active") throw new Error("Listing is not available");
      if (listing.seller_id === userId) throw new Error("You cannot rent your own listing");
      if (!listing.monthly_price || Number(listing.monthly_price) <= 0)
        throw new Error("Listing has no monthly price");

      // Block if any active/past_due/pending rental already exists (webhook lag safety)
      const { data: activeRentals } = await supabase
        .from("rentals")
        .select("id")
        .eq("listing_id", listing.id)
        .in("status", ["active", "past_due", "pending"])
        .limit(1);
      if ((activeRentals ?? []).length > 0) throw new Error("This domain is already leased");

      // Block if a paid order already exists for this listing
      const { data: paidOrders } = await supabase
        .from("orders")
        .select("id")
        .eq("listing_id", listing.id)
        .eq("status", "paid")
        .limit(1);
      if ((paidOrders ?? []).length > 0) throw new Error("This domain has already been sold");

      const { data: user } = await supabase.auth.getUser();
      const stripe = createStripeClient(data.environment as StripeEnv);
      const customerId = await resolveOrCreateCustomer(stripe, userId, user.user?.email ?? undefined);

      const currency = (listing.currency ?? "USD").toLowerCase();

      // Create/reuse a per-listing recurring price via product+price_data on a subscription requires product_data,
      // but subscription line_items require a Price. So create a Product + Price on the fly.
      const product = await stripe.products.create({
        name: `Domain lease — ${listing.domain}`,
        metadata: { listing_id: listing.id },
      });
      const price = await stripe.prices.create({
        product: product.id,
        currency,
        unit_amount: Math.round(Number(listing.monthly_price) * 100),
        recurring: { interval: "month" },
      });

      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        ui_mode: "embedded_page",
        return_url: data.returnUrl,
        customer: customerId,
        line_items: [{ price: price.id, quantity: 1 }],
        metadata: {
          userId,
          listing_id: listing.id,
          seller_id: listing.seller_id,
          kind: "rent",
        },
        subscription_data: {
          metadata: {
            userId,
            listing_id: listing.id,
            seller_id: listing.seller_id,
          },
        },
      });

      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "payment",
        action: "checkout.rent.created",
        actor_id: userId,
        target_type: "listing",
        target_id: listing.id,
        details: { domain: listing.domain, monthly_price: Number(listing.monthly_price), session_id: session.id },
      });

      return { clientSecret: session.client_secret ?? "" };
    } catch (error) {
      return toCheckoutError(error);
    }
  });

const statusInput = z.object({
  session_id: z.string().min(1),
  environment: z.enum(["sandbox", "live"]),
});

export type CheckoutStatus =
  | {
      state: "complete" | "open" | "expired" | "unknown";
      payment_status: "paid" | "unpaid" | "no_payment_required" | null;
      mode: "payment" | "subscription" | "setup" | null;
      amount_total: number | null;
      currency: string | null;
      customer_email: string | null;
      listing_id: string | null;
      domain: string | null;
      slug: string | null;
    }
  | { error: string };

export const getCheckoutSessionStatus = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => statusInput.parse(d))
  .handler(async ({ data }): Promise<CheckoutStatus> => {
    try {
      const stripe = createStripeClient(data.environment as StripeEnv);
      const session = await stripe.checkout.sessions.retrieve(data.session_id);

      const listing_id = (session.metadata?.listing_id as string | undefined) ?? null;
      let domain: string | null = null;
      let slug: string | null = null;
      if (listing_id) {
        const { createClient } = await import("@supabase/supabase-js");
        const supabasePublic = createClient(
          process.env.SUPABASE_URL!,
          process.env.SUPABASE_PUBLISHABLE_KEY!,
          { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
        );
        const { data: row } = await supabasePublic
          .from("listings")
          .select("domain, slug")
          .eq("id", listing_id)
          .maybeSingle();
        domain = row?.domain ?? null;
        slug = row?.slug ?? null;
      }

      const rawStatus = session.status ?? "unknown";
      const state: "complete" | "open" | "expired" | "unknown" =
        rawStatus === "complete" || rawStatus === "open" || rawStatus === "expired"
          ? rawStatus
          : "unknown";

      return {
        state,
        payment_status: (session.payment_status as "paid" | "unpaid" | "no_payment_required" | null) ?? null,
        mode: (session.mode as "payment" | "subscription" | "setup" | null) ?? null,
        amount_total: session.amount_total ?? null,
        currency: session.currency ?? null,
        customer_email: session.customer_details?.email ?? null,
        listing_id,
        domain,
        slug,
      };
    } catch (error) {
      return toCheckoutError(error);
    }
  });
