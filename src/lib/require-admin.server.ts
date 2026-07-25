// Server-only guard implementation for require-admin middleware.
// Isolated here so `require-admin.ts` (statically imported by client-reachable
// *.functions.ts modules) never pulls `@tanstack/react-start/server` into the
// client bundle.
import { getRequest } from "@tanstack/react-start/server";
import { assertSameOrigin, getOrCreateCorrelationId } from "./require-admin";

type GuardCtx = {
  supabase: {
    rpc: (
      fn: "has_role",
      args: { _user_id: string; _role: "admin" | "auditor" },
    ) => unknown;
  };
  userId: string;
  claims?: { email?: string | null } | null;
};

async function auditBlocked(
  request: Request,
  context: { userId: string; claims?: { email?: string | null } | null },
  reason: string,
  action: "admin.blocked_csrf" | "admin.blocked_forbidden",
  correlationId: string,
): Promise<void> {
  try {
    const url = new URL(request.url);
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request.headers.get("cf-connecting-ip") ??
      null;
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "security",
      action,
      actor_id: context.userId,
      actor_email: context.claims?.email ?? null,
      target_type: "admin_endpoint",
      target_id: url.pathname,
      ip,
      user_agent: request.headers.get("user-agent"),
      details: {
        reason,
        correlation_id: correlationId,
        method: request.method,
        path: url.pathname,
        sec_fetch_site: request.headers.get("sec-fetch-site"),
        origin: request.headers.get("origin"),
        referer: request.headers.get("referer"),
        host: request.headers.get("host"),
      },
    });
    console.warn(
      `[require-admin] blocked ${action} cid=${correlationId} actor=${context.userId} path=${url.pathname} reason=${reason}`,
    );
  } catch (err) {
    console.error("[require-admin] audit write failed", err, { correlationId });
  }
}

export async function guard(
  ctx: GuardCtx,
  allowAuditor: boolean,
): Promise<{ isAdmin: boolean; isAuditor: boolean }> {
  const request = getRequest();
  if (!request) throw new Error("Unauthorized");

  const correlationId = getOrCreateCorrelationId(request);

  try {
    assertSameOrigin(request);
  } catch (err) {
    await auditBlocked(
      request,
      ctx,
      err instanceof Error ? err.message : String(err),
      "admin.blocked_csrf",
      correlationId,
    );
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${msg} [cid=${correlationId}]`);
  }

  const [adminRes, auditorRes] = (await Promise.all([
    ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" }),
    allowAuditor
      ? ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "auditor" })
      : Promise.resolve({ data: false, error: null }),
  ])) as Array<{ data: unknown; error: unknown }>;
  if (adminRes.error) throw adminRes.error as Error;
  if (allowAuditor && auditorRes.error) throw auditorRes.error as Error;

  const isAdmin = Boolean(adminRes.data);
  const isAuditor = Boolean(auditorRes.data);
  const allowed = allowAuditor ? isAdmin || isAuditor : isAdmin;
  if (!allowed) {
    await auditBlocked(
      request,
      ctx,
      allowAuditor ? "not admin or auditor" : "not admin",
      "admin.blocked_forbidden",
      correlationId,
    );
    throw new Error(`Forbidden [cid=${correlationId}]`);
  }
  return { isAdmin, isAuditor };
}
