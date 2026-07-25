import { describe, it, expect } from "vitest";
import { retryRulesetBanner } from "./place-bid-rls.regression.test";

/**
 * Snapshot the exact multi-line format of retryRulesetBanner().
 *
 * This banner is embedded verbatim in every failing place_bid regression
 * output an operator sees in CI logs. If the wording, ordering, alignment,
 * or the list of rules/patterns/statuses drifts, on-call readability of
 * failures degrades silently. Locking the output with a snapshot forces
 * anyone changing the ruleset to update the snapshot in the same PR — and
 * therefore to look at what CI failures will now say.
 *
 * When the ruleset is intentionally updated, re-run with `-u` to accept
 * the new snapshot and eyeball the diff to confirm readability is preserved.
 */
describe("retryRulesetBanner", () => {
  it("matches the locked format", () => {
    expect(retryRulesetBanner()).toMatchInlineSnapshot(`
      "retry-ruleset (precedence, first match wins):
        1. RLS       -> fail-fast   (code=42501 OR /row-level security/i)
        2. business  -> fail-fast   (message matches: auction-not-found, auction-closed, auction-ended, auction-not-started, self-bid, bidder-banned, amount-not-positive, max-below-amount, below-min-increment, not-authenticated)
        3. status    -> retry       (HTTP: 408, 425, 429, 500, 502, 503, 504, 522, 524)
        4. sqlstate  -> retry       (PG: 08000, 08001, 08003, 08004, 08006, 40001, 40P01, 53300, 53400, 57P01, 57P02, 57P03, XX000)
        5. text      -> retry       (message/thrown matches: fetch-failed, network-error, econnreset, etimedout, enotfound, eai-again, socket-hang-up, request-timeout, timeout-error, bad-gateway, service-unavailable, gateway-timeout, upstream-transient)
        6. unknown   -> fail-fast   (nothing above matched)"
    `);
  });

  it("is deterministic across invocations", () => {
    expect(retryRulesetBanner()).toBe(retryRulesetBanner());
  });
});
