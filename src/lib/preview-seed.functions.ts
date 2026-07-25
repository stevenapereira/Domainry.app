import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { isPreviewHost } from "./preview-host";

const inputSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().min(1).max(80).optional(),
});

/**
 * Preview-only helper: create (or reset the password for) a user in the
 * editor preview's dev auth environment so the same credentials from the
 * live site can sign in here. Guarded by request host — refuses on any
 * production host so it can never mint accounts on the live database.
 */
export const seedPreviewAccount = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => inputSchema.parse(raw))
  .handler(async ({ data }) => {
    const host = getRequestHeader("host") ?? getRequestHeader("x-forwarded-host") ?? "";
    if (!isPreviewHost(host)) {
      throw new Error("This action is only available in the editor preview.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Look for an existing user with this email in the dev environment.
    const { data: list, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 200,
    });
    if (listErr) throw new Error(listErr.message);
    const existing = list?.users.find(
      (u) => u.email?.toLowerCase() === data.email.toLowerCase(),
    );

    if (existing) {
      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(existing.id, {
        password: data.password,
        email_confirm: true,
      });
      if (updErr) throw new Error(updErr.message);
      return { ok: true as const, created: false };
    }

    const { error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: data.displayName ? { display_name: data.displayName } : {},
    });
    if (createErr) throw new Error(createErr.message);
    return { ok: true as const, created: true };
  });
