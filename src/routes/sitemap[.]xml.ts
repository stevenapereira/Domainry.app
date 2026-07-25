import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";

const BASE_URL = "https://domainry.app";

interface SitemapEntry {
  path: string;
  lastmod?: string;
  changefreq?: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
  priority?: string;
}

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const entries: SitemapEntry[] = [
          { path: "/", changefreq: "daily", priority: "1.0" },
          { path: "/browse", changefreq: "hourly", priority: "0.9" },
          { path: "/auctions", changefreq: "hourly", priority: "0.9" },
          { path: "/drops", changefreq: "daily", priority: "0.8" },
          { path: "/advertise", changefreq: "monthly", priority: "0.6" },
          { path: "/pricing", changefreq: "monthly", priority: "0.6" },
          { path: "/how-it-works", changefreq: "monthly", priority: "0.6" },
          { path: "/blog", changefreq: "weekly", priority: "0.7" },
          { path: "/faq", changefreq: "monthly", priority: "0.6" },
          { path: "/terms", changefreq: "monthly", priority: "0.3" },
          { path: "/privacy", changefreq: "monthly", priority: "0.3" },
          { path: "/cookies", changefreq: "monthly", priority: "0.3" },
          { path: "/acceptable-use", changefreq: "monthly", priority: "0.3" },
          { path: "/refunds", changefreq: "monthly", priority: "0.3" },
        ];

        try {
          const url = process.env.SUPABASE_URL;
          const key = process.env.SUPABASE_PUBLISHABLE_KEY;
          if (url && key) {
            const supabase = createClient(url, key, { auth: { persistSession: false } });
            const { data } = await supabase
              .from("listings")
              .select("slug, updated_at")
              .eq("status", "active")
              .limit(5000);
            for (const row of data ?? []) {
              entries.push({
                path: `/domains/${row.slug}`,
                lastmod: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
                changefreq: "daily",
                priority: "0.7",
              });
            }

            const { data: posts } = await supabase
              .from("blog_posts")
              .select("slug, updated_at, published_at")
              .eq("published", true)
              .limit(1000);
            for (const row of posts ?? []) {
              entries.push({
                path: `/blog/${row.slug}`,
                lastmod: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
                changefreq: "weekly",
                priority: "0.6",
              });
            }

            const { data: pages } = await supabase
              .from("marketing_pages")
              .select("slug, updated_at")
              .eq("published", true)
              .limit(500);
            for (const row of pages ?? []) {
              entries.push({
                path: `/p/${row.slug}`,
                lastmod: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
                changefreq: "monthly",
                priority: "0.5",
              });
            }

            const { data: profiles } = await supabase
              .from("profiles")
              .select("slug, updated_at")
              .not("slug", "is", null)
              .limit(500);
            for (const row of profiles ?? []) {
              entries.push({
                path: `/author/${row.slug}`,
                lastmod: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
                changefreq: "weekly",
                priority: "0.5",
              });
            }
          }
        } catch {
          // fall back to static entries only
        }

        const urls = entries.map((e) =>
          [
            `  <url>`,
            `    <loc>${BASE_URL}${e.path}</loc>`,
            e.lastmod ? `    <lastmod>${e.lastmod}</lastmod>` : null,
            e.changefreq ? `    <changefreq>${e.changefreq}</changefreq>` : null,
            e.priority ? `    <priority>${e.priority}</priority>` : null,
            `  </url>`,
          ]
            .filter(Boolean)
            .join("\n"),
        );

        const xml = [
          `<?xml version="1.0" encoding="UTF-8"?>`,
          `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
          ...urls,
          `</urlset>`,
        ].join("\n");

        return new Response(xml, {
          headers: {
            "Content-Type": "application/xml",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
