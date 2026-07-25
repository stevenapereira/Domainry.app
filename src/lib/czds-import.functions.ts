/**
 * CZDS zone-file ingestion.
 *
 * Authenticates against ICANN CZDS with the admin's stored credentials,
 * fetches the list of downloadable zone files (one per approved TLD), then
 * streams each .zone file, extracts unique second-level domains, and inserts
 * new rows into `dropped_domains`. Progress is written to
 * `drop_source_runs` / `drop_source_run_stages` with `source = 'czds'`
 * so runs surface in the existing admin dashboards.
 *
 * Bounded by config (max TLDs, max domains per TLD, wall-clock budget) so
 * a run stays within Cloudflare Worker limits — zone files are huge and
 * we intentionally sample rather than ingest the entire zone.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";

const AUTH_URL = "https://account-api.icann.org/api/authenticate";
const DOWNLOAD_LINKS_URL = "https://czds-api.icann.org/czds/downloads/links";

export type CzdsImportConfig = {
  enabled: boolean;
  max_tlds: number;
  max_domains_per_tld: number;
  budget_ms: number;
};

export type CzdsScheduleResult = {
  schedule: string | null;
  active: boolean | null;
  config: CzdsImportConfig;
  next_run_at: string | null;
};

export type CzdsRunStageEntry = {
  id: string;
  stage: string;
  detail: string | null;
  progressCurrent: number;
  progressTotal: number;
  createdAt: string;
};

export type CzdsRunLogEntry = {
  id: string;
  status: string;
  stage: string | null;
  stageDetail: string | null;
  stageUpdatedAt: string | null;
  startedAt: string;
  finishedAt: string | null;
  fetched: number;
  newInserted: number;
  duplicatesSkipped: number;
  autoApproved: number;
  triggeredBy: string | null;
  correlationId: string | null;
  progressCurrent: number | null;
  progressTotal: number | null;
  errors: { message: string; url?: string }[];
};

async function czdsAuthenticate(username: string, password: string): Promise<string> {
  const res = await fetch(AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `CZDS auth failed (${res.status}): ${body.slice(0, 200) || res.statusText}`,
    );
  }
  const json = (await res.json()) as { accessToken?: string; message?: string };
  if (!json.accessToken) throw new Error(json.message ?? "CZDS auth returned no accessToken");
  return json.accessToken;
}

async function fetchDownloadLinks(token: string): Promise<string[]> {
  const res = await fetch(DOWNLOAD_LINKS_URL, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `CZDS download-links failed (${res.status}): ${body.slice(0, 200) || res.statusText}`,
    );
  }
  const json = (await res.json()) as unknown;
  return Array.isArray(json) ? (json as string[]) : [];
}

function tldFromDownloadLink(link: string): string | null {
  const m = /\/downloads\/([a-z0-9-]{2,63})\.zone/i.exec(link);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * Stream a zone file and extract unique single-label names (SLDs). We stop
 * when we have `maxDomains` unique names OR the wall-clock deadline elapses.
 */
async function streamZoneSlds(
  url: string,
  token: string,
  maxDomains: number,
  deadlineAt: number,
): Promise<{ slds: string[]; bytesRead: number; timedOut: boolean }> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok || !res.body) {
    throw new Error(`zone fetch failed (${res.status}) ${res.statusText}`);
  }
  const stream = res.body
    .pipeThrough(new DecompressionStream("gzip"))
    .pipeThrough(new TextDecoderStream("utf-8", { fatal: false }));
  const reader = stream.getReader();
  const seen = new Set<string>();
  let buf = "";
  let bytesRead = 0;
  let timedOut = false;
  try {
    while (seen.size < maxDomains) {
      if (Date.now() >= deadlineAt) {
        timedOut = true;
        break;
      }
      const { value, done } = await reader.read();
      if (done) break;
      bytesRead += value.length;
      buf += value;
      let idx: number;
      while ((idx = buf.indexOf("\n")) >= 0 && seen.size < maxDomains) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!raw || raw[0] === ";" || raw[0] === "$") continue;
        const first = raw.split(/\s+/, 1)[0];
        if (!first) continue;
        const name = first.toLowerCase().replace(/\.$/, "");
        // Only accept single-label names (SLDs relative to the zone origin).
        if (!name || name.indexOf(".") >= 0) continue;
        if (!/^[a-z0-9-]{1,63}$/.test(name)) continue;
        if (name.startsWith("-") || name.endsWith("-")) continue;
        seen.add(name);
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch { /* stream already closed */ }
  }
  return { slds: Array.from(seen), bytesRead, timedOut };
}

async function loadConfig(): Promise<CzdsImportConfig> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("platform_settings")
    .select("value")
    .eq("key", "czds_import_config")
    .maybeSingle();
  const raw = (data?.value ?? {}) as Partial<CzdsImportConfig>;
  return {
    enabled: raw.enabled === true,
    max_tlds: typeof raw.max_tlds === "number" ? raw.max_tlds : 3,
    max_domains_per_tld:
      typeof raw.max_domains_per_tld === "number" ? raw.max_domains_per_tld : 500,
    budget_ms: typeof raw.budget_ms === "number" ? raw.budget_ms : 25000,
  };
}

async function loadCredentials(): Promise<{ username: string; password: string }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("drop_source_settings")
    .select("credentials")
    .eq("source", "czds")
    .maybeSingle();
  if (error) throw error;
  const creds = (data?.credentials as Record<string, unknown> | null) ?? {};
  const { decryptSecret } = await import("@/lib/credential-crypto.server");
  const username = typeof creds.username === "string" ? creds.username : "";
  const password = (await decryptSecret(creds.password)) ?? "";
  if (!username || !password) throw new Error("CZDS credentials are not configured.");
  return { username, password };
}

/**
 * Core ingestion routine, shared by the admin "Run now" server function and
 * the cron hook. Returns a summary and always writes a `drop_source_runs`
 * row plus stage entries so runs show up in the log viewer.
 */
export async function runCzdsImportCore(opts: {
  triggeredBy: string | null;
  triggerLabel: string;
  overrideConfig?: Partial<CzdsImportConfig>;
  tldFilter?: string[];
}): Promise<{
  ok: boolean;
  runId: string;
  status: string;
  fetched: number;
  inserted: number;
  duplicates: number;
  autoApproved: number;
  errors: { message: string; url?: string }[];
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const cfg = { ...(await loadConfig()), ...(opts.overrideConfig ?? {}) };
  const correlationId = crypto.randomUUID();
  const tldFilter =
    opts.tldFilter && opts.tldFilter.length > 0
      ? new Set(opts.tldFilter.map((t) => t.trim().toLowerCase().replace(/^\./, "")).filter(Boolean))
      : null;

  const { data: runRow, error: runErr } = await supabaseAdmin
    .from("drop_source_runs")
    .insert({
      source: "czds",
      correlation_id: correlationId,
      status: "running",
      triggered_by: opts.triggeredBy,
      stage: "queued",
      stage_detail: `Queued (${opts.triggerLabel})`,
      progress_current: 0,
      progress_total: 0,
    })
    .select("id")
    .single();
  if (runErr || !runRow) throw new Error(runErr?.message ?? "Failed to create run row");
  const runId = runRow.id;

  // Audit: CZDS credentials are about to be used to authenticate this run.
  // No secret material is stored — just the run identifiers and trigger.
  try {
    const { writeAudit } = await import("./audit.server");
    await writeAudit({
      category: "security",
      action: "drop_source.credentials.used_for_run",
      actor_id: opts.triggeredBy,
      target_type: "drop_source_run",
      target_id: runId,
      details: {
        source: "czds",
        run_id: runId,
        correlation_id: correlationId,
        trigger: opts.triggerLabel,
      },
    });
  } catch { /* audit is best-effort */ }

  const setStage = async (
    stage: string,
    detail: string,
    current = 0,
    total = 0,
  ) => {
    try {
      await supabaseAdmin
        .from("drop_source_runs")
        .update({
          stage,
          stage_detail: detail,
          progress_current: current,
          progress_total: total,
          stage_updated_at: new Date().toISOString(),
        })
        .eq("id", runId);
      await supabaseAdmin.from("drop_source_run_stages").insert({
        run_id: runId,
        stage,
        stage_detail: detail,
        progress_current: current,
        progress_total: total,
      });
    } catch { /* fire-and-forget */ }
  };

  const errors: { message: string; url?: string }[] = [];
  let totalFetched = 0;
  let totalInserted = 0;
  let totalDuplicates = 0;
  let totalAutoApproved = 0;

  try {
    await setStage("authenticating", "Authenticating with ICANN CZDS…");
    const { username, password } = await loadCredentials();
    const token = await czdsAuthenticate(username, password);

    await setStage("listing", "Fetching approved zone-file download links…");
    const links = await fetchDownloadLinks(token);
    if (links.length === 0) {
      await setStage("completed", "No TLDs are approved for zone download yet.");
      await supabaseAdmin
        .from("drop_source_runs")
        .update({
          status: "ok",
          finished_at: new Date().toISOString(),
          stage: "completed",
          stage_detail: "No approved TLDs",
          stage_updated_at: new Date().toISOString(),
        })
        .eq("id", runId);
      return {
        ok: true,
        runId,
        status: "ok",
        fetched: 0,
        inserted: 0,
        duplicates: 0,
        autoApproved: 0,
        errors: [],
      };
    }

    let candidateLinks = links;
    if (tldFilter) {
      candidateLinks = links.filter((l) => {
        const t = tldFromDownloadLink(l);
        return t ? tldFilter.has(t) : false;
      });
      const found = new Set(
        candidateLinks.map((l) => tldFromDownloadLink(l)).filter(Boolean) as string[],
      );
      const missing = [...tldFilter].filter((t) => !found.has(t));
      for (const t of missing) {
        errors.push({ message: `.${t}: not in approved zone-download list — skipped` });
      }
    }
    const perRunCap = tldFilter ? Math.min(50, Math.max(tldFilter.size, cfg.max_tlds)) : cfg.max_tlds;
    const selectedLinks = candidateLinks.slice(0, perRunCap);
    const deadlineAt = Date.now() + Math.max(5000, cfg.budget_ms);

    const collected: { domain: string; tld: string }[] = [];

    for (let i = 0; i < selectedLinks.length; i++) {
      if (Date.now() >= deadlineAt) {
        errors.push({ message: "Budget exhausted before all TLDs processed." });
        break;
      }
      const link = selectedLinks[i]!;
      const tld = tldFromDownloadLink(link) ?? "unknown";
      await setStage(
        "streaming",
        `Streaming .${tld} zone (${i + 1}/${selectedLinks.length})…`,
        i,
        selectedLinks.length,
      );
      try {
        const { slds, bytesRead, timedOut } = await streamZoneSlds(
          link,
          token,
          cfg.max_domains_per_tld,
          deadlineAt,
        );
        totalFetched += slds.length;
        for (const name of slds) collected.push({ domain: `${name}.${tld}`, tld });
        await setStage(
          "streamed",
          `.${tld}: ${slds.length} SLDs (${(bytesRead / 1024 / 1024).toFixed(1)} MB${timedOut ? " · budget hit" : ""})`,
          i + 1,
          selectedLinks.length,
        );
      } catch (e) {
        errors.push({
          url: link,
          message: `.${tld}: ${e instanceof Error ? e.message : String(e)}`,
        });
      }
    }

    // Dedup + diff against dropped_domains.
    await setStage(
      "deduping",
      `Deduplicating ${collected.length} domains…`,
      0,
      collected.length,
    );
    const uniqueMap = new Map<string, { domain: string; tld: string }>();
    for (const r of collected) if (!uniqueMap.has(r.domain)) uniqueMap.set(r.domain, r);
    const unique = Array.from(uniqueMap.values());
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
    totalDuplicates = unique.length - newRows.length;

    if (newRows.length > 0) {
      await setStage(
        "inserting",
        `Inserting ${newRows.length} new domain(s)…`,
        0,
        newRows.length,
      );
      const now = new Date().toISOString();
      const { error } = await supabaseAdmin.from("dropped_domains").upsert(
        newRows.map((r) => ({
          domain: r.domain,
          tld: r.tld,
          length: r.domain.length,
          score: 0,
          is_dictionary_word: false,
          source: "drop-source:czds",
          seen_at: now,
          registrar: "namecheap" as const,
        })),
        { onConflict: "domain", ignoreDuplicates: true },
      );
      if (error) {
        errors.push({ message: `insert: ${error.message}` });
      } else {
        totalInserted = newRows.length;
        try {
          const { autoApproveNewDrops } = await import("@/lib/dropped-domains.functions");
          const approved = await autoApproveNewDrops({
            newDomains: newRows.map((r) => r.domain),
            rows: newRows.map((r) => ({
              domain: r.domain,
              tld: r.tld,
              length: r.domain.length,
              score: 0,
              is_dictionary_word: false,
            })),
            actorId: opts.triggeredBy,
          });
          totalAutoApproved = approved.length;
        } catch (e) {
          errors.push({
            message: `auto-approve: ${e instanceof Error ? e.message : String(e)}`,
          });
        }
      }
    }

    const status = errors.length === 0 ? "ok" : totalInserted > 0 ? "partial" : "failed";
    const finishedAt = new Date().toISOString();
    await supabaseAdmin
      .from("drop_source_runs")
      .update({
        finished_at: finishedAt,
        status,
        fetched: totalFetched,
        new_inserted: totalInserted,
        duplicates_skipped: totalDuplicates,
        auto_approved: totalAutoApproved,
        pending_after: Math.max(totalInserted - totalAutoApproved, 0),
        errors: errors as never,
        stage: "completed",
        stage_detail: `Done — ${totalInserted} new, ${totalAutoApproved} auto-approved`,
        progress_current: newRows.length,
        progress_total: newRows.length,
        stage_updated_at: finishedAt,
      })
      .eq("id", runId);
    await supabaseAdmin.from("drop_source_run_stages").insert({
      run_id: runId,
      stage: "completed",
      stage_detail: `Done — ${totalInserted} new, ${totalAutoApproved} auto-approved`,
      progress_current: newRows.length,
      progress_total: newRows.length,
    });
    await supabaseAdmin
      .from("drop_source_settings")
      .update({ last_run_at: finishedAt, updated_at: finishedAt })
      .eq("source", "czds");

    return {
      ok: status !== "failed",
      runId,
      status,
      fetched: totalFetched,
      inserted: totalInserted,
      duplicates: totalDuplicates,
      autoApproved: totalAutoApproved,
      errors,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const finishedAt = new Date().toISOString();
    await supabaseAdmin
      .from("drop_source_runs")
      .update({
        finished_at: finishedAt,
        status: "failed",
        errors: [{ message }] as never,
        stage: "failed",
        stage_detail: message.slice(0, 200),
        stage_updated_at: finishedAt,
      })
      .eq("id", runId);
    await supabaseAdmin.from("drop_source_run_stages").insert({
      run_id: runId,
      stage: "failed",
      stage_detail: message.slice(0, 200),
      progress_current: 0,
      progress_total: 0,
    });
    return {
      ok: false,
      runId,
      status: "failed",
      fetched: totalFetched,
      inserted: totalInserted,
      duplicates: totalDuplicates,
      autoApproved: totalAutoApproved,
      errors: [{ message }, ...errors],
    };
  }
}

// -------------------- Admin server functions --------------------

export const runCzdsImportNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z
      .object({
        tlds: z.array(z.string().min(1).max(63)).max(50).optional(),
      })
      .optional()
      .parse(raw),
  )
  .handler(async ({ data, context }) => {
    const tlds = (data?.tlds ?? [])
      .map((t) => t.trim().toLowerCase().replace(/^\./, ""))
      .filter((t) => /^[a-z0-9-]{2,63}$/.test(t));
    return runCzdsImportCore({
      triggeredBy: context.userId,
      triggerLabel: tlds.length > 0 ? `Manual run (TLDs: ${tlds.join(", ")})` : "Manual run",
      tldFilter: tlds.length > 0 ? tlds : undefined,
    });
  });

export const getCzdsImportSchedule = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<CzdsScheduleResult> => {
    const { data, error } = await context.supabase.rpc("admin_get_czds_import_schedule");
    if (error) throw new Error(error.message);
    const row = (data ?? {}) as {
      schedule?: string | null;
      active?: boolean | null;
      config?: Partial<CzdsImportConfig>;
    };
    const config: CzdsImportConfig = {
      enabled: row.config?.enabled === true,
      max_tlds: row.config?.max_tlds ?? 3,
      max_domains_per_tld: row.config?.max_domains_per_tld ?? 500,
      budget_ms: row.config?.budget_ms ?? 25000,
    };
    let next_run_at: string | null = null;
    if (row.schedule && row.active) {
      try {
        const { CronExpressionParser } = await import("cron-parser");
        next_run_at = CronExpressionParser.parse(row.schedule, { tz: "UTC" })
          .next()
          .toDate()
          .toISOString();
      } catch { /* invalid cron */ }
    }
    return {
      schedule: row.schedule ?? null,
      active: row.active ?? null,
      config,
      next_run_at,
    };
  });

export const updateCzdsImportSchedule = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z
      .object({
        schedule: z.string().min(9).max(120),
        enabled: z.boolean(),
        max_tlds: z.number().int().min(1).max(50),
        max_domains_per_tld: z.number().int().min(1).max(5000),
        budget_ms: z.number().int().min(5000).max(60000),
      })
      .parse(raw),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("admin_set_czds_import_schedule", {
      p_schedule: data.schedule,
      p_enabled: data.enabled,
      p_max_tlds: data.max_tlds,
      p_max_domains_per_tld: data.max_domains_per_tld,
      p_budget_ms: data.budget_ms,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const getCzdsImportRuns = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<{
    runs: CzdsRunLogEntry[];
    activeRunId: string | null;
  }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("drop_source_runs")
      .select(
        "id, status, stage, stage_detail, stage_updated_at, started_at, finished_at, fetched, new_inserted, duplicates_skipped, auto_approved, triggered_by, correlation_id, progress_current, progress_total, errors",
      )
      .eq("source", "czds")
      .order("started_at", { ascending: false })
      .limit(20);
    const runs: CzdsRunLogEntry[] = (data ?? []).map((r) => {
      const errs = r.errors as unknown;
      const errorList: { message: string; url?: string }[] = Array.isArray(errs)
        ? (errs as { message?: string; url?: string }[]).map((e) => ({
            message: String(e?.message ?? "error"),
            url: typeof e?.url === "string" ? e.url : undefined,
          }))
        : [];
      return {
        id: r.id,
        status: r.status,
        stage: r.stage,
        stageDetail: r.stage_detail,
        stageUpdatedAt: r.stage_updated_at,
        startedAt: r.started_at,
        finishedAt: r.finished_at,
        fetched: r.fetched ?? 0,
        newInserted: r.new_inserted ?? 0,
        duplicatesSkipped: r.duplicates_skipped ?? 0,
        autoApproved: r.auto_approved ?? 0,
        triggeredBy: r.triggered_by,
        correlationId: r.correlation_id,
        progressCurrent: r.progress_current,
        progressTotal: r.progress_total,
        errors: errorList,
      };
    });
    const activeRunId = runs.find((r) => r.status === "running")?.id ?? null;
    return { runs, activeRunId };
  });

export const getCzdsRunStages = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) => z.object({ runId: z.string().uuid() }).parse(raw))
  .handler(async ({ data }): Promise<CzdsRunStageEntry[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows } = await supabaseAdmin
      .from("drop_source_run_stages")
      .select("id, stage, stage_detail, progress_current, progress_total, created_at")
      .eq("run_id", data.runId)
      .order("created_at", { ascending: true })
      .limit(200);
    return (rows ?? []).map((r) => ({
      id: r.id,
      stage: r.stage,
      detail: r.stage_detail,
      progressCurrent: r.progress_current ?? 0,
      progressTotal: r.progress_total ?? 0,
      createdAt: r.created_at,
    }));
  });
