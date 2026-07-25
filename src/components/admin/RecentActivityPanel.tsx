import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { History, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  listRecentDomainAccountActivity,
  type RecentActivityRow,
} from "@/lib/audit.functions";

type Scope = "all" | "domains" | "accounts";

function formatWhen(iso: string): string {
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString();
}

export function RecentActivityPanel() {
  const [scope, setScope] = useState<Scope>("all");
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin", "recent-activity", scope],
    queryFn: () => listRecentDomainAccountActivity({ data: { scope, limit: 6 } }),
    refetchInterval: 60_000,
  });

  const rows: RecentActivityRow[] = data ?? [];

  return (
    <section className="mb-10 rounded-lg border bg-card p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="rounded-md border bg-background p-2 text-brass">
            <History className="h-4 w-4" />
          </span>
          <div>
            <h2 className="font-serif text-xl">Recent activity</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Key actions on domains and accounts — who did what, and when.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border bg-background p-0.5 text-xs">
            {(["all", "domains", "accounts"] as Scope[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={`rounded px-2.5 py-1 capitalize transition-colors ${
                  scope === s ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          <Button variant="ghost" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to="/admin/audit">View full log</Link>
          </Button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No recorded activity yet in this scope.
        </p>
      ) : (
        <ul className="divide-y rounded-md border bg-background/60">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
              <Badge
                variant="outline"
                className={
                  r.scope === "domain"
                    ? "border-brass/40 text-brass"
                    : r.scope === "account"
                      ? "border-primary/40 text-primary"
                      : ""
                }
              >
                {r.scope}
              </Badge>
              <code className="font-mono text-xs">{r.action}</code>
              {r.target_id && (
                <span className="truncate font-mono text-xs text-muted-foreground" title={r.target_id}>
                  {r.target_type ? `${r.target_type}:` : ""}
                  {r.target_id.length > 36 ? `${r.target_id.slice(0, 8)}…` : r.target_id}
                </span>
              )}
              <span className="ml-auto flex items-center gap-3 text-xs text-muted-foreground">
                <span title={r.actor_id ?? ""}>{r.actor_email ?? r.actor_id ?? "system"}</span>
                <time dateTime={r.created_at} title={new Date(r.created_at).toLocaleString()}>
                  {formatWhen(r.created_at)}
                </time>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
