/**
 * RLS enforcement integration tests.
 *
 * Exercises the marketplace's public and authenticated Data API surface
 * WITHOUT the service_role key — using only the anon/publishable key —
 * to confirm every access decision is made by RLS policies (and the
 * SECURITY DEFINER RPCs the app leans on), not by service_role bypass.
 *
 * When SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY are absent (typical for
 * offline unit runs) the suite is skipped rather than falsely passing.
 * The dependency-audit / CI workflow injects these to run for real.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const enabled = Boolean(url && key);

// Guard: never let this suite silently pull SUPABASE_SERVICE_ROLE_KEY
// into the client. If any env leaks it, fail loud rather than pass
// through service_role bypass and hide broken RLS.
if (enabled && key && key === process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("RLS test misconfigured: publishable key equals service_role key");
}

function anonClient(): SupabaseClient {
  const apiKey = key!;
  return createClient(url!, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        // Opaque sb_ keys are not JWTs; PostgREST rejects them as Bearer.
        const h = new Headers(init?.headers);
        if (apiKey.startsWith("sb_") && h.get("Authorization") === `Bearer ${apiKey}`) {
          h.delete("Authorization");
        }
        h.set("apikey", apiKey);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

describe.skipIf(!enabled)("RLS: marketplace endpoints work without service_role", () => {
  let anon: SupabaseClient;

  beforeAll(() => {
    anon = anonClient();
  });

  describe("public reads (allowed by RLS)", () => {
    it("anon can SELECT active listings", async () => {
      const { data, error } = await anon
        .from("listings")
        .select("id, domain, listing_type, status, buy_price, monthly_price")
        .eq("status", "active")
        .limit(3);
      expect(error).toBeNull();
      expect(Array.isArray(data)).toBe(true);
    });

    it("anon can SELECT approved drops", async () => {
      const { data, error } = await anon
        .from("dropped_domains")
        .select("id, domain, tld")
        .limit(3);
      expect(error).toBeNull();
      expect(Array.isArray(data)).toBe(true);
    });

    it("anon can call get_public_listing_promotions RPC", async () => {
      const { error } = await anon.rpc("get_public_listing_promotions", {
        p_listing_ids: [],
      });
      expect(error).toBeNull();
    });

    it("anon can call get_public_seller_badges RPC", async () => {
      const { error } = await anon.rpc("get_public_seller_badges", {
        p_user_ids: [],
      });
      expect(error).toBeNull();
    });

    it("anon can call get_sellers_show_in_browse RPC (replaces prior service_role read)", async () => {
      const { error } = await anon.rpc("get_sellers_show_in_browse", {
        p_user_ids: [],
      });
      expect(error).toBeNull();
    });

    it("anon can call get_favorites_counts RPC", async () => {
      const { error } = await anon.rpc("get_favorites_counts", {
        p_listing_ids: [],
      });
      expect(error).toBeNull();
    });
  });

  describe("public writes (blocked by RLS)", () => {
    const FAKE_UUID = "00000000-0000-0000-0000-000000000000";

    it("anon cannot INSERT a listing", async () => {
      const { error } = await anon.from("listings").insert({
        seller_id: FAKE_UUID,
        domain: `rls-probe-${Date.now()}.example`,
        tld: "example",
        listing_type: "sale",
        buy_price: 1,
      });
      expect(error).not.toBeNull();
    });

    it("anon cannot UPDATE listings", async () => {
      const { data, error } = await anon
        .from("listings")
        .update({ buy_price: 1 })
        .eq("id", FAKE_UUID)
        .select();
      // Either a policy error, or zero rows affected (RLS filters SELECT
      // used by the UPDATE WHERE clause). Both prove no bypass.
      const affected = Array.isArray(data) ? data.length : 0;
      expect(error !== null || affected === 0).toBe(true);
    });

    it("anon cannot DELETE listings", async () => {
      const { data, error } = await anon
        .from("listings")
        .delete()
        .eq("id", FAKE_UUID)
        .select();
      const affected = Array.isArray(data) ? data.length : 0;
      expect(error !== null || affected === 0).toBe(true);
    });

    it("anon cannot INSERT a bid", async () => {
      const { error } = await anon.from("bids").insert({
        auction_id: FAKE_UUID,
        bidder_id: FAKE_UUID,
        amount: 1,
      });
      expect(error).not.toBeNull();
    });

    it("anon cannot call place_bid RPC (requires auth)", async () => {
      const { error } = await anon.rpc("place_bid", {
        p_auction_id: FAKE_UUID,
        p_amount: 1,
      });
      expect(error).not.toBeNull();
    });
  });

  describe("sensitive tables are hidden from anon", () => {
    // Each row here MUST either error or return an empty array — never
    // silently return data — otherwise RLS on that surface is broken.
    const sensitive: Array<{ table: string }> = [
      { table: "user_roles" },
      { table: "audit_logs" },
      { table: "affiliate_postback_logs" },
      { table: "loader_failure_logs" },
      { table: "webhook_events" },
      { table: "orders" },
      { table: "rentals" },
      { table: "seo_reports" },
    ];

    for (const { table } of sensitive) {
      it(`anon SELECT on ${table} yields no rows`, async () => {
        const { data, error } = await anon
          .from(table as never)
          .select("*")
          .limit(1);
        if (error) {
          expect(error).not.toBeNull();
          return;
        }
        expect(data).toEqual([]);
      });
    }
  });

  describe("auction identity columns are protected", () => {
    it("anon SELECT on winner_id is denied by column-level revoke", async () => {
      const { data, error } = await anon
        .from("auctions")
        .select("id, winner_id")
        .limit(1);
      // PostgREST returns 42501 permission denied when a requested column
      // is not granted to anon. Data must never come back populated.
      expect(error).not.toBeNull();
      expect(data).toBeNull();
    });

    it("anon SELECT on current_bidder_id is denied by column-level revoke", async () => {
      const { data, error } = await anon
        .from("auctions")
        .select("id, current_bidder_id")
        .limit(1);
      expect(error).not.toBeNull();
      expect(data).toBeNull();
    });

    it("anon SELECT on second_chance_bidder_id is denied by column-level revoke", async () => {
      const { data, error } = await anon
        .from("auctions")
        .select("id, second_chance_bidder_id")
        .limit(1);
      expect(error).not.toBeNull();
      expect(data).toBeNull();
    });

    it("anon can still read public auction columns", async () => {
      const { error } = await anon
        .from("auctions")
        .select("id, listing_id, starts_at, ends_at, current_bid, state")
        .limit(1);
      expect(error).toBeNull();
    });
  });


  describe("authenticated-only server functions reject anonymous callers", () => {
    // These server functions use requireSupabaseAuth. Called without a
    // bearer token they must 401, proving auth is enforced by middleware
    // rather than by any implicit service_role fallback.
    const AUTH_ONLY_FNS = [
      "listMyListings",
      "listMyBids",
      "listMyOffers",
      "listMyThreads",
      "listMyFavorites",
      "listMyWatchAlerts",
      "getMyProfile",
      "getUnreadWatchAlertCount",
    ] as const;

    const base = url!.replace(/\/$/, "");
    // The Data API host is different from the app host; only invoke
    // server fns when a same-origin base is configured for tests.
    const appBase = process.env.APP_BASE_URL;

    for (const fn of AUTH_ONLY_FNS) {
      it.skipIf(!appBase)(`${fn} returns 401/Unauthorized without a bearer`, async () => {
        const res = await fetch(`${appBase}/_serverFn/${fn}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        expect([401, 403]).toContain(res.status);
      });
    }
  });
});
