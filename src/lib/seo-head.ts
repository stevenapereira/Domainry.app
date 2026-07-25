import type { SeoOverride } from "@/lib/seo-overrides.functions";

type MetaEntry = Record<string, string>;

export type BuildHeadOptions = {
  url: string;
  defaults: {
    title: string;
    description: string;
    ogTitle?: string;
    ogDescription?: string;
    ogImage?: string;
    ogType?: string;
    keywords?: string;
  };
  override?: SeoOverride | null;
  extraMeta?: MetaEntry[];
  jsonLd?: object[];
};

export function buildSeoHead(opts: BuildHeadOptions) {
  const { url, defaults, override, extraMeta = [], jsonLd = [] } = opts;

  // Coerce everything to strings defensively. If a DB-backed override or a
  // caller ever passes a non-string (jsonb serialized into a text field, an
  // object accidentally passed as `unknown`), React's SSR streamer throws
  // "Cannot convert object to primitive value" at the root and takes down
  // the whole page for every request that renders this head.
  const s = (v: unknown, fallback = ""): string =>
    v == null ? fallback : typeof v === "string" ? v : String(v);

  const title = s(override?.title) || s(defaults.title);
  const description = s(override?.description) || s(defaults.description);
  const ogTitle = s(override?.og_title) || s(defaults.ogTitle) || title;
  const ogDescription = s(override?.og_description) || s(defaults.ogDescription) || description;
  const ogImage = s(override?.og_image) || s(defaults.ogImage);
  const keywords = s(override?.keywords) || s(defaults.keywords);
  const canonical = s(override?.canonical_url) || s(url);

  const meta: MetaEntry[] = [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: ogTitle },
    { property: "og:description", content: ogDescription },
    { property: "og:url", content: s(url) },
    { property: "og:type", content: s(defaults.ogType, "website") },
    { name: "twitter:card", content: ogImage ? "summary_large_image" : "summary" },
    { name: "twitter:title", content: ogTitle },
    { name: "twitter:description", content: ogDescription },
    ...(ogImage ? [{ property: "og:image", content: ogImage }, { name: "twitter:image", content: ogImage }] : []),
    ...(keywords ? [{ name: "keywords", content: keywords }] : []),
    ...(override?.noindex ? [{ name: "robots", content: "noindex,nofollow" }] : []),
    ...extraMeta.map((entry) => {
      const out: MetaEntry = {};
      for (const [k, v] of Object.entries(entry)) out[k] = s(v);
      return out;
    }),
  ];

  const scripts = jsonLd.map((obj) => ({
    type: "application/ld+json",
    children: JSON.stringify(obj),
  }));

  const faqs = override?.faq_json;
  if (Array.isArray(faqs) && faqs.length > 0) {
    scripts.push({
      type: "application/ld+json",
      children: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqs.map((f) => ({
          "@type": "Question",
          name: f.q,
          acceptedAnswer: { "@type": "Answer", text: f.a },
        })),
      }),
    });
  }

  return {
    meta,
    links: [{ rel: "canonical", href: canonical }],
    scripts,
  };
}
