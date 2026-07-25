import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";
import type { Database } from "@/integrations/supabase/types";
import {
  defaultPageEnabled,
  defaultSectionEnabled,
  getEnvKind,
} from "@/lib/visibility-defaults";

function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

export type VisibilityRow = {
  page_slug: string;
  section_key: string;
  enabled: boolean;
  placeholder_title: string | null;
  placeholder_message: string | null;
  placeholder_graphic: string | null;
  updated_at?: string;
};

export type PageVisibility = {
  pageEnabled: boolean;
  pagePlaceholder: {
    title: string | null;
    message: string | null;
    graphic: string | null;
  };
  sections: Record<
    string,
    {
      enabled: boolean;
      title: string | null;
      message: string | null;
      graphic: string | null;
    }
  >;
};

/** Known pages & sections. Kept in code so admin UI has a stable list. */
export const KNOWN_PAGES: Array<{
  slug: string;
  label: string;
  sections: Array<{ key: string; label: string }>;
}> = [
  {
    slug: "home",
    label: "Home",
    sections: [
      { key: "on_the_block", label: "On the block (live auctions)" },
      { key: "featured_lots", label: "Featured lots" },
      { key: "recent_drops", label: "Recent drops" },
      { key: "the_blog", label: "From the Journal" },
    ],
  },
  { slug: "drops", label: "Drops", sections: [] },
  { slug: "browse", label: "Browse", sections: [] },
  { slug: "auctions", label: "Auctions", sections: [] },
  { slug: "pricing", label: "Pricing", sections: [] },
  { slug: "how-it-works", label: "How it works", sections: [] },
  { slug: "blog", label: "Blog", sections: [] },
  { slug: "faq", label: "FAQ", sections: [] },
];

function emptyFor(page: string): PageVisibility {
  const env = getEnvKind();
  const known = KNOWN_PAGES.find((p) => p.slug === page);
  const sections: PageVisibility["sections"] = {};
  if (known) {
    for (const s of known.sections) {
      sections[s.key] = {
        enabled: defaultSectionEnabled(page, s.key, env),
        title: null,
        message: null,
        graphic: null,
      };
    }
  }
  return {
    pageEnabled: defaultPageEnabled(page, env),
    pagePlaceholder: { title: null, message: null, graphic: null },
    sections,
  };
}

export const getPageVisibility = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ page: z.string() }).parse(d))
  .handler(async ({ data }): Promise<PageVisibility> => {
    const base = emptyFor(data.page);
    try {
      const supabase = publicClient();
      const { data: rows, error } = await supabase
        .from("page_visibility")
        .select("*")
        .eq("page_slug", data.page);
      if (error || !rows) return base;
      const out: PageVisibility = {
        pageEnabled: base.pageEnabled,
        pagePlaceholder: base.pagePlaceholder,
        sections: { ...base.sections },
      };
      for (const r of rows as VisibilityRow[]) {
        if (!r.section_key) {
          out.pageEnabled = r.enabled;
          out.pagePlaceholder = {
            title: r.placeholder_title,
            message: r.placeholder_message,
            graphic: r.placeholder_graphic,
          };
        } else {
          out.sections[r.section_key] = {
            enabled: r.enabled,
            title: r.placeholder_title,
            message: r.placeholder_message,
            graphic: r.placeholder_graphic,
          };
        }
      }
      return out;
    } catch {
      return base;
    }
  });

export const adminListVisibility = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<VisibilityRow[]> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");
    const { data, error } = await context.supabase
      .from("page_visibility")
      .select("*")
      .order("page_slug")
      .order("section_key");
    if (error) throw error;
    return (data ?? []) as VisibilityRow[];
  });

const upsertInput = z.object({
  page_slug: z.string().min(1).max(64),
  section_key: z.string().max(64).default(""),
  enabled: z.boolean(),
  placeholder_title: z.string().max(200).nullable().optional(),
  placeholder_message: z.string().max(1000).nullable().optional(),
  placeholder_graphic: z.string().max(500).nullable().optional(),
});

export const adminUpsertVisibility = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => upsertInput.parse(d))
  .handler(async ({ data, context }) => {
    const row = {
      page_slug: data.page_slug,
      section_key: data.section_key ?? "",
      enabled: data.enabled,
      placeholder_title: data.placeholder_title ?? null,
      placeholder_message: data.placeholder_message ?? null,
      placeholder_graphic: data.placeholder_graphic ?? null,
      updated_at: new Date().toISOString(),
      updated_by: context.userId,
    };
    const { error } = await context.supabase
      .from("page_visibility")
      .upsert(row, { onConflict: "page_slug,section_key" });
    if (error) throw error;
    return { ok: true };
  });
