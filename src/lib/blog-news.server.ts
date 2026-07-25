// Server-only helpers to fetch domain-industry news and generate blog posts.
import Firecrawl from "@mendable/firecrawl-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type CitedSource = { url: string; title?: string };

type GeneratedPost = {
  title: string;
  slug: string;
  excerpt: string;
  seo_description: string;
  body: string;
  source_url?: string;
  source_title?: string;
  sources?: CitedSource[];
};

function normalizeUrl(u: string | undefined | null): string | null {
  if (!u) return null;
  try {
    const url = new URL(u.trim());
    url.hash = "";
    // strip common tracking params
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "ref", "ref_src"].forEach((k) =>
      url.searchParams.delete(k),
    );
    let s = url.toString();
    if (s.endsWith("/")) s = s.slice(0, -1);
    return s.toLowerCase();
  } catch {
    return null;
  }
}


function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70) || `post-${Date.now()}`;
}

async function ensureUniqueSlug(base: string): Promise<string> {
  let candidate = base;
  let n = 2;
  while (true) {
    const { data } = await supabaseAdmin
      .from("blog_posts")
      .select("id")
      .eq("slug", candidate)
      .maybeSingle();
    if (!data) return candidate;
    candidate = `${base}-${n++}`;
    if (n > 50) return `${base}-${Date.now()}`;
  }
}

// Fetch the source page and extract an og:image / twitter:image URL.
// Returns null if the page is unreachable or has no usable image tag.
async function fetchOgImage(sourceUrl: string | undefined | null): Promise<string | null> {
  if (!sourceUrl) return null;
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(sourceUrl, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        // Some publishers block default UAs.
        "user-agent":
          "Mozilla/5.0 (compatible; DomainryBot/1.0; +https://domainry.app)",
        accept: "text/html,application/xhtml+xml",
      },
    });
    clearTimeout(t);
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 200000);
    const patterns: RegExp[] = [
      /<meta[^>]+property=["']og:image:secure_url["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+name=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+name=["']twitter:image:src["'][^>]+content=["']([^"']+)["']/i,
      // content-before-property variants
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i,
    ];
    for (const rx of patterns) {
      const m = html.match(rx);
      if (m?.[1]) {
        try {
          const abs = new URL(m[1], sourceUrl).toString();
          if (/^https?:\/\//i.test(abs)) return abs;
        } catch {
          // ignore
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

// Branded art-deco vault covers used as fallback when a source page
// exposes no og:image. Rotated deterministically by slug so each post
// keeps a stable image across re-renders.
const DEFAULT_COVERS = [
  "https://domainry.app/blog-covers/welcome-to-domainry-launch.jpg",
  "https://domainry.app/blog-covers/guide-domain-investing-101.jpg",
  "https://domainry.app/blog-covers/guide-marketplace-strategy.jpg",
  "https://domainry.app/blog-covers/guide-buying-premium-names.jpg",
];

function pickDefaultCover(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return DEFAULT_COVERS[Math.abs(h) % DEFAULT_COVERS.length];
}




async function searchNews(query: string, limit: number) {
  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) throw new Error("FIRECRAWL_API_KEY not configured");
  const fc = new Firecrawl({ apiKey });
  const res = await fc.search(query, {
    limit,
    tbs: "qdr:w", // past week
    scrapeOptions: { formats: ["markdown"] },
  });
  // SDK v2 returns { web: [...] } or a flat array; normalize.
  const anyRes = res as unknown as {
    web?: Array<{ url?: string; title?: string; description?: string; markdown?: string }>;
    data?: Array<{ url?: string; title?: string; description?: string; markdown?: string }>;
  };
  return anyRes.web ?? anyRes.data ?? [];
}

async function generateWithAI(
  sources: Array<{ url?: string; title?: string; description?: string; markdown?: string }>,
): Promise<GeneratedPost[]> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) throw new Error("LOVABLE_API_KEY not configured");

  const compact = sources.slice(0, 8).map((s, i) => ({
    n: i + 1,
    title: s.title ?? "",
    url: s.url ?? "",
    description: s.description ?? "",
    excerpt: (s.markdown ?? "").slice(0, 1600),
  }));

  const system =
    "You are an editor for Domainry, a premium domain-name marketplace. Write short, well-sourced editorial posts about the domain-name industry: news, market movements, TLD trends, DNS/registrar technology, and the future of domains. Ground everything in the sources provided. Never fabricate quotes or numbers. Cite sources inline as [Source N](url).";

  const user = `Turn the following sources into 3 distinct blog posts. Each post covers a different angle (news roundup, deep-dive on one trend, and a forward-looking piece on the future of domains). Return ONLY valid JSON matching this schema:

{
  "posts": [
    {
      "title": "string, 6–12 words, no clickbait",
      "slug": "kebab-case, 3–8 words",
      "excerpt": "1–2 sentences, <220 chars",
      "seo_description": "<160 chars",
      "body": "markdown, 350–600 words, with 2–4 section headings and inline [Source N](url) citations for every factual claim",
      "source_url": "primary source url (must be one of the provided source urls)",
      "source_title": "primary source title",
      "sources": [{ "url": "https://...", "title": "..." }]
    }
  ]
}

Requirements:
- Every factual claim must include an inline [Source N](url) citation.
- "sources" MUST list every source cited in the body (url + title), in order of first citation.
- Do NOT reuse the same primary source_url across posts.

Sources:
${JSON.stringify(compact, null, 2)}`;


  const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "google/gemini-2.5-flash",
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`AI gateway ${resp.status}: ${text.slice(0, 500)}`);
  }
  const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = json.choices?.[0]?.message?.content ?? "";
  let parsed: { posts?: GeneratedPost[] };
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("AI returned invalid JSON");
  }
  return (parsed.posts ?? []).filter((p) => p.title && p.body);
}

export async function runBlogNewsFetch(
  triggeredBy: "cron" | "manual" | "unknown" = "cron",
): Promise<{
  inserted: number;
  skipped: number;
  sourceCount: number;
  posts: Array<{ id: string; slug: string; title: string }>;
}> {
  const startedAt = Date.now();
  const recordRun = async (row: {
    status: "success" | "failed";
    inserted_count?: number;
    skipped_count?: number;
    source_count?: number;
    error_message?: string | null;
    details?: unknown;
  }) => {
    try {
      await supabaseAdmin.from("blog_news_runs").insert({
        status: row.status,
        triggered_by: triggeredBy,
        inserted_count: row.inserted_count ?? 0,
        skipped_count: row.skipped_count ?? 0,
        source_count: row.source_count ?? 0,
        duration_ms: Date.now() - startedAt,
        error_message: row.error_message ?? null,
        details: (row.details ?? null) as import("@/integrations/supabase/types").Json,
      });
    } catch (e) {
      console.error("blog_news_runs insert failed", e);
    }
  };

  try {
    const { data: settingRows } = await supabaseAdmin
      .from("platform_settings")
      .select("key,value")
      .in("key", [
        "blog_news_query",
        "blog_news_auto_publish",
        "blog_news_auto_regenerate",
        "blog_news_regenerate_prompt",
      ]);
    const map = new Map((settingRows ?? []).map((r) => [r.key, r.value]));
    const rawQuery = map.get("blog_news_query");
    const queries: string[] = Array.isArray(rawQuery)
      ? (rawQuery as unknown[]).map((q) => String(q).trim()).filter((q) => q.length > 0)
      : typeof rawQuery === "string" && rawQuery.trim().length > 0
        ? [rawQuery.trim()]
        : ["domain names news industry trends"];
    const autoPublish = Boolean(map.get("blog_news_auto_publish") ?? false);
    const autoRegenerate = Boolean(map.get("blog_news_auto_regenerate") ?? false);
    const regeneratePrompt =
      (map.get("blog_news_regenerate_prompt") as string | null)?.trim() ||
      "Rewrite the post to be more engaging and concise. Keep all citations intact and preserve the Sources list.";

    const now = new Date().toISOString();
    const insertedAll: Array<{ id: string; slug: string; title: string; query: string }> = [];
    const perQuery: Array<{ query: string; inserted: number; skipped: number; sourceCount: number; error?: string }> = [];
    let skippedAll = 0;
    let sourceCountAll = 0;

    // Load previously-seen source URLs so we skip duplicate headlines across runs.
    const { data: seenRows } = await supabaseAdmin
      .from("blog_posts")
      .select("source_url")
      .not("source_url", "is", null);
    const seenUrls = new Set<string>();
    for (const r of seenRows ?? []) {
      const n = normalizeUrl((r as { source_url: string | null }).source_url);
      if (n) seenUrls.add(n);
    }

    for (const query of queries) {
      try {
        const rawSources = await searchNews(query, 8);
        sourceCountAll += rawSources.length;

        // Dedupe within the batch and against previously-seen URLs.
        const sources: typeof rawSources = [];
        const batchSeen = new Set<string>();
        let dupSkipped = 0;
        for (const s of rawSources) {
          const n = normalizeUrl(s.url);
          if (!n) continue;
          if (seenUrls.has(n) || batchSeen.has(n)) {
            dupSkipped++;
            continue;
          }
          batchSeen.add(n);
          sources.push(s);
        }

        if (sources.length === 0) {
          perQuery.push({ query, inserted: 0, skipped: dupSkipped, sourceCount: rawSources.length });
          skippedAll += dupSkipped;
          continue;
        }

        const generated = await generateWithAI(sources);
        let qInserted = 0;
        let qSkipped = dupSkipped;

        for (const p of generated) {
          const primary = normalizeUrl(p.source_url);
          if (!primary) {
            qSkipped++;
            continue;
          }
          if (seenUrls.has(primary)) {
            qSkipped++;
            continue;
          }
          seenUrls.add(primary);

          // Build a citations block from p.sources (fallback to primary only).
          const citations: CitedSource[] = [];
          const citedSeen = new Set<string>();
          const pushCite = (url?: string, title?: string) => {
            const n = normalizeUrl(url);
            if (!n || citedSeen.has(n)) return;
            citedSeen.add(n);
            citations.push({ url: url!.trim(), title });
          };
          (p.sources ?? []).forEach((c) => pushCite(c.url, c.title));
          pushCite(p.source_url, p.source_title);

          const sourcesMd = citations
            .map((c, i) => `${i + 1}. [${c.title ?? c.url}](${c.url})`)
            .join("\n");
          const body = `${p.body}\n\n---\n\n### Sources\n\n${sourcesMd}`;

          const slug = await ensureUniqueSlug(slugify(p.slug || p.title));
          const coverImageUrl = (await fetchOgImage(p.source_url)) ?? pickDefaultCover(slug);
          const row = {
            slug,
            title: p.title.slice(0, 180),
            excerpt: (p.excerpt ?? "").slice(0, 300) || null,
            seo_description: (p.seo_description ?? "").slice(0, 300) || null,
            body,
            source_url: p.source_url!.trim(),
            cover_image_url: coverImageUrl,
            published: autoPublish,
            published_at: autoPublish ? now : null,
          };

          const { data, error } = await supabaseAdmin
            .from("blog_posts")
            .insert(row)
            .select("id,slug,title")
            .single();
          if (error) {
            console.error("blog-news insert failed", error.message);
            qSkipped++;
            continue;
          }
          insertedAll.push({ ...data, query });
          qInserted++;
        }

        skippedAll += qSkipped;
        perQuery.push({ query, inserted: qInserted, skipped: qSkipped, sourceCount: rawSources.length });
      } catch (qErr) {
        const msg = qErr instanceof Error ? qErr.message : String(qErr);
        console.error(`blog-news query "${query}" failed`, msg);
        perQuery.push({ query, inserted: 0, skipped: 0, sourceCount: 0, error: msg });
      }
    }

    // ---- Backfill cover images for existing posts that don't have one ----
    let coversBackfilled = 0;
    try {
      const { data: needsCover } = await supabaseAdmin
        .from("blog_posts")
        .select("id, slug, source_url")
        .is("cover_image_url", null)
        .order("created_at", { ascending: false })
        .limit(25);
      for (const row of needsCover ?? []) {
        const r = row as { id: string; slug: string; source_url: string | null };
        const img = (await fetchOgImage(r.source_url)) ?? pickDefaultCover(r.slug);
        const { error: upErr } = await supabaseAdmin
          .from("blog_posts")
          .update({ cover_image_url: img })
          .eq("id", r.id);
        if (!upErr) coversBackfilled++;
      }
    } catch (e) {
      console.error("cover backfill failed", e);
    }




    // ---- Optional: auto-regenerate & publish existing drafts ----
    let regenResult: { regenerated: number; published: number; failures: Array<{ id: string; error: string }> } = {
      regenerated: 0,
      published: 0,
      failures: [],
    };
    if (autoRegenerate) {
      regenResult = await runAutoRegenerateDrafts(regeneratePrompt);
    }

    await supabaseAdmin.from("platform_settings").upsert(
      [
        { key: "blog_news_last_run_at", value: now as unknown as import("@/integrations/supabase/types").Json },
        {
          key: "blog_news_last_status",
          value: {
            ok: true,
            inserted: insertedAll.length,
            skipped: skippedAll,
            sourceCount: sourceCountAll,
            autoPublished: autoPublish,
            autoRegenerated: autoRegenerate,
            regenerated: regenResult.regenerated,
            regenPublished: regenResult.published,
            coversBackfilled,
            queries: perQuery,
          } as unknown as import("@/integrations/supabase/types").Json,
        },
      ],
      { onConflict: "key" },
    );


    await recordRun({
      status: "success",
      inserted_count: insertedAll.length,
      skipped_count: skippedAll,
      source_count: sourceCountAll,
      details: {
        autoPublished: autoPublish,
        autoRegenerated: autoRegenerate,
        regenerate: regenResult,
        queries: perQuery,
        posts: insertedAll,
      },
    });

    return { inserted: insertedAll.length, skipped: skippedAll, sourceCount: sourceCountAll, posts: insertedAll };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recordRun({ status: "failed", error_message: msg });
    throw err;
  }
}

// Regenerates every non-paused draft with the stored prompt, then publishes it.
// Runs sequentially to avoid gateway rate spikes.
export async function runAutoRegenerateDrafts(prompt: string): Promise<{
  regenerated: number;
  published: number;
  failures: Array<{ id: string; error: string }>;
}> {
  const { data: drafts, error } = await supabaseAdmin
    .from("blog_posts")
    .select("id")
    .eq("published", false)
    .eq("auto_regen_paused", false)
    .is("scheduled_publish_at", null)
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) throw error;

  let regenerated = 0;
  let published = 0;
  const failures: Array<{ id: string; error: string }> = [];
  const now = new Date().toISOString();
  for (const d of drafts ?? []) {
    try {
      await regenerateDraftPost(d.id, prompt);
      regenerated++;
      const { error: pubErr } = await supabaseAdmin
        .from("blog_posts")
        .update({ published: true, published_at: now, scheduled_publish_at: null })
        .eq("id", d.id)
        .eq("auto_regen_paused", false);
      if (pubErr) throw pubErr;
      published++;
    } catch (e) {
      failures.push({ id: d.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { regenerated, published, failures };
}

// ---------- Regenerate a single draft with a custom prompt ----------

async function scrapeUrl(url: string): Promise<string> {
  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) return "";
  try {
    const fc = new Firecrawl({ apiKey });
    const res = (await fc.scrape(url, { formats: ["markdown"] })) as unknown as {
      markdown?: string;
      data?: { markdown?: string };
    };
    return (res.markdown ?? res.data?.markdown ?? "").slice(0, 6000);
  } catch (e) {
    console.error("firecrawl scrape failed", e);
    return "";
  }
}

async function regenerateWithAI(args: {
  instructions: string;
  title: string;
  excerpt: string | null;
  body: string;
  source_url: string | null;
  source_markdown: string;
}): Promise<{
  title: string;
  excerpt: string;
  seo_description: string;
  body: string;
}> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) throw new Error("LOVABLE_API_KEY not configured");

  const system =
    "You are an editor for Domainry, a premium domain-name marketplace. You rewrite editorial posts about the domain-name industry. Ground everything in the source material provided. Never fabricate quotes or numbers. Preserve inline citations of the form [Source N](url) where possible.";

  const user = `Rewrite the following blog post according to these instructions. Return ONLY valid JSON matching the schema.

INSTRUCTIONS:
${args.instructions}

CURRENT POST:
Title: ${args.title}
Excerpt: ${args.excerpt ?? ""}
Body:
${args.body}

${args.source_url ? `PRIMARY SOURCE URL: ${args.source_url}` : ""}
${args.source_markdown ? `SOURCE CONTENT (excerpt):\n${args.source_markdown}` : ""}

Schema:
{
  "title": "6–12 words, no clickbait",
  "excerpt": "1–2 sentences, <220 chars",
  "seo_description": "<160 chars",
  "body": "markdown, 350–600 words, 2–4 section headings, inline [Source N](url) citations preserved. Include a trailing '### Sources' list if the current body has one."
}`;

  const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "google/gemini-2.5-flash",
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`AI gateway ${resp.status}: ${text.slice(0, 500)}`);
  }
  const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = json.choices?.[0]?.message?.content ?? "";
  let parsed: { title?: string; excerpt?: string; seo_description?: string; body?: string };
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("AI returned invalid JSON");
  }
  if (!parsed.title || !parsed.body) throw new Error("AI response missing required fields");
  return {
    title: parsed.title.slice(0, 180),
    excerpt: (parsed.excerpt ?? "").slice(0, 300),
    seo_description: (parsed.seo_description ?? "").slice(0, 300),
    body: parsed.body,
  };
}

export async function regenerateDraftPost(
  id: string,
  instructions: string,
): Promise<{ id: string; title: string; excerpt: string; seo_description: string; body: string }> {
  const { data: post, error } = await supabaseAdmin
    .from("blog_posts")
    .select("id,title,excerpt,body,source_url,seo_description")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!post) throw new Error("Draft not found");

  const sourceMd = post.source_url ? await scrapeUrl(post.source_url) : "";
  const result = await regenerateWithAI({
    instructions: instructions.trim() || "Rewrite the post to be more engaging and concise. Keep all citations intact.",
    title: post.title,
    excerpt: post.excerpt,
    body: post.body,
    source_url: post.source_url,
    source_markdown: sourceMd,
  });

  const { error: upErr } = await supabaseAdmin
    .from("blog_posts")
    .update({
      title: result.title,
      excerpt: result.excerpt || null,
      seo_description: result.seo_description || post.seo_description,
      body: result.body,
    })
    .eq("id", id);
  if (upErr) throw upErr;

  return { id, ...result };
}


