import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";

function serverClient() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  return createClient<Database>(process.env.SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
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
}

export type PostMetrics = {
  views: number;
  thumbs_up: number;
  thumbs_down: number;
  my_reaction: "up" | "down" | null;
};

export const getPostMetrics = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) =>
    z.object({ post_id: z.string().uuid(), session_hash: z.string().optional() }).parse(d),
  )
  .handler(async ({ data }): Promise<PostMetrics> => {
    const sb = serverClient();
    const { data: m } = await sb
      .from("blog_post_metrics")
      .select("views, thumbs_up, thumbs_down")
      .eq("post_id", data.post_id)
      .maybeSingle();
    let mine: "up" | "down" | null = null;
    if (data.session_hash && data.session_hash.length >= 8) {
      const { data: r } = await sb
        .from("blog_post_reactions")
        .select("reaction")
        .eq("post_id", data.post_id)
        .eq("session_hash", data.session_hash)
        .maybeSingle();
      mine = (r?.reaction as "up" | "down" | undefined) ?? null;
    }
    return {
      views: Number(m?.views ?? 0),
      thumbs_up: Number(m?.thumbs_up ?? 0),
      thumbs_down: Number(m?.thumbs_down ?? 0),
      my_reaction: mine,
    };
  });

export const recordPostView = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const sb = serverClient();
    await sb.rpc("record_blog_post_view", { p_post_id: data.post_id });
    return { ok: true };
  });

export const setPostReaction = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        post_id: z.string().uuid(),
        session_hash: z.string().min(8).max(128),
        reaction: z.enum(["up", "down"]),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ reaction: "up" | "down" | null }> => {
    const sb = serverClient();
    const { data: r, error } = await sb.rpc("set_blog_post_reaction", {
      p_post_id: data.post_id,
      p_session_hash: data.session_hash,
      p_reaction: data.reaction,
    });
    if (error) throw error;
    return { reaction: (r as "up" | "down" | null) ?? null };
  });
