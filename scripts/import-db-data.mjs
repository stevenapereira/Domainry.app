#!/usr/bin/env node
// Domainry — data importer.
// Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node import-db-data.mjs ./db-export
//
// Reads every <table>.json produced by export-db-data.mjs and upserts rows in
// batches of 500 via the Supabase REST API using the service_role key.
//
// IMPORTANT ORDERING: this script tries to import tables in a dependency-safe
// order. If you added new tables, extend LOAD_ORDER accordingly.
//
// If a row fails because a foreign key isn't loaded yet, re-run the script —
// upserts are idempotent (on primary key conflict, it updates).

import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const inDir = process.argv[2] || "./db-export";

if (!url || !key) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

// Dependency-ordered. Parents first, then children.
const LOAD_ORDER = [
  // roles & profiles first — everything else FKs to auth.users indirectly
  "profiles","user_roles","user_memberships","membership_tiers","promotion_addons",
  "spam_keywords","domain_category_defs","faqs","blog_categories","platform_settings",
  "site_content","page_visibility","marketing_pages","feature_flags","path_redirects",
  // listings & auctions
  "listings","listing_metrics","listing_metric_events","listing_promotions",
  "auctions","auction_events","auction_notifications","bids","bid_idempotency","bid_failure_log",
  "bidder_bans","offers","orders","rentals","favorites","favorite_snapshots",
  // drops
  "dropped_domains","dropped_domain_checks","drop_clicks","drop_favorites",
  "drop_source_settings","drop_source_runs","drop_source_run_stages",
  "credential_reencrypt_jobs","public_drops_refresh_logs",
  // blog
  "blog_posts","blog_post_metrics","blog_post_reactions","blog_news_runs",
  // banner
  "homepage_banner_slots","homepage_banner_slots_history",
  "banner_paid_slot_audit","banner_rotation_audit","banner_simulator_presets",
  // watches
  "domain_watches","watch_alerts",
  // seller badges & connections
  "seller_badges","app_user_connections","user_registrar_connections","user_viewdns_keys",
  "user_domains","user_domain_import_batches",
  // audit / logs / metrics
  "analytics_events","audit_logs","audit_filter_presets","content_flags","issue_reports",
  "loader_failure_logs","messages","user_notifications","ticker_click_events",
  "rate_limits","release_log","seo_overrides","seo_reports","smoke_check_runs",
  "webhook_events","affiliate_postback_logs","affiliate_validation_runs",
  "humbleworth_upstream_events","domain_valuation_history","sbom_snapshots",
  "backup_event_log","backup_progress","backup_retention_runs","restore_progress",
  "metrics_overview_snapshots",
];

const supabase = createClient(url, key, {
  auth: { persistSession: false },
  global: {
    fetch: (input, init) => {
      const h = new Headers(init?.headers);
      if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
      h.set("apikey", key);
      return fetch(input, { ...init, headers: h });
    },
  },
});

const BATCH = 500;
const filesPresent = new Set(readdirSync(inDir).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")));

// Extra tables found on disk but not in LOAD_ORDER get loaded last.
const extras = [...filesPresent].filter((t) => !LOAD_ORDER.includes(t));
const order = [...LOAD_ORDER.filter((t) => filesPresent.has(t)), ...extras];

let totalRows = 0;

for (const table of order) {
  const path = join(inDir, `${table}.json`);
  if (!existsSync(path)) continue;
  const rows = JSON.parse(readFileSync(path, "utf8"));
  if (rows.length === 0) {
    console.log(`- ${table.padEnd(40)} (empty)`);
    continue;
  }
  let ok = 0;
  let failed = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const { error } = await supabase.from(table).upsert(chunk, { onConflict: "id", ignoreDuplicates: false });
    if (error) {
      // Try again without an explicit conflict target (some tables have composite PKs)
      const { error: e2 } = await supabase.from(table).upsert(chunk);
      if (e2) {
        failed += chunk.length;
        console.error(`  ! ${table} batch @${i}: ${e2.message}`);
        continue;
      }
    }
    ok += chunk.length;
  }
  console.log(`✓ ${table.padEnd(40)} ${ok}/${rows.length} rows${failed ? ` (${failed} failed)` : ""}`);
  totalRows += ok;
}

console.log(`\nDone. Imported ${totalRows} rows.`);
console.log(`If any FK errors appeared, re-run this script — upserts are idempotent.`);
