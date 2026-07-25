import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const submitSchema = z.object({
  route: z.string().min(1).max(200),
  correlationId: z.string().max(200).nullish(),
  message: z.string().min(1).max(4000),
  contactEmail: z.string().email().max(320).nullish().or(z.literal("")),
  errorMessage: z.string().max(2000).nullish(),
  url: z.string().max(2000).nullish(),
});

export const submitIssueReport = createServerFn({ method: "POST" })
  .validator((input: unknown) => submitSchema.parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Pull user-agent from the request via TanStack Start's server helpers.
    let userAgent: string | null = null;
    try {
      const spec = ["@tanstack", "react-start", "server"].join("/");
      const mod = await import(/* @vite-ignore */ spec);
      userAgent = mod.getRequestHeader?.("user-agent") ?? null;
    } catch {
      userAgent = null;
    }

    // Best-effort attach user id if the caller has a session.
    let userId: string | null = null;
    try {
      const authHeader = await (async () => {
        try {
          const spec = ["@tanstack", "react-start", "server"].join("/");
          const mod = await import(/* @vite-ignore */ spec);
          return mod.getRequestHeader?.("authorization") ?? null;
        } catch {
          return null;
        }
      })();
      if (authHeader?.toLowerCase().startsWith("bearer ")) {
        const token = authHeader.slice(7);
        const { data: userRes } = await supabaseAdmin.auth.getUser(token);
        userId = userRes?.user?.id ?? null;
      }
    } catch {
      userId = null;
    }

    const contact = data.contactEmail && data.contactEmail.length > 0 ? data.contactEmail : null;
    const { error } = await supabaseAdmin.from("issue_reports").insert({
      route: data.route,
      correlation_id: data.correlationId ?? null,
      message: data.message,
      contact_email: contact,
      error_message: data.errorMessage ?? null,
      user_agent: userAgent,
      url: data.url ?? null,
      user_id: userId,
    });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
