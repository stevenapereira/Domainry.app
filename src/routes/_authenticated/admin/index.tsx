import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import {
  LayoutDashboard,
  FileText,
  Newspaper,
  Eye,
  Tags,
  HelpCircle,
  ShieldCheck,
  Gavel,
  BarChart3,
  Sparkles,
  Grid3x3,
  Link2,
  Search,
  ClipboardList,
  ListChecks,
  Settings,
  Users,
  Webhook,
  History,
  ShieldAlert,
  FileBadge,
  DollarSign,
  Rocket,
  Radio,
  Archive,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { RecentActivityPanel } from "@/components/admin/RecentActivityPanel";
import { LaunchControlsPanel } from "@/components/admin/LaunchControlsPanel";

import { StevieHeading } from "@/components/site/StevieHeading";

export const Route = createFileRoute("/_authenticated/admin/")({
  beforeLoad: ({ context }) => {
    // Auditors land on the audit log; the layout already gated everything else.
    if (!context.access?.isAdmin && context.access?.isAuditor) {
      throw redirect({ to: "/admin/audit" });
    }
  },
  head: () => ({
    meta: [
      { title: "Admin — Domainry" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminIndex,
});

type Card = { to: string; label: string; desc: string; icon: LucideIcon };
type Group = { label: string; cards: Card[] };

const GROUPS: Group[] = [
  {
    label: "Content",
    cards: [
      { to: "/admin/homepage", label: "Homepage hero", desc: "Edit hero copy and CTAs.", icon: LayoutDashboard },
      { to: "/admin/homepage-banner", label: "Top banner", desc: "Manage promoted banner slots and glow settings.", icon: Sparkles },
      { to: "/admin/ticker", label: "Ticker bar", desc: "Schedule and reorder the homepage ticker.", icon: Radio },
      { to: "/admin/pages", label: "Pages", desc: "Edit static marketing pages.", icon: FileText },
      { to: "/admin/visibility", label: "Launch & visibility", desc: "Feature kill-switches plus page/section toggles.", icon: Eye },
      { to: "/admin/blog", label: "Blog posts", desc: "Manage editorial posts.", icon: Newspaper },
      { to: "/admin/blog-news", label: "News auto-fetch", desc: "Manage RSS news ingestion.", icon: Newspaper },
      { to: "/admin/blog/categories", label: "Blog categories", desc: "Organise blog taxonomy.", icon: Tags },
      { to: "/admin/faqs", label: "FAQs", desc: "Edit customer FAQs.", icon: HelpCircle },
      { to: "/admin/seo", label: "SEO overrides", desc: "Tune route, drops, and auction metadata.", icon: Search },
    ],
  },
  {
    label: "Marketplace",
    cards: [
      { to: "/admin/moderation/listings", label: "Listings queue", desc: "Approve or reject seller listings.", icon: ShieldCheck },
      { to: "/admin/moderation", label: "Moderation", desc: "Review flagged content and reports.", icon: Gavel },
      { to: "/admin/drops", label: "Drops", desc: "Curate the dropped-domains feed.", icon: Sparkles },
      { to: "/admin/drops-refresh-log", label: "Drops refresh log", desc: "Who pressed 'Check for new drops' and what they found.", icon: History },
      { to: "/admin/drop-source-audit", label: "Source audit", desc: "Review registrar feed runs and audit events.", icon: ClipboardList },
      { to: "/admin/czds-status", label: "CZDS status", desc: "Approved TLDs, readiness, scheduler logs, and expiry checks.", icon: ListChecks },
      { to: "/admin/domain-categories", label: "Categories map", desc: "Manage domain category taxonomy.", icon: Grid3x3 },
      { to: "/admin/pricing", label: "Pricing & tiers", desc: "Edit membership tiers and closing fees.", icon: DollarSign },
      { to: "/admin/promotions", label: "Promotion add-ons", desc: "Configure paid bump add-ons.", icon: Rocket },
      { to: "/admin/promotions-manage", label: "Active promotions", desc: "Moderate running boosts and paid placements.", icon: Rocket },
      { to: "/admin/ribbon-config", label: "Ribbons", desc: "Tune NEW ribbons and drop visibility rules.", icon: Tags },

    ],
  },
  {
    label: "Analytics",
    cards: [
      { to: "/admin/metrics-overview", label: "Site metrics", desc: "Visitors, views, clicks, drops, listings, and funnel counters.", icon: BarChart3 },
      { to: "/admin/insights", label: "Analytics hub", desc: "Visitor behaviour, clicked items, CTAs, funnels, and live event feed.", icon: BarChart3 },
      { to: "/admin/sales", label: "Sales", desc: "Track conversions and revenue.", icon: DollarSign },
      { to: "/admin/promotion-analytics", label: "Promotion analytics", desc: "Conversions, active counts, and revenue per add-on.", icon: BarChart3 },
      { to: "/admin/cron-activity", label: "Cron activity", desc: "Per-job runs, duration, and success rate (24h/7d).", icon: History },
    ],
  },
  {
    label: "Affiliates",
    cards: [
      { to: "/admin/affiliates", label: "Affiliate IDs", desc: "Manage registrar affiliate tags.", icon: Link2 },
      { to: "/admin/affiliate-preview", label: "Preview", desc: "Preview outbound affiliate links.", icon: Search },
      { to: "/admin/affiliate-audit", label: "Audit", desc: "Audit outbound click coverage.", icon: ClipboardList },
      { to: "/admin/affiliate-postbacks", label: "Postback log", desc: "Inspect network postbacks.", icon: ListChecks },
    ],
  },
  {
    label: "Ops",
    cards: [
      { to: "/admin/settings", label: "Settings", desc: "Platform-wide configuration.", icon: Settings },
      { to: "/admin/users", label: "Users", desc: "Grant or revoke admin/auditor roles.", icon: Users },
      { to: "/admin/webhooks", label: "Webhooks", desc: "Manage outbound webhook targets.", icon: Webhook },
      { to: "/admin/backup", label: "Backup", desc: "Snapshots, restore jobs, retention, and integrity checks.", icon: Archive },
      { to: "/admin/backup-audit", label: "Backup audit", desc: "Backup and restore history.", icon: History },
      { to: "/admin/audit", label: "Audit log", desc: "Recent admin actions.", icon: History },
      { to: "/admin/loader-failures", label: "Loader failures", desc: "Persistent loader/action errors.", icon: ShieldAlert },
      { to: "/admin/rdap-failures", label: "RDAP failures", desc: "Diagnose RDAP lookup issues.", icon: ShieldAlert },
      { to: "/admin/help", label: "Help index", desc: "Every admin page's inline help, searchable.", icon: HelpCircle },
      { to: "/admin/releases", label: "Releases & rollback", desc: "Release notes, rollback plans, and deployment state.", icon: Rocket },
      { to: "/admin/publish-gate", label: "Publish gate", desc: "Final launch controls before publishing.", icon: ShieldCheck },
      { to: "/admin/prepublish", label: "Pre-publish checklist", desc: "Scan visibility, launch controls, and armed schedules before publishing.", icon: ClipboardList },
      { to: "/admin/visibility-audit", label: "Visibility audit", desc: "Every page and section with ON/OFF state and what visitors see when hidden.", icon: Eye },
      { to: "/admin/smoke-checks", label: "Smoke checks", desc: "Server-fetch every critical page and verify overlays before publishing.", icon: ShieldCheck },
    ],
  },
  {
    label: "Security",
    cards: [
      { to: "/admin/security", label: "Security scan", desc: "Run and review security findings.", icon: ShieldCheck },
      { to: "/admin/sbom", label: "SBOM", desc: "Software bill of materials & signatures.", icon: FileBadge },
      { to: "/admin/bid-trace", label: "Bid trace", desc: "Trace bid attempts and idempotency outcomes.", icon: Gavel },
      { to: "/admin/bid-failures", label: "Bid failures", desc: "Investigate failed or blocked bid attempts.", icon: ShieldAlert },
      { to: "/admin/bid-rls-alerts", label: "Bid policy alerts", desc: "Security-policy diagnostics for auctions.", icon: ShieldAlert },
    ],
  },
];

function AdminIndex() {
  return (
    <div className="container max-w-7xl py-10">
      <header className="mb-8">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Admin</p>
        <StevieHeading as="h1" title="Control room" className="mt-3 text-3xl md:text-4xl" />
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Every admin surface in one place. Pick a section below or use the top navigation to jump directly.
        </p>
      </header>

      <RecentActivityPanel />



      <div className="space-y-10">

        {GROUPS.map((g) => (
          <section key={g.label}>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              {g.label}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {g.cards.map((c) => {
                const Icon = c.icon;
                return (
                  <li key={c.to}>
                    <Link
                      to={c.to}
                      className="group flex h-full items-start gap-3 rounded-lg border bg-card p-4 transition-colors hover:bg-muted/40"
                    >
                      <span className="mt-0.5 rounded-md border bg-background p-2 text-foreground/80 group-hover:text-foreground">
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block font-medium">{c.label}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{c.desc}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

