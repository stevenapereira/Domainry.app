import { createFileRoute, notFound } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Markdown } from "@/components/site/Markdown";
import { getMarketingPage, type MarketingPage } from "@/lib/cms.functions";

const pageQuery = (slug: string) =>
  queryOptions({
    queryKey: ["marketing-page", slug],
    queryFn: () => getMarketingPage({ data: { slug } }),
  });

export const Route = createFileRoute("/p/$slug")({
  loader: async ({ context, params }) => {
    const page = await context.queryClient.ensureQueryData(pageQuery(params.slug));
    if (!page) throw notFound();
    return { page };
  },
  head: ({ loaderData }) => {
    const page = loaderData?.page as MarketingPage | undefined;
    if (!page) return { meta: [{ title: "Not found — Domainry" }] };
    const url = `https://domainry.app/p/${page.slug}`;
    return {
      meta: [
        { title: `${page.title} — Domainry` },
        { name: "description", content: page.seo_description ?? page.subtitle ?? page.title },
        { property: "og:title", content: page.title },
        { property: "og:description", content: page.seo_description ?? page.subtitle ?? page.title },
        { property: "og:url", content: url },
        { property: "og:type", content: "article" },
      ],
      links: [{ rel: "canonical", href: url }],
    };
  },
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-24 text-center">
        <h1 className="font-serif text-4xl">Page not found</h1>
      </main>
      <SiteFooter />
    </div>
  ),
  component: PageView,
});

function PageView() {
  const { slug } = Route.useParams();
  const { data: page } = useSuspenseQuery(pageQuery(slug));
  if (!page) return null;
  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-16 md:px-8 md:py-24">
        <header className="mb-10">
          <h1 className="font-serif text-4xl md:text-6xl">{page.title}</h1>
          {page.subtitle && <p className="mt-4 text-muted-foreground">{page.subtitle}</p>}
        </header>
        <Markdown>{page.body}</Markdown>
      </main>
      <SiteFooter />
    </div>
  );
}
