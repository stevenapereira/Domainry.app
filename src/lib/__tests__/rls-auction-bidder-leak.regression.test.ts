/**
 * Regression: anon must never see auction bidder identity columns.
 *
 * Historical leak: `auctions.winner_id`, `current_bidder_id`, and
 * `second_chance_bidder_id` were readable through the Data API for the
 * `anon` role, exposing user IDs of auction participants. A column-level
 * REVOKE closed the gap; this test locks it in.
 *
 * Approach: query each column directly with the publishable/anon key and
 * fail hard if ANY row comes back populated. We do not rely on the request
 * throwing — even a successful response with a non-null bidder ID is a
 * leak. Any populated ID from anon must fail the build.
 *
 * Skips when SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY are absent. CI injects
 * them so this runs against the live Data API on every push.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const enabled = Boolean(url && key);

if (enabled && key && key === process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error(
    "Bidder-leak regression misconfigured: publishable key equals service_role key",
  );
}

function anonClient(): SupabaseClient {
  const apiKey = key!;
  return createClient(url!, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        // Opaque sb_ keys are not JWTs; PostgREST rejects them as Bearer.
        if (apiKey.startsWith("sb_") && h.get("Authorization") === `Bearer ${apiKey}`) {
          h.delete("Authorization");
        }
        h.set("apikey", apiKey);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

const PROTECTED_COLUMNS = [
  "winner_id",
  "current_bidder_id",
  "second_chance_bidder_id",
] as const;

describe.skipIf(!enabled)("regression: auctions bidder columns are unreadable by anon", () => {
  let anon: SupabaseClient;

  beforeAll(() => {
    anon = anonClient();
  });

  for (const col of PROTECTED_COLUMNS) {
    it(`anon SELECT id, ${col} FROM auctions leaks no user IDs`, async () => {
      const { data, error } = await anon
        .from("auctions")
        .select(`id, ${col}`)
        .limit(500);

      // Preferred outcome: PostgREST refuses the column with 42501.
      if (error) {
        expect(error.code === "42501" || /permission denied/i.test(error.message)).toBe(true);
        expect(data).toBeNull();
        return;
      }

      // Fallback: if the request succeeded, the column must never carry a
      // populated user ID. A single non-null value is a regression.
      expect(Array.isArray(data)).toBe(true);
      const leaked = (data ?? [])
        .map((row) => (row as Record<string, unknown>)[col])
        .filter((v) => v !== null && v !== undefined);
      expect(
        leaked,
        `anon read ${leaked.length} populated ${col} value(s) from public.auctions — column-level revoke has regressed`,
      ).toEqual([]);
    });
  }

  it(`anon SELECT * FROM auctions does not surface any bidder identity column`, async () => {
    const { data, error } = await anon.from("auctions").select("*").limit(50);
    if (error) {
      // Star-select denied is also acceptable; nothing leaked.
      expect(data).toBeNull();
      return;
    }
    for (const row of data ?? []) {
      for (const col of PROTECTED_COLUMNS) {
        expect(
          (row as Record<string, unknown>)[col],
          `anon SELECT * returned ${col} — column-level revoke has regressed`,
        ).toBeUndefined();
      }
    }
  });

  // Tables that expose participant user IDs must hard-error for anon, not
  // silently return empty. A silent empty means the table-level SELECT grant
  // was reinstated and only RLS is standing between anon and the identity
  // columns — one lax policy would leak everything.
  const HARD_ERROR_TABLES = [
    "bids",
    "auction_events",
    "auction_notifications",
    "bidder_bans",
  ] as const;

  for (const table of HARD_ERROR_TABLES) {
    it(`anon SELECT on ${table} is denied by table-level revoke`, async () => {
      const { data, error } = await anon.from(table as never).select("*").limit(1);
      expect(error).not.toBeNull();
      expect(error?.code === "42501" || /permission denied/i.test(error?.message ?? "")).toBe(true);
      expect(data).toBeNull();
    });
  }
});

