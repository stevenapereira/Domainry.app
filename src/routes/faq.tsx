import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { listPublishedFaqs } from "@/lib/cms.functions";

import { StevieHeading } from "@/components/site/StevieHeading";
const faqsQuery = queryOptions({
  queryKey: ["faqs", "public"],
  queryFn: () => listPublishedFaqs(),
});

export const Route = createFileRoute("/faq")({
  loader: ({ context }) => context.queryClient.ensureQueryData(faqsQuery),
  head: ({ loaderData }) => {
    const faqs = loaderData?.faqs ?? [];
    return {
      meta: [
        { title: "Frequently asked questions — Domainry" },
        { name: "description", content: "Answers about buying, renting, auctioning, and listing premium domain names on Domainry." },
        { property: "og:title", content: "Domainry FAQ" },
        { property: "og:description", content: "Answers about buying, renting, auctioning, and listing premium domains." },
        { property: "og:url", content: "https://domainry.app/faq" },
        { property: "og:type", content: "website" },
      ],
      links: [{ rel: "canonical", href: "https://domainry.app/faq" }],
      scripts:
        faqs.length > 0
          ? [
              {
                type: "application/ld+json",
                children: JSON.stringify({
                  "@context": "https://schema.org",
                  "@type": "FAQPage",
                  mainEntity: faqs.map((f) => ({
                    "@type": "Question",
                    name: f.question,
                    acceptedAnswer: { "@type": "Answer", text: f.answer },
                  })),
                }),
              },
            ]
          : undefined,
    };
  },
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: FaqPage,
});

function FaqPage() {
  const { data } = useSuspenseQuery(faqsQuery);
  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-16 md:px-8 md:py-24">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Answers</p>
        <StevieHeading as="h1" title="Frequently asked questions" className="mt-4 text-5xl md:text-6xl" />
        <div className="mt-14 divide-y divide-hairline border-y border-hairline">
          {data.faqs.map((f) => (
            <details key={f.id} className="group py-6">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4">
                <h2 className="font-serif text-xl md:text-2xl">{f.question}</h2>
                <span className="font-mono text-brass transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                {f.answer}
              </p>
            </details>
          ))}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
