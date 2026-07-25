import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type AuditPresetRow = {
  id: string;
  name: string;
  /** JSON-stringified filter object. */
  filters: string;
  created_at: string;
  updated_at: string;
};

type DbPresetRow = {
  id: string;
  name: string;
  filters: unknown;
  created_at: string;
  updated_at: string;
};

const toRow = (r: DbPresetRow): AuditPresetRow => ({
  id: r.id,
  name: r.name,
  filters: r.filters == null ? "{}" : JSON.stringify(r.filters),
  created_at: r.created_at,
  updated_at: r.updated_at,
});

async function assertAllowed(context: { supabase: unknown; userId: string }) {
  const sb = context.supabase as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
  };
  const [{ data: isAdmin }, { data: isAuditor }] = await Promise.all([
    sb.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
    sb.rpc("has_role", { _user_id: context.userId, _role: "auditor" }),
  ]);
  if (!isAdmin && !isAuditor) throw new Error("Forbidden");
}

export const listAuditPresets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AuditPresetRow[]> => {
    await assertAllowed(context);
    const sb = context.supabase as unknown as {
      from: (t: string) => {
        select: (c: string) => {
          eq: (k: string, v: string) => {
            order: (
              c: string,
              o: { ascending: boolean },
            ) => Promise<{ data: unknown; error: unknown }>;
          };
        };
      };
    };
    const { data, error } = await sb
      .from("audit_filter_presets")
      .select("id,name,filters,created_at,updated_at")
      .eq("user_id", context.userId)
      .order("updated_at", { ascending: false });
    if (error) throw error as Error;
    return ((data as DbPresetRow[]) ?? []).map(toRow);
  });

const saveInput = z.object({
  name: z.string().trim().min(1).max(120),
  filters: z.record(z.string(), z.unknown()),
});

export const saveAuditPreset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => saveInput.parse(d))
  .handler(async ({ data, context }): Promise<AuditPresetRow> => {
    await assertAllowed(context);
    const sb = context.supabase as unknown as {
      from: (t: string) => {
        upsert: (
          v: Record<string, unknown>,
          o: { onConflict: string },
        ) => {
          select: (c: string) => {
            single: () => Promise<{ data: unknown; error: unknown }>;
          };
        };
      };
    };
    const { data: row, error } = await sb
      .from("audit_filter_presets")
      .upsert(
        {
          user_id: context.userId,
          name: data.name,
          filters: data.filters,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,name" },
      )
      .select("id,name,filters,created_at,updated_at")
      .single();
    if (error) throw error as Error;
    return toRow(row as DbPresetRow);
  });

const deleteInput = z.object({ id: z.string().uuid() });

export const deleteAuditPreset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => deleteInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    await assertAllowed(context);
    const sb = context.supabase as unknown as {
      from: (t: string) => {
        delete: () => {
          eq: (k: string, v: string) => {
            eq: (k: string, v: string) => Promise<{ error: unknown }>;
          };
        };
      };
    };
    const { error } = await sb
      .from("audit_filter_presets")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw error as Error;
    return { ok: true };
  });
