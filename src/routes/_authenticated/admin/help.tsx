import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { HelpCircle, Search, X } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHelp } from "@/components/admin/HelpTip";

// Single source of truth for the admin help index. Keep in sync when adding
// PageHelp to a new admin route. Grouping mirrors the admin nav.
type Entry = {
  to: string;
  title: string;
  help: string;
  group:
    | "Content"
    | "Drops & discovery"
    | "Commerce"
    | "Members & access"
    | "Security & logs"
    | "Operations";
};

const ENTRIES: Entry[] = [
  // Content
  { to: "/admin/homepage", title: "Homepage", group: "Content", help: "Edit the headline, sub-headline, and CTA copy on the public homepage hero." },
  { to: "/admin/homepage-banner", title: "Top banner", group: "Content", help: "Schedule and configure the site-wide top promo banner — colours, logo, marquee/stack style, and per-page toggles with a rotation simulator to spot clashes." },
  { to: "/admin/pages", title: "Marketing pages", group: "Content", help: "Manage marketing pages (About, How it works, etc.). Add, rename, publish, or delete evergreen content pages." },
  { to: "/admin/blog", title: "Blog posts", group: "Content", help: "Write, schedule, and publish blog posts. Drafts stay hidden from the public feed and RSS until you flip Published on." },
  { to: "/admin/blog/categories", title: "Blog categories", group: "Content", help: "Manage the taxonomy used by blog posts. Renaming a slug will 301 old URLs; deletion is blocked while a category has posts." },
  { to: "/admin/blog-news", title: "Blog news automation", group: "Content", help: "Automated domain-industry news ingestion — control sources, schedule, drafts queue, and failure alerts." },
  { to: "/admin/faqs", title: "FAQs", group: "Content", help: "Manage the Q&A shown on /faq. Changes go live immediately and appear in the FAQ JSON-LD structured data." },

  // Drops & discovery
  { to: "/admin/drops", title: "Moderate drops", group: "Drops & discovery", help: "Review, approve, delete and schedule imports of dropped domains. Sorting, bulk actions, RDAP tools, and per-domain click/conversion analytics live here." },
  { to: "/admin/domain-categories", title: "Domain categories", group: "Drops & discovery", help: "Keyword → category mappings that power the drops grid's per-domain identity (icon, colour hue, font). Editing a category re-styles every matching card." },
  { to: "/admin/rdap-failures", title: "RDAP failures", group: "Drops & discovery", help: "RDAP registry lookups that failed after retries — inspect the error, retry, or exclude the TLD from future warmups." },

  // Commerce
  { to: "/admin/pricing", title: "Pricing & tiers", group: "Commerce", help: "Configure the plans shown on /pricing — capabilities, closing fee, placement, and perks. Hover any field for details." },
  { to: "/admin/promotions", title: "Promotion add-ons", group: "Commerce", help: "Configure the paid boost add-ons visitors and members can buy (price, duration, description, stackability)." },
  { to: "/admin/promotions-manage", title: "Active promotions", group: "Commerce", help: "Currently active paid promotions — extend, end early, or refund a boost that a member has purchased." },
  { to: "/admin/promotion-analytics", title: "Promotion analytics", group: "Commerce", help: "Revenue, uptake, and lift metrics for paid boost add-ons (browse bump / home-page slot) over time." },
  { to: "/admin/sales", title: "Sales & conversions", group: "Commerce", help: "Attributed sales & conversions dashboard. Filter by domain, registrar, or affiliate; drill into each conversion and export CSV." },
  { to: "/admin/affiliates", title: "Registrar affiliate IDs", group: "Commerce", help: "Set the affiliate/publisher IDs each registrar should use when we redirect a visitor from a drops or listing card." },
  { to: "/admin/affiliate-preview", title: "Affiliate link preview", group: "Commerce", help: "Simulator that renders the outbound affiliate URL for any domain + registrar combination so you can sanity-check the tracking tags before going live." },
  { to: "/admin/affiliate-audit", title: "Affiliate audit history", group: "Commerce", help: "Historical audit trail of every registrar affiliate ID change — who edited what, when, and the before/after value." },
  { to: "/admin/affiliate-postbacks", title: "Affiliate postbacks", group: "Commerce", help: "Raw log of registrar postback callbacks (conversions). Use filters, badges, and reconcile actions to spot missing or duplicate sales." },

  // Members & access
  { to: "/admin/users", title: "Admin users", group: "Members & access", help: "Grant or revoke admin/moderator roles. Changes are logged in the audit trail." },
  { to: "/admin/moderation", title: "Moderation queue", group: "Members & access", help: "Central moderation queue combining listings, advertisements, and flagged content awaiting an admin decision." },
  { to: "/admin/moderation/listings", title: "Listing moderation", group: "Members & access", help: "Review pending user-submitted listings. Approve, reject, or send back for edits with a note that reaches the seller." },
  { to: "/admin/visibility", title: "Launch controls & visibility", group: "Members & access", help: "Master launch controls — toggle sign-ups, listings, marketplace sections, and per-page 'Coming soon' overlays." },

  // Security & logs
  { to: "/admin/security", title: "Security & spam", group: "Security & logs", help: "Spam & abuse controls — rate limits, Turnstile keys, blocklists, and IP throttle diagnostics." },
  { to: "/admin/audit", title: "Audit log", group: "Security & logs", help: "Immutable admin audit log — every state-changing action across the site with actor, target, category, correlation ID, and CSV export." },
  { to: "/admin/loader-failures", title: "Loader failures", group: "Security & logs", help: "Persistent log of route loader crashes with correlation IDs, user agent, and URL — search by correlationId to trace user-reported issues." },
  { to: "/admin/webhooks", title: "Webhook events", group: "Security & logs", help: "Incoming and outgoing webhook events (Stripe, affiliates, health probes) with payload, delivery status, and replay." },
  { to: "/admin/sbom", title: "SBOM history", group: "Security & logs", help: "Uploaded Software Bill of Materials history with signature verification status and offline verification instructions." },

  // Operations
  { to: "/admin/settings", title: "Platform settings", group: "Operations", help: "Global platform toggles and defaults (Stripe test mode, contact addresses, notification preferences, etc.)." },
];

const GROUP_ORDER: Entry["group"][] = [
  "Content",
  "Drops & discovery",
  "Commerce",
  "Members & access",
  "Security & logs",
  "Operations",
];

export const Route = createFileRoute("/_authenticated/admin/help")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({
    meta: [
      { title: "Admin help index — Domainry" },
      { name: "description", content: "Index of every admin page with its inline help description." },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: AdminHelpIndex,
});

function AdminHelpIndex() {
  const [q, setQ] = useState("");

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = needle
      ? ENTRIES.filter(
          (e) =>
            e.title.toLowerCase().includes(needle) ||
            e.help.toLowerCase().includes(needle) ||
            e.to.toLowerCase().includes(needle),
        )
      : ENTRIES;
    const map = new Map<Entry["group"], Entry[]>();
    for (const g of GROUP_ORDER) map.set(g, []);
    for (const e of filtered) map.get(e.group)!.push(e);
    return Array.from(map.entries()).filter(([, items]) => items.length > 0);
  }, [q]);

  const totalMatches = groups.reduce((n, [, items]) => n + items.length, 0);

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-5xl py-10 space-y-6">
        <header className="space-y-2">
          <div className="flex items-center gap-1">
            <h1 className="text-3xl font-semibold tracking-tight flex items-center gap-2">
              <HelpCircle className="h-6 w-6 text-primary" />
              Admin help index
            </h1>
            <PageHelp>
              Every admin page's "About this page" summary in one searchable list. Click any entry to jump straight there — the same tooltip is available on the target page's title.
            </PageHelp>
          </div>
          <p className="text-sm text-muted-foreground">
            {ENTRIES.length} admin pages have inline help. Search by name, description, or URL.
          </p>
        </header>

        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search help…"
            className="pl-9 pr-9"
            aria-label="Search admin help"
          />
          {q ? (
            <button
              type="button"
              onClick={() => setQ("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground rounded"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {q && (
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {totalMatches} {totalMatches === 1 ? "match" : "matches"} for "{q}"
          </p>
        )}

        {groups.length === 0 ? (
          <div className="rounded-lg border border-border/60 p-10 text-center text-sm text-muted-foreground">
            No admin pages match "{q}". Try a different keyword.
            <div className="mt-3">
              <Button size="sm" variant="outline" onClick={() => setQ("")}>Clear search</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            {groups.map(([group, items]) => (
              <section key={group} aria-labelledby={`h-${group}`}>
                <h2
                  id={`h-${group}`}
                  className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3"
                >
                  {group}
                </h2>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {items.map((e) => (
                    <li key={e.to}>
                      <Link
                        to={e.to}
                        className="block h-full rounded-lg border border-border/60 bg-card p-4 transition hover:border-primary hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium">{e.title}</span>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {e.to}
                          </Badge>
                        </div>
                        <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                          {e.help}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
