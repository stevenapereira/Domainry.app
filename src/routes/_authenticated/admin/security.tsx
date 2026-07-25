import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { getModerationStats, type ModerationStats } from "@/lib/moderation.functions";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Badge } from "@/components/ui/badge";

import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
const statsQuery = queryOptions({
  queryKey: ["moderation-stats", 30],
  queryFn: () => getModerationStats({ data: { days: 30 } }),
});

export const Route = createFileRoute("/_authenticated/admin/security")({
  head: () => ({ meta: [{ title: "Security & spam — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(statsQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: SecurityPage,
});

function SecurityPage() {
  const { data } = useSuspenseQuery(statsQuery);
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-16 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Vault security</p>
        <div className="flex items-center gap-1"><StevieHeading as="h1" title="Spam & moderation" className="mt-4 text-5xl" /><PageHelp>Spam & abuse controls — rate limits, Turnstile keys, blocklists, and IP throttle diagnostics.</PageHelp></div>
        <p className="mt-2 text-muted-foreground">Rolling 30-day view of flagged content and rate-limit hits.</p>

        <div className="mt-8 grid gap-3 sm:grid-cols-4">
          <StatCard label="Pending" value={data.totals.pending} />
          <StatCard label="Approved" value={data.totals.approved} />
          <StatCard label="Removed" value={data.totals.removed} />
          <StatCard label="Last 24h" value={data.totals.last24h} />
        </div>

        <Section title="Flags per day">
          <DailyChart daily={data.daily} />
        </Section>

        <div className="grid gap-6 md:grid-cols-2">
          <Section title="Score distribution">
            <BarList items={data.scoreBuckets.map((b) => ({ label: b.bucket, value: b.count }))} suffix="flags" />
          </Section>
          <Section title="Top reasons">
            <BarList items={data.topReasons.map((r) => ({ label: r.reason, value: r.count }))} suffix="hits" />
          </Section>
        </div>

        <Section title="Top offending accounts (by cumulative score)">
          {data.topUsers.length === 0 ? (
            <Empty>Nothing flagged.</Empty>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
              <table className="w-full text-sm">
                <thead className="text-left text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                  <tr><th className="p-3">User</th><th className="p-3">Flags</th><th className="p-3">Removed</th><th className="p-3">Total score</th></tr>
                </thead>
                <tbody>
                  {data.topUsers.map((u) => (
                    <tr key={u.user_id} className="border-t border-hairline">
                      <td className="p-3">
                        <div>{u.display_name ?? <span className="text-muted-foreground">—</span>}</div>
                        <div className="font-mono text-[10px] text-muted-foreground">{u.user_id.slice(0, 8)}…</div>
                      </td>
                      <td className="p-3 font-mono">{u.flags}</td>
                      <td className="p-3"><Badge variant={u.removed > 0 ? "destructive" : "secondary"} className="font-mono text-[10px]">{u.removed}</Badge></td>
                      <td className="p-3 font-mono text-brass">{u.total_score}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="Top rate-limited identifiers (IP · action)">
          {data.topIdentifiers.length === 0 ? (
            <Empty>No rate-limit activity in window.</Empty>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
              <table className="w-full text-sm">
                <thead className="text-left text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                  <tr><th className="p-3">Identifier</th><th className="p-3">Action</th><th className="p-3">Hits</th></tr>
                </thead>
                <tbody>
                  {data.topIdentifiers.map((r, i) => (
                    <tr key={i} className="border-t border-hairline">
                      <td className="p-3 font-mono text-xs">{r.identifier}</td>
                      <td className="p-3 font-mono text-xs text-muted-foreground">{r.action}</td>
                      <td className="p-3 font-mono">{r.hits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </main>
      <SiteFooter />
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-hairline bg-surface p-4">
      <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-1 font-serif text-3xl text-brass">{value}</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-3 font-mono text-xs uppercase tracking-widest text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg border border-hairline bg-surface p-6 text-center text-sm text-muted-foreground">{children}</div>;
}

function BarList({ items, suffix }: { items: { label: string; value: number }[]; suffix: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (items.length === 0) return <Empty>No data yet.</Empty>;
  return (
    <div className="rounded-lg border border-hairline bg-surface p-4">
      <ul className="space-y-2">
        {items.map((it) => (
          <li key={it.label}>
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="uppercase tracking-widest text-muted-foreground">{it.label}</span>
              <span className="text-foreground">{it.value} {suffix}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded bg-hairline">
              <div className="h-full bg-brass" style={{ width: `${(it.value / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DailyChart({ daily }: { daily: ModerationStats["daily"] }) {
  if (daily.length === 0) return <Empty>No flags in the last 30 days.</Empty>;
  const max = Math.max(1, ...daily.map((d) => d.pending + d.approved + d.removed));
  return (
    <div className="rounded-lg border border-hairline bg-surface p-4">
      <div className="flex h-40 items-end gap-1">
        {daily.map((d) => {
          const total = d.pending + d.approved + d.removed;
          const h = (total / max) * 100;
          return (
            <div key={d.day} className="group relative flex-1" title={`${d.day} — ${total} (P${d.pending}/A${d.approved}/R${d.removed})`}>
              <div className="flex h-40 flex-col justify-end">
                <div className="w-full bg-destructive/70" style={{ height: `${(d.removed / max) * 100}%` }} />
                <div className="w-full bg-brass/70" style={{ height: `${(d.pending / max) * 100}%` }} />
                <div className="w-full bg-muted-foreground/40" style={{ height: `${(d.approved / max) * 100}%` }} />
              </div>
              <div className="mt-1 truncate text-center font-mono text-[9px] text-muted-foreground">{d.day.slice(5)}</div>
              {h === 0 && null}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex items-center gap-3 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
        <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-2 bg-destructive/70" /> removed</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-2 bg-brass/70" /> pending</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-2 bg-muted-foreground/40" /> approved</span>
      </div>
    </div>
  );
}
