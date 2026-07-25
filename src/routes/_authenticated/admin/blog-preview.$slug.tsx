import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { adminGetPostBySlug } from "@/lib/cms.functions";
import { resolveCover, coverAlt } from "@/lib/default-covers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Copy } from "lucide-react";
import { toast } from "sonner";

const previewQuery = (slug: string) =>
  queryOptions({
    queryKey: ["admin", "blog", "preview", slug],
    queryFn: () => adminGetPostBySlug({ data: { slug } }),
  });

export const Route = createFileRoute("/_authenticated/admin/blog-preview/$slug")({
  loader: async ({ params, context }) => {
    const post = await context.queryClient.ensureQueryData(previewQuery(params.slug));
    if (!post) throw notFound();
    return post;
  },
  head: () => ({
    meta: [
      { title: "Draft preview — Admin" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  notFoundComponent: () => (
    <div className="p-10 text-center">
      <p>Draft not found.</p>
      <Link to="/admin/blog-news" className="mt-4 inline-block text-brass underline">
        Back to News auto
      </Link>
    </div>
  ),
  component: PreviewPage,
});

function PreviewPage() {
  const params = Route.useParams();
  const { data: post } = useSuspenseQuery(previewQuery(params.slug));
  if (!post) return null;

  const permalink =
    typeof window !== "undefined"
      ? `${window.location.origin}/admin/blog-preview/${post.slug}`
      : `/admin/blog-preview/${post.slug}`;

  const copyPermalink = async () => {
    try {
      await navigator.clipboard.writeText(permalink);
      toast.success("Permalink copied");
    } catch {
      toast.error("Copy failed");
    }
  };

  return (
    <div>
      <SiteHeader />
      <div className="border-b border-hairline bg-muted/30">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-3 md:px-8">
          <div className="flex items-center gap-2">
            <Badge variant={post.published ? "default" : "secondary"}>
              {post.published ? "Live" : "Draft"}
            </Badge>
            <span className="font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
              Preview · admin only
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={copyPermalink}>
              <Copy className="h-3.5 w-3.5 mr-2" />
              Copy permalink
            </Button>
            {post.published && (
              <Link
                to="/blog/$slug"
                params={{ slug: post.slug }}
                className="text-xs text-brass underline"
              >
                View live post
              </Link>
            )}
            <Link
              to="/admin/blog-news"
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              ← News auto
            </Link>
          </div>
        </div>
      </div>
      <main className="mx-auto max-w-3xl px-4 py-16 md:px-8 md:py-24">
        <h1 className="font-serif text-4xl md:text-6xl leading-tight">{post.title}</h1>
        <time className="mt-4 block font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
          {post.published_at
            ? new Date(post.published_at).toLocaleDateString(undefined, {
                year: "numeric",
                month: "long",
                day: "numeric",
              })
            : `Draft · updated ${new Date(post.updated_at).toLocaleString()}`}
        </time>
        {(() => {
          const c = resolveCover(post.cover_image_url, post.slug);
          return (
            <img
              src={c.src}
              alt={coverAlt(post.title, c.isFallback)}
              className="mt-8 w-full rounded-md border border-hairline"
              loading="lazy"
            />
          );
        })()}
        {post.excerpt && (
          <p className="mt-6 font-serif text-xl text-muted-foreground">{post.excerpt}</p>
        )}
        <article className="prose prose-invert mt-10 max-w-none whitespace-pre-wrap text-base leading-relaxed text-foreground/90">
          {post.body}
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
