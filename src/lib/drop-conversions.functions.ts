import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type DropConversionSummary = {
  domain: string;
  clicks: number;
  lastClickedAt: string | null;
  converted: boolean;
  convertedAt: string | null;
  conversionAmountCents: number | null;
  conversionCurrency: string | null;
  registrar: string | null;
};

/**
 * Returns per-domain click/conversion summaries for the signed-in user.
 * Used by /drops cards to show "You clicked" / "Purchase confirmed" badges.
 */
export const listMyDropConversions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data, error } = await supabase
      .from("drop_clicks")
      .select(
        "domain, registrar, converted, converted_at, conversion_amount_cents, conversion_currency, created_at",
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);

    const byDomain = new Map<string, DropConversionSummary>();
    for (const row of data ?? []) {
      const key = row.domain;
      const existing = byDomain.get(key);
      if (!existing) {
        byDomain.set(key, {
          domain: key,
          clicks: 1,
          lastClickedAt: row.created_at,
          converted: !!row.converted,
          convertedAt: row.converted_at,
          conversionAmountCents: row.conversion_amount_cents,
          conversionCurrency: row.conversion_currency,
          registrar: row.registrar,
        });
      } else {
        existing.clicks += 1;
        // rows are newest-first; keep first-seen (newest) values
        if (row.converted && !existing.converted) {
          existing.converted = true;
          existing.convertedAt = row.converted_at;
          existing.conversionAmountCents = row.conversion_amount_cents;
          existing.conversionCurrency = row.conversion_currency;
        }
      }
    }
    return { summaries: Array.from(byDomain.values()) };
  });
