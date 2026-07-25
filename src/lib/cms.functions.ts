import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";
import type { Database } from "@/integrations/supabase/types";

function publicClient() {
  return createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
}

export type BlogPost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  body: string;
  cover_image_url: string | null;
  seo_title: string | null;
  seo_description: string | null;
  published: boolean;
  published_at: string | null;
  scheduled_publish_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Faq = {
  id: string;
  question: string;
  answer: string;
  sort_order: number;
  published: boolean;
};

export type BlogCategory = {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
};

// ============ PUBLIC READS ============

export const listPublishedPosts = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) =>
    z
      .object({
        categorySlug: z.string().optional(),
        q: z.string().optional(),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
      })
      .optional()
      .parse(d),
  )
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const page = data?.page ?? 1;
    const pageSize = data?.pageSize ?? 10;
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    let categoryId: string | null = null;
    if (data?.categorySlug) {
      const { data: cat } = await supabase
        .from("blog_categories")
        .select("id")
        .eq("slug", data.categorySlug)
        .maybeSingle();
      categoryId = cat?.id ?? null;
      if (!categoryId) return { posts: [], total: 0, page, pageSize };
    }
    const searchTerm = data?.q?.trim();
    let q = supabase
      .from("blog_posts")
      .select(
        "id, slug, title, excerpt, cover_image_url, published_at, source_url, category:blog_categories(id, name, slug), author:profiles!blog_posts_author_profile_fkey(id, display_name, slug)",
        { count: "exact" },
      )
      .eq("published", true)
      .order("published_at", { ascending: false, nullsFirst: false })
      .range(from, to);
    if (categoryId) q = q.eq("category_id", categoryId);
    if (searchTerm) q = q.ilike("title", `%${searchTerm}%`);
    const { data: posts, error, count } = await q;
    if (error) throw new Error(error.message);
    return { posts: posts ?? [], total: count ?? 0, page, pageSize };
  });

export const getLatestPublishedPostAt = createServerFn({ method: "GET" }).handler(async () => {
  const supabase = publicClient();
  const { data, error } = await supabase
    .from("blog_posts")
    .select("published_at")
    .eq("published", true)
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return { latestPublishedAt: (data?.published_at as string | null) ?? null };
});

export const listPublicCategories = createServerFn({ method: "GET" }).handler(async () => {
  const supabase = publicClient();
  const { data, error } = await supabase
    .from("blog_categories")
    .select("id, name, slug, sort_order")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);
  return { categories: (data ?? []) as BlogCategory[] };
});

export const getPublishedPost = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ slug: z.string() }).parse(d))
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const { data: post, error } = await supabase
      .from("blog_posts")
      .select(
        "*, category:blog_categories(id, name, slug), author:profiles!blog_posts_author_profile_fkey(id, display_name, slug)",
      )
      .eq("slug", data.slug)
      .eq("published", true)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!post) throw new Error("Not found");
    return post as BlogPost & {
      category: BlogCategory | null;
      author: { id: string; display_name: string | null; slug: string | null } | null;
    };
  });

export const getAuthorBySlug = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ slug: z.string() }).parse(d))
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("id, display_name, slug, avatar_url, bio, created_at")
      .eq("slug", data.slug)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!profile) throw new Error("Not found");
    return profile as {
      id: string;
      display_name: string | null;
      slug: string;
      avatar_url: string | null;
      bio: string | null;
      created_at: string;
    };
  });

export const listAuthorGuides = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) =>
    z
      .object({ authorId: z.string().uuid(), limit: z.number().int().min(1).max(50).optional() })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const { data: category } = await supabase
      .from("blog_categories")
      .select("id")
      .eq("slug", "guides")
      .maybeSingle();
    const categoryId = category?.id ?? null;
    if (!categoryId) return { posts: [] };
    const { data: posts, error } = await supabase
      .from("blog_posts")
      .select(
        "id, slug, title, excerpt, cover_image_url, published_at, source_url, category:blog_categories(id, name, slug), author:profiles!blog_posts_author_profile_fkey(id, display_name, slug)",
      )
      .eq("published", true)
      .eq("author_id", data.authorId)
      .eq("category_id", categoryId)
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(data.limit ?? 50);
    if (error) throw new Error(error.message);
    return { posts: (posts ?? []) as unknown as BlogPost[] };
  });

export const listRelatedPosts = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) =>
    z.object({ slug: z.string(), limit: z.number().int().min(1).max(12).optional() }).parse(d),
  )
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const limit = data.limit ?? 3;
    const { data: current } = await supabase
      .from("blog_posts")
      .select("id, category_id")
      .eq("slug", data.slug)
      .eq("published", true)
      .maybeSingle();
    if (!current) return { posts: [] };

    const select =
      "id, slug, title, excerpt, cover_image_url, published_at, source_url, category:blog_categories(id, name, slug), author:profiles!blog_posts_author_profile_fkey(id, display_name, slug)";
    let posts: any[] = [];
    if (current.category_id) {
      const { data: sameCat } = await supabase
        .from("blog_posts")
        .select(select)
        .eq("published", true)
        .eq("category_id", current.category_id)
        .neq("id", current.id)
        .order("published_at", { ascending: false, nullsFirst: false })
        .limit(limit);
      posts = sameCat ?? [];
    }
    if (posts.length < limit) {
      const excludeIds = [current.id, ...posts.map((p) => p.id)];
      const { data: fillers } = await supabase
        .from("blog_posts")
        .select(select)
        .eq("published", true)
        .not("id", "in", `(${excludeIds.join(",")})`)
        .order("published_at", { ascending: false, nullsFirst: false })
        .limit(limit - posts.length);
      posts = posts.concat(fillers ?? []);
    }
    return { posts };
  });

export const listPublishedFaqs = createServerFn({ method: "GET" }).handler(async () => {
  const supabase = publicClient();
  const { data, error } = await supabase
    .from("faqs")
    .select("id, question, answer, sort_order, published")
    .eq("published", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return { faqs: (data ?? []) as Faq[] };
});

// ============ ADMIN ============

async function assertAdmin(context: { supabase: any; userId: string }) {
  const { data: isAdmin } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (!isAdmin) throw new Error("Forbidden");
}

export const adminListPosts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { data, error } = await context.supabase
      .from("blog_posts")
      .select(
        "id, slug, title, published, published_at, updated_at, scheduled_publish_at, auto_regen_paused",
      )
      .order("updated_at", { ascending: false });
    if (error) throw error;
    return { posts: data ?? [] };
  });

export const adminGetPost = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { data: post, error } = await context.supabase
      .from("blog_posts")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw error;
    return post as BlogPost | null;
  });

export const adminGetPostBySlug = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ slug: z.string().min(1) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { data: post, error } = await context.supabase
      .from("blog_posts")
      .select("*")
      .eq("slug", data.slug)
      .maybeSingle();
    if (error) throw error;
    return post as BlogPost | null;
  });

const postInput = z.object({
  id: z.string().optional(),
  slug: z
    .string()
    .min(1)
    .regex(/^[a-z0-9-]+$/, "lowercase, digits, hyphens"),
  title: z.string().min(1),
  excerpt: z.string().nullable().optional(),
  body: z.string(),
  cover_image_url: z.string().url().nullable().optional().or(z.literal("")),
  seo_title: z.string().max(70).nullable().optional(),
  seo_description: z.string().nullable().optional(),
  published: z.boolean(),
  category_id: z.string().uuid().nullable().optional(),
  scheduled_publish_at: z.string().datetime().nullable().optional(),
});

export const adminUpsertPost = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => postInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const now = new Date().toISOString();
    // If a schedule is set in the future, force draft state.
    const scheduled = data.scheduled_publish_at ?? null;
    const scheduledInFuture = !!scheduled && new Date(scheduled).getTime() > Date.now();
    const isPublished = scheduledInFuture ? false : data.published;
    const row = {
      slug: data.slug,
      title: data.title,
      excerpt: data.excerpt || null,
      body: data.body,
      cover_image_url: data.cover_image_url || null,
      seo_title: data.seo_title || null,
      seo_description: data.seo_description || null,
      published: isPublished,
      author_id: context.userId,
      published_at: isPublished ? now : null,
      category_id: data.category_id ?? null,
      scheduled_publish_at: isPublished ? null : scheduled,
    };
    if (data.id) {
      const { error } = await context.supabase.from("blog_posts").update(row).eq("id", data.id);
      if (error) throw error;
      return { id: data.id };
    }

    const { data: inserted, error } = await context.supabase
      .from("blog_posts")
      .insert(row)
      .select("id")
      .single();
    if (error) throw error;
    return { id: inserted.id };
  });

export const adminDeletePost = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("blog_posts").delete().eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

// FAQs

export const adminListFaqs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { data, error } = await context.supabase
      .from("faqs")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return { faqs: (data ?? []) as Faq[] };
  });

const faqInput = z.object({
  id: z.string().optional(),
  question: z.string().min(1),
  answer: z.string().min(1),
  sort_order: z.number().int(),
  published: z.boolean(),
});

export const adminUpsertFaq = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => faqInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { writeAudit } = await import("@/lib/audit.server");
    const row = {
      question: data.question,
      answer: data.answer,
      sort_order: data.sort_order,
      published: data.published,
    };
    if (data.id) {
      const { data: prev } = await context.supabase
        .from("faqs")
        .select("question,answer,sort_order,published")
        .eq("id", data.id)
        .maybeSingle();
      const { error } = await context.supabase.from("faqs").update(row).eq("id", data.id);
      if (error) throw error;
      const changed: Record<string, { from: unknown; to: unknown }> = {};
      if (prev) {
        for (const k of ["question", "answer", "sort_order", "published"] as const) {
          if (prev[k] !== row[k]) changed[k] = { from: prev[k], to: row[k] };
        }
      }
      await writeAudit({
        category: "content",
        action: "faq.update",
        actor_id: context.userId,
        target_type: "faq",
        target_id: data.id,
        details: { changed, question: row.question },
      });
      return { id: data.id };
    }
    const { data: inserted, error } = await context.supabase
      .from("faqs")
      .insert(row)
      .select("id")
      .single();
    if (error) throw error;
    await writeAudit({
      category: "content",
      action: "faq.create",
      actor_id: context.userId,
      target_type: "faq",
      target_id: inserted.id,
      details: { after: row },
    });
    return { id: inserted.id };
  });

export const adminDeleteFaq = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { writeAudit } = await import("@/lib/audit.server");
    const { data: prev } = await context.supabase
      .from("faqs")
      .select("question,answer,sort_order,published")
      .eq("id", data.id)
      .maybeSingle();
    const { error } = await context.supabase.from("faqs").delete().eq("id", data.id);
    if (error) throw error;
    await writeAudit({
      category: "content",
      action: "faq.delete",
      actor_id: context.userId,
      target_type: "faq",
      target_id: data.id,
      details: { before: prev ?? null },
    });
    return { ok: true };
  });


export const adminReorderFaqs = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ ids: z.array(z.string()).min(1) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { writeAudit } = await import("@/lib/audit.server");
    const { data: existing, error: readErr } = await context.supabase
      .from("faqs")
      .select("id,sort_order")
      .in("id", data.ids);
    if (readErr) throw readErr;
    const prevOrder = (existing ?? [])
      .slice()
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((r) => r.id);
    const updates = data.ids.map((id, i) => ({ id, sort_order: (i + 1) * 10 }));
    for (const u of updates) {
      const { error } = await context.supabase
        .from("faqs")
        .update({ sort_order: u.sort_order })
        .eq("id", u.id);
      if (error) throw error;
    }
    await writeAudit({
      category: "content",
      action: "faq.reorder",
      actor_id: context.userId,
      target_type: "faq",
      details: { from: prevOrder, to: data.ids },
    });
    return { ok: true };
  });

export const adminRevertFaqUpdate = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ auditLogId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { writeAudit } = await import("@/lib/audit.server");

    // RLS: admins can read audit_logs.
    const { data: log, error: logErr } = await context.supabase
      .from("audit_logs")
      .select("id, action, target_type, target_id, details")
      .eq("id", data.auditLogId)
      .maybeSingle();
    if (logErr) throw logErr;
    if (!log) throw new Error("Audit entry not found");
    if (log.action !== "faq.update" || log.target_type !== "faq" || !log.target_id) {
      throw new Error("Not a revertible FAQ edit");
    }
    const details = (log.details ?? {}) as {
      changed?: Record<string, { from: unknown; to: unknown }>;
    };
    const changed = details.changed ?? {};
    const allowed = ["question", "answer", "sort_order", "published"] as const;
    const revertRow: Record<string, unknown> = {};
    for (const k of allowed) {
      if (k in changed) revertRow[k] = changed[k].from;
    }
    if (Object.keys(revertRow).length === 0) throw new Error("Nothing to revert");

    const { data: current } = await context.supabase
      .from("faqs")
      .select("question,answer,sort_order,published")
      .eq("id", log.target_id)
      .maybeSingle();
    if (!current) throw new Error("FAQ no longer exists");

    const { error: updErr } = await context.supabase
      .from("faqs")
      .update(revertRow as never)
      .eq("id", log.target_id);
    if (updErr) throw updErr;

    const applied: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of Object.keys(revertRow)) {
      applied[k] = { from: (current as Record<string, unknown>)[k], to: revertRow[k] };
    }
    await writeAudit({
      category: "content",
      action: "faq.revert",
      actor_id: context.userId,
      target_type: "faq",
      target_id: log.target_id,
      details: { reverted_audit_id: log.id, changed: applied },
    });
    return { ok: true, faqId: log.target_id };
  });

// ============ HOMEPAGE HERO ============

export type HomepageHero = {
  eyebrow: string;
  title: string;
  title_italic: string;
  subheading: string;
  primary_cta_label: string;
  primary_cta_href: string;
  secondary_cta_label: string;
  secondary_cta_href: string;
};

const HERO_DEFAULTS: HomepageHero = {
  eyebrow: "Est. 2026 · The private domain vault",
  title: "Where premium domains change",
  title_italic: "hands.",
  subheading:
    "Buy outright, lease monthly, or place a bid on the internet's most coveted addresses. List your own inventory and reach serious buyers.",
  primary_cta_label: "Browse the vault",
  primary_cta_href: "/browse",
  secondary_cta_label: "List a domain",
  secondary_cta_href: "/pricing",
};

export const getHomepageHero = createServerFn({ method: "GET" }).handler(async () => {
  const supabase = publicClient();
  const { data, error } = await supabase
    .from("site_content")
    .select("value")
    .eq("key", "homepage_hero")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return { ...HERO_DEFAULTS, ...((data?.value as Partial<HomepageHero>) ?? {}) } as HomepageHero;
});

const heroInput = z.object({
  eyebrow: z.string().max(200),
  title: z.string().min(1).max(200),
  title_italic: z.string().max(80),
  subheading: z.string().max(600),
  primary_cta_label: z.string().max(60),
  primary_cta_href: z.string().max(500),
  secondary_cta_label: z.string().max(60),
  secondary_cta_href: z.string().max(500),
});

export const adminUpdateHomepageHero = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => heroInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase
      .from("site_content")
      .upsert(
        {
          key: "homepage_hero",
          value: data,
          updated_by: context.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" },
      );
    if (error) throw error;
    return { ok: true };
  });

// ============ CATEGORIES (admin) ============

export const adminListCategories = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { data, error } = await context.supabase
      .from("blog_categories")
      .select("id, name, slug, sort_order")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) throw error;
    return { categories: (data ?? []) as BlogCategory[] };
  });

const categoryInput = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(80),
  slug: z
    .string()
    .min(1)
    .regex(/^[a-z0-9-]+$/, "lowercase, digits, hyphens"),
  sort_order: z.number().int().default(0),
});

export const adminUpsertCategory = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => categoryInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const row = { name: data.name, slug: data.slug, sort_order: data.sort_order };
    if (data.id) {
      const { error } = await context.supabase
        .from("blog_categories")
        .update(row)
        .eq("id", data.id);
      if (error) throw error;
      return { id: data.id };
    }
    const { data: inserted, error } = await context.supabase
      .from("blog_categories")
      .insert(row)
      .select("id")
      .single();
    if (error) throw error;
    return { id: inserted.id };
  });

export const adminDeleteCategory = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("blog_categories").delete().eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

// ============ MARKETING PAGES ============

export type MarketingPage = {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  body: string;
  seo_description: string | null;
  published: boolean;
  updated_at: string;
};

export const getMarketingPage = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ slug: z.string() }).parse(d))
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const { data: page, error } = await supabase
      .from("marketing_pages")
      .select("id, slug, title, subtitle, body, seo_description, published, updated_at")
      .eq("slug", data.slug)
      .eq("published", true)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (page as MarketingPage | null) ?? null;
  });

export const adminListMarketingPages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { data, error } = await context.supabase
      .from("marketing_pages")
      .select("id, slug, title, published, updated_at")
      .order("slug", { ascending: true });
    if (error) throw error;
    return { pages: data ?? [] };
  });

export const adminGetMarketingPage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ slug: z.string() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { data: page, error } = await context.supabase
      .from("marketing_pages")
      .select("*")
      .eq("slug", data.slug)
      .maybeSingle();
    if (error) throw error;
    return page as MarketingPage | null;
  });

const marketingPageInput = z.object({
  id: z.string().optional(),
  slug: z
    .string()
    .min(1)
    .regex(/^[a-z0-9-]+$/, "lowercase, digits, hyphens"),
  title: z.string().min(1),
  subtitle: z.string().nullable().optional(),
  body: z.string(),
  seo_description: z.string().nullable().optional(),
  published: z.boolean(),
});

export const adminUpsertMarketingPage = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => marketingPageInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const row = {
      slug: data.slug,
      title: data.title,
      subtitle: data.subtitle || null,
      body: data.body,
      seo_description: data.seo_description || null,
      published: data.published,
      updated_by: context.userId,
      updated_at: new Date().toISOString(),
    };
    const { error } = await context.supabase
      .from("marketing_pages")
      .upsert(row, { onConflict: "slug" });
    if (error) throw error;
    return { ok: true };
  });

export const adminDeleteMarketingPage = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase.from("marketing_pages").delete().eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });
