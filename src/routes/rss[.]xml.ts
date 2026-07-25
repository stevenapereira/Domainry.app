import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { marked } from "marked";
import type { Database } from "@/integrations/supabase/types";

const SITE_URL = "https://domainry.app";

// Strip characters that are illegal in XML 1.0 (C0 controls except TAB/LF/CR,
// plus lone surrogates and non-characters). Feed validators reject these hard.
function stripInvalidXmlChars(s: string): string {
  if (!s) return "";
  // eslint-disable-next-line no-control-regex
  return s.replace(
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,
    "",
  );
}

function escapeXml(s: string): string {
  return stripInvalidXmlChars(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function cdata(s: string): string {
  // Split any accidental CDATA-terminator inside the payload.
  return `<![CDATA[${stripInvalidXmlChars(s ?? "").replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
}

function guessImageMime(url: string): string {
  const clean = url.split("?")[0].toLowerCase();
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".gif")) return "image/gif";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".svg")) return "image/svg+xml";
  return "image/jpeg";
}


export const Route = createFileRoute("/rss.xml")({
  server: {
    handlers: {
      GET: async () => {
        const supabase = createClient<Database>(
          process.env.SUPABASE_URL!,
          process.env.SUPABASE_PUBLISHABLE_KEY!,
          { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
        );
        const { data: posts } = await supabase
          .from("blog_posts")
          .select(
            "slug, title, excerpt, seo_description, cover_image_url, body, published_at, updated_at, author:profiles!blog_posts_author_profile_fkey(display_name), category:blog_categories(name, slug)",
          )
          .eq("published", true)
          .order("published_at", { ascending: false, nullsFirst: false })
          .limit(50);

        marked.setOptions({ gfm: true, breaks: false });

        const list = posts ?? [];
        const hasPosts = list.length > 0;

        const items = list
          .map((p: any) => {
            const url = `${SITE_URL}/blog/${p.slug}`;
            const desc = p.seo_description || p.excerpt || "";
            // Skip items missing a real published_at rather than inventing one.
            if (!p.published_at) return "";
            const pub = new Date(p.published_at).toUTCString();
            const authorName =
              (p.author && (p.author.display_name as string | null)) || "Domainry Editors";
            const categoryTag = p.category?.name
              ? `\n      <category>${escapeXml(p.category.name)}</category>`
              : "";
            const mediaType = p.cover_image_url ? guessImageMime(p.cover_image_url) : "";
            const media = p.cover_image_url
              ? `\n      <media:content url="${escapeXml(p.cover_image_url)}" medium="image" type="${mediaType}" />` +
                `\n      <media:thumbnail url="${escapeXml(p.cover_image_url)}" />`
              : "";

            const bodyHtml = (marked.parse(p.body ?? "", { async: false }) as string) || "";
            const hero = p.cover_image_url
              ? `<p><img src="${escapeXml(p.cover_image_url)}" alt="${escapeXml(
                  p.title,
                )}" /></p>\n`
              : "";
            const footer = `\n<hr />\n<p><em>Originally published at <a href="${escapeXml(url)}">${escapeXml(url)}</a>.</em></p>`;
            const fullHtml = `${hero}${bodyHtml}${footer}`;

            return `    <item>
      <title>${escapeXml(p.title)}</title>
      <link>${escapeXml(url)}</link>
      <guid isPermaLink="true">${escapeXml(url)}</guid>
      <pubDate>${pub}</pubDate>
      <dc:creator>${cdata(authorName)}</dc:creator>
      <description>${cdata(desc)}</description>
      <content:encoded>${cdata(fullHtml)}</content:encoded>${categoryTag}${media}
    </item>`;
          })
          .filter(Boolean)
          .join("\n");

        // Only advertise a lastBuildDate when we have a real post timestamp.
        // Fabricating "now" on every request would falsely tell readers the
        // feed changed, and empty feeds shouldn't carry a moving timestamp.
        const latestPub = list.find((p: any) => p.published_at)?.published_at as string | undefined;
        const lastBuildLine = latestPub
          ? `    <lastBuildDate>${new Date(latestPub).toUTCString()}</lastBuildDate>\n`
          : "";

        const emptyNotice = hasPosts
          ? ""
          : `    <!-- First dispatch coming soon — the feed will populate as soon as the first story publishes. -->\n`;

        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
     xmlns:atom="http://www.w3.org/2005/Atom"
     xmlns:content="http://purl.org/rss/1.0/modules/content/"
     xmlns:dc="http://purl.org/dc/elements/1.1/"
     xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>Domainry Journal</title>
    <link>${SITE_URL}/blog</link>
    <atom:link href="${SITE_URL}/rss.xml" rel="self" type="application/rss+xml" />
    <description>News, analysis, and dispatches from the domain vault.</description>
    <language>en-us</language>
    <copyright>© ${new Date().getUTCFullYear()} Domainry</copyright>
    <generator>Domainry Journal RSS</generator>
    <docs>https://www.rssboard.org/rss-specification</docs>
    <ttl>60</ttl>
${lastBuildLine}${emptyNotice}${items}
  </channel>
</rss>`;

        return new Response(xml, {
          headers: {
            "Content-Type": "application/rss+xml; charset=utf-8",
            "Cache-Control": "public, max-age=600, s-maxage=600",
          },
        });
      },
    },
  },
});

