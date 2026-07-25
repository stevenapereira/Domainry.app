# Domainry

## CI secrets: live `place_bid` RLS regression test

The RLS integration workflow (`.github/workflows/rls-tests.yml`) always runs
the source-contract assertions in
`src/lib/__tests__/place-bid-rls.regression.test.ts`. The **live authenticated
probe** in the same file only runs when both of the following GitHub Actions
secrets are configured on the repository (Settings → Secrets and variables →
Actions → *Repository secrets*).

| Secret | Required | Format | Notes |
| --- | --- | --- | --- |
| `SUPABASE_URL` | yes | Full HTTPS URL, e.g. `https://yjefmrekoiwjjbmlqchg.supabase.co` | No trailing slash. |
| `SUPABASE_PUBLISHABLE_KEY` | yes | Publishable / anon key starting with `sb_publishable_` (or a legacy `eyJ…` anon JWT) | **Never** paste the `service_role` key here — the workflow fails fast if it matches `SUPABASE_SERVICE_ROLE_KEY`. |
| `APP_BASE_URL` | yes | Full HTTPS URL of the deployed app, e.g. `https://domainry.lovable.app` | Used by the broader RLS suite. |
| `TEST_BIDDER_EMAIL` | optional (enables live probe) | Email of a real, confirmed auth user, e.g. `bidder+ci@example.com` | Must be able to sign in with password auth. |
| `TEST_BIDDER_PASSWORD` | optional (enables live probe) | Plaintext password for `TEST_BIDDER_EMAIL` | Use a dedicated CI-only account; rotate periodically. |

Behaviour:

- **Both `TEST_BIDDER_EMAIL` and `TEST_BIDDER_PASSWORD` set** → the workflow
  logs `place_bid live authenticated probe: ENABLED` and calls the
  `place_bid` RPC as that user. The test intentionally submits a below-minimum
  amount so no real bid is recorded; it only asserts that the response is
  never an RLS-shaped error (`code 42501` / `row-level security…`).
- **Either secret missing** → the live probe is skipped with a notice; the
  source-contract assertions still run and still gate the fix.
- **`SUPABASE_SERVICE_ROLE_KEY` accidentally equal to the publishable key** →
  the workflow errors out before any tests run. This is intentional.

The CI-only bidder account should be a non-admin user with no listings of
its own, so it can always find an eligible live auction owned by someone
else to probe against.
