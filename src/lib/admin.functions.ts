import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type AdminAccess = {
  isAdmin: boolean;
  isAuditor: boolean;
  canAccessAdmin: boolean;
};

export const checkIsAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminAccess> => {
    const [{ data: admin }, { data: auditor }] = await Promise.all([
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "auditor" }),
    ]);
    const isAdmin = Boolean(admin);
    const isAuditor = Boolean(auditor);
    return { isAdmin, isAuditor, canAccessAdmin: isAdmin || isAuditor };
  });
