import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type OrderRow = {
  id: string;
  amount: number;
  currency: string;
  status: string;
  created_at: string;
  rent_credit_applied: number | null;
  platform_fee: number | null;
  seller_net: number | null;
  listing: { id: string; domain: string; slug: string | null } | null;
  role: "buyer" | "seller";
};

export type RentalRow = {
  id: string;
  monthly_amount: number;
  currency: string;
  status: string;
  current_period_end: string | null;
  grace_until: string | null;
  total_paid: number;
  created_at: string;
  listing: { id: string; domain: string; slug: string | null } | null;
  role: "renter" | "seller";
};

export const getMyHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ orders: OrderRow[]; rentals: RentalRow[] }> => {
    const { supabase, userId } = context;

    const [ordersRes, rentalsRes] = await Promise.all([
      supabase
        .from("orders")
        .select("id, amount, currency, status, created_at, rent_credit_applied, platform_fee, seller_net, buyer_id, seller_id, listing:listings(id, domain, slug)")
        .or(`buyer_id.eq.${userId},seller_id.eq.${userId}`)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("rentals")
        .select("id, monthly_amount, currency, status, current_period_end, grace_until, total_paid, created_at, renter_id, seller_id, listing:listings(id, domain, slug)")
        .or(`renter_id.eq.${userId},seller_id.eq.${userId}`)
        .order("created_at", { ascending: false })
        .limit(100),
    ]);

    if (ordersRes.error) throw ordersRes.error;
    if (rentalsRes.error) throw rentalsRes.error;

    const orders: OrderRow[] = (ordersRes.data ?? []).map((o) => ({
      id: o.id,
      amount: Number(o.amount),
      currency: o.currency,
      status: o.status,
      created_at: o.created_at,
      rent_credit_applied: o.rent_credit_applied != null ? Number(o.rent_credit_applied) : null,
      platform_fee: o.platform_fee != null ? Number(o.platform_fee) : null,
      seller_net: o.seller_net != null ? Number(o.seller_net) : null,
      listing: (o.listing as { id: string; domain: string; slug: string | null } | null) ?? null,
      role: o.buyer_id === userId ? "buyer" : "seller",
    }));

    const rentals: RentalRow[] = (rentalsRes.data ?? []).map((r) => ({
      id: r.id,
      monthly_amount: Number(r.monthly_amount),
      currency: r.currency,
      status: r.status,
      current_period_end: r.current_period_end,
      grace_until: r.grace_until,
      total_paid: Number(r.total_paid ?? 0),
      created_at: r.created_at,
      listing: (r.listing as { id: string; domain: string; slug: string | null } | null) ?? null,
      role: r.renter_id === userId ? "renter" : "seller",
    }));

    return { orders, rentals };
  });
