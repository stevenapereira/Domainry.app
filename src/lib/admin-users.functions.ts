import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";


export type ManagedRole = "admin" | "auditor";

export type AdminUserRow = {
  id: string;
  email: string | null;
  display_name: string | null;
  created_at: string | null;
  is_admin: boolean;
  is_auditor: boolean;
};

async function assertAdmin(context: { supabase: any; userId: string }) {
  const { data: isAdmin } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (!isAdmin) throw new Error("Forbidden");
}

const listInput = z
  .object({ search: z.string().trim().optional(), limit: z.number().int().min(1).max(200).optional() })
  .optional()
  .default({});

export const listAdminUsers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.parse(d))
  .handler(async ({ data, context }): Promise<AdminUserRow[]> => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const limit = data.limit ?? 100;
    const { data: authList, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: limit,
    });
    if (listErr) throw listErr;

    const q = (data.search ?? "").toLowerCase();
    const users = q
      ? authList.users.filter((u) => (u.email ?? "").toLowerCase().includes(q))
      : authList.users;

    const ids = users.map((u) => u.id);
    const [{ data: profiles }, { data: roles }] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, display_name").in("id", ids),
      supabaseAdmin.from("user_roles").select("user_id, role").in("user_id", ids),
    ]);
    const adminSet = new Set((roles ?? []).filter((r) => r.role === "admin").map((r) => r.user_id));
    const auditorSet = new Set(
      (roles ?? []).filter((r) => r.role === "auditor").map((r) => r.user_id),
    );
    const nameMap = new Map((profiles ?? []).map((p) => [p.id, p.display_name]));

    return users.map((u) => ({
      id: u.id,
      email: u.email ?? null,
      display_name: nameMap.get(u.id) ?? null,
      created_at: u.created_at ?? null,
      is_admin: adminSet.has(u.id),
      is_auditor: auditorSet.has(u.id),
    }));
  });

const mutateInput = z.object({
  user_id: z.string().uuid(),
  grant: z.boolean(),
  role: z.enum(["admin", "auditor"]).optional().default("admin"),
});

export const setAdminRole = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => mutateInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; granted: boolean; role: ManagedRole }> => {
    // requireAdmin re-checked has_role server-side & enforced same-origin.


    if (!data.grant && data.role === "admin" && data.user_id === context.userId) {
      throw new Error("You cannot revoke your own admin role.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");

    if (data.grant) {
      const { error } = await supabaseAdmin
        .from("user_roles")
        .upsert({ user_id: data.user_id, role: data.role }, { onConflict: "user_id,role" });
      if (error) throw error;
    } else {
      const { error } = await supabaseAdmin
        .from("user_roles")
        .delete()
        .eq("user_id", data.user_id)
        .eq("role", data.role);
      if (error) throw error;
    }

    await writeAudit({
      category: "security",
      action: `user_role.${data.role}.${data.grant ? "grant" : "revoke"}`,
      actor_id: context.userId,
      target_type: "user",
      target_id: data.user_id,
      details: { role: data.role },
    });

    return { ok: true, granted: data.grant, role: data.role };
  });
