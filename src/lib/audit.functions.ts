import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type AuditLogRow = {
  id: string;
  category: "payment" | "security" | "content" | "admin";
  action: string;
  actor_id: string | null;
  actor_email: string | null;
  target_type: string | null;
  target_id: string | null;
  details: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
};

export type ListAuditLogsResult = {
  rows: AuditLogRow[];
  total: number;
  limit: number;
  offset: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Escape values embedded in PostgREST `.or()` filter strings. Commas and
// parentheses are structural in that syntax; we also strip characters that
// could break the ilike wildcard pattern in surprising ways.
const escapeOr = (s: string): string => s.replace(/[,()]/g, " ");

const listInput = z
  .object({
    category: z.enum(["payment", "security", "content", "admin"]).optional(),
    blockedOnly: z.boolean().optional(),
    actor: z.string().trim().max(200).optional(),
    path: z.string().trim().max(300).optional(),
    method: z.string().trim().max(10).optional(),
    secFetchSite: z.string().trim().max(40).optional(),
    origin: z.string().trim().max(300).optional(),
    referer: z.string().trim().max(500).optional(),
    correlationId: z.string().trim().max(128).optional(),
    sort: z.enum(["created_desc", "created_asc"]).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).max(100_000).optional(),
  })
  .optional()
  .default({});


// Typed as plain string to avoid supabase-js parsing the select literal at
// the type level for every builder mutation (see query-builder-type-performance).
const sel = (s: string): string => s;

export const listAuditLogs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.parse(d))
  .handler(async ({ data, context }): Promise<ListAuditLogsResult> => {
    const [{ data: isAdmin }, { data: isAuditor }] = await Promise.all([
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "auditor" }),
    ]);
    if (!isAdmin && !isAuditor) throw new Error("Forbidden");

    const limit = data.limit ?? 50;
    const offset = data.offset ?? 0;

    const ascending = data.sort === "created_asc";

    let q = context.supabase
      .from("audit_logs")
      .select("*", { count: "exact" })
      .order("created_at", { ascending });


    if (data.category) q = q.eq("category", data.category);
    if (data.blockedOnly) {
      q = q.in("action", ["admin.blocked_csrf", "admin.blocked_forbidden"]);
    }
    if (data.actor) {
      const a = data.actor;
      if (UUID_RE.test(a)) {
        q = q.eq("actor_id", a);
      } else {
        const safe = escapeOr(a);
        q = q.or(`actor_email.ilike.%${safe}%,actor_id.ilike.%${safe}%`);
      }
    }
    if (data.path) {
      const safe = escapeOr(data.path);
      q = q.or(`target_id.ilike.%${safe}%,details->>path.ilike.%${safe}%`);
    }
    if (data.method) q = q.filter("details->>method", "eq", data.method.toUpperCase());
    if (data.secFetchSite) q = q.filter("details->>sec_fetch_site", "eq", data.secFetchSite);
    if (data.origin) q = q.filter("details->>origin", "ilike", `%${data.origin}%`);
    if (data.referer) q = q.filter("details->>referer", "ilike", `%${data.referer}%`);
    if (data.correlationId) q = q.filter("details->>correlation_id", "eq", data.correlationId);

    const { data: rows, error, count } = await q.range(offset, offset + limit - 1);
    if (error) throw error;

    const list = (rows ?? []) as unknown as Array<Record<string, unknown>>;
    const mapped: AuditLogRow[] = list.map((r) => ({
      id: String(r.id),
      category: r.category as AuditLogRow["category"],
      action: String(r.action),
      actor_id: (r.actor_id as string | null) ?? null,
      actor_email: (r.actor_email as string | null) ?? null,
      target_type: (r.target_type as string | null) ?? null,
      target_id: (r.target_id as string | null) ?? null,
      details: r.details == null ? null : JSON.stringify(r.details),
      ip: (r.ip as string | null) ?? null,
      user_agent: (r.user_agent as string | null) ?? null,
      created_at: String(r.created_at),
    }));

    return { rows: mapped, total: count ?? mapped.length, limit, offset };
  });


// Focused feed for the Control room panel: key actions on domains and accounts.
const recentInput = z
  .object({
    scope: z.enum(["all", "domains", "accounts"]).optional().default("all"),
    limit: z.number().int().min(1).max(100).optional().default(20),
  })
  .optional()
  .default({});

const DOMAIN_TARGETS = ["listing", "dropped_domain", "domain", "auction", "rental", "offer"];
const ACCOUNT_TARGETS = ["user", "profile", "role", "user_role", "membership", "user_membership"];
const DOMAIN_ACTION_PREFIXES = ["listing.", "drop.", "domain.", "auction.", "rental.", "offer.", "moderation."];
const ACCOUNT_ACTION_PREFIXES = ["user.", "role.", "membership.", "auth.", "profile."];

export type RecentActivityRow = {
  id: string;
  category: AuditLogRow["category"];
  action: string;
  actor_email: string | null;
  actor_id: string | null;
  target_type: string | null;
  target_id: string | null;
  created_at: string;
  scope: "domain" | "account" | "other";
};

export const listRecentDomainAccountActivity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => recentInput.parse(d))
  .handler(async ({ data, context }): Promise<RecentActivityRow[]> => {
    const [{ data: isAdmin }, { data: isAuditor }] = await Promise.all([
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "auditor" }),
    ]);
    if (!isAdmin && !isAuditor) throw new Error("Forbidden");

    const targets =
      data.scope === "domains" ? DOMAIN_TARGETS
      : data.scope === "accounts" ? ACCOUNT_TARGETS
      : [...DOMAIN_TARGETS, ...ACCOUNT_TARGETS];

    const prefixes =
      data.scope === "domains" ? DOMAIN_ACTION_PREFIXES
      : data.scope === "accounts" ? ACCOUNT_ACTION_PREFIXES
      : [...DOMAIN_ACTION_PREFIXES, ...ACCOUNT_ACTION_PREFIXES];

    const orClauses = [
      `target_type.in.(${targets.join(",")})`,
      ...prefixes.map((p) => `action.ilike.${p}%`),
    ].join(",");

    const { data: rows, error } = await context.supabase
      .from("audit_logs")
      .select("id,category,action,actor_email,actor_id,target_type,target_id,created_at")
      .or(orClauses)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) throw error;

    const list = (rows ?? []) as unknown as Array<Record<string, unknown>>;
    return list.map((r) => {
      const target = (r.target_type as string | null) ?? "";
      const action = String(r.action);
      const isDomain =
        DOMAIN_TARGETS.includes(target) ||
        DOMAIN_ACTION_PREFIXES.some((p) => action.startsWith(p));
      const isAccount =
        ACCOUNT_TARGETS.includes(target) ||
        ACCOUNT_ACTION_PREFIXES.some((p) => action.startsWith(p));
      return {
        id: String(r.id),
        category: r.category as AuditLogRow["category"],
        action,
        actor_email: (r.actor_email as string | null) ?? null,
        actor_id: (r.actor_id as string | null) ?? null,
        target_type: (r.target_type as string | null) ?? null,
        target_id: (r.target_id as string | null) ?? null,
        created_at: String(r.created_at),
        scope: isDomain ? "domain" : isAccount ? "account" : "other",
      };
    });
  });
