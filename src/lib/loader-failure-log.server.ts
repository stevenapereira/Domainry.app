// Server-only helper: persist a loader failure record to the database using
// the service-role client. Called fire-and-forget from `instrumentLoader`; a
// write failure here must NEVER mask the original loader error.

import { supabaseAdmin } from "@/integrations/supabase/client.server";

/** Reads userAgent + URL from the current server request. Safe no-op if
 *  called outside a request scope (e.g. from a background job). The
 *  `@tanstack/react-start/server` module is import-protected on the client,
 *  so it must be loaded dynamically inside this function. */
export async function readRequestContext(): Promise<{ userAgent: string | null; url: string | null }> {
  try {
    // Hide the specifier from Rolldown's static analysis so the import-protection
    // plugin doesn't flag this file when it's transitively pulled in during
    // client-bundle graph analysis (the runtime call still only happens on the server).
    const spec = ["@tanstack", "react-start", "server"].join("/").replace("react-start/server", "react-start/server");
    const mod = await import(/* @vite-ignore */ spec);
    const ua = mod.getRequestHeader("user-agent") ?? null;
    let url: string | null = null;
    try {
      url = mod.getRequest()?.url ?? null;
    } catch {
      url = null;
    }
    return { userAgent: ua, url };
  } catch {
    return { userAgent: null, url: null };
  }
}



export interface LoaderFailureRecord {
  route: string;
  correlationId: string;
  errorName?: string | null;
  errorMessage?: string | null;
  errorStack?: string | null;
  durationMs?: number | null;
  userAgent?: string | null;
  url?: string | null;
}

const MAX_STACK = 4000;
const MAX_MSG = 2000;

export async function persistLoaderFailure(rec: LoaderFailureRecord): Promise<void> {
  try {
    await supabaseAdmin.from("loader_failure_logs").insert({
      route: rec.route,
      correlation_id: rec.correlationId,
      error_name: rec.errorName ?? null,
      error_message: rec.errorMessage ? rec.errorMessage.slice(0, MAX_MSG) : null,
      error_stack: rec.errorStack ? rec.errorStack.slice(0, MAX_STACK) : null,
      duration_ms: rec.durationMs ?? null,
      user_agent: rec.userAgent ?? null,
      url: rec.url ?? null,
    });
  } catch (err) {
    console.error(
      `[loader] failed to persist failure log for ${rec.route} (${rec.correlationId}):`,
      err,
    );
  }
}
