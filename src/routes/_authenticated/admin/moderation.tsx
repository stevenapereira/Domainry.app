import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { listContentFlags, resolveContentFlag } from "@/lib/moderation.functions";

import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
const flagsQuery = queryOptions({
  queryKey: ["content-flags", "pending"],
  queryFn: () => listContentFlags({ data: { status: "pending" } }),
});

export const Route = createFileRoute("/_authenticated/admin/moderation")({
  head: () => ({ meta: [{ title: "Moderation — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(flagsQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: ModerationPage,
});

function ModerationPage() {
  const { data } = useSuspenseQuery(flagsQuery);
  const resolve = useServerFn(resolveContentFlag);
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function act(id: string, status: "approved" | "removed") {
    setBusyId(id);
    try {
      await resolve({ data: { id, status } });
      toast.success(status === "approved" ? "Marked safe" : "Removed");
      await qc.invalidateQueries({ queryKey: ["content-flags"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 py-16 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Vault security</p>
        <div className="flex items-center gap-1"><StevieHeading as="h1" title="Moderation queue" className="mt-4 text-5xl" /><PageHelp>Central moderation queue combining listings, advertisements, and flagged content awaiting an admin decision.</PageHelp></div>
        <p className="mt-2 text-muted-foreground">Auto-flagged content awaiting review.</p>

        <div className="mt-10 space-y-4">
          {data.flags.length === 0 && (
            <div className="rounded-lg border border-hairline bg-surface p-10 text-center text-muted-foreground">
              Nothing flagged. The vault is quiet.
            </div>
          )}
          {data.flags.map((f) => (
            <div key={f.id} className="rounded-lg border border-hairline bg-surface p-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="font-mono text-[10px] uppercase">{f.content_type}</Badge>
                <Badge variant={f.score >= 15 ? "destructive" : "secondary"} className="font-mono text-[10px]">score {f.score}</Badge>
                {f.reasons.map((r) => (
                  <span key={r} className="rounded-full border border-hairline px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">{r}</span>
                ))}
                <span className="ml-auto text-[11px] font-mono text-muted-foreground">{new Date(f.created_at).toLocaleString()}</span>
              </div>
              {f.snippet && (
                <p className="mt-3 whitespace-pre-wrap rounded border border-hairline bg-background p-3 text-sm">{f.snippet}</p>
              )}
              <div className="mt-4 flex gap-2">
                <Button size="sm" variant="outline" disabled={busyId === f.id} onClick={() => act(f.id, "approved")}>
                  Mark safe
                </Button>
                <Button size="sm" variant="destructive" disabled={busyId === f.id} onClick={() => act(f.id, "removed")}>
                  Remove
                </Button>
                <span className="ml-auto font-mono text-[10px] text-muted-foreground">id {f.content_id.slice(0, 8)}…</span>
              </div>
            </div>
          ))}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
