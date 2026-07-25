import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

type Kind =
  | "became_available"
  | "became_unavailable"
  | "buy_price_dropped"
  | "buy_price_increased"
  | "rent_price_dropped"
  | "rent_price_increased"
  | "status_changed";

type Json = string | number | boolean | null | { [k: string]: Json } | Json[];
type AlertInsert = {
  user_id: string;
  listing_id: string;
  kind: Kind;
  old_value: Json;
  new_value: Json;
};

export const Route = createFileRoute("/api/public/hooks/watch-alerts-scan")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey") ?? request.headers.get("Authorization")?.replace("Bearer ", "");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("Unauthorized", { status: 401 });
        }

        const admin = createClient<Database>(
          process.env.SUPABASE_URL!,
          process.env.SUPABASE_SERVICE_ROLE_KEY!,
          { auth: { persistSession: false, autoRefreshToken: false } },
        );

        // Pull every favorite with its current listing state.
        const { data: favs, error: favErr } = await admin
          .from("favorites")
          .select("user_id, listing_id, notify_availability, notify_price, listings(id, buy_price, monthly_price, status)");

        if (favErr) {
          return new Response(JSON.stringify({ ok: false, error: favErr.message }), {
            status: 500,
            headers: { "content-type": "application/json" },
          });
        }

        const alerts: AlertInsert[] = [];
        const snapshotUpserts: Array<{
          user_id: string;
          listing_id: string;
          last_buy_price: number | null;
          last_monthly_price: number | null;
          last_available: boolean;
          last_status: string | null;
          checked_at: string;
        }> = [];

        // Fetch existing snapshots in one query.
        const { data: snaps } = await admin
          .from("favorite_snapshots")
          .select("user_id, listing_id, last_buy_price, last_monthly_price, last_available, last_status");
        const snapMap = new Map<string, (typeof snaps extends (infer T)[] | null ? T : never)>();
        for (const s of snaps ?? []) snapMap.set(`${s.user_id}:${s.listing_id}`, s);

        const now = new Date().toISOString();

        for (const f of favs ?? []) {
          const l = f.listings as { id: string; buy_price: number | null; monthly_price: number | null; status: string | null } | null;
          if (!l) continue;
          const available = l.status === "active";
          const buy = l.buy_price != null ? Number(l.buy_price) : null;
          const monthly = l.monthly_price != null ? Number(l.monthly_price) : null;
          const key = `${f.user_id}:${f.listing_id}`;
          const prev = snapMap.get(key);

          snapshotUpserts.push({
            user_id: f.user_id,
            listing_id: f.listing_id,
            last_buy_price: buy,
            last_monthly_price: monthly,
            last_available: available,
            last_status: l.status ?? null,
            checked_at: now,
          });

          if (!prev) continue; // seed only; no alert on first observation.

          const notifyAvail = f.notify_availability !== false;
          const notifyPrice = f.notify_price !== false;

          // Availability change.
          if (notifyAvail && prev.last_available !== available) {
            alerts.push({
              user_id: f.user_id,
              listing_id: f.listing_id,
              kind: available ? "became_available" : "became_unavailable",
              old_value: { available: prev.last_available, status: prev.last_status },
              new_value: { available, status: l.status },
            });
          } else if (notifyAvail && (prev.last_status ?? null) !== (l.status ?? null)) {
            alerts.push({
              user_id: f.user_id,
              listing_id: f.listing_id,
              kind: "status_changed",
              old_value: { status: prev.last_status },
              new_value: { status: l.status },
            });
          }

          // Buy price change.
          const prevBuy = prev.last_buy_price != null ? Number(prev.last_buy_price) : null;
          if (notifyPrice && prevBuy != null && buy != null && buy !== prevBuy) {
            alerts.push({
              user_id: f.user_id,
              listing_id: f.listing_id,
              kind: buy < prevBuy ? "buy_price_dropped" : "buy_price_increased",
              old_value: { buy_price: prevBuy },
              new_value: { buy_price: buy },
            });
          }

          // Monthly (rent) price change.
          const prevMonthly = prev.last_monthly_price != null ? Number(prev.last_monthly_price) : null;
          if (notifyPrice && prevMonthly != null && monthly != null && monthly !== prevMonthly) {
            alerts.push({
              user_id: f.user_id,
              listing_id: f.listing_id,
              kind: monthly < prevMonthly ? "rent_price_dropped" : "rent_price_increased",
              old_value: { monthly_price: prevMonthly },
              new_value: { monthly_price: monthly },
            });
          }

        }

        // ============ DOMAIN WATCHES (user-set thresholds) ============
        const { data: watches } = await admin
          .from("domain_watches")
          .select(
            "id, user_id, listing_id, notify_available, max_buy_price, max_monthly_price, active, last_available, last_buy_price, last_monthly_price, listings(id, buy_price, monthly_price, status)",
          )
          .eq("active", true);

        const watchUpdates: Array<{
          id: string;
          last_available: boolean;
          last_buy_price: number | null;
          last_monthly_price: number | null;
          last_alerted_at?: string;
        }> = [];

        for (const w of watches ?? []) {
          const l = w.listings as {
            id: string;
            buy_price: number | null;
            monthly_price: number | null;
            status: string | null;
          } | null;
          if (!l) continue;
          const available = l.status === "active";
          const buy = l.buy_price != null ? Number(l.buy_price) : null;
          const monthly = l.monthly_price != null ? Number(l.monthly_price) : null;

          const prevAvail = w.last_available;
          const prevBuy = w.last_buy_price != null ? Number(w.last_buy_price) : null;
          const prevMonthly = w.last_monthly_price != null ? Number(w.last_monthly_price) : null;

          let fired = false;

          // Availability crossing (unavailable → available).
          if (w.notify_available && available && prevAvail === false) {
            alerts.push({
              user_id: w.user_id,
              listing_id: w.listing_id,
              kind: "became_available",
              old_value: { available: prevAvail },
              new_value: { available: true, status: l.status },
            });
            fired = true;
          }

          // Buy price threshold crossing.
          const buyTarget = w.max_buy_price != null ? Number(w.max_buy_price) : null;
          if (
            buyTarget != null &&
            buy != null &&
            buy <= buyTarget &&
            (prevBuy == null || prevBuy > buyTarget)
          ) {
            alerts.push({
              user_id: w.user_id,
              listing_id: w.listing_id,
              kind: "buy_price_dropped",
              old_value: { buy_price: prevBuy, target: buyTarget },
              new_value: { buy_price: buy, target: buyTarget },
            });
            fired = true;
          }

          // Monthly price threshold crossing.
          const monthlyTarget = w.max_monthly_price != null ? Number(w.max_monthly_price) : null;
          if (
            monthlyTarget != null &&
            monthly != null &&
            monthly <= monthlyTarget &&
            (prevMonthly == null || prevMonthly > monthlyTarget)
          ) {
            alerts.push({
              user_id: w.user_id,
              listing_id: w.listing_id,
              kind: "rent_price_dropped",
              old_value: { monthly_price: prevMonthly, target: monthlyTarget },
              new_value: { monthly_price: monthly, target: monthlyTarget },
            });
            fired = true;
          }

          watchUpdates.push({
            id: w.id,
            last_available: available,
            last_buy_price: buy,
            last_monthly_price: monthly,
            ...(fired ? { last_alerted_at: now } : {}),
          });
        }

        // Persist snapshots (upsert on PK).
        if (snapshotUpserts.length) {
          await admin.from("favorite_snapshots").upsert(snapshotUpserts, { onConflict: "user_id,listing_id" });
        }
        // Persist watch state one-by-one to preserve unchanged columns.
        for (const u of watchUpdates) {
          await admin.from("domain_watches").update(u).eq("id", u.id);
        }
        // Insert alerts in one batch.
        if (alerts.length) {
          await admin.from("watch_alerts").insert(alerts);
        }

        return new Response(
          JSON.stringify({
            ok: true,
            favorites_scanned: favs?.length ?? 0,
            watches_scanned: watches?.length ?? 0,
            alerts: alerts.length,
          }),
          { headers: { "content-type": "application/json" } },
        );

      },
    },
  },
});
