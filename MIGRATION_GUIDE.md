# Domainry — Full Backup & Migration Guide

This bundle is a complete, portable backup of the Domainry application. It contains everything you need to run the site off Lovable on any provider that supports Node/Bun and Postgres (Supabase, self-hosted Postgres, Neon, Railway, Fly, Render, Cloudflare Workers + Hyperdrive, Vercel + Supabase, etc.).

## What's in this bundle

- `domainry-source.tar.gz` — the full application source tree (no `node_modules`, no `.git`).
  - `src/` — TanStack Start app (routes, components, server functions, libs).
  - `supabase/migrations/` — **152 SQL migrations** = the entire database schema, RLS policies, triggers, functions, cron jobs and grants. This IS your schema backup.
  - `scripts/` — CI/audit/SBOM/redaction tooling.
  - `e2e/` — Playwright end-to-end tests.
  - `public/`, `styles.css`, `vite.config.ts`, `package.json`, etc.
- `export-db-data.mjs` — a data-export script (below) that dumps every public table to JSON using the Supabase REST API.
- `import-db-data.mjs` — a companion importer that restores that JSON into a fresh Supabase/Postgres instance.
- `MIGRATION_GUIDE.md` — this file.

The tech stack is:

- **Frontend/SSR**: TanStack Start v1 (React 19, Vite 7)
- **Styling**: Tailwind v4 (via `src/styles.css`)
- **Backend**: TanStack `createServerFn` + server routes under `src/routes/api/`
- **Database/Auth**: Supabase (Postgres 15 + Auth + Storage + pg_cron + pg_net + vault)
- **Payments**: Stripe (Embedded Checkout)
- **AI / valuations**: Lovable AI Gateway, Humbleworth, Firecrawl
- **Deploy target on Lovable**: Cloudflare Workers (via Nitro)

---

## 1. Prerequisites on the new host

1. **Postgres 15+ with the following extensions** (Supabase includes all of these):
   - `pgcrypto`, `uuid-ossp`, `pg_cron`, `pg_net`, `supabase_vault`, `pg_stat_statements`.
   If you self-host Postgres, install `pg_cron` and `pg_net`; otherwise migrate any cron jobs to an external scheduler (see §6).
2. **A Supabase project** is the fastest path. Create one at https://supabase.com/dashboard. If you go non-Supabase you'll have to reimplement Auth (see §7).
3. **Node 20+ or Bun 1.1+** on your build/deploy host.
4. **A hosting provider** that can run a TanStack Start / Nitro build. Cloudflare Workers, Vercel, Netlify, Fly.io, Render, and plain Node all work.
5. **Stripe account** (test + live keys) if you want payments.

---

## 2. Restore the source code

```bash
mkdir domainry && cd domainry
tar xzf ../domainry-source.tar.gz
bun install     # or: npm install
```

Sanity-check:

```bash
bun run typecheck
bun run build:dev
```

If typecheck passes and the dev build produces `dist/`, the code is intact.

---

## 3. Restore the database schema

The `supabase/migrations/` directory is the **canonical schema**. There are 152 migrations that must be applied in filename order.

### Option A — Supabase (recommended)

```bash
# once
npm i -g supabase

# link to your new project
supabase login
supabase link --project-ref <YOUR-NEW-PROJECT-REF>

# push every migration
supabase db push
```

That single `db push` creates every table, RLS policy, function, trigger, grant, and cron job.

### Option B — plain Postgres

```bash
export DATABASE_URL="postgres://user:pass@host:5432/db"
for f in $(ls supabase/migrations/*.sql | sort); do
  echo "== applying $f"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"
done
```

Any migration referencing `cron.*`, `net.*`, or `vault.*` requires those extensions. If you don't have them, comment out the offending blocks (they're isolated to cron scheduling and the `credential-crypto` layer).

---

## 4. Export & restore the row data

Schema alone doesn't include your listings, users, drops, banners, blog posts, orders, etc. Use the two scripts included in this bundle.

### 4a. Export from the current Lovable Cloud DB

You need a **service_role key** from your current Supabase project. On Lovable Cloud that key is not user-visible, so run this from a machine that already holds it (or ask Lovable support to export a `pg_dump` — see §4c).

```bash
export SUPABASE_URL="https://<current-project>.supabase.co"
export SUPABASE_SERVICE_ROLE_KEY="<current service_role key>"
node export-db-data.mjs ./db-export
```

You'll get one JSON file per table under `./db-export/`.

### 4b. Import into the new DB

```bash
export SUPABASE_URL="https://<new-project>.supabase.co"
export SUPABASE_SERVICE_ROLE_KEY="<new service_role key>"
node import-db-data.mjs ./db-export
```

The importer:

- Disables triggers per table during load (via RPC — see comments in the script)
- Preserves UUIDs / created_at
- Skips `auth.*`, `storage.*`, `vault.*`, `cron.*` (see §4c/§5).

### 4c. Copy `auth.users`

`auth.users` lives in the `auth` schema, which Supabase treats as sacred and which you must NOT rewrite from userland. Two options:

1. **Best**: Ask Lovable support / Supabase support for a `pg_dump --schema=auth --data-only` of your project; restore it into the new one with `psql`. Passwords, providers, refresh tokens all come across.
2. **Fallback**: Have users go through "Forgot password" on the new site. Their `profiles` / `user_roles` rows will still be there (imported in §4b) once you re-create the auth user with the same UUID via the Supabase Admin API. Script sketch:

```js
await supabaseAdmin.auth.admin.createUser({
  id: profile.id,        // reuse existing UUID so FKs stay valid
  email: profile.email,
  email_confirm: true,
});
```

### 4d. Copy Supabase Storage buckets

If you use buckets (`avatars`, `blog-images`, `backups`, etc.):

```bash
supabase storage cp --recursive \
  --from "supabase://<old-ref>/<bucket>" \
  --to   "supabase://<new-ref>/<bucket>"
```

Or `aws s3 sync` between the two S3-compatible endpoints exposed by Supabase.

---

## 5. Environment variables

Create `.env` (server-only) and `.env.development` on the new host. Names come from `src/integrations/supabase/*.ts` and the various server functions.

**Required (client + server)**:

```
VITE_SUPABASE_URL=https://<new-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
VITE_SUPABASE_PROJECT_ID=<new-ref>
SUPABASE_URL=https://<new-ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_PROJECT_ID=<new-ref>
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...      # server-only, never expose
```

**Optional integrations** (only set what you use):

```
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
VITE_PAYMENTS_CLIENT_TOKEN=pk_live_...

LOVABLE_API_KEY=...                # for AI Gateway; or swap for OpenAI/Anthropic
OPENAI_API_KEY=...                 # if you replace Lovable AI Gateway
HUMBLEWORTH_API_URL=https://valuation.humbleworth.com/api/valuation
FIRECRAWL_API_KEY=fc-...
VIEWDNS_API_KEY=...

CRON_SECRET=<random 32+ char>      # required — every /api/public/hooks/* verifies x-cron-secret
WEBHOOK_SECRET=<random 32+ char>   # generic webhook signer
CREDENTIAL_ENC_KEY=<32-byte base64> # AES-256-GCM key for drop_source credentials
CREDENTIAL_ENC_KID=v1              # matches the KID stamped on encrypted rows

TURNSTILE_SECRET_KEY=...           # Cloudflare Turnstile bot protection
VITE_TURNSTILE_SITE_KEY=...

RESEND_API_KEY=re_...              # if you send transactional email
```

Generate secrets:

```bash
openssl rand -base64 32     # for CRON_SECRET / WEBHOOK_SECRET / CREDENTIAL_ENC_KEY
```

**IMPORTANT — `CREDENTIAL_ENC_KEY`**: this key decrypts the `drop_source_settings.credentials_encrypted` rows. If you don't move the original key over, all stored registrar credentials are unrecoverable and must be re-entered by an admin. Re-use the same value, or run the batched re-encryption job under Admin → Drop Sources → Credentials after switching keys.

---

## 6. Cron jobs & scheduled hooks

The database registers pg_cron jobs that call TanStack public API routes under `/api/public/hooks/*` with the `x-cron-secret` header. The most important:

| Job | Endpoint | Purpose |
|---|---|---|
| `refresh-metrics` | `/api/public/hooks/refresh-metrics` | 15-min metrics snapshot |
| `czds-import-daily` | `/api/public/hooks/czds-import` | ICANN CZDS zone import |
| `refresh-dropped-domains-daily` | `/api/public/hooks/refresh-drops` | Refresh drop feed |
| `banner-drops-takeover-activate` | `/api/public/hooks/drops-takeover` | Banner rotation |
| `blog-fetch-news` | `/api/public/hooks/blog-fetch-news` | Blog news ingestion |
| `backup-scheduled` | `/api/public/hooks/scheduled-backup` | DB backup |
| `czds-expiry-check-daily` | `/api/public/hooks/czds-expiry-check` | CZDS approval expiry alerts |
| `watch-alerts-scan` | `/api/public/hooks/watch-alerts-scan` | Domain watchlist emails |

After you push migrations, open Supabase → Database → Extensions → `pg_cron` and confirm the jobs exist. Then run these admin SQL functions to point them at YOUR new site URL:

```sql
select public.admin_set_backup_cron(true, '0 3 * * *', 'https://YOUR-DOMAIN/api/public/hooks/scheduled-backup', '<CRON_SECRET>');
select public.admin_set_czds_import_schedule('0 4 * * *', true, 3, 500, 25000);
select public.admin_set_drops_schedule('0 2 * * *', 500);
select public.admin_set_takeover_schedule(true,'0 6 * * *','0 22 * * *',6,1,'https://YOUR-DOMAIN/api/public/hooks/drops-takeover','<CRON_SECRET>');
select public.set_blog_news_cron('0 */4 * * *','https://YOUR-DOMAIN/api/public/hooks/blog-fetch-news','<CRON_SECRET>');
```

If your host doesn't have `pg_cron`, use any external scheduler (GitHub Actions cron, Cloudflare Cron Triggers, Vercel Cron, EasyCron) to hit the same URLs with `x-cron-secret: <CRON_SECRET>` on the same schedule.

---

## 7. Auth setup on the new project

In the new Supabase dashboard → **Authentication → Providers**:

- Enable **Email/password**. Disable "Confirm email" only if you want auto-confirm.
- Enable **Google**. Add your OAuth client ID/secret. Set the redirect URL to `https://YOUR-DOMAIN/auth/callback` and `https://<new-ref>.supabase.co/auth/v1/callback`.
- Enable **Leaked password protection** (HIBP) under Authentication → Providers → Email.

Then re-grant admin. On the new DB:

```sql
insert into public.user_roles (user_id, role)
values ('<your-uuid>', 'admin');
```

---

## 8. Stripe

1. Recreate products/prices in the new Stripe account, OR use the same Stripe account and just move the keys.
2. Update the webhook endpoint to `https://YOUR-DOMAIN/api/public/payments/webhook`. Copy the signing secret to `STRIPE_WEBHOOK_SECRET`.
3. Membership tiers live in `public.membership_tiers`; promotion add-ons in `public.promotion_addons`. Both are imported in §4b.

---

## 9. Building & deploying

The default build target is **Cloudflare Workers** via Nitro (see `vite.config.ts`). Change to any Nitro preset by passing it through `defineConfig`:

```ts
// vite.config.ts
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
export default defineConfig({
  tanstackStart: { server: { entry: "server" } },
  nitro: { preset: "node-server" },   // or 'vercel', 'netlify', 'cloudflare-pages', 'bun', 'fly'
});
```

Then:

```bash
bun run build
node .output/server/index.mjs        # for node-server preset
# or `wrangler deploy` for cloudflare
# or `vercel deploy` for vercel
```

DNS: point your domain at the new host. Update Supabase → Authentication → URL Configuration → **Site URL** and **Redirect URLs** to the new domain, or Google login will fail.

---

## 10. Post-migration verification checklist

Run in this order — every item should pass:

1. `bun run typecheck` — no errors.
2. `bun run build` — clean build.
3. `bun run test` — unit tests green.
4. `bun run test:e2e` — Playwright green (needs the app running).
5. Open `/` — homepage renders, banner scrolls, top drops load.
6. Open `/browse` — listings render.
7. Open `/drops` — dropped domains render, infinite scroll works.
8. Open `/auth` — email + Google both work; new signup lands on `/dashboard`.
9. Open `/admin/prepublish` — every check green (there are ~40 automated checks).
10. Open `/admin/smoke-checks` → Run all → every check green.
11. Place a test bid on an auction — no 401 / RLS error.
12. Post a test listing — DNS-verify flow shows.
13. Confirm cron: `select * from public.get_cron_health();` — no `failed` status.

---

## 11. What you own vs. what you'd need to rebuild

**Fully portable in this bundle** (nothing else needed):
- All application code, styles, components, routes
- Every server function and API route
- Complete database schema, RLS, triggers, grants
- All admin tools (Insights, SEO, Drop Sources, Backup, Prepublish, Smoke Checks, Bid Trace, SBOM, Cron Activity, Releases)
- CI workflows (SBOM signing, RLS tests, license scan, published-HTML scanner)
- Playwright E2E suite
- Design system tokens & Stevie chart theme

**Provider-specific — reconfigure on the new host**:
- Auth users & password hashes (see §4c)
- Supabase Storage bucket contents (see §4d)
- Stripe products, prices, webhook (see §8)
- OAuth Google client (Google Cloud Console)
- Custom domain DNS + TLS (new host)
- `pg_cron` jobs' target URLs (see §6)
- Secrets/API keys (see §5)

**Lovable-specific** (not needed off-platform):
- `.lovable/` directory (ignored)
- Lovable AI Gateway — swap `LOVABLE_API_KEY` for `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` and point `src/lib/*ai*` at the new endpoint.
- `@lovable.dev/vite-tanstack-config` / `@lovable.dev/mcp-js` — replace with the raw `@tanstack/react-start/plugin/vite` + `@tailwindcss/vite` + `nitro` setup if you want a clean-room fork.

---

## 12. Backups going forward

Once running elsewhere, use **either**:

- **Supabase automatic backups** (Point-in-Time Recovery on paid plans), plus this bundle for schema; or
- The **built-in Backup & Restore admin panel** at `/admin/backup`, which snapshots the database via `/api/public/hooks/scheduled-backup` and stores archives in a `backups` bucket. Configure retention under Admin → Backup → Retention.

Store `SUPABASE_SERVICE_ROLE_KEY`, `CREDENTIAL_ENC_KEY`, and `STRIPE_SECRET_KEY` in a password manager separately from this bundle. Losing `CREDENTIAL_ENC_KEY` = permanently losing stored registrar credentials.

---

## Support

- TanStack Start docs: https://tanstack.com/start
- Supabase docs: https://supabase.com/docs
- Stripe Embedded Checkout: https://stripe.com/docs/checkout/embedded/quickstart
- ICANN CZDS: https://czds.icann.org

Good luck with the move. Everything you need is in this archive.
