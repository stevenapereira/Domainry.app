# Security suppressions

`allowlist.json` temporarily accepts specific high/critical advisories that
`bun audit` would otherwise fail on. It is consumed by
`scripts/audit-allowlist.mjs` in the `Dependency Audit` CI workflow.

## Rules

- Every entry MUST have `reason` and `expires` (YYYY-MM-DD, UTC).
- Match on `advisoryId` (GHSA id) OR on `package` + `cve` pair.
- Expired entries FAIL the build — that is intentional, it forces review.
- Stale entries that match nothing produce a CI warning; delete them.
- Keep the list small. Prefer upgrading the dependency over suppressing.

## Example

```json
{
  "suppressions": [
    {
      "advisoryId": "GHSA-xxxx-xxxx-xxxx",
      "reason": "No fix upstream; not reachable from our code path (see #1234).",
      "expires": "2026-03-31",
      "owner": "security@domainry"
    },
    {
      "package": "some-transitive",
      "cve": "CVE-2025-12345",
      "reason": "Waiting on parent package bump.",
      "expires": "2026-02-15"
    }
  ]
}
```

## Service-role usage scanner

`scripts/scan-service-role.mjs` fails CI when any file under `src/` (excluding
`*.server.ts` and `src/integrations/**`) references `supabaseAdmin` or imports
`@/integrations/supabase/client.server` without a matching entry in
`.security/service-role-allowlist.json`.

When the scanner flags a file:
1. Prefer refactoring to `context.supabase` (RLS-scoped authenticated client).
2. If service_role is truly required (auth-admin, verified webhooks, cross-user
   admin analytics), add an entry with `path`, `reason`, `owner`, and an
   `expires` date (YYYY-MM-DD) that forces periodic re-review.

Expired entries fail the build. Stale entries (allowlisted paths with no
matching usage) emit a warning — please prune them.

Run locally: `node scripts/scan-service-role.mjs`
