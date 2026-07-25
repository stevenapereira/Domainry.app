import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQuery } from "@tanstack/react-query";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { ShareBar } from "@/components/blog/ShareBar";
import { PostEngagement } from "@/components/blog/PostEngagement";
import { getPublishedPost, listRelatedPosts } from "@/lib/cms.functions";
import { resolveCover, coverAlt } from "@/lib/default-covers";
import { CoverImage } from "@/components/CoverImage";
import { trackEvent } from "@/lib/analytics";

const postQuery = (slug: string) =>
  queryOptions({
    queryKey: ["blog", "post", slug],
    queryFn: () => getPublishedPost({ data: { slug } }),
  });

const relatedQuery = (slug: string) =>
  queryOptions({
    queryKey: ["blog", "related", slug],
    queryFn: () => listRelatedPosts({ data: { slug, limit: 3 } }),
  });

export const Route = createFileRoute("/blog/$slug")({
  loader: async ({ params, context }) => {
    try {
      return await context.queryClient.ensureQueryData(postQuery(params.slug));
    } catch {
      throw notFound();
    }
  },
  head: ({ loaderData, params }) => {
    const p = loaderData;
    const url = `https://domainry.app/blog/${params.slug}`;
    const seoTitle = (p as unknown as { seo_title?: string | null })?.seo_title;
    const title = seoTitle || (p ? `${p.title} — Domainry Journal` : "Post — Domainry");
    const desc =
      p?.seo_description || p?.excerpt || "An article from The Vault Journal on Domainry.";
    const cover = p ? resolveCover(p.cover_image_url, params.slug) : null;
    const absoluteCover = cover
      ? cover.src.startsWith("http")
        ? cover.src
        : `https://domainry.app${cover.src}`
      : null;
    const meta: Array<Record<string, string>> = [
      { title },
      { name: "description", content: desc },
      { property: "og:title", content: seoTitle || p?.title || "Domainry Journal" },
      { property: "og:description", content: desc },
      { property: "og:url", content: url },
      { property: "og:type", content: "article" },
      { property: "og:site_name", content: "Domainry" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: seoTitle || p?.title || "Domainry Journal" },
      { name: "twitter:description", content: desc },
    ];
    if (p?.published_at) {
      meta.push({ property: "article:published_time", content: p.published_at });
    }
    if (p?.updated_at) {
      meta.push({ property: "article:modified_time", content: p.updated_at });
    }
    const category = (p as unknown as { category?: { name: string } | null })?.category;
    if (category?.name) {
      meta.push({ property: "article:section", content: category.name });
    }
    if (absoluteCover && p && cover) {
      meta.push({ property: "og:image", content: absoluteCover });
      meta.push({ property: "og:image:alt", content: coverAlt(p.title, cover.isFallback) });
      meta.push({ name: "twitter:image", content: absoluteCover });
      meta.push({ name: "twitter:image:alt", content: coverAlt(p.title, cover.isFallback) });
    }
    return {
      meta,
      links: [{ rel: "canonical", href: url }],
      scripts: p
        ? [
            {
              type: "application/ld+json",
              children: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "BlogPosting",
                headline: p.title,
                description: desc,
                image: absoluteCover || undefined,
                datePublished: p.published_at,
                dateModified: p.updated_at,
                mainEntityOfPage: url,
                author: (p as unknown as { author?: { display_name: string } | null })?.author
                  ?.display_name
                  ? {
                      "@type": "Person",
                      name: (p as unknown as { author: { display_name: string } }).author
                        .display_name,
                    }
                  : { "@type": "Organization", name: "Domainry" },
                publisher: {
                  "@type": "Organization",
                  name: "Domainry",
                  logo: { "@type": "ImageObject", url: "https://domainry.app/favicon.ico" },
                },
              }),
            },
          ]
        : undefined,
    };
  },

  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => (
    <div className="p-10 text-center">
      <p>Post not found.</p>
      <Link to="/blog" className="mt-4 inline-block text-brass underline">
        Back to the Journal
      </Link>
    </div>
  ),
  component: PostPage,
});

function PostPage() {
  const params = Route.useParams();
  const { data: post } = useSuspenseQuery(postQuery(params.slug));
  const { data: related } = useQuery(relatedQuery(params.slug));
  const relatedPosts = related?.posts ?? [];
  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-16 md:px-8 md:py-24">
        <Link
          to="/blog"
          className="font-mono text-xs uppercase tracking-[0.3em] text-brass hover:underline"
        >
          ← Journal
        </Link>
        <h1 className="mt-6 font-serif text-4xl md:text-6xl leading-tight">{post.title}</h1>
        {(() => {
          const words = (post.body || "").trim().split(/\s+/).filter(Boolean).length;
          const minutes = Math.max(1, Math.round(words / 220));
          return (
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
              {(() => {
                const cat = (
                  post as unknown as { category?: { name: string; slug: string } | null }
                ).category;
                const author = (
                  post as unknown as {
                    author?: { id: string; display_name: string; slug: string } | null;
                  }
                ).author;
                const src = (post as unknown as { source_url?: string | null }).source_url;
                const isGuide = cat?.slug === "guides";
                return (
                  <>
                    {cat && <span className="text-brass">{cat.name}</span>}
                    {cat && (
                      <span aria-hidden className="text-hairline">
                        ·
                      </span>
                    )}
                    {isGuide ? (
                      <span>
                        By{" "}
                        {author?.slug ? (
                          <Link
                            to="/author/$slug"
                            params={{ slug: author.slug }}
                            className="text-brass hover:underline underline-offset-4"
                          >
                            {author.display_name ?? "Stevie P"}
                          </Link>
                        ) : (
                          (author?.display_name ?? "Stevie P")
                        )}
                      </span>
                    ) : (
                      <span>
                        Curated news
                        {src && (
                          <>
                            {" · "}
                            <a
                              href={src}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-brass hover:underline normal-case tracking-normal"
                            >
                              Read original ↗
                            </a>
                          </>
                        )}
                      </span>
                    )}
                    <span aria-hidden className="text-hairline">
                      ·
                    </span>
                  </>
                );
              })()}
              {post.published_at && (
                <time>
                  {new Date(post.published_at).toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                  })}
                </time>
              )}
              <span aria-hidden className="text-hairline">
                ·
              </span>
              <span>{minutes} min read</span>
              <span aria-hidden className="text-hairline">
                ·
              </span>
              <span>{words.toLocaleString()} words</span>
            </div>
          );
        })()}

        <PostEngagement postId={post.id} variant="stats" />


        {(() => {
          const cat = (post as unknown as { category?: { name: string; slug: string } | null })
            .category;
          const src = (post as unknown as { source_url?: string | null }).source_url;
          if (cat?.slug !== "news" || !src) return null;
          return (
            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-2 rounded-sm border border-brass bg-brass/10 px-4 py-2 font-mono text-xs uppercase tracking-[0.2em] text-brass transition hover:bg-brass/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              onClick={() =>
                trackEvent("read_original_clicked", {
                  source: "post_page",
                  properties: { slug: params.slug, category: "news" },
                })
              }
            >
              Read original article
              <span aria-hidden="true">↗</span>
            </a>
          );
        })()}

        {(() => {
          const c = resolveCover(post.cover_image_url, params.slug);
          return (
            <CoverImage
              src={c.src}
              isFallback={c.isFallback}
              title={post.title}
              seed={params.slug}
              className="mt-8 w-full rounded-md border border-hairline"
            />
          );
        })()}
        <ShareBar url={`https://domainry.app/blog/${params.slug}`} title={post.title} />
        <article className="prose prose-invert mt-10 max-w-none whitespace-pre-wrap text-base leading-relaxed text-foreground/90">
          {post.body}
        </article>
        <PostEngagement postId={post.id} />
        <ShareBar url={`https://domainry.app/blog/${params.slug}`} title={post.title} />

        {relatedPosts.length > 0 && (
          <section className="mt-20 border-t border-hairline pt-12">
            <h2 className="font-mono text-xs uppercase tracking-[0.3em] text-brass">
              Related reading
            </h2>
            <div className="mt-6 grid gap-6 md:grid-cols-3">
              {relatedPosts.map((rp: any) => {
                const rc = resolveCover(rp.cover_image_url, rp.slug);
                return (
                  <Link
                    key={rp.id}
                    to="/blog/$slug"
                    params={{ slug: rp.slug }}
                    className="group flex flex-col rounded-md border border-hairline bg-card/40 p-4 transition hover:border-brass hover:bg-card/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  >
                    <div className="mb-4 overflow-hidden rounded-sm border border-hairline">
                      <CoverImage
                        src={rc.src}
                        isFallback={rc.isFallback}
                        title={rp.title}
                        seed={rp.slug}
                        className="aspect-video w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                      />
                    </div>
                    {rp.category?.name && (
                      <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-brass">
                        {rp.category.name}
                      </span>
                    )}
                    <h3 className="mt-2 font-serif text-lg leading-snug group-hover:text-brass">
                      {rp.title}
                    </h3>
                    {rp.excerpt && (
                      <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">
                        {rp.excerpt}
                      </p>
                    )}
                    {rp.published_at && (
                      <time className="mt-3 block font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                        {new Date(rp.published_at).toLocaleDateString(undefined, {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                        })}
                      </time>
                    )}
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
