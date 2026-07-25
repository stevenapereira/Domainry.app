/**
 * Admin audit reader for drop-source ingestion runs.
 *
 * Returns paginated rows from `drop_source_runs` with start/end time,
 * source, status, and a sanitized error summary. Sanitization runs
 * server-side so accidental secret material captured in an upstream
 * error message (bearer tokens, service-role keys, cookies, etc.) is
 * scrubbed before the payload ever reaches the browser.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";

export type DropSourceAuditStatus = "running" | "ok" | "partial" | "failed";

export type DropSourceAuditRow = {
  id: string;
  source: string;
  correlation_id: string | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  status: DropSourceAuditStatus | string;
  fetched: number | null;
  new_inserted: number | null;
  duplicates_skipped: number | null;
  error_count: number;
  error_summary: string; // sanitized, single-line, capped
};

// Redact common secret shapes without leaking any part of the value.
// Order matters: high-signal patterns first, generic long blobs last.
type Replacement = string | ((m: string) => string);
const REDACT_PATTERNS: [RegExp, Replacement][] = [
  [/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, "[redacted-supabase-key]"],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g, "[redacted-jwt]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]"],
  [/\b(?:api[_-]?key|secret|token|password|authorization)\s*[:=]\s*["']?[^"'\s,;}]{6,}/gi,
    (m: string) => m.split(/[:=]/)[0] + "=[redacted]"],
  [/https?:\/\/[^\s"']*@[^\s"']+/g, "[redacted-url-with-auth]"],
  [/\b[A-Za-z0-9]{40,}\b/g, "[redacted-long-token]"],
];

function sanitizeErrorMessage(raw: unknown): string {
  if (raw == null) return "";
  let text = typeof raw === "string" ? raw : (() => {
    try { return JSON.stringify(raw); } catch { return String(raw); }
  })();
  // Collapse whitespace + strip control chars first.
  text = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  for (const [re, replacement] of REDACT_PATTERNS) {
    text = typeof replacement === "string"
      ? text.replace(re, replacement)
      : text.replace(re, replacement);
  }
  // Cap length so a runaway stack trace can't blow up the audit row.
  return text.length > 500 ? text.slice(0, 497) + "…" : text;
}

function summarizeErrors(errors: unknown): { count: number; summary: string } {
  if (!errors) return { count: 0, summary: "" };
  const list = Array.isArray(errors) ? errors : [errors];
  const parts: string[] = [];
  for (const e of list) {
    const msg = (e && typeof e === "object" && "message" in e)
      ? (e as { message?: unknown }).message
      : e;
    const url = (e && typeof e === "object" && "url" in e)
      ? (e as { url?: unknown }).url
      : undefined;
    const clean = sanitizeErrorMessage(msg);
    if (!clean) continue;
    parts.push(url ? `${sanitizeErrorMessage(url)}: ${clean}` : clean);
    if (parts.length >= 3) break;
  }
  const suffix = list.length > parts.length ? ` (+${list.length - parts.length} more)` : "";
  return { count: list.length, summary: parts.join(" | ") + suffix };
}

const inputSchema = z.object({
  source: z.enum(["dynadot", "godaddy_auctions", "sav", "czds"]).optional(),
  status: z.enum(["running", "ok", "partial", "failed"]).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
});

export const listDropSourceRunsAudit = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) => inputSchema.parse(raw))
  .handler(async ({ data }): Promise<{ rows: DropSourceAuditRow[]; total: number }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let q = supabaseAdmin
      .from("drop_source_runs")
      .select(
        "id, source, correlation_id, started_at, finished_at, status, fetched, new_inserted, duplicates_skipped, errors",
        { count: "exact" },
      )
      .order("started_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);

    if (data.source) q = q.eq("source", data.source);
    if (data.status) q = q.eq("status", data.status);

    const { data: rows, error, count } = await q;
    if (error) throw error;

    const out: DropSourceAuditRow[] = (rows ?? []).map((r) => {
      const started = r.started_at ? new Date(r.started_at).getTime() : NaN;
      const finished = r.finished_at ? new Date(r.finished_at).getTime() : NaN;
      const duration_ms =
        Number.isFinite(started) && Number.isFinite(finished) ? finished - started : null;
      const { count: error_count, summary: error_summary } = summarizeErrors(r.errors);
      return {
        id: r.id as string,
        source: r.source as string,
        correlation_id: (r.correlation_id as string | null) ?? null,
        started_at: r.started_at as string,
        finished_at: (r.finished_at as string | null) ?? null,
        duration_ms,
        status: (r.status as string) ?? "running",
        fetched: (r.fetched as number | null) ?? null,
        new_inserted: (r.new_inserted as number | null) ?? null,
        duplicates_skipped: (r.duplicates_skipped as number | null) ?? null,
        error_count,
        error_summary,
      };
    });

    return { rows: out, total: count ?? out.length };
  });

// Exported for unit tests; not used by the client bundle at runtime.
export const __test = { sanitizeErrorMessage, summarizeErrors };
