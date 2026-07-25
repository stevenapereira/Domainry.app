/**
 * Regression: placing a bid must never surface an RLS error again.
 *
 * Two layers:
 *
 * 1. Source contract (always runs): the `placeBid` server function MUST
 *    delegate to the SECURITY DEFINER RPC `place_bid` and MUST NOT insert
 *    directly into `public.bids`. The direct insert path is what the
 *    production incident traced to — RLS on `bids` requires context
 *    (live auction, non-owner, min-increment) the client cannot satisfy,
 *    so only the RPC is safe. If a future edit reintroduces the direct
 *    insert, this test fails loudly before it can ship.
 *
 * 2. Live authenticated integration (CI only): when TEST_BIDDER_EMAIL /
 *    TEST_BIDDER_PASSWORD (and Supabase URL + publishable key) are set,
 *    sign in as a real user, discover a live auction the user does not
 *    own, and call the `place_bid` RPC. The call must NOT return the
 *    Postgres RLS error code (42501) or the "row-level security" message.
 *    Business-rule rejections (auction closed, below min increment, etc.)
 *    are acceptable — they prove the RPC ran under the caller's identity
 *    and reached the rules layer, not that RLS blocked the insert.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// ---------- Layer 1: source contract ----------

describe("placeBid source contract (locks in the RLS fix)", () => {
  const src = readFileSync(
    resolve(__dirname, "../marketplace.functions.ts"),
    "utf8",
  );

  // Isolate the placeBid handler body so unrelated code in the file
  // (e.g. offers, admin fns) can't accidentally satisfy or break the check.
  const start = src.indexOf("export const placeBid");
  const rest = src.slice(start);
  const end = rest.indexOf("\nexport const ");
  const placeBidBlock = end === -1 ? rest : rest.slice(0, end);

  it("placeBid delegates to the place_bid RPC", () => {
    expect(placeBidBlock).toMatch(/supabase\.rpc\(\s*["']place_bid["']/);
  });

  it("placeBid does NOT insert directly into public.bids", () => {
    // Any `.from("bids").insert(` (or single-quoted) inside placeBid is
    // the exact shape that hit RLS in production. Guard against it.
    expect(placeBidBlock).not.toMatch(
      /\.from\(\s*["']bids["']\s*\)\s*\.insert\(/,
    );
  });

  it("placeBid runs behind requireSupabaseAuth", () => {
    expect(placeBidBlock).toMatch(/\.middleware\(\s*\[\s*requireSupabaseAuth\s*\]\s*\)/);
  });
});

// ---------- Layer 2: live authenticated integration ----------

const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const email = process.env.TEST_BIDDER_EMAIL;
const password = process.env.TEST_BIDDER_PASSWORD;
const liveEnabled = Boolean(url && key && email && password);

if (liveEnabled && key && key === process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("place-bid regression misconfigured: publishable key equals service_role key");
}

function authedClient(): SupabaseClient {
  const apiKey = key!;
  return createClient(url!, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        // Opaque sb_ keys aren't JWTs; PostgREST rejects them as Bearer.
        if (apiKey.startsWith("sb_") && h.get("Authorization") === `Bearer ${apiKey}`) {
          h.delete("Authorization");
        }
        h.set("apikey", apiKey);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

/**
 * The recognized business-rule messages the place_bid RPC raises. Any
 * error whose message matches one of these is a legitimate rejection
 * (auction closed, self-bid, below min, etc.) and must fail-fast: we do
 * NOT retry, because retrying can't change the outcome and would just
 * waste time and hide real regressions.
 */
const BUSINESS_RULE_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "auction-not-found", pattern: /Auction not found/i },
  { name: "auction-closed", pattern: /Auction is closed/i },
  { name: "auction-ended", pattern: /Auction has ended/i },
  { name: "auction-not-started", pattern: /Auction has not started/i },
  { name: "self-bid", pattern: /Cannot bid on your own/i },
  { name: "bidder-banned", pattern: /banned from bidding/i },
  { name: "amount-not-positive", pattern: /amount must be positive/i },
  { name: "max-below-amount", pattern: /Max bid cannot be less/i },
  { name: "below-min-increment", pattern: /Bid must be at least/i },
  { name: "not-authenticated", pattern: /Not authenticated/i },
];

function isRlsError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "42501") return true;
  return /row-level security|violates row-level security policy/i.test(err.message ?? "");
}

function matchBusinessRule(err: { message?: string } | null): { name: string; pattern: RegExp } | null {
  if (!err?.message) return null;
  return BUSINESS_RULE_PATTERNS.find((r) => r.pattern.test(err.message ?? "")) ?? null;
}

/**
 * Transient failures we retry to avoid false negatives from network blips
 * or Supabase infra hiccups. RLS-shaped errors and business-rule rejections
 * are deliberately excluded so we never mask a real regression.
 *
 * The classification precedence — used by both isTransient() and
 * classifyAttempt() — is deterministic and printed in every failure diag:
 *
 *   1. RLS-shaped error       -> fail-fast (this is the regression)
 *   2. Business-rule message  -> fail-fast (test-level expectation applies)
 *   3. Retryable HTTP status  -> transient
 *   4. Retryable PG SQLSTATE  -> transient
 *   5. Retryable text pattern -> transient
 *   6. Anything else          -> fail-fast (unknown; do not mask)
 */
const TRANSIENT_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "fetch-failed", pattern: /fetch failed/i },
  { name: "network-error", pattern: /network(?:\s|_)?error/i },
  { name: "econnreset", pattern: /ECONNRESET/i },
  { name: "etimedout", pattern: /ETIMEDOUT/i },
  { name: "enotfound", pattern: /ENOTFOUND/i },
  { name: "eai-again", pattern: /EAI_AGAIN/i },
  { name: "socket-hang-up", pattern: /socket hang up/i },
  { name: "request-timeout", pattern: /request timed out/i },
  { name: "timeout-error", pattern: /TimeoutError/i },
  { name: "bad-gateway", pattern: /Bad Gateway/i },
  { name: "service-unavailable", pattern: /Service Unavailable/i },
  { name: "gateway-timeout", pattern: /Gateway Timeout/i },
  { name: "upstream-transient", pattern: /upstream (?:connect|request) (?:error|timeout)/i },
];
const TRANSIENT_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504, 522, 524]);
const TRANSIENT_PG_CODES = new Set([
  "08000", "08003", "08006", "08001", "08004",
  "57P01", "57P02", "57P03",
  "53300", "53400",
  "40001", "40P01",
  "XX000",
]);

type PgErrorLike = { code?: string; message?: string; status?: number; details?: string; hint?: string } | null;

/**
 * Explain exactly which rule fired (or didn't) for a given attempt. Used
 * both by isTransient (for retry control) and by the diag output (so a
 * CI failure shows the operator the exact classification path).
 */
type Classification =
  | { decision: "retry"; rule: "http-status"; detail: string }
  | { decision: "retry"; rule: "pg-sqlstate"; detail: string }
  | { decision: "retry"; rule: "text-pattern"; detail: string }
  | { decision: "fail-fast"; rule: "rls"; detail: string }
  | { decision: "fail-fast"; rule: "business"; detail: string }
  | { decision: "fail-fast"; rule: "unknown"; detail: string }
  | { decision: "fail-fast"; rule: "no-error"; detail: string };

function classifyAttempt(err: PgErrorLike, thrown?: unknown): Classification {
  if (thrown) {
    const msg = thrown instanceof Error ? `${thrown.name}: ${thrown.message}` : String(thrown);
    const hit = TRANSIENT_PATTERNS.find((r) => r.pattern.test(msg));
    if (hit) return { decision: "retry", rule: "text-pattern", detail: `thrown~${hit.name}` };
    return { decision: "fail-fast", rule: "unknown", detail: `thrown:${msg}` };
  }
  if (!err) return { decision: "fail-fast", rule: "no-error", detail: "success" };

  // 1. RLS-shaped: the regression we exist to catch.
  if (isRlsError(err)) {
    const via = err.code === "42501" ? "code=42501" : "message~row-level security";
    return { decision: "fail-fast", rule: "rls", detail: via };
  }

  // 2. Business rules: expected rejections. Retrying them is pointless
  //    and hides real regressions from the assertion.
  const biz = matchBusinessRule(err);
  if (biz) return { decision: "fail-fast", rule: "business", detail: biz.name };

  // 3–5. Transient signals.
  if (err.status && TRANSIENT_STATUSES.has(err.status)) {
    return { decision: "retry", rule: "http-status", detail: `status=${err.status}` };
  }
  if (err.code && TRANSIENT_PG_CODES.has(err.code)) {
    return { decision: "retry", rule: "pg-sqlstate", detail: `code=${err.code}` };
  }
  const combined = `${err.message ?? ""} ${err.details ?? ""} ${err.hint ?? ""}`;
  const hit = TRANSIENT_PATTERNS.find((r) => r.pattern.test(combined));
  if (hit) return { decision: "retry", rule: "text-pattern", detail: `message~${hit.name}` };

  // 6. Anything else — don't mask.
  return { decision: "fail-fast", rule: "unknown", detail: "no rule matched" };
}

function formatClassification(c: Classification): string {
  return `[classify decision=${c.decision} rule=${c.rule} detail=${c.detail}]`;
}

function isTransient(err: PgErrorLike, thrown?: unknown): boolean {
  return classifyAttempt(err, thrown).decision === "retry";
}

function describeError(err: PgErrorLike, thrown?: unknown): string {
  if (thrown) {
    return thrown instanceof Error ? `${thrown.name}: ${thrown.message}` : String(thrown);
  }
  if (!err) return "<no error>";
  const parts = [
    err.status ? `status=${err.status}` : null,
    err.code ? `code=${err.code}` : null,
    err.message ? `message=${err.message}` : null,
    err.details ? `details=${err.details}` : null,
    err.hint ? `hint=${err.hint}` : null,
  ].filter(Boolean);
  return `${parts.join(" | ") || "<empty error>"} ${formatClassification(classifyAttempt(err))}`;
}

/**
 * The full ruleset used for retry decisions, formatted for inclusion in a
 * failing test's diag. Printing this in-band means an operator debugging
 * CI never has to open the source to understand WHY a given attempt was
 * retried (or not) — the answer is right there in the failure output.
 */
export function retryRulesetBanner(): string {
  const lines = [
    "retry-ruleset (precedence, first match wins):",
    "  1. RLS       -> fail-fast   (code=42501 OR /row-level security/i)",
    "  2. business  -> fail-fast   (message matches: " +
      BUSINESS_RULE_PATTERNS.map((r) => r.name).join(", ") +
      ")",
    "  3. status    -> retry       (HTTP: " +
      Array.from(TRANSIENT_STATUSES).sort((a, b) => a - b).join(", ") +
      ")",
    "  4. sqlstate  -> retry       (PG: " +
      Array.from(TRANSIENT_PG_CODES).sort().join(", ") +
      ")",
    "  5. text      -> retry       (message/thrown matches: " +
      TRANSIENT_PATTERNS.map((r) => r.name).join(", ") +
      ")",
    "  6. unknown   -> fail-fast   (nothing above matched)",
  ];
  return lines.join("\n");
}

async function withRetries<T>(
  label: string,
  attempts: number,
  fn: () => Promise<{ data: T; error: PgErrorLike }>,
): Promise<{ data: T; error: PgErrorLike; attempts: number; transientHistory: string[] }> {
  const history: string[] = [];
  let lastErr: PgErrorLike = null;
  let lastData: T = null as unknown as T;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const { data, error } = await fn();
      lastData = data;
      lastErr = error;
      const cls = classifyAttempt(error);
      if (cls.decision === "fail-fast") {
        if (attempt > 1) {
          console.warn(
            `[place-bid regression] ${label} settled on attempt ${attempt} as ${formatClassification(cls)} after transient failures:\n  - ${history.join("\n  - ")}`,
          );
        }
        return { data, error, attempts: attempt, transientHistory: history };
      }
      history.push(`attempt ${attempt}: ${describeError(error)}`);
    } catch (thrown) {
      const cls = classifyAttempt(null, thrown);
      if (cls.decision === "fail-fast") throw thrown;
      history.push(`attempt ${attempt} threw: ${describeError(null, thrown)}`);
    }
    if (attempt < attempts) {
      const backoff = Math.min(2000, 200 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 150);
      await new Promise((r) => setTimeout(r, backoff));
    }
  }

  console.warn(
    `[place-bid regression] ${label} exhausted ${attempts} attempts, all transient:\n${retryRulesetBanner()}\nhistory:\n  - ${history.join("\n  - ")}`,
  );
  return { data: lastData, error: lastErr, attempts, transientHistory: history };
}


describe.skipIf(!liveEnabled)("place_bid RPC never surfaces an RLS error for authenticated users", () => {
  let client: SupabaseClient;
  let bidderId: string | null = null;

  beforeAll(async () => {
    client = authedClient();
    const { data, error } = await withRetries("sign-in", 3, async () => {
      const res = await client.auth.signInWithPassword({ email: email!, password: password! });
      const err = res.error
        ? { message: res.error.message, status: (res.error as { status?: number }).status }
        : null;
      return { data: res.data, error: err };
    });
    expect(error, `sign-in failed after retries: ${describeError(error)}`).toBeNull();
    bidderId = data.user?.id ?? null;
    expect(bidderId, "sign-in returned no user id").toBeTruthy();
  });

  it("calling place_bid on a live auction does not return an RLS/policy error", async () => {
    const { data: auctions, error: listErr } = await withRetries("list auctions", 3, async () =>
      await client
        .from("auctions")
        .select("id, current_bid, starting_bid, min_increment, ends_at, state, listing_id, listings!inner(seller_id)")
        .eq("state", "live")
        .gt("ends_at", new Date().toISOString())
        .limit(20),
    );
    expect(listErr, `listing auctions failed after retries: ${describeError(listErr)}`).toBeNull();

    const target = (auctions ?? []).find(
      (a: { listings?: { seller_id?: string } | Array<{ seller_id?: string }> }) => {
        const listing = Array.isArray(a.listings) ? a.listings[0] : a.listings;
        return listing?.seller_id && listing.seller_id !== bidderId;
      },
    ) as
      | {
          id: string;
          current_bid: number | null;
          starting_bid: number;
          min_increment: number;
        }
      | undefined;

    if (!target) {
      console.warn("[place-bid regression] no eligible live auction — skipping live probe");
      return;
    }

    // Use an amount BELOW the minimum next bid on purpose so the RPC
    // rejects with a business-rule error, not an RLS error, and no bid
    // is actually recorded. This still proves the code path reaches the
    // rules layer under the caller's identity — which is exactly what
    // failed in production when RLS blocked the direct insert.
    const belowMin = 0.01;
    const { error, attempts, transientHistory } = await withRetries("place_bid RPC", 4, async () =>
      await client.rpc("place_bid", { p_auction_id: target.id, p_amount: belowMin }),
    );

    const diag = [
      `auction_id=${target.id}`,
      `attempts=${attempts}`,
      transientHistory.length ? `transient_history=[${transientHistory.join(" ; ")}]` : null,
      `final=${describeError(error)}`,
    ]
      .filter(Boolean)
      .join(" | ");

    expect(
      isRlsError(error),
      `place_bid returned an RLS-shaped error. ${diag}\n${retryRulesetBanner()}`,
    ).toBe(false);

    if (error) {
      expect(
        error.message,
        `place_bid returned an unrecognized error (not RLS, not a known business rule). ${diag}\n${retryRulesetBanner()}`,
      ).toMatch(
        /Bid must be at least|amount must be positive|Auction (is closed|has ended|has not started|not found)|Cannot bid on your own|banned from bidding|Max bid cannot be less/i,
      );
    }
  });
});

// ---------- Layer 3: business-rule edge cases ----------
//
// These lock in the RPC's contract for the failure modes real users hit:
// self-bid, ended auction, non-existent auction, non-positive amount,
// max<amount, and sub-minimum increments. Every case must return a
// business-rule error (never an RLS/policy error), so a future migration
// that accidentally weakens or removes a check fails CI.

const NON_EXISTENT_AUCTION_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Assert an error is a specific business-rule rejection. Fails loudly if
 * we got no error, an RLS-shaped error, or an unrelated message.
 */
function expectBusinessRuleError(
  error: PgErrorLike,
  pattern: RegExp,
  diag: string,
) {
  const suffix = `\n${retryRulesetBanner()}`;
  expect(error, `expected a business-rule error, got none. ${diag}${suffix}`).not.toBeNull();
  expect(
    isRlsError(error),
    `place_bid returned an RLS-shaped error instead of a business rule. ${diag}${suffix}`,
  ).toBe(false);
  expect(
    error?.message ?? "",
    `place_bid error did not match expected rule ${pattern}. ${diag}${suffix}`,
  ).toMatch(pattern);
}

describe.skipIf(!liveEnabled)("place_bid RPC business-rule edge cases", () => {
  let client: SupabaseClient;
  let bidderId: string | null = null;

  beforeAll(async () => {
    client = authedClient();
    const { data, error } = await withRetries("sign-in (edge cases)", 3, async () => {
      const res = await client.auth.signInWithPassword({ email: email!, password: password! });
      const err = res.error
        ? { message: res.error.message, status: (res.error as { status?: number }).status }
        : null;
      return { data: res.data, error: err };
    });
    expect(error, `sign-in failed after retries: ${describeError(error)}`).toBeNull();
    bidderId = data.user?.id ?? null;
    expect(bidderId, "sign-in returned no user id").toBeTruthy();
  });

  it("rejects a bid on a non-existent auction with 'Auction not found'", async () => {
    const { error, attempts, transientHistory } = await withRetries("place_bid nonexistent", 3, async () =>
      await client.rpc("place_bid", { p_auction_id: NON_EXISTENT_AUCTION_ID, p_amount: 10 }),
    );
    const diag = `attempts=${attempts} | transient=[${transientHistory.join(" ; ")}] | final=${describeError(error)}`;
    expectBusinessRuleError(error, /Auction not found/i, diag);
  });

  it("rejects a non-positive amount with 'Bid amount must be positive'", async () => {
    // Use a real live auction so we get PAST the not-found check and hit the
    // amount validator. If no live auction exists, we can't isolate the rule.
    const { data: auctions } = await withRetries("list live for zero-amount", 3, async () =>
      await client
        .from("auctions")
        .select("id, listings!inner(seller_id)")
        .eq("state", "live")
        .gt("ends_at", new Date().toISOString())
        .limit(20),
    );
    const target = (auctions ?? []).find((a: { listings?: { seller_id?: string } | Array<{ seller_id?: string }> }) => {
      const l = Array.isArray(a.listings) ? a.listings[0] : a.listings;
      return l?.seller_id && l.seller_id !== bidderId;
    }) as { id: string } | undefined;

    if (!target) {
      console.warn("[place-bid edge] no eligible live auction for zero-amount probe — skipping");
      return;
    }

    const { error } = await withRetries("place_bid zero", 3, async () =>
      await client.rpc("place_bid", { p_auction_id: target.id, p_amount: 0 }),
    );
    const diag = `auction_id=${target.id} | final=${describeError(error)}`;
    expectBusinessRuleError(error, /amount must be positive/i, diag);
  });

  it("rejects a max bid lower than the bid amount", async () => {
    const { data: auctions } = await withRetries("list live for max<amount", 3, async () =>
      await client
        .from("auctions")
        .select("id, listings!inner(seller_id)")
        .eq("state", "live")
        .gt("ends_at", new Date().toISOString())
        .limit(20),
    );
    const target = (auctions ?? []).find((a: { listings?: { seller_id?: string } | Array<{ seller_id?: string }> }) => {
      const l = Array.isArray(a.listings) ? a.listings[0] : a.listings;
      return l?.seller_id && l.seller_id !== bidderId;
    }) as { id: string } | undefined;

    if (!target) {
      console.warn("[place-bid edge] no eligible live auction for max<amount probe — skipping");
      return;
    }

    const { error } = await withRetries("place_bid max<amount", 3, async () =>
      await client.rpc("place_bid", { p_auction_id: target.id, p_amount: 10, p_max_amount: 5 }),
    );
    const diag = `auction_id=${target.id} | final=${describeError(error)}`;
    expectBusinessRuleError(error, /Max bid cannot be less/i, diag);
  });

  it("rejects a bid below the minimum next increment", async () => {
    const { data: auctions } = await withRetries("list live for min-increment", 3, async () =>
      await client
        .from("auctions")
        .select("id, current_bid, starting_bid, min_increment, listings!inner(seller_id)")
        .eq("state", "live")
        .gt("ends_at", new Date().toISOString())
        .limit(20),
    );
    const target = (auctions ?? []).find((a: {
      listings?: { seller_id?: string } | Array<{ seller_id?: string }>;
    }) => {
      const l = Array.isArray(a.listings) ? a.listings[0] : a.listings;
      return l?.seller_id && l.seller_id !== bidderId;
    }) as
      | { id: string; current_bid: number | null; starting_bid: number; min_increment: number }
      | undefined;

    if (!target) {
      console.warn("[place-bid edge] no eligible live auction for min-increment probe — skipping");
      return;
    }

    // The RPC's floor is max(current_bid + min_increment, starting_bid).
    // Bid one cent under it to force the exact rule (not the positive-amount
    // rule or a rounding tie).
    const floor = Math.max(
      Number(target.current_bid ?? 0) + Number(target.min_increment ?? 1),
      Number(target.starting_bid ?? 0),
    );
    const below = Math.max(0.01, floor - 0.01);

    const { error } = await withRetries("place_bid below-min", 3, async () =>
      await client.rpc("place_bid", { p_auction_id: target.id, p_amount: below }),
    );
    const diag = `auction_id=${target.id} | floor=${floor} | tried=${below} | final=${describeError(error)}`;
    expectBusinessRuleError(error, /Bid must be at least/i, diag);
  });

  it("rejects a bid on the bidder's own auction with 'Cannot bid on your own auction'", async () => {
    // Any state — the self-owner check runs before start/end/state checks
    // in the RPC, so an ended or draft auction still triggers the rule.
    const { data: mine } = await withRetries("list self auctions", 3, async () =>
      await client
        .from("auctions")
        .select("id, listings!inner(seller_id)")
        .eq("listings.seller_id", bidderId!)
        .limit(5),
    );
    const target = (mine ?? [])[0] as { id: string } | undefined;

    if (!target) {
      console.warn("[place-bid edge] test bidder owns no auctions — skipping self-bid probe");
      return;
    }

    const { error } = await withRetries("place_bid self", 3, async () =>
      await client.rpc("place_bid", { p_auction_id: target.id, p_amount: 10 }),
    );
    const diag = `auction_id=${target.id} | final=${describeError(error)}`;
    expectBusinessRuleError(error, /Cannot bid on your own auction/i, diag);
  });

  it("rejects a bid on an ended auction with 'Auction has ended' (or closed/not-found if already reaped)", async () => {
    // Prefer a truly ended live-state auction; fall back to any state whose
    // ends_at is in the past, since the RPC will still reach an appropriate
    // terminal rule (`ended`, `closed`, or the state-based `is closed`).
    const nowIso = new Date().toISOString();
    const { data: ended } = await withRetries("list ended auctions", 3, async () =>
      await client
        .from("auctions")
        .select("id, state, ends_at, listings!inner(seller_id)")
        .lt("ends_at", nowIso)
        .limit(20),
    );
    const target = (ended ?? []).find((a: {
      listings?: { seller_id?: string } | Array<{ seller_id?: string }>;
    }) => {
      const l = Array.isArray(a.listings) ? a.listings[0] : a.listings;
      return l?.seller_id && l.seller_id !== bidderId;
    }) as { id: string; state: string; ends_at: string } | undefined;

    if (!target) {
      console.warn("[place-bid edge] no ended auction available — skipping ended-auction probe");
      return;
    }

    const { error } = await withRetries("place_bid ended", 3, async () =>
      await client.rpc("place_bid", { p_auction_id: target.id, p_amount: 10 }),
    );
    const diag = `auction_id=${target.id} | state=${target.state} | ends_at=${target.ends_at} | final=${describeError(error)}`;
    // Depending on the reaper cadence the RPC may fire "has ended" (state
    // still live, ends_at past) or "is closed" (state already flipped).
    expectBusinessRuleError(error, /Auction (has ended|is closed|not found)/i, diag);
  });
});

// ---------- Layer 4: proxy bidding + auction close edge cases ----------
//
// The place_bid RPC also implements proxy bidding (p_max_amount) and an
// anti-snipe extension when the auction is within 5 minutes of close.
// These paths hit different branches in the SECURITY DEFINER function —
// they were NOT covered by the earlier edge-case suite. This layer proves
// that every proxy + close branch we can reach in a read-only integration
// still never surfaces an RLS-shaped error, and that when the RPC does
// reject it is with a recognized business rule.
//
// We deliberately avoid mutating auctions (no seeded data): we submit
// amounts that intentionally fail the rules layer, so no bid persists,
// but the code path still reaches proxy resolution / close checks under
// the caller's identity — which is exactly what the original incident
// masked with RLS 42501.

type AuctionRow = {
  id: string;
  current_bid: number | null;
  starting_bid: number;
  min_increment: number;
  ends_at: string;
  state: string;
  listings?: { seller_id?: string } | Array<{ seller_id?: string }>;
};

async function pickLiveAuction(
  client: SupabaseClient,
  bidderId: string,
  label: string,
): Promise<AuctionRow | undefined> {
  const { data } = await withRetries(`list live for ${label}`, 3, async () =>
    await client
      .from("auctions")
      .select("id, current_bid, starting_bid, min_increment, ends_at, state, listings!inner(seller_id)")
      .eq("state", "live")
      .gt("ends_at", new Date().toISOString())
      .limit(20),
  );
  return (data ?? []).find((a: AuctionRow) => {
    const l = Array.isArray(a.listings) ? a.listings[0] : a.listings;
    return l?.seller_id && l.seller_id !== bidderId;
  }) as AuctionRow | undefined;
}

describe.skipIf(!liveEnabled)("place_bid RPC proxy bidding + auction close edge cases", () => {
  let client: SupabaseClient;
  let bidderId: string | null = null;

  beforeAll(async () => {
    client = authedClient();
    const { data, error } = await withRetries("sign-in (proxy/close)", 3, async () => {
      const res = await client.auth.signInWithPassword({ email: email!, password: password! });
      const err = res.error
        ? { message: res.error.message, status: (res.error as { status?: number }).status }
        : null;
      return { data: res.data, error: err };
    });
    expect(error, `sign-in failed after retries: ${describeError(error)}`).toBeNull();
    bidderId = data.user?.id ?? null;
    expect(bidderId, "sign-in returned no user id").toBeTruthy();
  });

  it("proxy: max equal to amount below floor is rejected by the min-increment rule, not RLS", async () => {
    // p_max_amount === p_amount is the "single-shot" proxy shape. Set both
    // below the floor: the RPC must reach the min-increment rule (a proxy
    // path), never RLS. This exercises the p_max_amount validation branch
    // before the proxy resolution loop.
    const target = await pickLiveAuction(client, bidderId!, "proxy=amount");
    if (!target) {
      console.warn("[place-bid proxy] no eligible live auction — skipping proxy=amount probe");
      return;
    }
    const floor = Math.max(
      Number(target.current_bid ?? 0) + Number(target.min_increment ?? 1),
      Number(target.starting_bid ?? 0),
    );
    const below = Math.max(0.01, floor - 0.01);
    const { error } = await withRetries("place_bid proxy=amount", 3, async () =>
      await client.rpc("place_bid", {
        p_auction_id: target.id,
        p_amount: below,
        p_max_amount: below,
      }),
    );
    const diag = `auction_id=${target.id} | floor=${floor} | tried=${below} | final=${describeError(error)}`;
    expectBusinessRuleError(error, /Bid must be at least/i, diag);
  });

  it("proxy: negative max_amount is rejected before it can reach the bids insert (no RLS)", async () => {
    // The RPC compares p_max_amount < p_amount. With a positive amount and
    // negative max, we deterministically hit "Max bid cannot be less than
    // bid amount" — not RLS, and no row is written.
    const target = await pickLiveAuction(client, bidderId!, "negative max");
    if (!target) {
      console.warn("[place-bid proxy] no eligible live auction — skipping negative-max probe");
      return;
    }
    const { error } = await withRetries("place_bid neg-max", 3, async () =>
      await client.rpc("place_bid", {
        p_auction_id: target.id,
        p_amount: 10,
        p_max_amount: -1,
      }),
    );
    const diag = `auction_id=${target.id} | final=${describeError(error)}`;
    expectBusinessRuleError(error, /Max bid cannot be less/i, diag);
  });

  it("proxy: null max_amount (plain bid) reaches the rules layer without RLS", async () => {
    // Explicit null p_max_amount is the classic non-proxy path. Bid below
    // the floor so nothing persists, but assert the branch runs cleanly:
    // no RLS, business rule fires.
    const target = await pickLiveAuction(client, bidderId!, "null max");
    if (!target) {
      console.warn("[place-bid proxy] no eligible live auction — skipping null-max probe");
      return;
    }
    const floor = Math.max(
      Number(target.current_bid ?? 0) + Number(target.min_increment ?? 1),
      Number(target.starting_bid ?? 0),
    );
    const below = Math.max(0.01, floor - 0.01);
    const { error } = await withRetries("place_bid null-max", 3, async () =>
      await client.rpc("place_bid", {
        p_auction_id: target.id,
        p_amount: below,
        p_max_amount: null,
      }),
    );
    const diag = `auction_id=${target.id} | floor=${floor} | tried=${below} | final=${describeError(error)}`;
    expectBusinessRuleError(error, /Bid must be at least/i, diag);
  });

  it("close: an auction whose ends_at just passed rejects with 'has ended' or 'is closed', never RLS", async () => {
    // Any auction whose ends_at is in the past should trigger either the
    // ended-check (if still `live`) or the closed-state check (if the
    // lifecycle worker has flipped it). Both are business rules — a
    // regression that returned RLS 42501 here is exactly what we're
    // protecting against.
    const nowIso = new Date().toISOString();
    const { data: closed } = await withRetries("list close-window auctions", 3, async () =>
      await client
        .from("auctions")
        .select("id, state, ends_at, listings!inner(seller_id)")
        .lt("ends_at", nowIso)
        .order("ends_at", { ascending: false })
        .limit(20),
    );
    const target = (closed ?? []).find((a: {
      listings?: { seller_id?: string } | Array<{ seller_id?: string }>;
    }) => {
      const l = Array.isArray(a.listings) ? a.listings[0] : a.listings;
      return l?.seller_id && l.seller_id !== bidderId;
    }) as { id: string; state: string; ends_at: string } | undefined;

    if (!target) {
      console.warn("[place-bid close] no ended auction available — skipping close probe");
      return;
    }

    // Also send a proxy max, so we exercise the close checks that run
    // BEFORE proxy resolution. If ordering ever regressed and the proxy
    // insert ran first, this would surface as an RLS error.
    const { error } = await withRetries("place_bid close-window", 3, async () =>
      await client.rpc("place_bid", {
        p_auction_id: target.id,
        p_amount: 10,
        p_max_amount: 1000,
      }),
    );
    const diag = `auction_id=${target.id} | state=${target.state} | ends_at=${target.ends_at} | final=${describeError(error)}`;
    expectBusinessRuleError(error, /Auction (has ended|is closed|not found)/i, diag);
  });

  it("close: a canceled/ended-state auction rejects with 'is closed', never RLS", async () => {
    // Explicitly target auctions the lifecycle worker has already flipped
    // into a terminal state. This hits the `state IN (...)` branch which
    // is separate from the `ends_at <= now()` branch above.
    const { data: terminal } = await withRetries("list terminal auctions", 3, async () =>
      await client
        .from("auctions")
        .select("id, state, ends_at, listings!inner(seller_id)")
        .in("state", ["ended_sold", "ended_no_reserve", "ended_unpaid", "canceled"])
        .limit(20),
    );
    const target = (terminal ?? []).find((a: {
      listings?: { seller_id?: string } | Array<{ seller_id?: string }>;
    }) => {
      const l = Array.isArray(a.listings) ? a.listings[0] : a.listings;
      return l?.seller_id && l.seller_id !== bidderId;
    }) as { id: string; state: string; ends_at: string } | undefined;

    if (!target) {
      console.warn("[place-bid close] no terminal-state auction available — skipping terminal-state probe");
      return;
    }

    const { error } = await withRetries("place_bid terminal-state", 3, async () =>
      await client.rpc("place_bid", {
        p_auction_id: target.id,
        p_amount: 10,
        p_max_amount: 500,
      }),
    );
    const diag = `auction_id=${target.id} | state=${target.state} | ends_at=${target.ends_at} | final=${describeError(error)}`;
    expectBusinessRuleError(error, /Auction (is closed|has ended|not found)/i, diag);
  });

  it("close: a not-yet-started (future starts_at) auction rejects cleanly, never RLS", async () => {
    // Scheduled auctions with a future starts_at hit the "has not started"
    // branch. Some deployments keep pre-live auctions in state='scheduled'
    // or state='live' with a future start; either way the RPC must reject
    // with a business rule.
    const nowIso = new Date().toISOString();
    const { data: scheduled } = await withRetries("list scheduled auctions", 3, async () =>
      await client
        .from("auctions")
        .select("id, state, starts_at, ends_at, listings!inner(seller_id)")
        .gt("starts_at", nowIso)
        .limit(20),
    );
    const target = (scheduled ?? []).find((a: {
      listings?: { seller_id?: string } | Array<{ seller_id?: string }>;
    }) => {
      const l = Array.isArray(a.listings) ? a.listings[0] : a.listings;
      return l?.seller_id && l.seller_id !== bidderId;
    }) as { id: string; state: string; starts_at: string; ends_at: string } | undefined;

    if (!target) {
      console.warn("[place-bid close] no scheduled auction available — skipping not-started probe");
      return;
    }

    const { error } = await withRetries("place_bid not-started", 3, async () =>
      await client.rpc("place_bid", {
        p_auction_id: target.id,
        p_amount: 10,
        p_max_amount: 500,
      }),
    );
    const diag = `auction_id=${target.id} | state=${target.state} | starts_at=${target.starts_at} | final=${describeError(error)}`;
    expectBusinessRuleError(
      error,
      /Auction (has not started|is closed|has ended|not found)/i,
      diag,
    );
  });
});

