// Multi-source drops scanner: Dynadot, GoDaddy Auctions, Sav, CZDS (stubbed).
// Reuses the existing Firecrawl candidate extractor from dropped-domains.server
// to keep normalization/dedupe rules identical to the Humbleworth scanner.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";
import type { Registrar } from "@/lib/dropped-domains.functions";

export type DropSourceId = "dynadot" | "godaddy_auctions" | "sav" | "czds";

export const DROP_SOURCES: {
  id: DropSourceId;
  label: string;
  urls: string[];
  docs: string;
  tos: string;
  what_pulls: string;
  what_not: string;
  seller_choice: string;
  disabled_reason?: string;
}[] = [
  {
    id: "dynadot",
    label: "Dynadot",
    urls: [
      "https://www.dynadot.com/market/aftermarket",
      "https://www.dynadot.com/market/auction/expired",
    ],
    docs: "https://www.dynadot.com/domain/api3.html",
    tos: "https://www.dynadot.com/terms_conditions.html",
    what_pulls:
      "Public Marketplace listings (Buy Now + Make Offer) and live expired-auction inventory.",
    what_not:
      "Private portfolios, unlisted names, seller drafts, and any domain the owner opted out of public syndication.",
    seller_choice:
      "Dynadot sellers opt in per domain when publishing to the marketplace. Names not publicly listed will not appear here.",
  },
  {
    id: "godaddy_auctions",
    label: "GoDaddy Auctions",
    urls: [
      "https://auctions.godaddy.com/beta/trpItemListing.aspx?miSearchType=featured",
      "https://auctions.godaddy.com/beta/trpItemListing.aspx?miSearchType=expiring",
      "https://auctions.godaddy.com/beta/trpItemListing.aspx?miSearchType=closeouts",
    ],
    docs: "https://developer.godaddy.com/",
    tos: "https://www.godaddy.com/legal/agreements/universal-terms-of-service-agreement",
    what_pulls:
      "Public GoDaddy Auctions catalog: expiring, closeouts, 7-day auctions, offer/counter-offer, and buy-now.",
    what_not:
      "Afternic-brokered names unless the seller also cross-listed to Auctions. Private aftermarket inquiries are not exposed.",
    seller_choice:
      "GoDaddy sellers choose a venue per domain (Auctions vs. Afternic vs. both). Only the Auctions surface is public.",
  },
  {
    id: "sav",
    label: "Sav",
    urls: [
      "https://www.sav.com/marketplace",
      "https://www.sav.com/auctions/expired",
    ],
    docs: "https://www.sav.com/apis",
    tos: "https://www.sav.com/terms",
    what_pulls:
      "Sav Marketplace (Buy Now + Offer) plus expired-drop auctions currently open for bidding.",
    what_not:
      "Private portfolios, escrow-only deals, or names an owner has delisted.",
    seller_choice:
      "Sav sellers opt in per domain when publishing to the marketplace or auctioning a drop.",
  },
  {
    id: "czds",
    label: "ICANN CZDS (Zone Files)",
    urls: [],
    docs: "https://czds.icann.org/",
    tos: "https://czds.icann.org/terms-and-conditions",
    what_pulls:
      "Raw zone files: every currently-registered domain in an approved TLD. Registration data only — NOT for-sale data.",
    what_not:
      "Any pricing, auction, or sale information. CZDS tells you a name exists, not whether it is available.",
    seller_choice:
      "N/A — this is a registry-operator feed, not a marketplace.",
    disabled_reason:
      "Requires ICANN approval per TLD. Apply at https://czds.icann.org/ then contact support to enable.",
  },
];

const RATE_LIMIT_ACTION_PREFIX = "drop_source_scan:";

export function registrarForDropSource(source: DropSourceId): Registrar | null {
  switch (source) {
    case "dynadot":
      return "dynadot";
    case "godaddy_auctions":
      return "godaddy";
    case "sav":
      return "sav";
    case "czds":
      return null;
  }
}

/** Run one source's scan: scrape its public feed URLs, diff, upsert, log. */
export const runDropSourceScan = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z.object({
      source: z.enum(["dynadot", "godaddy_auctions", "sav", "czds"]),
      retryOfRunId: z.string().uuid().optional(),
    }).parse(raw),
  )
  .handler(async ({ data, context }) => {
    const cfg = DROP_SOURCES.find((s) => s.id === data.source)!;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Setting enabled? & CZDS stub gate.
    const { data: setting } = await supabaseAdmin
      .from("drop_source_settings")
      .select("enabled")
      .eq("source", data.source)
      .maybeSingle();
    if (!setting?.enabled) {
      throw new Error(`Source '${cfg.label}' is disabled in settings.`);
    }
    if (data.source === "czds") {
      throw new Error(
        "CZDS is not yet configured. Apply for ICANN zone file access at https://czds.icann.org/ first.",
      );
    }

    // If this is an explicit retry of a failed run, validate the parent
    // exists, matches the same source, and actually failed. Retries bypass
    // the 5-minute rate limit so a one-click retry works immediately after
    // a failure — the parent-run check is the throttle.
    let parentRunId: string | null = null;
    if (data.retryOfRunId) {
      const { data: parent, error: parentErr } = await supabaseAdmin
        .from("drop_source_runs")
        .select("id, source, status")
        .eq("id", data.retryOfRunId)
        .maybeSingle();
      if (parentErr || !parent) throw new Error("Original run not found");
      if (parent.source !== data.source) throw new Error("Source mismatch on retry");
      if (parent.status !== "failed" && parent.status !== "partial") {
        throw new Error("Only failed or partial runs can be retried");
      }
      parentRunId = parent.id;
    } else {
      // Per-source rate limit: 1 manual run / 5 min (skipped for retries).
      const { data: rlOk } = await supabaseAdmin.rpc("check_rate_limit", {
        p_identifier: `admin:${context.userId}`,
        p_action: `${RATE_LIMIT_ACTION_PREFIX}${data.source}`,
        p_max_count: 1,
        p_window_seconds: 300,
      });
      if (rlOk === false) {
        throw new Error("Rate limit: one scan per source every 5 minutes.");
      }
    }

    const correlationId = crypto.randomUUID();
    const { data: runRow, error: runErr } = await supabaseAdmin
      .from("drop_source_runs")
      .insert({
        source: data.source,
        correlation_id: correlationId,
        status: "running",
        triggered_by: context.userId,
        stage: "queued",
        stage_detail: parentRunId ? "Retrying previous run" : "Preparing scan",
        progress_current: 0,
        progress_total: 0,
        retry_of_run_id: parentRunId,
      })
      .select("id")
      .single();
    if (runErr || !runRow) throw new Error(runErr?.message ?? "Failed to create run row");
    await supabaseAdmin.from("drop_source_run_stages").insert({
      run_id: runRow.id,
      stage: "queued",
      stage_detail: parentRunId ? "Retrying previous run" : "Preparing scan",
      progress_current: 0,
      progress_total: 0,
    });

    // Sentinel error thrown when an admin requests cancellation mid-run.
    class CancelledError extends Error {
      constructor() { super("Run cancelled by admin"); this.name = "CancelledError"; }
    }
    const checkCancel = async () => {
      const { data: row } = await supabaseAdmin
        .from("drop_source_runs")
        .select("cancel_requested")
        .eq("id", runRow.id)
        .maybeSingle();
      if (row?.cancel_requested) throw new CancelledError();
    };

    // Helper: write a live progress update to the run row. Fire-and-forget so
    // network hiccups on the progress channel don't fail the scan itself.
    const setStage = async (
      stage: string,
      stage_detail: string,
      progress_current = 0,
      progress_total = 0,
    ) => {
      await checkCancel();
      try {
        await supabaseAdmin
          .from("drop_source_runs")
          .update({
            stage,
            stage_detail,
            progress_current,
            progress_total,
            stage_updated_at: new Date().toISOString(),
          })
          .eq("id", runRow.id);
        await supabaseAdmin.from("drop_source_run_stages").insert({
          run_id: runRow.id,
          stage,
          stage_detail,
          progress_current,
          progress_total,
        });
      } catch {}
    };

    try {
      const { scrapeCandidatesFromUrls, readDropsImportCap } = await import(
        "@/lib/dropped-domains.server"
      );

      await setStage("fetching", `Scraping ${cfg.urls.length} feed URL(s)…`, 0, cfg.urls.length);
      const { candidates, scanned, sources } = await scrapeCandidatesFromUrls(cfg.urls);
      const cap = await readDropsImportCap();
      const rows = candidates.slice(0, cap);

      // Dedup within batch.
      await setStage("deduping", `Deduplicating ${rows.length} candidates…`, 0, rows.length);
      const seen = new Set<string>();
      const unique = [] as typeof rows;
      for (const r of rows) {
        const k = r.domain.trim().toLowerCase();
        if (!k || seen.has(k)) continue;
        seen.add(k);
        unique.push({ ...r, domain: k });
      }

      // Diff against existing.
      const domains = unique.map((r) => r.domain);
      await setStage(
        "diffing",
        `Checking ${domains.length} unique domains against database…`,
        0,
        domains.length,
      );
      const existing = new Set<string>();
      for (let i = 0; i < domains.length; i += 500) {
        const chunk = domains.slice(i, i + 500);
        const { data: rowsEx } = await supabaseAdmin
          .from("dropped_domains")
          .select("domain")
          .in("domain", chunk);
        for (const row of rowsEx ?? []) existing.add(row.domain);
        await setStage(
          "diffing",
          `Checked ${Math.min(i + 500, domains.length)}/${domains.length}…`,
          Math.min(i + 500, domains.length),
          domains.length,
        );
      }
      const newRows = unique.filter((r) => !existing.has(r.domain));
      const dupCount = unique.length - newRows.length;

      const now = new Date().toISOString();
      const sourceTag = `drop-source:${data.source}`;
      const registrar = registrarForDropSource(data.source);
      if (!registrar) throw new Error(`Source '${cfg.label}' cannot create registrar links yet.`);
      let inserted = 0;
      const errors: { url?: string; message: string }[] = [];
      for (const s of sources) {
        if (!s.ok) errors.push({ url: s.url, message: s.error ?? "scrape failed" });
      }

      let autoApprovedCount = 0;
      if (newRows.length > 0) {
        await setStage(
          "inserting",
          `Inserting ${newRows.length} new domain(s)…`,
          0,
          newRows.length,
        );
        const { error } = await supabaseAdmin.from("dropped_domains").upsert(
          newRows.map((r) => ({
            domain: r.domain,
            tld: r.tld,
            length: r.length,
            score: r.score,
            is_dictionary_word: r.is_dictionary_word,
            source: sourceTag,
            seen_at: now,
            registrar,
          })),
          { onConflict: "domain", ignoreDuplicates: true },
        );
        if (error) errors.push({ message: `insert: ${error.message}` });
        else {
          inserted = newRows.length;
          // Route freshly-inserted rows through the same safety filter used by
          // scheduled imports and Humbleworth scans so the NEW ribbon can appear
          // automatically when the admin has enabled auto-approve.
          await setStage(
            "approving",
            `Running auto-approve on ${newRows.length} new domain(s)…`,
            0,
            newRows.length,
          );
          try {
            const { autoApproveNewDrops } = await import("@/lib/dropped-domains.functions");
            const approved = await autoApproveNewDrops({
              newDomains: newRows.map((r) => r.domain),
              rows: newRows,
              actorId: context.userId,
            });
            autoApprovedCount = approved.length;
          } catch (e) {
            errors.push({ message: `auto-approve: ${e instanceof Error ? e.message : String(e)}` });
          }
        }
      }

      const status = errors.length === 0 ? "ok" : inserted > 0 ? "partial" : "failed";
      await supabaseAdmin
        .from("drop_source_runs")
        .update({
          finished_at: now,
          status,
          fetched: scanned,
          new_inserted: inserted,
          duplicates_skipped: dupCount,
          auto_approved: autoApprovedCount,
          pending_after: Math.max(inserted - autoApprovedCount, 0),
          errors: errors as never,
          stage: "completed",
          stage_detail: `Done — ${inserted} new, ${autoApprovedCount} auto-approved`,
          progress_current: newRows.length,
          progress_total: newRows.length,
          stage_updated_at: now,
        })
        .eq("id", runRow.id);
      await supabaseAdmin.from("drop_source_run_stages").insert({
        run_id: runRow.id,
        stage: "completed",
        stage_detail: `Done — ${inserted} new, ${autoApprovedCount} auto-approved`,
        progress_current: newRows.length,
        progress_total: newRows.length,
      });



      await supabaseAdmin
        .from("drop_source_settings")
        .update({ last_run_at: now, updated_at: now })
        .eq("source", data.source);

      return {
        ok: true,
        run_id: runRow.id,
        source: data.source,
        correlation_id: correlationId,
        fetched: scanned,
        inserted,
        auto_approved: autoApprovedCount,
        duplicates: dupCount,
        errors,
        status,
      };

    } catch (err) {
      const cancelled = err instanceof Error && err.name === "CancelledError";
      const message = err instanceof Error ? err.message : String(err);
      const finalStage = cancelled ? "cancelled" : "failed";
      const finalStatus = cancelled ? "cancelled" : "failed";
      const finalDetail = cancelled ? "Run cancelled by admin" : message.slice(0, 200);
      await supabaseAdmin
        .from("drop_source_runs")
        .update({
          finished_at: new Date().toISOString(),
          status: finalStatus,
          errors: cancelled ? ([] as never) : ([{ message }] as never),
          stage: finalStage,
          stage_detail: finalDetail,
          stage_updated_at: new Date().toISOString(),
        })
        .eq("id", runRow.id);
      await supabaseAdmin.from("drop_source_run_stages").insert({
        run_id: runRow.id,
        stage: finalStage,
        stage_detail: finalDetail,
        progress_current: 0,
        progress_total: 0,
      });
      if (cancelled) {
        return {
          ok: false,
          cancelled: true,
          run_id: runRow.id,
          source: data.source,
          correlation_id: correlationId,
          status: "cancelled" as const,
        };

      }
      throw err;
    }
  });

/**
 * Request cancellation of an in-progress run. The running handler polls the
 * `cancel_requested` flag between stages and stops safely, marking the run
 * as `cancelled` with a final stage entry. If the run row is stale (worker
 * gone / no stage update in > 2 minutes) this call also flips the row to
 * `cancelled` so it doesn't hang in the UI forever.
 */
export const cancelDropSourceRun = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z.object({ runId: z.string().uuid() }).parse(raw),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: run, error } = await supabaseAdmin
      .from("drop_source_runs")
      .select("id, status, stage_updated_at, started_at, cancel_requested")
      .eq("id", data.runId)
      .maybeSingle();
    if (error || !run) throw new Error("Run not found");
    if (run.status !== "running") {
      throw new Error(`Run is already ${run.status}`);
    }

    // Always request cancellation so the live worker will stop on its next stage.
    await supabaseAdmin
      .from("drop_source_runs")
      .update({ cancel_requested: true })
      .eq("id", data.runId);

    // If the worker looks dead (no stage update in > 2 minutes), close the
    // row out ourselves so the UI doesn't spin forever.
    const lastTouch = new Date(run.stage_updated_at ?? run.started_at).getTime();
    const stale = Date.now() - lastTouch > 2 * 60_000;
    if (stale) {
      const now = new Date().toISOString();
      await supabaseAdmin
        .from("drop_source_runs")
        .update({
          finished_at: now,
          status: "cancelled",
          stage: "cancelled",
          stage_detail: "Cancelled by admin (worker unreachable)",
          stage_updated_at: now,
        })
        .eq("id", data.runId);
      await supabaseAdmin.from("drop_source_run_stages").insert({
        run_id: data.runId,
        stage: "cancelled",
        stage_detail: "Cancelled by admin (worker unreachable)",
        progress_current: 0,
        progress_total: 0,
      });
      return { ok: true, forced: true };
    }
    return { ok: true, forced: false };
  });


/**
 * Dry-run preview: scrape the source's public feed URLs and diff against
 * dropped_domains WITHOUT inserting anything. Returns the counts an admin
 * needs to decide whether to trigger a real scan.
 */
export const previewDropSourceScan = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z.object({
      source: z.enum(["dynadot", "godaddy_auctions", "sav", "czds"]),
    }).parse(raw),
  )
  .handler(async ({ data, context }) => {
    const cfg = DROP_SOURCES.find((s) => s.id === data.source)!;
    if (data.source === "czds") {
      throw new Error(
        "CZDS is not yet configured. Apply for ICANN zone file access at https://czds.icann.org/ first.",
      );
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Preview shares the same 5-min per-source rate-limit bucket so an admin
    // can't hammer upstream feeds by spamming Preview.
    const { data: rlOk } = await supabaseAdmin.rpc("check_rate_limit", {
      p_identifier: `admin:${context.userId}`,
      p_action: `${RATE_LIMIT_ACTION_PREFIX}preview:${data.source}`,
      p_max_count: 1,
      p_window_seconds: 300,
    });
    if (rlOk === false) {
      throw new Error("Rate limit: one preview per source every 5 minutes.");
    }

    const { scrapeCandidatesFromUrls, readDropsImportCap } = await import(
      "@/lib/dropped-domains.server"
    );
    const { candidates, scanned, sources } = await scrapeCandidatesFromUrls(cfg.urls);
    const cap = await readDropsImportCap();
    const rows = candidates.slice(0, cap);

    const seen = new Set<string>();
    const unique = [] as typeof rows;
    for (const r of rows) {
      const k = r.domain.trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      unique.push({ ...r, domain: k });
    }

    const domains = unique.map((r) => r.domain);
    const existing = new Set<string>();
    for (let i = 0; i < domains.length; i += 500) {
      const chunk = domains.slice(i, i + 500);
      const { data: rowsEx } = await supabaseAdmin
        .from("dropped_domains")
        .select("domain")
        .in("domain", chunk);
      for (const row of rowsEx ?? []) existing.add(row.domain);
    }
    const newRows = unique.filter((r) => !existing.has(r.domain));

    // Sample of what would be inserted so the admin can eyeball quality.
    const sample = newRows.slice(0, 20).map((r) => r.domain);

    // How many of the new rows would auto-approve under current rules.
    let would_auto_approve = 0;
    try {
      const { data: setRow } = await supabaseAdmin
        .from("platform_settings")
        .select("value")
        .eq("key", "drops_auto_approve")
        .maybeSingle();
      const v = (setRow?.value ?? {}) as {
        enabled?: boolean;
        min_score?: number;
        min_length?: number;
        max_length?: number;
        require_non_dictionary?: boolean;
        allowed_tlds?: string[];
      };
      if (v.enabled) {
        const minScore = Number(v.min_score ?? 60);
        const minLen = Number(v.min_length ?? 4);
        const maxLen = Number(v.max_length ?? 20);
        const reqNonDict = Boolean(v.require_non_dictionary);
        const allow = new Set(
          (v.allowed_tlds ?? []).map((t) =>
            String(t).toLowerCase().replace(/^\./, ""),
          ),
        );
        would_auto_approve = newRows.filter(
          (r) =>
            r.score >= minScore &&
            r.length >= minLen &&
            r.length <= maxLen &&
            (!reqNonDict || !r.is_dictionary_word) &&
            (allow.size === 0 ||
              allow.has(String(r.tld).toLowerCase().replace(/^\./, ""))),
        ).length;
      }
    } catch {}

    return {
      ok: true,
      source: data.source,
      fetched: scanned,
      unique: unique.length,
      would_insert: newRows.length,
      duplicates: unique.length - newRows.length,
      capped_at: cap,
      would_auto_approve,
      sample,
      source_errors: sources.filter((s) => !s.ok).map((s) => ({
        url: s.url,
        message: s.error ?? "scrape failed",
      })),
    };
  });

/** Recent runs for the admin UI, most-recent first. */
export const listDropSourceRuns = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z.object({
      source: z.enum(["dynadot", "godaddy_auctions", "sav", "czds"]).optional(),
      limit: z.number().int().min(1).max(50).default(10),
    }).parse(raw),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin
      .from("drop_source_runs")
      .select("id, source, correlation_id, started_at, finished_at, status, fetched, new_inserted, duplicates_skipped, auto_approved, pending_after, errors, stage, stage_detail, progress_current, progress_total, stage_updated_at, retry_of_run_id")
      .order("started_at", { ascending: false })
      .limit(data.limit);
    if (data.source) q = q.eq("source", data.source);
    const { data: rows, error } = await q;
    if (error) throw error;
    return rows ?? [];
  });

/** Full details for a single run: header + ordered stage history. */
export const getDropSourceRunDetails = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z.object({ runId: z.string().uuid() }).parse(raw),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [{ data: run, error: runErr }, { data: stages, error: stErr }] = await Promise.all([
      supabaseAdmin
        .from("drop_source_runs")
        .select("id, source, correlation_id, started_at, finished_at, status, fetched, new_inserted, duplicates_skipped, auto_approved, pending_after, errors, stage, stage_detail, progress_current, progress_total, stage_updated_at, retry_of_run_id, triggered_by")
        .eq("id", data.runId)
        .maybeSingle(),
      supabaseAdmin
        .from("drop_source_run_stages")
        .select("id, stage, stage_detail, progress_current, progress_total, created_at")
        .eq("run_id", data.runId)
        .order("created_at", { ascending: true }),
    ]);
    if (runErr) throw runErr;
    if (stErr) throw stErr;
    if (!run) throw new Error("Run not found");

    // Walk up to the root of the retry chain (cap 20 hops to avoid loops).
    let rootId = run.id as string;
    let cursor: string | null = (run.retry_of_run_id as string | null) ?? null;
    const seen = new Set<string>([rootId]);
    for (let i = 0; i < 20 && cursor && !seen.has(cursor); i++) {
      seen.add(cursor);
      rootId = cursor;
      const { data: parent } = await supabaseAdmin
        .from("drop_source_runs")
        .select("id, retry_of_run_id")
        .eq("id", cursor)
        .maybeSingle();
      cursor = (parent?.retry_of_run_id as string | null) ?? null;
    }

    // BFS descendants from the root.
    const chainIds = new Set<string>([rootId]);
    let frontier: string[] = [rootId];
    for (let i = 0; i < 20 && frontier.length; i++) {
      const { data: kids } = await supabaseAdmin
        .from("drop_source_runs")
        .select("id, retry_of_run_id")
        .in("retry_of_run_id", frontier);
      const next: string[] = [];
      for (const k of kids ?? []) {
        const id = k.id as string;
        if (!chainIds.has(id)) {
          chainIds.add(id);
          next.push(id);
        }
      }
      frontier = next;
    }

    const { data: attempts, error: chainErr } = await supabaseAdmin
      .from("drop_source_runs")
      .select("id, started_at, finished_at, status, stage, stage_detail, fetched, new_inserted, retry_of_run_id, triggered_by")
      .in("id", [...chainIds])
      .order("started_at", { ascending: true });
    if (chainErr) throw chainErr;

    return { run, stages: stages ?? [], attempts: attempts ?? [], rootRunId: rootId };
  });

/** Settings list for the panel. */
export const listDropSourceSettings = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async () => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("drop_source_settings")
      .select("source, enabled, last_run_at, notes")
      .order("source");
    if (error) throw error;
    return data ?? [];
  });

/** Enable / disable a source. */
export const setDropSourceEnabled = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z.object({
      source: z.enum(["dynadot", "godaddy_auctions", "sav", "czds"]),
      enabled: z.boolean(),
    }).parse(raw),
  )
  .handler(async ({ data }) => {
    if (data.source === "czds" && data.enabled) {
      throw new Error(
        "CZDS remains disabled until zone file access is granted by ICANN. Apply at https://czds.icann.org/",
      );
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("drop_source_settings")
      .update({ enabled: data.enabled, updated_at: new Date().toISOString() })
      .eq("source", data.source);
    if (error) throw error;
    return { ok: true };
  });
