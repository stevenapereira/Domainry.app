import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getRequestHeader, getRequestIP, getRequest } from "@tanstack/react-start/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/**
 * Records an admin activity entry (view or change of an admin surface).
 * The caller must be an admin or auditor; anyone else (including
 * unauthenticated requests) is silently ignored so we never audit noise
 * from probing and never surface auth errors to the UI.
 */
export const logAdminActivity = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        action: z.enum(["admin.view", "admin.change"]),
        path: z.string().min(1).max(300),
        target_type: z.string().max(80).optional().nullable(),
        target_id: z.string().max(200).optional().nullable(),
        details: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    // Manually resolve the caller so a missing/expired bearer token is a
    // silent no-op rather than a runtime error surfaced to the user.
    const request = getRequest();
    const authHeader = request?.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) return { ok: false };
    const token = authHeader.slice("Bearer ".length);
    if (!token || token.split(".").length !== 3) return { ok: false };

    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return { ok: false };

    const isNewKey =
      SUPABASE_PUBLISHABLE_KEY.startsWith("sb_publishable_") ||
      SUPABASE_PUBLISHABLE_KEY.startsWith("sb_secret_");
    const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      global: {
        headers: { Authorization: `Bearer ${token}` },
        fetch: (input, init) => {
          const headers = new Headers(init?.headers);
          if (isNewKey && headers.get("Authorization") === `Bearer ${SUPABASE_PUBLISHABLE_KEY}`) {
            headers.delete("Authorization");
          }
          headers.set("apikey", SUPABASE_PUBLISHABLE_KEY);
          return fetch(input, { ...init, headers });
        },
      },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    });

    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims(token);
    if (claimsError || !claimsData?.claims?.sub) return { ok: false };
    const userId = claimsData.claims.sub;
    const email = (claimsData.claims.email as string | undefined) ?? null;

    const [{ data: isAdmin }, { data: isAuditor }] = await Promise.all([
      supabase.rpc("has_role", { _user_id: userId, _role: "admin" }),
      supabase.rpc("has_role", { _user_id: userId, _role: "auditor" }),
    ]);
    if (!isAdmin && !isAuditor) return { ok: false };

    const ip = getRequestIP({ xForwardedFor: true }) ?? null;
    const userAgent = getRequestHeader("user-agent") ?? null;

    const { writeAudit } = await import("./audit.server");
    await writeAudit({
      category: "admin",
      action: data.action,
      actor_id: userId,
      actor_email: email,
      target_type: data.target_type ?? "route",
      target_id: data.target_id ?? data.path,
      details: { path: data.path, ...(data.details ?? {}) },
      ip,
      user_agent: userAgent,
    });
    return { ok: true };
  });
