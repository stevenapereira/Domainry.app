/**
 * Integration: an RLS policy error on `bids` must trigger recordBidRlsAlert,
 * which writes a well-formed audit row that the admin Bid RLS Alerts page
 * surfaces as UNREAD.
 *
 * Layers verified:
 *
 * 1. `recordBidRlsAlert` (server helper) writes an `audit_logs` row with
 *    category=security, action=BID_RLS_AUDIT_ACTION, target_type=bids,
 *    and details containing the raw Postgres code (42501), the raw message,
 *    the source label, and the alert marker `bid_rls_violation`. We
 *    intercept `supabaseAdmin.from("audit_logs").insert(...)` to capture
 *    the exact payload writeAudit sends.
 *
 * 2. The admin page (`/admin/bid-rls-alerts`) treats a freshly-written row
 *    as UNREAD. We replay the mapping listBidRlsAlerts performs on the
 *    captured row, then run the same unread computation the page uses
 *    (rows.filter(r => r.created_at > lastSeen).length, or rows.length
 *    when no last-seen marker is stored). Both the "never visited" and
 *    "visited before the violation" cases must report the row as unread;
 *    "visited after" must not.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const inserted: Array<Record<string, unknown>> = [];

// Intercept the admin client writeAudit uses. Must be hoisted above the
// dynamic import of bid-alerts.server below.
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        inserted.push({ __table: table, ...row });
        return { data: null, error: null };
      },
    }),
  },
}));

beforeEach(() => {
  inserted.length = 0;
});

describe("RLS violation on bids → recordBidRlsAlert → admin unread", () => {
  it("writes a security audit row shaped for the admin page (with correlation IDs)", async () => {
    const { recordBidRlsAlert, BID_RLS_AUDIT_ACTION } = await import(
      "@/lib/bid-alerts.server"
    );

    // Shape of the exact error PostgREST returns when the bids RLS INSERT
    // policy denies a row (production incident that this alert exists for).
    const bidCid = "bid-cid-00000000-0000-0000-0000-000000000abc";
    const requestCid = "req-cid-00000000-0000-0000-0000-000000000def";
    await recordBidRlsAlert({
      auctionId: "auction-abc",
      actorId: "user-123",
      actorEmail: "bidder@example.com",
      rawCode: "42501",
      rawMessage:
        'new row violates row-level security policy for table "bids"',
      source: "marketplace.placeBid",
      bidCid,
      requestCid,
    });

    expect(inserted).toHaveLength(1);
    const row = inserted[0];
    expect(row.__table).toBe("audit_logs");
    expect(row.category).toBe("security");
    expect(row.action).toBe(BID_RLS_AUDIT_ACTION);
    expect(row.actor_id).toBe("user-123");
    expect(row.actor_email).toBe("bidder@example.com");
    expect(row.target_type).toBe("bids");
    expect(row.target_id).toBe("auction-abc");

    const details = row.details as Record<string, unknown>;
    expect(details.alert).toBe("bid_rls_violation");
    expect(details.source).toBe("marketplace.placeBid");
    expect(details.raw_code).toBe("42501");
    expect(details.raw_message).toMatch(/row-level security/i);
    // Correlation IDs must be persisted so admins can trace a specific bid
    // attempt across server logs, client toast, and this audit row.
    expect(details.bid_cid).toBe(bidCid);
    expect(details.correlation_id).toBe(requestCid);
  });

  it("appears as UNREAD in the admin page mapping + unread computation", async () => {
    const { recordBidRlsAlert, BID_RLS_AUDIT_ACTION } = await import(
      "@/lib/bid-alerts.server"
    );

    const beforeViolation = new Date(Date.now() - 60_000).toISOString();
    await recordBidRlsAlert({
      auctionId: "auction-xyz",
      actorId: "user-777",
      actorEmail: "attacker@example.com",
      rawCode: 42501,
      rawMessage: "row-level security policy",
      source: "auctions.placeBid",
    });

    // Replay what listBidRlsAlerts does when reading back the row and
    // filtering by action=BID_RLS_AUDIT_ACTION.
    expect(inserted[0].action).toBe(BID_RLS_AUDIT_ACTION);
    const persisted = {
      id: "audit-1",
      created_at: new Date().toISOString(),
      actor_id: inserted[0].actor_id as string | null,
      actor_email: inserted[0].actor_email as string | null,
      target_id: inserted[0].target_id as string | null,
      details: inserted[0].details as Record<string, unknown>,
    };
    const mapped = [{
      ...persisted,
      details: JSON.stringify(persisted.details),
    }];

    // Same expression the page uses to compute the unread count.
    const unreadWhenNeverVisited = mapped.length; // lastSeen == null branch
    const unreadWhenVisitedBefore = mapped.filter(
      (r) => r.created_at > beforeViolation,
    ).length;
    const unreadWhenVisitedAfter = mapped.filter(
      (r) => r.created_at > new Date(Date.now() + 60_000).toISOString(),
    ).length;

    expect(unreadWhenNeverVisited).toBe(1);
    expect(unreadWhenVisitedBefore).toBe(1);
    expect(unreadWhenVisitedAfter).toBe(0);

    // The stringified details survive the round-trip so the page can
    // JSON.parse them to render source/raw_code/raw_message cells.
    const parsed = JSON.parse(mapped[0].details) as Record<string, unknown>;
    expect(parsed.source).toBe("auctions.placeBid");
    expect(String(parsed.raw_code)).toBe("42501");
    expect(parsed.alert).toBe("bid_rls_violation");
  });
});
