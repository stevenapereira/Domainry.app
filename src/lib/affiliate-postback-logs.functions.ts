import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const SORT_COLUMNS = [
  "created_at",
  "status",
  "http_status",
  "registrar",
  "amount_cents",
  "matched_count",
] as const;
type SortColumn = (typeof SORT_COLUMNS)[number];

const inputSchema = z.object({
  status: z.string().optional(),
  registrar: z.string().trim().max(200).optional(),
  externalRef: z.string().trim().max(200).optional(),
  domain: z.string().trim().max(253).optional(),
  limit: z.number().int().min(1).max(500).default(100),
  page: z.number().int().min(1).default(1),
  sortColumn: z.enum(SORT_COLUMNS).default("created_at"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
});

export type PostbackLog = {
  id: string;
  created_at: string;
  method: string;
  url: string;
  ip_hash: string | null;
  user_agent: string | null;
  raw_query: Record<string, string> | null;
  raw_body: string | null;
  parsed_params: Record<string, string> | null;
  sid: string | null;
  registrar: string | null;
  external_ref: string | null;
  amount_cents: number | null;
  currency: string | null;
  status: string;
  error: string | null;
  http_status: number;
  matched_count: number;
  idempotency_key: string | null;
};

export type PostbackLogStats = {
  total: number;
  ok: number;
  duplicate: number;
  unauthorized: number;
  invalid: number;
  missing: number;
  failed: number;
  unmatched: number;
};

export type PostbackLogPage = {
  rows: PostbackLog[];
  stats: PostbackLogStats;
  total: number;
  page: number;
  limit: number;
  sortColumn: SortColumn;
  sortDir: "asc" | "desc";
};

export const POSTBACK_SORT_COLUMNS = SORT_COLUMNS;

export const listAffiliatePostbackLogs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => inputSchema.parse(input ?? {}))
  .handler(async ({ data, context }): Promise<PostbackLogPage> => {
    const { data: isAdmin, error: roleErr } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (roleErr) throw new Error(roleErr.message);
    if (!isAdmin) throw new Error("Forbidden");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const from = (data.page - 1) * data.limit;
    const to = from + data.limit - 1;
    const ascending = data.sortDir === "asc";

    let q = supabaseAdmin
      .from("affiliate_postback_logs")
      .select("*", { count: "exact" })
      .order(data.sortColumn, { ascending, nullsFirst: false })
      .order("id", { ascending: false })
      .range(from, to);
    if (data.status) q = q.eq("status", data.status);
    if (data.registrar) q = q.ilike("registrar", `%${data.registrar}%`);
    if (data.externalRef) q = q.ilike("external_ref", `%${data.externalRef}%`);

    // Domain filter: resolve to drop_click ids and restrict logs to those sids.
    // Also accept an external_ref exact-match on the domain (some registrars pass the domain there).
    if (data.domain) {
      const { data: clickRows, error: cErr } = await supabaseAdmin
        .from("drop_clicks")
        .select("id")
        .ilike("domain", `%${data.domain}%`)
        .limit(5000);
      if (cErr) throw new Error(cErr.message);
      const sids = (clickRows ?? []).map((r) => r.id);
      if (sids.length === 0) {
        q = q.eq("external_ref", data.domain);
      } else {
        const inList = sids.map((s) => `"${s}"`).join(",");
        q = q.or(`sid.in.(${inList}),external_ref.eq.${data.domain}`);
      }
    }

    const { data: rows, error, count } = await q;
    if (error) throw new Error(error.message);

    // Stats over the last 7 days (independent of pagination)
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const { data: statsRows } = await supabaseAdmin
      .from("affiliate_postback_logs")
      .select("status, matched_count")
      .gte("created_at", since);

    const stats: PostbackLogStats = {
      total: statsRows?.length ?? 0,
      ok: 0, duplicate: 0, unauthorized: 0, invalid: 0, missing: 0, failed: 0, unmatched: 0,
    };
    for (const r of statsRows ?? []) {
      if (r.status === "ok") {
        stats.ok++;
        if ((r.matched_count ?? 0) === 0) stats.unmatched++;
      } else if (r.status === "duplicate") stats.duplicate++;
      else if (r.status === "unauthorized") stats.unauthorized++;
      else if (r.status === "invalid_params") stats.invalid++;
      else if (r.status === "missing_identifier") stats.missing++;
      else if (r.status === "update_failed" || r.status === "not_configured") stats.failed++;
    }

    return {
      rows: (rows ?? []) as unknown as PostbackLog[],
      stats,
      total: count ?? 0,
      page: data.page,
      limit: data.limit,
      sortColumn: data.sortColumn,
      sortDir: data.sortDir,
    };
  });
