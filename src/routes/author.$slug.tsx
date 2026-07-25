import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { getAuthorBySlug, listAuthorGuides } from "@/lib/cms.functions";
import { resolveCover, coverAlt } from "@/lib/default-covers";
import { supabase } from "@/integrations/supabase/client";
import { Settings, ArrowLeft } from "lucide-react";

const authorQuery = (slug: string) =>
  queryOptions({
    queryKey: ["author", slug],
    queryFn: () => getAuthorBySlug({ data: { slug } }),
  });

const guidesQuery = (authorId: string) =>
  queryOptions({
    queryKey: ["author", authorId, "guides"],
    queryFn: () => listAuthorGuides({ data: { authorId } }),
  });

export const Route = createFileRoute("/author/$slug")({
  loader: async ({ params, context }) => {
    try {
      const author = await context.queryClient.ensureQueryData(authorQuery(params.slug));
      const guides = await context.queryClient.ensureQueryData(guidesQuery(author.id));
      return { author, guides };
    } catch {
      throw notFound();
    }
  },
  head: ({ loaderData, params }) => {
    const author = loaderData?.author;
    const name = author?.display_name ?? params.slug;
    const url = `https://domainry.app/author/${params.slug}`;
    const title = `${name} — Domainry Vault Journal`;
    const description = `Guides and articles by ${name} on Domainry — the premium domain marketplace.`;
    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "ProfilePage",
      "@id": url,
      url,
      name: title,
      description,
      inLanguage: "en",
      mainEntity: {
        "@type": "Person",
        name,
        url,
        ...(author?.avatar_url ? { image: author.avatar_url } : {}),
      },
      publisher: {
        "@type": "Organization",
        name: "Domainry",
        url: "https://domainry.app",
      },
    };
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: url },
        { property: "og:type", content: "profile" },
        { name: "twitter:card", content: "summary" },
      ],
      links: [{ rel: "canonical", href: url }],
      scripts: [{ type: "application/ld+json", children: JSON.stringify(jsonLd) }],
    };
  },
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Author not found</div>,
  component: AuthorPage,
});

function AuthorPage() {
  const { slug } = Route.useParams();
  const { data: author } = useSuspenseQuery(authorQuery(slug));
  const { data: guides } = useSuspenseQuery(guidesQuery(author.id));
  const [isOwner, setIsOwner] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setIsOwner(data.user?.id === author.id);
    });
  }, [author.id]);

  const displayName = author.display_name ?? slug;

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 py-16 md:px-8 md:py-24">
        <Link
          to="/blog"
          className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.3em] text-brass hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Journal
        </Link>

        <div className="mt-8 flex items-start gap-6">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full border border-hairline bg-card/50 text-2xl font-serif uppercase text-brass">
            {displayName.charAt(0)}
          </div>
          <div className="flex-1">
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">
              Vault Journal author
            </p>
            <h1 className="mt-2 font-serif text-4xl md:text-5xl">{displayName}</h1>
            {author.bio && <p className="mt-3 max-w-2xl text-muted-foreground">{author.bio}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-4 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
              <span>
                {guides.posts.length} guide{guides.posts.length === 1 ? "" : "s"}
              </span>
              {isOwner && (
                <Link
                  to="/admin/settings"
                  className="inline-flex items-center gap-1.5 text-brass hover:underline"
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  Admin profile
                </Link>
              )}
            </div>
          </div>
        </div>

        <div className="mt-14">
          <h2 className="font-mono text-xs uppercase tracking-[0.3em] text-brass">
            In-house guides
          </h2>
          {guides.posts.length === 0 ? (
            <p className="mt-6 text-muted-foreground">No guides published yet.</p>
          ) : (
            <ul className="mt-6 divide-y divide-hairline border-y border-hairline">
              {guides.posts.map((p) => {
                const c = resolveCover(p.cover_image_url, p.slug);
                return (
                  <li key={p.id} className="py-6">
                    <Link
                      to="/blog/$slug"
                      params={{ slug: p.slug }}
                      className="group block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-4 focus-visible:ring-offset-background"
                    >
                      <div className="grid gap-6 md:grid-cols-[180px_1fr]">
                        <div className="aspect-[16/10] w-full overflow-hidden rounded-md border border-hairline bg-card/40 transition-colors group-hover:border-brass group-focus-visible:border-brass">
                          <img
                            src={c.src}
                            alt={coverAlt(p.title, c.isFallback)}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] group-focus-visible:scale-[1.03]"
                          />
                        </div>
                        <div>
                          <h3 className="font-serif text-xl md:text-2xl group-hover:text-brass transition-colors">
                            {p.title}
                          </h3>
                          {p.published_at && (
                            <time className="mt-2 block font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
                              {new Date(p.published_at).toLocaleDateString(undefined, {
                                year: "numeric",
                                month: "short",
                                day: "numeric",
                              })}
                            </time>
                          )}
                          {p.excerpt && (
                            <p className="mt-3 text-sm text-muted-foreground">{p.excerpt}</p>
                          )}
                          <span className="mt-4 inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.3em] text-brass group-hover:underline underline-offset-4">
                            Read guide
                            <span className="transition-transform group-hover:translate-x-1">
                              →
                            </span>
                          </span>
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
