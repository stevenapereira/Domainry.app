import { createFileRoute } from "@tanstack/react-router";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { verifyWebhook, type StripeEnv } from "@/lib/stripe.server";
import { writeAudit } from "@/lib/audit.server";

let _supabase: SupabaseClient<Database> | null = null;
function getSupabase(): SupabaseClient<Database> {
  if (!_supabase) {
    _supabase = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  }
  return _supabase;
}

type SessionLike = {
  id: string;
  payment_intent?: string | null;
  subscription?: string | null;
  amount_total?: number | null;
  currency?: string | null;
  metadata?: Record<string, string> | null;
};

type SubscriptionLike = {
  id: string;
  status?: string;
  items?: { data?: Array<{ current_period_end?: number; price?: { unit_amount?: number; currency?: string } }> };
  current_period_end?: number;
  metadata?: Record<string, string> | null;
};

type RentalStatus = "active" | "canceled" | "ended" | "past_due" | "pending";
function mapSubStatus(s?: string): RentalStatus {
  if (s === "active" || s === "trialing") return "active";
  if (s === "past_due") return "past_due";
  if (s === "canceled" || s === "unpaid" || s === "incomplete_expired") return "canceled";
  if (s === "incomplete") return "pending";
  return "active";
}

const DEFAULT_PLATFORM_FEE_RATE = 0.10;
const DEFAULT_GRACE_DAYS = 7;

async function loadSettings(): Promise<{ feeRate: number; graceDays: number }> {
  const { data } = await getSupabase()
    .from("platform_settings")
    .select("key, value")
    .in("key", ["platform_fee_rate", "grace_days"]);
  const map = new Map((data ?? []).map((r) => [r.key, r.value as unknown]));
  const feeRate = Number(map.get("platform_fee_rate") ?? DEFAULT_PLATFORM_FEE_RATE);
  const graceDays = Number(map.get("grace_days") ?? DEFAULT_GRACE_DAYS);
  return {
    feeRate: Number.isFinite(feeRate) ? feeRate : DEFAULT_PLATFORM_FEE_RATE,
    graceDays: Number.isFinite(graceDays) ? graceDays : DEFAULT_GRACE_DAYS,
  };
}

function round2(n: number) { return Math.round(n * 100) / 100; }

async function openTransferThread(opts: {
  listingId: string; buyerId: string; sellerId: string; kind: "buy" | "rent"; domain: string;
}) {
  const checklist =
    opts.kind === "buy"
      ? [
          `Payment received for ${opts.domain}.`,
          "Seller: unlock the domain at your registrar and share the auth/EPP code.",
          "Buyer: initiate transfer at your registrar and approve any confirmation emails.",
          "Transfer typically completes within 3–7 days. Reply here with any issues.",
        ].join("\n")
      : [
          `Lease started for ${opts.domain}.`,
          "Seller: point DNS/nameservers to the buyer's target and confirm here.",
          "Buyer: verify the domain resolves to your setup.",
          "Both parties: use this thread for any lease-related requests.",
        ].join("\n");

  await getSupabase().from("messages").insert({
    listing_id: opts.listingId,
    sender_id: opts.sellerId,
    recipient_id: opts.buyerId,
    body: checklist,
  });
}

async function handleCheckoutCompleted(session: SessionLike) {
  const md = session.metadata ?? {};
  const listingId = md.listing_id;
  const buyerId = md.userId;
  const sellerId = md.seller_id;
  const kind = md.kind as "buy" | "rent" | undefined;
  if (!listingId || !buyerId || !sellerId || !kind) {
    console.warn("checkout.session.completed missing metadata", md);
    return;
  }
  const supabase = getSupabase();

  if (kind === "buy") {
    const { feeRate } = await loadSettings();
    const amount = session.amount_total ? session.amount_total / 100 : 0;
    const platform_fee = round2(amount * feeRate);
    const seller_net = round2(amount - platform_fee);

    // Apply rent credit from any prior rentals by this buyer on this listing
    const { data: prior } = await supabase
      .from("rentals")
      .select("total_paid")
      .eq("listing_id", listingId)
      .eq("renter_id", buyerId);
    const rent_credit_applied = round2(
      (prior ?? []).reduce((s, r) => s + Number(r.total_paid ?? 0), 0),
    );

    await supabase.from("orders").upsert(
      {
        listing_id: listingId,
        buyer_id: buyerId,
        seller_id: sellerId,
        amount,
        platform_fee,
        seller_net,
        rent_credit_applied,
        currency: (session.currency ?? "USD").toUpperCase(),
        status: "paid",
        stripe_session_id: session.id,
        stripe_payment_intent: session.payment_intent ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "stripe_session_id" },
    );
    await supabase.from("listings").update({ status: "sold" }).eq("id", listingId);

    // End any active rental (renter is now the owner)
    await supabase
      .from("rentals")
      .update({ status: "ended", updated_at: new Date().toISOString() })
      .eq("listing_id", listingId)
      .eq("renter_id", buyerId)
      .in("status", ["active", "past_due", "pending"]);

    const { data: listing } = await supabase
      .from("listings").select("domain").eq("id", listingId).maybeSingle();
    await openTransferThread({
      listingId, buyerId, sellerId, kind: "buy",
      domain: listing?.domain ?? "the domain",
    });
    await writeAudit({
      category: "payment",
      action: "order.paid",
      actor_id: buyerId,
      target_type: "listing",
      target_id: listingId,
      details: { domain: listing?.domain, amount, platform_fee, seller_net, seller_id: sellerId, stripe_session_id: session.id },
    });
  }
}

async function handleSubscriptionUpsert(sub: SubscriptionLike, eventCreatedAt: Date, env: StripeEnv) {
  const md = sub.metadata ?? {};

  // Membership subscriptions (kind=membership or tier_id/tier_slug in metadata)
  // land in user_memberships instead of rentals.
  if (md.kind === "membership" || md.tier_id || md.tier_slug) {
    await handleMembershipUpsert(sub, env);
    return;
  }

  const listingId = md.listing_id;
  const buyerId = md.userId;
  const sellerId = md.seller_id;
  if (!listingId || !buyerId || !sellerId) return;


  const supabase = getSupabase();
  const item = sub.items?.data?.[0];
  const periodEnd = item?.current_period_end ?? sub.current_period_end;
  const amount = item?.price?.unit_amount ? item.price.unit_amount / 100 : 0;
  const currency = (item?.price?.currency ?? "usd").toUpperCase();
  const status = mapSubStatus(sub.status);
  const { feeRate, graceDays } = await loadSettings();
  const platform_fee = round2(amount * feeRate);
  const seller_net = round2(amount - platform_fee);
  const grace_until =
    status === "past_due" || status === "canceled" || status === "ended"
      ? new Date(Date.now() + graceDays * 24 * 3600 * 1000).toISOString()
      : null;

  // Out-of-order guard: reject if we've already applied a newer event
  const { data: existing } = await supabase
    .from("rentals")
    .select("id, last_event_at")
    .eq("stripe_subscription_id", sub.id)
    .maybeSingle();

  if (existing?.last_event_at && new Date(existing.last_event_at) > eventCreatedAt) {
    console.log("Skipping stale subscription event for", sub.id);
    return;
  }

  await supabase.from("rentals").upsert(
    {
      listing_id: listingId,
      renter_id: buyerId,
      seller_id: sellerId,
      monthly_amount: amount,
      platform_fee,
      seller_net,
      currency,
      status,
      stripe_subscription_id: sub.id,
      current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
      grace_until,
      last_event_at: eventCreatedAt.toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "stripe_subscription_id" },
  );

  if (status === "active") {
    await supabase.from("listings").update({ status: "rented" }).eq("id", listingId);
  }
  // On past_due / canceled we keep listing 'rented' until grace_until elapses (cron relists)

  if (!existing) {
    const { data: listing } = await supabase
      .from("listings").select("domain").eq("id", listingId).maybeSingle();
    await openTransferThread({
      listingId, buyerId, sellerId, kind: "rent",
      domain: listing?.domain ?? "the domain",
    });
  }

  await writeAudit({
    category: "payment",
    action: `rental.${status}`,
    actor_id: buyerId,
    target_type: "listing",
    target_id: listingId,
    details: { monthly_amount: amount, platform_fee, seller_net, seller_id: sellerId, stripe_subscription_id: sub.id, status },
  });
}

async function handleMembershipUpsert(sub: SubscriptionLike, env: StripeEnv) {
  const md = sub.metadata ?? {};
  const userId = md.userId;
  if (!userId) return;
  const supabase = getSupabase();
  const item = sub.items?.data?.[0];
  const priceLookup =
    (item as { price?: { lookup_key?: string | null; metadata?: Record<string, string> | null; id?: string | null } } | undefined)?.price;
  const priceKey =
    priceLookup?.lookup_key || priceLookup?.metadata?.lovable_external_id || priceLookup?.id || null;

  // Resolve tier by metadata (preferred) then by stripe_price_id.
  let tierId: string | null = null;
  if (md.tier_id) tierId = md.tier_id;
  if (!tierId && md.tier_slug) {
    const { data } = await supabase.from("membership_tiers").select("id").eq("slug", md.tier_slug).maybeSingle();
    tierId = data?.id ?? null;
  }
  if (!tierId && priceKey) {
    const { data } = await supabase
      .from("membership_tiers")
      .select("id")
      .eq("stripe_price_id", priceKey)
      .maybeSingle();
    tierId = data?.id ?? null;
  }
  if (!tierId) {
    console.warn("[webhook] membership subscription without resolvable tier", sub.id);
    return;
  }

  const periodEnd = item?.current_period_end ?? sub.current_period_end;
  await supabase.from("user_memberships").upsert(
    {
      user_id: userId,
      tier_id: tierId,
      status: sub.status ?? "active",
      stripe_subscription_id: sub.id,
      current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
      environment: env,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,environment" },
  );

  await writeAudit({
    category: "payment",
    action: `membership.${sub.status ?? "updated"}`,
    actor_id: userId,
    target_type: "user_membership",
    target_id: sub.id,
    details: { tier_id: tierId, environment: env, stripe_subscription_id: sub.id },
  });
}



async function handleInvoicePaid(invoice: {
  subscription?: string | null;
  amount_paid?: number | null;
  currency?: string | null;
}) {
  if (!invoice.subscription || !invoice.amount_paid) return;
  const amount = invoice.amount_paid / 100;
  const supabase = getSupabase();
  const { data: rental } = await supabase
    .from("rentals")
    .select("id, total_paid")
    .eq("stripe_subscription_id", invoice.subscription)
    .maybeSingle();
  if (!rental) return;
  await supabase
    .from("rentals")
    .update({ total_paid: round2(Number(rental.total_paid ?? 0) + amount), updated_at: new Date().toISOString() })
    .eq("id", rental.id);
  await writeAudit({
    category: "payment",
    action: "invoice.paid",
    target_type: "rental",
    target_id: rental.id,
    details: { amount, stripe_subscription_id: invoice.subscription },
  });
}

async function handleSubscriptionDeleted(sub: SubscriptionLike) {
  const supabase = getSupabase();
  const { graceDays } = await loadSettings();
  await supabase
    .from("rentals")
    .update({
      status: "canceled",
      grace_until: new Date(Date.now() + graceDays * 24 * 3600 * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("stripe_subscription_id", sub.id);
  await writeAudit({
    category: "payment",
    action: "subscription.canceled",
    target_type: "subscription",
    target_id: sub.id,
    details: { grace_days: graceDays },
  });
  // Grace-period cron will relist the listing when the window elapses.
}

type LogRow = {
  environment: StripeEnv;
  event_id: string | null;
  event_type: string | null;
  event_created_at: string | null;
  payload: unknown;
};

// Upsert on (source, environment, event_id) so a retry increments attempts
// instead of inserting a duplicate log row.
async function upsertReceived(row: LogRow): Promise<{ already_handled: boolean; attempts: number }> {
  const supabase = getSupabase();
  const md = ((row.payload as { data?: { object?: { metadata?: Record<string, string> } } })?.data?.object?.metadata) ?? {};

  // Check for an existing record first so we can detect duplicates & increment attempts.
  let existing: { status: string; attempts: number } | null = null;
  if (row.event_id) {
    const { data } = await supabase
      .from("webhook_events")
      .select("status, attempts")
      .eq("source", "stripe")
      .eq("environment", row.environment)
      .eq("event_id", row.event_id)
      .maybeSingle();
    existing = (data as { status: string; attempts: number } | null) ?? null;
  }

  const nextAttempts = (existing?.attempts ?? 0) + 1;
  const nowIso = new Date().toISOString();

  const upsertRow = {
    source: "stripe",
    environment: row.environment,
    event_id: row.event_id,
    event_type: row.event_type,
    event_created_at: row.event_created_at,
    status: existing?.status === "handled" ? "handled" : "received",
    attempts: nextAttempts,
    last_attempt_at: nowIso,
    listing_id: md.listing_id ?? null,
    user_id: md.userId ?? null,
    payload: row.payload as never,
  };

  if (row.event_id) {
    await supabase.from("webhook_events").upsert(upsertRow, {
      onConflict: "source,environment,event_id",
    });
  } else {
    await supabase.from("webhook_events").insert(upsertRow);
  }

  return { already_handled: existing?.status === "handled", attempts: nextAttempts };
}

async function markStatus(row: LogRow, status: "handled" | "error" | "ignored", errorMessage?: string) {
  if (!row.event_id) return;
  await getSupabase()
    .from("webhook_events")
    .update({
      status,
      error_message: errorMessage ?? null,
      last_attempt_at: new Date().toISOString(),
    })
    .eq("source", "stripe")
    .eq("environment", row.environment)
    .eq("event_id", row.event_id);
}

async function handleWebhook(req: Request, env: StripeEnv) {
  const event = await verifyWebhook(req, env);
  const eventId = (event as { id?: string }).id ?? null;
  const eventCreatedUnix = (event as { created?: number }).created ?? null;
  const eventCreatedAt = eventCreatedUnix ? new Date(eventCreatedUnix * 1000) : new Date();

  const logRow: LogRow = {
    environment: env,
    event_id: eventId,
    event_type: event.type,
    event_created_at: eventCreatedAt.toISOString(),
    payload: event,
  };

  const { already_handled, attempts } = await upsertReceived(logRow);
  if (already_handled) {
    console.log(`Duplicate Stripe event ${eventId} (attempt ${attempts}) — skipping`);
    return;
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
        await handleCheckoutCompleted(event.data.object as SessionLike);
        break;
      case "invoice.paid":
      case "invoice.payment_succeeded":
        await handleInvoicePaid(event.data.object as {
          subscription?: string | null; amount_paid?: number | null; currency?: string | null;
        });
        break;
      case "customer.subscription.created":
      case "customer.subscription.updated":
        await handleSubscriptionUpsert(event.data.object as SubscriptionLike, eventCreatedAt, env);
        break;
      case "customer.subscription.deleted":
        await handleSubscriptionDeleted(event.data.object as SubscriptionLike);
        break;
      default:
        console.log("Unhandled event:", event.type);
        await markStatus(logRow, "ignored");
        return;
    }
    await markStatus(logRow, "handled");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await markStatus(logRow, "error", `attempt ${attempts}: ${msg}`);
    throw err;
  }
}



export const Route = createFileRoute("/api/public/payments/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawEnv = new URL(request.url).searchParams.get("env");
        if (rawEnv !== "sandbox" && rawEnv !== "live") {
          console.error("Webhook received with invalid env:", rawEnv);
          return Response.json({ received: true, ignored: "invalid env" });
        }
        try {
          await handleWebhook(request, rawEnv);
          return Response.json({ received: true });
        } catch (e) {
          console.error("Webhook error:", e);
          return new Response("Webhook error", { status: 400 });
        }
      },
    },
  },
});
