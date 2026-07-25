import { createFileRoute, Outlet, Link, redirect, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { checkIsAdmin, type AdminAccess } from "@/lib/admin.functions";
import { logAdminActivity } from "@/lib/admin-audit.functions";
import { NewsFailuresBanner } from "@/components/admin/NewsFailuresBanner";
import { AffiliateIdsWarning } from "@/components/admin/AffiliateIdsWarning";
import { AffiliateIdsNavBadge } from "@/components/admin/AffiliateIdsNavBadge";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { ChevronDown, ChevronRight, LayoutDashboard, ExternalLink } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin")({
  beforeLoad: async (): Promise<{ access: AdminAccess }> => {
    const access = await checkIsAdmin();
    if (!access.canAccessAdmin) throw redirect({ to: "/dashboard" });
    return { access };
  },
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: AdminLayout,
});

type NavLink = { to: string; label: string; show: boolean; badge?: "affiliates" };
type NavGroup = { label: string; links: NavLink[] };

function AdminLayout() {
  const { access } = Route.useRouteContext();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const logView = useServerFn(logAdminActivity);

  useEffect(() => {
    // Record an "admin view" entry each time an admin route is opened, so the
    // audit log answers "who looked at what admin surface and when".
    void logView({ data: { action: "admin.view", path: pathname } }).catch(() => {
      /* audit failures are silent by design */
    });
  }, [pathname, logView]);


  const groups: NavGroup[] = ([
    {
      label: "Content",
      links: [
        { to: "/admin/homepage", label: "Homepage hero", show: access.isAdmin },
        { to: "/admin/homepage-banner", label: "Top banner", show: access.isAdmin },
        { to: "/admin/ticker", label: "Ticker bar", show: access.isAdmin },
        { to: "/admin/pages", label: "Pages", show: access.isAdmin },
        { to: "/admin/visibility", label: "Launch & visibility", show: access.isAdmin },
        { to: "/admin/blog", label: "Blog posts", show: access.isAdmin },
        { to: "/admin/blog-news", label: "News auto-fetch", show: access.isAdmin },
        { to: "/admin/blog/categories", label: "Blog categories", show: access.isAdmin },
        { to: "/admin/faqs", label: "FAQs", show: access.isAdmin },
        { to: "/admin/seo", label: "SEO overrides", show: access.isAdmin },
      ],
    },
    {
      label: "Marketplace",
      links: [
        { to: "/admin/moderation/listings", label: "Listings queue", show: access.isAdmin },
        { to: "/admin/moderation", label: "Moderation", show: access.isAdmin },
        { to: "/admin/drops", label: "Drops", show: access.isAdmin },
        { to: "/admin/drops-refresh-log", label: "Drops refresh log", show: access.isAdmin },
        { to: "/admin/drop-source-audit", label: "Source audit", show: access.isAdmin },
        { to: "/admin/czds-status", label: "CZDS status", show: access.isAdmin },
        { to: "/admin/domain-categories", label: "Categories map", show: access.isAdmin },
        { to: "/admin/pricing", label: "Pricing & tiers", show: access.isAdmin },
        { to: "/admin/promotions", label: "Promotion add-ons", show: access.isAdmin },
        { to: "/admin/promotions-manage", label: "Active promotions", show: access.isAdmin },
        { to: "/admin/ribbon-config", label: "Ribbons", show: access.isAdmin },
      ],
    },
    {
      label: "Analytics",
      links: [
        { to: "/admin/metrics-overview", label: "Site metrics", show: access.isAdmin },
        { to: "/admin/insights", label: "Analytics hub", show: access.isAdmin },
        { to: "/admin/sales", label: "Sales", show: access.isAdmin },
        { to: "/admin/promotion-analytics", label: "Promotion analytics", show: access.isAdmin },
        { to: "/admin/cron-activity", label: "Cron activity", show: access.isAdmin },
      ],
    },
    {
      label: "Affiliates",
      links: [
        { to: "/admin/affiliates", label: "Affiliate IDs", show: access.isAdmin, badge: "affiliates" },
        { to: "/admin/affiliate-preview", label: "Preview", show: access.isAdmin },
        { to: "/admin/affiliate-audit", label: "Audit", show: access.isAdmin },
        { to: "/admin/affiliate-postbacks", label: "Postback log", show: access.isAdmin },


      ],
    },
    {
      label: "Ops",
      links: [
        { to: "/admin/settings", label: "Settings", show: access.isAdmin },
        { to: "/admin/users", label: "Users", show: access.isAdmin },
        { to: "/admin/webhooks", label: "Webhooks", show: access.isAdmin },
        { to: "/admin/audit", label: "Audit log", show: access.isAdmin || access.isAuditor },
        { to: "/admin/backup", label: "Backup", show: access.isAdmin },
        { to: "/admin/backup-audit", label: "Backup audit", show: access.isAdmin },
        { to: "/admin/loader-failures", label: "Loader failures", show: access.isAdmin },
        { to: "/admin/rdap-failures", label: "RDAP failures", show: access.isAdmin },
        { to: "/admin/help", label: "Help index", show: access.isAdmin },
        { to: "/admin/releases", label: "Releases & rollback", show: access.isAdmin },
        { to: "/admin/publish-gate", label: "Publish gate", show: access.isAdmin },
        { to: "/admin/prepublish", label: "Pre-publish checklist", show: access.isAdmin },
        { to: "/admin/visibility-audit", label: "Visibility audit", show: access.isAdmin },
        { to: "/admin/smoke-checks", label: "Smoke checks", show: access.isAdmin },
      ],
    },
    {
      label: "Security",
      links: [
        { to: "/admin/security", label: "Security scan", show: access.isAdmin },
        { to: "/admin/sbom", label: "SBOM", show: access.isAdmin || access.isAuditor },
        { to: "/admin/bid-trace", label: "Bid trace", show: access.isAdmin },
        { to: "/admin/bid-failures", label: "Bid failures", show: access.isAdmin },
        { to: "/admin/bid-rls-alerts", label: "Bid policy alerts", show: access.isAdmin },
      ],
    },
  ] as NavGroup[])
    .map((g) => ({ ...g, links: g.links.filter((l) => l.show) }))
    .filter((g) => g.links.length > 0);

  return (
    <div>
      <NewsFailuresBanner />
      <AffiliateIdsWarning />
      <nav className="sticky top-0 z-40 border-b bg-muted/80 backdrop-blur supports-[backdrop-filter]:bg-muted/60">
        {/* Mobile-only header row: Control room is always visible and tappable. */}
        <div className="sm:hidden container max-w-5xl flex items-center justify-between py-2">
          <Link
            to="/admin"
            activeOptions={{ exact: true }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-border bg-background text-sm font-medium"
            title="Back to Control room"
          >
            <LayoutDashboard className="h-4 w-4" />
            <span>Control room</span>
          </Link>
          <div className="flex items-center gap-2">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-border bg-background text-sm font-medium"
              title="View public site"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>View site</span>
            </Link>
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground">Admin</span>
          </div>
        </div>
        <div className="container max-w-5xl flex items-center gap-1 py-2 text-sm flex-wrap">
          <Link
            to="/admin"
            activeOptions={{ exact: true }}
            className="hidden sm:inline-flex px-2.5 py-1.5 rounded-md border border-transparent hover:border-border hover:bg-background transition-colors items-center gap-1.5 text-muted-foreground hover:text-foreground"
            activeProps={{ className: "bg-background font-medium text-foreground border-border" }}
            title="Back to Control room"
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            <span>Control room</span>
          </Link>
          <span className="hidden sm:inline-block mx-1 h-4 w-px bg-border" aria-hidden />


          {groups.map((g) => {
            const active = g.links.some((l) => pathname === l.to || pathname.startsWith(l.to + "/"));
            return (
              <DropdownMenu key={g.label}>
                <DropdownMenuTrigger asChild>
                  <button
                    className={
                      "px-3 py-1.5 rounded-md hover:bg-background transition-colors inline-flex items-center gap-1 " +
                      (active ? "bg-background font-medium" : "")
                    }
                  >
                    {g.label}
                    <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuLabel className="text-xs uppercase tracking-wider text-muted-foreground">
                    {g.label}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {g.links.map((l) => (
                    <DropdownMenuItem key={l.to} asChild>
                      <Link to={l.to} className="flex items-center justify-between w-full">
                        <span>{l.label}</span>
                        {l.badge === "affiliates" && <AffiliateIdsNavBadge />}
                      </Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          })}
          {access.isAuditor && !access.isAdmin && (
            <span className="ml-auto text-xs text-muted-foreground">Auditor · view-only</span>
          )}
          <Link
            to="/"
            className={
              (access.isAuditor && !access.isAdmin ? "ml-2" : "ml-auto") +
              " hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-border bg-background text-sm font-medium hover:bg-muted transition-colors"
            }
            title="View public site"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>View site</span>
          </Link>
        </div>
      </nav>
      {pathname !== "/admin" && (() => {
        // Derive a two-level breadcrumb: Control room › [Group] › [Page].
        // Group is inferred from the nav config so it stays in sync with the menu.
        let groupLabel: string | null = null;
        let pageLabel: string | null = null;
        for (const g of groups) {
          const match = g.links.find(
            (l) => pathname === l.to || pathname.startsWith(l.to + "/"),
          );
          if (match) {
            groupLabel = g.label;
            pageLabel = match.label;
            break;
          }
        }
        if (!pageLabel) {
          // Fallback for admin sub-routes not present in the nav config.
          const seg = pathname.replace(/^\/admin\/?/, "").split("/")[0] ?? "";
          pageLabel = seg
            ? seg.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
            : null;
        }
        return (
          <div className="border-b bg-background/50">
            <nav
              aria-label="Breadcrumb"
              className="container max-w-5xl flex items-center gap-1.5 py-2 text-xs text-muted-foreground"
            >
              <Link
                to="/admin"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:text-foreground hover:bg-muted transition-colors"
              >
                <LayoutDashboard className="h-3 w-3" />
                <span>Control room</span>
              </Link>
              {groupLabel && (
                <>
                  <ChevronRight className="h-3 w-3 opacity-60" />
                  <span>{groupLabel}</span>
                </>
              )}
              {pageLabel && (
                <>
                  <ChevronRight className="h-3 w-3 opacity-60" />
                  <span className="text-foreground font-medium">{pageLabel}</span>
                </>
              )}
            </nav>
          </div>
        );
      })()}
      <Outlet />
      {pathname !== "/admin" && (
        <Link
          to="/admin"
          className="fixed bottom-6 right-6 z-50 inline-flex items-center gap-2 rounded-full border border-border bg-background/95 px-4 py-2.5 text-sm font-medium shadow-lg backdrop-blur hover:bg-background hover:shadow-xl transition-all"
          title="Back to Control room"
        >
          <LayoutDashboard className="h-4 w-4" />
          <span>Control room</span>
        </Link>
      )}
    </div>
  );
}
