import { createFileRoute, Link, stripSearchParams, useSearch, useNavigate } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { z } from "zod";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { Rss, Search, X } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import {
  listPublishedPosts,
  getLatestPublishedPostAt,
  listPublicCategories,
} from "@/lib/cms.functions";
import { RssSubscribeButton } from "@/components/blog/RssSubscribeButton";
import { formatFeedDate, formatFeedTimestamp } from "@/lib/format-date";
import { trackEvent } from "@/lib/analytics";
import { resolveCover, coverAlt } from "@/lib/default-covers";
import { CoverImage } from "@/components/CoverImage";

import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

const RSS_FEED_URL = "https://domainry.app/rss.xml";

const PAGE_SIZE = 10;

const postsQuery = (page: number, categorySlug: string, q: string) =>
  queryOptions({
    queryKey: ["blog", "index", categorySlug || "all", q.trim().toLowerCase() || "all", page],
    queryFn: () => listPublishedPosts({ data: { page, pageSize: PAGE_SIZE, categorySlug, q } }),
  });

const latestQuery = queryOptions({
  queryKey: ["blog", "latest-published-at"],
  queryFn: () => getLatestPublishedPostAt(),
});

const categoriesQuery = queryOptions({
  queryKey: ["blog", "categories"],
  queryFn: () => listPublicCategories(),
});

const searchSchema = z.object({
  page: fallback(z.number().int().min(1), 1).default(1),
  category: fallback(z.string(), "").default(""),
  q: fallback(z.string(), "").default(""),
});

export const Route = createFileRoute("/blog/")({
  validateSearch: zodValidator(searchSchema),
  search: {
    middlewares: [stripSearchParams({ page: 1, category: "", q: "" })],
  },
  loaderDeps: ({ search }) => ({ page: search.page, category: search.category, q: search.q }),
  loader: async ({ context, deps }) => {
    const [, latest, categories] = await Promise.all([
      context.queryClient.ensureQueryData(postsQuery(deps.page, deps.category, deps.q)),
      context.queryClient.ensureQueryData(latestQuery),
      context.queryClient.ensureQueryData(categoriesQuery),
    ]);
    return {
      latestPublishedAt: latest.latestPublishedAt as string | null,
      categories: categories.categories,
      category: deps.category,
      q: deps.q,
    };
  },
  head: ({ loaderData }) => {
    const latestPublishedAt = loaderData?.latestPublishedAt ?? null;
    const categorySlug = loaderData?.category ?? "";
    const q = loaderData?.q ?? "";
    const categories = (loaderData?.categories ?? []) as { slug: string; name: string }[];
    const activeCategory = categories.find((c) => c.slug === categorySlug) ?? null;
    const searchParams = new URLSearchParams();
    if (activeCategory) searchParams.set("category", activeCategory.slug);
    if (q.trim()) searchParams.set("q", q.trim());
    const queryString = searchParams.toString();
    const pageUrl = queryString
      ? `https://domainry.app/blog?${queryString}`
      : "https://domainry.app/blog";
    const title = q.trim()
      ? `"${q.trim()}" — The Vault Journal | Domainry`
      : activeCategory
        ? `${activeCategory.name} — The Vault Journal | Domainry`
        : "The Vault Journal — Domain investing insights | Domainry";
    const description = q.trim()
      ? `Search results for "${q.trim()}" in the Domainry Vault Journal: ${activeCategory ? activeCategory.name.toLowerCase() + " posts on " : "posts on "}buying, renting, and selling premium domain names.`
      : activeCategory
        ? `${activeCategory.name} posts on Domainry: ${activeCategory.slug === "guides" ? "practical guides" : activeCategory.slug === "news" ? "curated news and market notes" : "insights"} on buying, renting, and selling premium domain names.`
        : "Guides, market notes, and best practices for buying, renting, and selling premium domain names on Domainry.";
    const jsonLd: Record<string, unknown> = {
      "@context": "https://schema.org",
      "@type": "Blog",
      "@id": pageUrl,
      url: pageUrl,
      name: activeCategory ? `${activeCategory.name} — The Vault Journal` : "The Vault Journal",
      description,
      inLanguage: "en",
      publisher: {
        "@type": "Organization",
        name: "Domainry",
        url: "https://domainry.app",
      },
      mainEntityOfPage: { "@type": "WebPage", "@id": pageUrl },
    };
    if (latestPublishedAt) {
      jsonLd.dateModified = latestPublishedAt;
      jsonLd.lastReviewed = latestPublishedAt;
    }
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: pageUrl },
        { property: "og:type", content: "website" },
        ...(latestPublishedAt
          ? [
              { property: "og:updated_time", content: latestPublishedAt } as const,
              { name: "article:modified_time", content: latestPublishedAt } as const,
            ]
          : []),
      ],
      links: [
        { rel: "canonical", href: pageUrl },
        {
          rel: "alternate",
          type: "application/rss+xml",
          title: "Domainry Journal",
          href: "https://domainry.app/rss.xml",
        },
      ],
      scripts: [
        {
          type: "application/ld+json",
          children: JSON.stringify(jsonLd),
        },
      ],
    };
  },
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: BlogIndex,
});

function BlogIndex() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/blog/" });
  const page = search.page;
  const categorySlug = search.category;
  const q = search.q;
  const { data } = useSuspenseQuery(postsQuery(page, categorySlug, q));
  const { data: latest } = useSuspenseQuery(latestQuery);
  const { data: categoriesData } = useSuspenseQuery(categoriesQuery);
  const categories = categoriesData.categories;
  const activeCategory = categories.find((c) => c.slug === categorySlug) ?? null;
  const totalPages = Math.max(1, Math.ceil((data.total ?? 0) / PAGE_SIZE));
  const hasPrev = page > 1;
  const hasNext = page < totalPages;
  const trimmedQ = q.trim();

  const [inputValue, setInputValue] = useState(q);
  useEffect(() => {
    setInputValue(q);
  }, [q]);
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = inputValue.trim();
      if (next !== trimmedQ) {
        navigate({
          search: (prev: { page?: number; category?: string; q?: string }) => ({
            ...prev,
            q: next || undefined,
            page: undefined,
          }),
        });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [inputValue, navigate, trimmedQ]);

  const isEmptyState = data.posts.length === 0 && page === 1;
  useEffect(() => {
    if (isEmptyState) {
      trackEvent("blog_empty_state_viewed", {
        source: "blog_index",
        properties: { category: categorySlug || "all", q: trimmedQ || undefined },
      });
    }
  }, [isEmptyState, categorySlug, trimmedQ]);

  useEffect(() => {
    if (categorySlug) {
      trackEvent("blog_category_filter_changed", {
        source: "blog_index",
        properties: { category: categorySlug, q: trimmedQ || undefined },
      });
    }
  }, [categorySlug, trimmedQ]);

  useEffect(() => {
    if (trimmedQ) {
      trackEvent("blog_search", {
        source: "blog_index",
        properties: { q: trimmedQ, category: categorySlug || "all" },
      });
    }
  }, [trimmedQ, categorySlug]);

  const lastUpdatedLabel = formatFeedDate(latest.latestPublishedAt);
  const lastUpdatedExact = formatFeedTimestamp(latest.latestPublishedAt);
  const lastUpdatedISO = latest.latestPublishedAt ?? undefined;

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 py-16 md:px-8 md:py-24">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Journal</p>
            <h1 className="mt-4 font-serif text-5xl md:text-6xl">
              {activeCategory ? activeCategory.name : "The Vault Journal"}
            </h1>
            <p className="mt-4 max-w-2xl text-muted-foreground">
              {activeCategory?.slug === "guides"
                ? "Domainry originals: practical guides on buying, selling, and renting premium names."
                : activeCategory?.slug === "news"
                  ? "Curated domain industry news and market notes from around the web."
                  : "Notes on domain investing, marketplace strategy, and the mechanics of buying premium names."}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1 pt-2">
            <RssSubscribeButton lastUpdatedAt={latest.latestPublishedAt} source="blog_header" />
            {lastUpdatedLabel ? (
              <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                Feed updated{" "}
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <time
                        dateTime={lastUpdatedISO}
                        title={lastUpdatedExact ?? undefined}
                        tabIndex={0}
                        aria-label={
                          lastUpdatedExact
                            ? `Feed updated ${lastUpdatedExact}`
                            : `Feed updated ${lastUpdatedLabel}`
                        }
                        className="cursor-help text-brass underline decoration-dotted underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass"
                      >
                        {lastUpdatedLabel}
                      </time>
                    </TooltipTrigger>
                    {lastUpdatedExact && (
                      <TooltipContent side="bottom" className="font-mono text-[11px]">
                        {lastUpdatedExact}
                      </TooltipContent>
                    )}
                  </Tooltip>
                </TooltipProvider>
              </p>
            ) : (
              <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                First dispatch coming soon
              </p>
            )}
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <nav className="flex flex-wrap items-center gap-2" aria-label="Journal categories">
            <Link
              to="/blog"
              search={(prev: { q?: string; category?: string; page?: number }) => ({ ...prev, category: undefined, page: undefined })}
              className={`rounded-full border px-4 py-2 font-mono text-[11px] uppercase tracking-[0.25em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                !categorySlug
                  ? "border-brass bg-brass/10 text-brass"
                  : "border-hairline text-muted-foreground hover:border-brass hover:text-brass"
              }`}
              aria-current={!categorySlug ? "page" : undefined}
            >
              All
            </Link>
            {categories.map((c) => {
              const isActive = categorySlug === c.slug;
              return (
                <Link
                  key={c.slug}
                  to="/blog"
                  search={(prev: { q?: string; category?: string; page?: number }) => ({ ...prev, category: c.slug, page: undefined })}
                  className={`rounded-full border px-4 py-2 font-mono text-[11px] uppercase tracking-[0.25em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                    isActive
                      ? "border-brass bg-brass/10 text-brass"
                      : "border-hairline text-muted-foreground hover:border-brass hover:text-brass"
                  }`}
                  aria-current={isActive ? "page" : undefined}
                >
                  {c.name}
                </Link>
              );
            })}
          </nav>

          <div className="relative w-full md:max-w-xs">
            <label htmlFor="blog-search" className="sr-only">
              Search posts
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="blog-search"
              type="search"
              placeholder="Search by title..."
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              className="h-10 rounded-full border-hairline bg-card/40 pl-10 pr-9 font-mono text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-brass focus-visible:ring-brass"
            />
            {inputValue && (
              <button
                type="button"
                onClick={() => {
                  setInputValue("");
                  navigate({
                    search: (prev: { page?: number; category?: string; q?: string }) => ({
                      ...prev,
                      q: undefined,
                      page: undefined,
                    }),
                  });
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-brass focus-visible:text-brass focus-visible:outline-none"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

          {data.posts.length === 0 ? (
          page > 1 ? (
            <p className="mt-16 text-sm text-muted-foreground">
              {trimmedQ
                ? `No more posts matching "${trimmedQ}" on this page.`
                : activeCategory
                  ? `No more ${activeCategory.name.toLowerCase()} posts on this page.`
                  : "No more posts on this page."}
            </p>
          ) : (
          <div className="mt-16 rounded-lg border border-dashed border-hairline bg-card/40 px-6 py-14 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-hairline bg-background/60">
                <Search className="h-5 w-5 text-brass" aria-hidden="true" />
              </div>
              <p className="mt-5 font-mono text-[10px] uppercase tracking-[0.3em] text-brass">
                {trimmedQ
                  ? "No matches"
                  : activeCategory
                    ? `${activeCategory.name} filter empty`
                    : "First dispatch coming soon"}
              </p>
              <h2 className="mt-3 font-serif text-2xl text-foreground">
                {trimmedQ
                  ? `No posts matching "${trimmedQ}"`
                  : activeCategory
                    ? `No ${activeCategory.name.toLowerCase()} posts yet`
                    : "The presses are warming up"}
              </h2>
              <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">
                {trimmedQ
                  ? "Try a different keyword or clear the search. The title search matches published posts only."
                  : activeCategory
                    ? "We haven't published anything in this category. Switch to another filter or subscribe and we'll let you know when the first one lands."
                    : "We're drafting the opening stories — news, analysis, and dispatches from the domain vault. Subscribe now and the first one will land in your reader the moment it publishes."}
              </p>
              <div className="mt-6 flex items-center justify-center">
                <RssSubscribeButton lastUpdatedAt={null} source="blog_empty_state" />
              </div>
            </div>
          )
        ) : (
          <ul className="mt-14 divide-y divide-hairline border-y border-hairline">
            {data.posts.map((p) => {
              const c = resolveCover(
                (p as { cover_image_url?: string | null }).cover_image_url,
                p.slug,
              );
              const cat = (
                p as unknown as { category?: { name: string; slug: string } | null }
              ).category;
              const author = (
                p as unknown as {
                  author?: { id: string; display_name: string; slug: string } | null;
                }
              ).author;
              const sourceUrl = (p as unknown as { source_url?: string | null }).source_url;
              const isGuide = cat?.slug === "guides";
              const isNews = cat?.slug === "news";
              return (
                <li key={p.id} className="py-6">
                  <article className="group grid gap-6 md:grid-cols-[220px_1fr]">
                    <Link
                      to="/blog/$slug"
                      params={{ slug: p.slug }}
                      className="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-4 focus-visible:ring-offset-background"
                      aria-label={`Read post: ${p.title}`}
                    >
                      <div className="aspect-[16/10] w-full overflow-hidden rounded-md border border-hairline bg-card/40 transition-colors group-hover:border-brass">
                        <CoverImage
                          src={c.src}
                          isFallback={c.isFallback}
                          title={p.title}
                          seed={p.slug}
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                      </div>
                    </Link>
                    <div>
                      <div className="flex items-baseline justify-between gap-4">
                        <h2 className="font-serif text-2xl md:text-3xl">
                          <Link
                            to="/blog/$slug"
                            params={{ slug: p.slug }}
                            className="transition-colors hover:text-brass"
                          >
                            {p.title}
                          </Link>
                        </h2>
                        {p.published_at && (
                          <time className="font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground whitespace-nowrap">
                            {new Date(p.published_at).toLocaleDateString(undefined, {
                              year: "numeric",
                              month: "short",
                              day: "numeric",
                            })}
                          </time>
                        )}
                      </div>
                      {(() => {
                        const byline = isGuide ? (
                          <>
                            By{" "}
                            {author?.slug ? (
                              <Link
                                to="/author/$slug"
                                params={{ slug: author.slug }}
                                className="hover:text-brass hover:underline underline-offset-4"
                              >
                                {author.display_name ?? "Stevie P"}
                              </Link>
                            ) : (
                              (author?.display_name ?? "Stevie P")
                            )}{" "}
                            · Domainry original
                          </>
                        ) : (
                          "Curated news · linked to source"
                        );
                        return (
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] uppercase tracking-[0.25em]">
                            {cat && <span className="text-brass">{cat.name}</span>}
                            {cat && (
                              <span className="text-hairline" aria-hidden>
                                ·
                              </span>
                            )}
                            <span className="text-muted-foreground">{byline}</span>
                          </div>
                        );
                      })()}
                      {p.excerpt && (
                        <p className="mt-2 text-sm text-muted-foreground">{p.excerpt}</p>
                      )}
                      <div className="mt-4 flex flex-wrap items-center gap-4">
                        <Link
                          to="/blog/$slug"
                          params={{ slug: p.slug }}
                          className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.3em] text-brass hover:underline underline-offset-4"
                        >
                          Read post
                          <span className="transition-transform group-hover:translate-x-1">→</span>
                        </Link>
                        {isNews && sourceUrl && (
                          <a
                            href={sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.3em] text-brass hover:underline underline-offset-4"
                            onClick={() =>
                              trackEvent("read_original_clicked", {
                                source: "blog_card",
                                properties: { slug: p.slug, category: "news" },
                              })
                            }
                          >
                            Read original
                            <span aria-hidden="true">↗</span>
                          </a>
                        )}
                      </div>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        )}

        {(hasPrev || hasNext) && (
          <nav
            className="mt-10 flex items-center justify-between gap-4"
            aria-label="Journal pagination"
          >
            {hasPrev ? (
              <Link
                to="/blog"
                search={(prev: { page?: number; category?: string; q?: string }) => ({
                  ...prev,
                  page: page - 1 === 1 ? undefined : page - 1,
                })}
                className="font-mono text-xs uppercase tracking-[0.3em] text-brass hover:underline"
              >
                ← Newer
              </Link>
            ) : (
              <span />
            )}
            <span className="font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
              Page {page} of {totalPages}
            </span>
            {hasNext ? (
              <Link
                to="/blog"
                search={(prev: { page?: number; category?: string; q?: string }) => ({
                  ...prev,
                  page: page + 1,
                })}
                className="font-mono text-xs uppercase tracking-[0.3em] text-brass hover:underline"
              >
                Older →
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}

        <div className="mt-20 border-t border-hairline pt-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <Rss className="h-4 w-4 text-brass" aria-hidden="true" />
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-brass">
                  RSS feed
                </p>
                <a
                  href={RSS_FEED_URL}
                  className="font-mono text-xs text-muted-foreground hover:text-brass focus-visible:text-brass break-all"
                >
                  {RSS_FEED_URL}
                </a>
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
              <RssSubscribeButton lastUpdatedAt={latest.latestPublishedAt} source="blog_footer" />
              {lastUpdatedLabel ? (
                <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                  Updated{" "}
                  <TooltipProvider delayDuration={150}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <time
                          dateTime={lastUpdatedISO}
                          title={lastUpdatedExact ?? undefined}
                          tabIndex={0}
                          aria-label={
                            lastUpdatedExact
                              ? `Feed updated ${lastUpdatedExact}`
                              : `Feed updated ${lastUpdatedLabel}`
                          }
                          className="cursor-help text-brass underline decoration-dotted underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass"
                        >
                          {lastUpdatedLabel}
                        </time>
                      </TooltipTrigger>
                      {lastUpdatedExact && (
                        <TooltipContent side="top" className="font-mono text-[11px]">
                          {lastUpdatedExact}
                        </TooltipContent>
                      )}
                    </Tooltip>
                  </TooltipProvider>
                </p>
              ) : (
                <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                  First dispatch coming soon
                </p>
              )}
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
