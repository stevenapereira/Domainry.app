import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

export type PathRedirect = {
  id: string;
  from_path: string;
  to_path: string;
  code: number;
  note: string | null;
  hit_count: number;
  last_hit_at: string | null;
  created_at: string;
  updated_at: string;
};

function normalizePath(input: string): string {
  let p = (input ?? "").trim();
  p = p.replace(/^https?:\/\/[^/]+/i, "");
  if (!p.startsWith("/")) p = "/" + p;
  if (p.length > 1 && p.endsWith("/")) p = p.replace(/\/+$/, "");
  return p;
}

// Public resolver used by the 404 page (no auth required).
export const resolveRedirect = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) =>
    z.object({ pathname: z.string().min(1).max(2048) }).parse(input),
  )
  .handler(async ({ data }): Promise<{ to: string; code: number } | null> => {
    const from = normalizePath(data.pathname);
    const { createClient } = await import("@supabase/supabase-js");
    const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
    const url = process.env.SUPABASE_URL!;
    const client = createClient(url, key, {
      auth: { persistSession: false },
      global: {
        fetch: (input, init) => {
          const h = new Headers(init?.headers);
          if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) {
            h.delete("Authorization");
          }
          h.set("apikey", key);
          return fetch(input, { ...init, headers: h });
        },
      },
    });
    const { data: row, error } = await client
      .from("path_redirects")
      .select("to_path, code")
      .eq("from_path", from)
      .maybeSingle();
    if (error) return null;
    if (!row) return null;
    // Fire-and-forget hit counter.
    client.rpc("bump_redirect_hit", { _from_path: from }).then(() => {}, () => {});
    return { to: row.to_path, code: row.code };
  });

async function assertAdmin(context: {
  supabase: import("@supabase/supabase-js").SupabaseClient;
  userId: string;
}) {
  const { data, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Forbidden");
}

export const listRedirects = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PathRedirect[]> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("path_redirects")
      .select("id, from_path, to_path, code, note, hit_count, last_hit_at, created_at, updated_at")
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    return (data ?? []) as PathRedirect[];
  });

const upsertSchema = z.object({
  from_path: z.string().min(1).max(2048),
  to_path: z.string().min(1).max(2048),
  code: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308)]).default(301),
  note: z.string().max(500).optional().nullable(),
});

export const upsertRedirect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => upsertSchema.parse(input))
  .handler(async ({ data, context }): Promise<PathRedirect> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await assertAdmin(context as any);
    const from = normalizePath(data.from_path);
    const to = data.to_path.trim();
    if (from === normalizePath(to)) throw new Error("Source and target cannot match");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("path_redirects")
      .upsert(
        {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          from_path: from,
          to_path: to,
          code: data.code,
          note: data.note ?? null,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          created_by: (context as any).userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "from_path" },
      )
      .select("id, from_path, to_path, code, note, hit_count, last_hit_at, created_at, updated_at")
      .single();
    if (error) throw new Error(error.message);
    return row as PathRedirect;
  });

export const deleteRedirect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("path_redirects").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
