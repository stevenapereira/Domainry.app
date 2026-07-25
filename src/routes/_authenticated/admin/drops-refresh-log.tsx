import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
import { Badge } from "@/components/ui/badge";
import { adminListPublicRefreshLogs } from "@/lib/dropped-domains.functions";

const logsQuery = queryOptions({
  queryKey: ["admin", "public-drops-refresh-logs"],
  queryFn: () => adminListPublicRefreshLogs({ data: { limit: 200 } }),
  refetchInterval: 30_000,
});

export const Route = createFileRoute("/_authenticated/admin/drops-refresh-log")({
  head: () => ({ meta: [{ title: "Public drops refresh log — Domainry" }, { name: "robots", content: "noindex" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(logsQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: DropsRefreshLogPage,
});

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  const s = Math.round(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return d.toLocaleString();
}

function StatusBadge({ status }: { status: string }) {
  const variant: "secondary" | "destructive" | "outline" =
    status === "ok" ? "secondary" : status.startsWith("rate") || status === "disabled" ? "outline" : "destructive";
  return <Badge variant={variant} className="font-mono text-[10px]">{status}</Badge>;
}

function StatCard({ label, value, sub }: { label: string; value: number | string; sub?: string }) {
  return (
    <div className="rounded-lg border border-hairline bg-surface p-4">
      <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-1 font-serif text-3xl text-brass">{value}</p>
      {sub && <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

function DropsRefreshLogPage() {
  const { data } = useSuspenseQuery(logsQuery);
  const rows = data.rows;

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 py-16 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Drops</p>
        <div className="flex items-center gap-1">
          <StevieHeading as="h1" title="Public refresh log" className="mt-4 text-5xl" />
          <PageHelp>Every time a visitor presses "Check for new drops" on /drops. Includes who (if signed in), when, and how many new domains were discovered.</PageHelp>
        </div>
        <p className="mt-2 text-muted-foreground">Auto-refreshes every 30s.</p>

        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          <StatCard label="Total entries" value={data.stats.total} />
          <StatCard label="Triggers (24h)" value={data.stats.last24h} />
          <StatCard label="New domains (24h)" value={data.stats.new_domains_24h} />
        </div>

        <section className="mt-6 overflow-x-auto rounded-lg border border-hairline bg-surface">
          <table className="w-full text-sm">
            <thead className="text-left text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
              <tr>
                <th className="p-3">When</th>
                <th className="p-3">Who</th>
                <th className="p-3">IP hash</th>
                <th className="p-3">Status</th>
                <th className="p-3">Scanned</th>
                <th className="p-3">Considered</th>
                <th className="p-3">New</th>
                <th className="p-3">Sample new domains</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const sample = Array.isArray(r.new_domains) ? (r.new_domains as string[]).slice(0, 5) : [];
                return (
                  <tr key={r.id} className="border-t border-hairline align-top">
                    <td className="p-3 text-xs">
                      <div>{fmtWhen(r.triggered_at)}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">{new Date(r.triggered_at).toLocaleString()}</div>
                    </td>
                    <td className="p-3 text-xs">
                      {r.user_id ? (
                        <>
                          <div>{r.display_name ?? "(no name)"}</div>
                          <div className="font-mono text-[10px] text-muted-foreground">{r.user_id.slice(0, 8)}…</div>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Anonymous</span>
                      )}
                    </td>
                    <td className="p-3 font-mono text-[10px] text-muted-foreground">{r.ip_hash?.slice(0, 12) ?? "—"}</td>
                    <td className="p-3">
                      <StatusBadge status={r.status} />
                      {r.error_message && (
                        <div className="mt-1 max-w-[220px] truncate font-mono text-[10px] text-destructive" title={r.error_message}>
                          {r.error_message}
                        </div>
                      )}
                    </td>
                    <td className="p-3 font-mono">{r.scanned}</td>
                    <td className="p-3 font-mono">{r.considered}</td>
                    <td className="p-3 font-mono text-brass">{r.new_count}</td>
                    <td className="p-3 text-xs">
                      {sample.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <div className="font-mono text-[11px]">
                          {sample.join(", ")}{(r.new_domains as string[]).length > sample.length ? ` +${(r.new_domains as string[]).length - sample.length} more` : ""}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">No public refresh triggers yet.</td></tr>
              )}
            </tbody>
          </table>
        </section>

        <p className="mt-4 text-xs text-muted-foreground">
          IPs are one-way hashed (SHA-256, first 32 chars) so we can spot repeat callers without storing raw addresses.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
