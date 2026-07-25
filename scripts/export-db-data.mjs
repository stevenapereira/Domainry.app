#!/usr/bin/env node
// Domainry — data exporter.
// Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node export-db-data.mjs ./db-export
//
// Dumps every public table to <outDir>/<table>.json using the Supabase REST API
// with the service_role key (bypasses RLS). Paginates 1000 rows at a time.

import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const outDir = process.argv[2] || "./db-export";

if (!url || !key) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

// Every table in public. Keep in sync with the schema in supabase/migrations/.
const TABLES = [
  "affiliate_postback_logs","affiliate_validation_runs","analytics_events","app_user_connections",
  "auction_events","auction_notifications","auctions","audit_filter_presets","audit_logs",
  "backup_event_log","backup_progress","backup_retention_runs","banner_paid_slot_audit",
  "banner_rotation_audit","banner_simulator_presets","bid_failure_log","bid_idempotency",
  "bidder_bans","bids","blog_categories","blog_news_runs","blog_post_metrics",
  "blog_post_reactions","blog_posts","content_flags","credential_reencrypt_jobs",
  "domain_category_defs","domain_valuation_history","domain_watches","drop_clicks",
  "drop_favorites","drop_source_run_stages","drop_source_runs","drop_source_settings",
  "dropped_domain_checks","dropped_domains","faqs","favorite_snapshots","favorites",
  "feature_flags","homepage_banner_slots","homepage_banner_slots_history",
  "humbleworth_upstream_events","issue_reports","listing_metric_events","listing_metrics",
  "listing_promotions","listings","loader_failure_logs","marketing_pages","membership_tiers",
  "messages","metrics_overview_snapshots","offers","orders","page_visibility",
  "path_redirects","platform_settings","profiles","promotion_addons",
  "public_drops_refresh_logs","rate_limits","release_log","rentals","restore_progress",
  "sbom_snapshots","seller_badges","seo_overrides","seo_reports","site_content",
  "smoke_check_runs","spam_keywords","ticker_click_events","user_domain_import_batches",
  "user_domains","user_memberships","user_notifications","user_registrar_connections",
  "user_roles","user_viewdns_keys","watch_alerts","webhook_events",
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

mkdirSync(outDir, { recursive: true });

const PAGE = 1000;
let totalRows = 0;
let totalTables = 0;

for (const table of TABLES) {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase.from(table).select("*").range(from, from + PAGE - 1);
    if (error) {
      console.error(`! ${table}: ${error.message}`);
      break;
    }
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  writeFileSync(join(outDir, `${table}.json`), JSON.stringify(rows, null, 2));
  console.log(`✓ ${table.padEnd(40)} ${rows.length} rows`);
  totalRows += rows.length;
  totalTables += 1;
}

console.log(`\nDone. ${totalRows} rows across ${totalTables} tables → ${outDir}`);
