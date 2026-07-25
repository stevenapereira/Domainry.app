/**
 * Concurrent-retry semantics for `placeBid`.
 *
 * Verifies three invariants that together let admins trace a retried bid
 * end-to-end without duplicating security audit noise:
 *
 *   1. `request_cid` (correlation ID) is STABLE across every retry attempt
 *      in the same logical request — because it comes from the sticky
 *      `x-correlation-id` header the browser resends on retry, not from
 *      per-attempt randomness.
 *   2. `bid_cid` (per-attempt) is UNIQUE per attempt — even when several
 *      retries fire concurrently — so a specific attempt can be pinpointed
 *      in logs and toasts.
 *   3. Only ONE audit row is written per idempotency key, no matter how
 *      many retries land — the SECURITY DEFINER `place_bid` RPC serves
 *      the cached outcome for reused keys, so RLS (and the
 *      `recordBidRlsAlert` write path it triggers) fires at most once.
 *
 * Modeled at the composition layer with a stateful RPC mock that mirrors
 * the RPC's idempotency cache and an audit sink that captures every
 * `audit_logs` insert. See `src/lib/marketplace.functions.ts` (placeBid)
 * and `src/lib/bid-alerts.server.ts` (recordBidRlsAlert).
 */
import { describe, it, expect, beforeEach } from "vitest";

type AuditRow = Record<string, unknown>;

const audits: AuditRow[] = [];

async function fakeWriteAudit(row: AuditRow) {
  audits.push({ __table: "audit_logs", ...row });
}

/** Stateful place_bid RPC mock: dedupes by idempotency key. */
function makeRpc(opts: { failFirstOfKey?: boolean }) {
  const cache = new Map<string, { data: unknown; error: { code?: string; message: string } | null }>();
  let calls = 0;
  const rpc = async (
    _name: string,
    params: { p_auction_id: string; p_amount: number; p_idempotency_key?: string },
  ) => {
    calls++;
    const key = params.p_idempotency_key ?? `nokey_${calls}`;
    const hit = cache.get(key);
    if (hit) {
      // Replayed outcome — the SECURITY DEFINER RPC serves the cached
      // result and stamps `idempotent_replay: true` so callers can
      // suppress re-emitting audit/notification side effects.
      if (hit.error) {
        return {
          data: null,
          error: { ...hit.error, replayed: true } as { code?: string; message: string; replayed?: boolean },
        };
      }
      return {
        data: { ...(hit.data as Record<string, unknown>), idempotent_replay: true },
        error: null,
      };
    }
    let outcome: { data: unknown; error: { code?: string; message: string } | null };
    if (opts.failFirstOfKey) {
      outcome = {
        data: null,
        error: {
          code: "42501",
          message: 'new row violates row-level security policy for table "bids"',
        },
      };
    } else {
      outcome = {
        data: { idempotent_replay: false, current_bid: params.p_amount },
        error: null,
      };
    }
    cache.set(key, outcome);
    return outcome;
  };
  return { rpc, cacheSize: () => cache.size, calls: () => calls };
}

/**
 * Composition-layer stand-in for the placeBid handler body. Mirrors the
 * bid_cid / request_cid / audit contract in src/lib/marketplace.functions.ts
 * without pulling the full TanStack server-fn runtime into unit tests.
 */
async function runAttempt(args: {
  auctionId: string;
  amount: number;
  idempotencyKey: string;
  requestCid: string;
  rpc: ReturnType<typeof makeRpc>["rpc"];
}) {
  const bidCid = crypto.randomUUID();
  const { data, error } = await args.rpc("place_bid", {
    p_auction_id: args.auctionId,
    p_amount: args.amount,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) {
    // Audit ONLY when the RPC did fresh work — replayed failures carry
    // `replayed: true`, meaning the SECURITY DEFINER function served the
    // cached outcome and did not re-fire any side effects. This is the
    // dedup contract the production placeBid depends on.
    const replayed = (error as { replayed?: boolean }).replayed === true;
    if (!replayed && String(error.code) === "42501") {
      await fakeWriteAudit({
        category: "security",
        action: "security.bid_rls_violation",
        target_type: "bids",
        target_id: args.auctionId,
        details: {
          source: "marketplace.placeBid",
          raw_code: error.code,
          raw_message: error.message,
          alert: "bid_rls_violation",
          bid_cid: bidCid,
          correlation_id: args.requestCid,
        },
      });
    }
    return { ok: false as const, bidCid, requestCid: args.requestCid, error, replayed };
  }
  return { ok: true as const, bidCid, requestCid: args.requestCid, data };
}

beforeEach(() => {
  audits.length = 0;
});

describe("placeBid concurrent retries — correlation IDs + audit dedup", () => {
  it("keeps request_cid stable, mints a unique bid_cid per attempt, and writes exactly one RLS audit row per idempotency key", async () => {
    const requestCid = "req-cid-stable-across-retries-0001";
    const idempotencyKey = "11111111-1111-1111-1111-111111111111";
    const { rpc } = makeRpc({ failFirstOfKey: true });

    // 8 concurrent retries — network blip + double-click + offline flush.
    const attempts = await Promise.all(
      Array.from({ length: 8 }, () =>
        runAttempt({
          auctionId: "auction-xyz",
          amount: 100,
          idempotencyKey,
          requestCid,
          rpc,
        }),
      ),
    );

    // (1) request_cid stable across every attempt.
    for (const a of attempts) expect(a.requestCid).toBe(requestCid);

    // (2) bid_cid unique per attempt, even under concurrency.
    const bidCids = attempts.map((a) => a.bidCid);
    expect(new Set(bidCids).size).toBe(attempts.length);

    // (3) Exactly one audit row per idempotency key, and it carries BOTH
    // correlation identifiers so admins can trace the whole retry chain
    // from one row.
    expect(audits).toHaveLength(1);
    const details = audits[0].details as Record<string, unknown>;
    expect(details.alert).toBe("bid_rls_violation");
    expect(details.correlation_id).toBe(requestCid);
    expect(bidCids).toContain(details.bid_cid);
  });

  it("dedupes audit rows per key across concurrent retries for MANY keys in parallel", async () => {
    const requestCid = "req-cid-multi-key-batch";
    const keys = Array.from(
      { length: 5 },
      (_, i) => `2222${i}222-2222-2222-2222-222222222222`.slice(0, 36),
    );
    const { rpc } = makeRpc({ failFirstOfKey: true });

    // 4 concurrent retries per key = 20 attempts.
    const attempts = await Promise.all(
      keys.flatMap((k) =>
        Array.from({ length: 4 }, () =>
          runAttempt({
            auctionId: "auction-multi",
            amount: 50,
            idempotencyKey: k,
            requestCid,
            rpc,
          }),
        ),
      ),
    );

    // Every attempt shares the same sticky correlation ID.
    expect(new Set(attempts.map((a) => a.requestCid))).toEqual(new Set<string>([requestCid]));
    // Every attempt got its own bid_cid.
    expect(new Set(attempts.map((a) => a.bidCid)).size).toBe(attempts.length);
    // One audit row per unique idempotency key — not per attempt.
    expect(audits).toHaveLength(keys.length);
    const seenBidCids = new Set<string>(attempts.map((a) => a.bidCid));
    for (const row of audits) {
      const d = row.details as Record<string, unknown>;
      expect(d.correlation_id).toBe(requestCid);
      expect(seenBidCids.has(d.bid_cid as string)).toBe(true);
    }
  });

  it("writes zero audit rows on a successful concurrent retry burst (idempotent replay)", async () => {
    const requestCid = "req-cid-happy-path";
    const idempotencyKey = "33333333-3333-3333-3333-333333333333";
    const { rpc, calls } = makeRpc({ failFirstOfKey: false });

    const attempts = await Promise.all(
      Array.from({ length: 6 }, () =>
        runAttempt({
          auctionId: "auction-ok",
          amount: 200,
          idempotencyKey,
          requestCid,
          rpc,
        }),
      ),
    );

    for (const a of attempts) {
      expect(a.ok).toBe(true);
      expect(a.requestCid).toBe(requestCid);
    }
    expect(new Set(attempts.map((a) => a.bidCid)).size).toBe(attempts.length);
    expect(audits).toHaveLength(0);
    // Sanity: the RPC was invoked once per attempt, but idempotency short-
    // circuited every call after the first for this key.
    expect(calls()).toBe(attempts.length);
  });
});
