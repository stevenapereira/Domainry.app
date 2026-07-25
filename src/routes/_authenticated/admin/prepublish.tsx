import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, AlertOctagon, Info, RefreshCw, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StevieHeading } from "@/components/site/StevieHeading";
import {
  getPrepublishChecklist,
  type ChecklistItem,
} from "@/lib/prepublish.functions";
import { PrepublishGatePanel } from "@/components/admin/PrepublishGatePanel";
import { SmokeCheckHistoryPanel } from "@/components/admin/SmokeCheckHistoryPanel";

export const Route = createFileRoute("/_authenticated/admin/prepublish")({
  head: () => ({
    meta: [
      { title: "Pre-publish checklist — Admin" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PrepublishPage,
});

const severityStyles: Record<
  ChecklistItem["severity"],
  { badge: string; ring: string; icon: React.ReactNode; label: string }
> = {
  critical: {
    badge: "bg-destructive/15 text-destructive border-destructive/30",
    ring: "border-destructive/40",
    icon: <AlertOctagon className="h-4 w-4 text-destructive" />,
    label: "Critical",
  },
  warning: {
    badge: "bg-amber-500/15 text-amber-700 border-amber-500/30 dark:text-amber-300",
    ring: "border-amber-500/30",
    icon: <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
    label: "Warning",
  },
  info: {
    badge: "bg-muted text-foreground border-border",
    ring: "border-border",
    icon: <Info className="h-4 w-4 text-muted-foreground" />,
    label: "Info",
  },
};

function PrepublishPage() {
  const fetcher = useServerFn(getPrepublishChecklist);
  const q = useQuery({
    queryKey: ["admin", "prepublish"],
    queryFn: () => fetcher(),
  });

  const items = q.data?.items ?? [];
  const counts = q.data?.counts ?? { critical: 0, warning: 0, info: 0 };
  const clean = !q.isLoading && !q.error && items.length === 0;

  return (
    <div className="container max-w-5xl py-10">
      <header className="mb-8 flex items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Admin</p>
          <StevieHeading as="h1" title="Pre-publish checklist" className="mt-3 text-3xl md:text-4xl" />
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Scans page visibility, launch controls, drops config, and armed schedules so nothing
            embarrassing ships. Re-run before every publish.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isFetching}>
          <RefreshCw className={`mr-2 h-4 w-4 ${q.isFetching ? "animate-spin" : ""}`} />
          Re-scan
        </Button>
      </header>

      <div className="mb-6">
        <PrepublishGatePanel />
      </div>

      <div className="mb-6">
        <SmokeCheckHistoryPanel />
      </div>




      <div className="mb-6 flex flex-wrap gap-2">
        <Badge variant="outline" className={severityStyles.critical.badge}>
          {counts.critical} critical
        </Badge>
        <Badge variant="outline" className={severityStyles.warning.badge}>
          {counts.warning} warning
        </Badge>
        <Badge variant="outline" className={severityStyles.info.badge}>
          {counts.info} info
        </Badge>
        {q.data?.generated_at && (
          <span className="ml-auto text-xs text-muted-foreground">
            Generated {new Date(q.data.generated_at).toLocaleString()}
          </span>
        )}
      </div>

      {q.isLoading && (
        <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          Running checks…
        </div>
      )}

      {q.error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Failed to run checklist: {(q.error as Error).message}
        </div>
      )}

      {clean && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-6 text-center">
          <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-600 dark:text-emerald-400" />
          <p className="font-medium">All clear — safe to publish.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            No pages are hidden, all launch controls are on, drops are armed, and no scheduled
            takeovers are pending.
          </p>
        </div>
      )}

      {items.length > 0 && (
        <ul className="space-y-3">
          {items.map((it) => {
            const s = severityStyles[it.severity];
            return (
              <li
                key={it.id}
                className={`flex items-start gap-3 rounded-lg border ${s.ring} bg-card p-4`}
              >
                <span className="mt-0.5">{s.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{it.title}</span>
                    <Badge variant="outline" className={`text-[10px] ${s.badge}`}>
                      {s.label}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{it.detail}</p>
                  {it.fixTo && (
                    <Link
                      to={it.fixTo}
                      className="mt-2 inline-block text-xs font-medium text-primary underline-offset-4 hover:underline"
                    >
                      {it.fixLabel ?? "Fix it"} →
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
