import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { listModerationListings, reviewListing, type ModerationListing } from "@/lib/moderation.functions";

import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
type Scope = "quarantined" | "flagged" | "all";

const scopeQuery = (scope: Scope) =>
  queryOptions({
    queryKey: ["moderation-listings", scope],
    queryFn: () => listModerationListings({ data: { scope } }),
  });

export const Route = createFileRoute("/_authenticated/admin/moderation/listings")({
  head: () => ({ meta: [{ title: "Listing moderation — Domainry" }] }),
  validateSearch: (s: Record<string, unknown>): { scope: Scope } => ({
    scope: (s.scope === "flagged" || s.scope === "all" ? s.scope : "quarantined") as Scope,
  }),
  loaderDeps: ({ search }) => ({ scope: search.scope }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(scopeQuery(deps.scope)),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: ListingModerationPage,
});

function ListingModerationPage() {
  const { scope } = Route.useSearch();
  const { data } = useSuspenseQuery(scopeQuery(scope));

  const tabs: { key: Scope; label: string }[] = [
    { key: "quarantined", label: "Quarantined" },
    { key: "flagged", label: "Soft-flagged" },
    { key: "all", label: "All recent" },
  ];

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 py-16 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Vault security</p>
        <div className="flex items-center gap-1"><StevieHeading as="h1" title="Listing moderation" className="mt-4 text-5xl" /><PageHelp>Review pending user-submitted listings. Approve, reject, or send back for edits with a note that reaches the seller.</PageHelp></div>
        <p className="mt-2 text-muted-foreground">
          Review quarantined listings, clear them for publish, or reject with notes.
        </p>

        <div className="mt-8 flex gap-2 border-b border-hairline">
          {tabs.map((t) => (
            <Link
              key={t.key}
              to="/admin/moderation/listings"
              search={{ scope: t.key }}
              className="px-4 py-2 text-sm font-mono uppercase tracking-widest text-muted-foreground border-b-2 border-transparent [&.active]:border-brass [&.active]:text-foreground"
              activeProps={{ className: "active" }}
              activeOptions={{ includeSearch: true }}
            >
              {t.label}
            </Link>
          ))}
        </div>

        <div className="mt-8 space-y-4">
          {data.listings.length === 0 && (
            <div className="rounded-lg border border-hairline bg-surface p-10 text-center text-muted-foreground">
              Nothing to review here.
            </div>
          )}
          {data.listings.map((l) => (
            <ListingRow key={l.id} listing={l} scope={scope} />
          ))}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function ListingRow({ listing: l, scope }: { listing: ModerationListing; scope: Scope }) {
  const review = useServerFn(reviewListing);
  const qc = useQueryClient();
  const [notes, setNotes] = useState(l.moderation_notes ?? "");
  const [busy, setBusy] = useState<"clear" | "reject" | null>(null);

  async function act(action: "clear" | "reject") {
    if (action === "reject" && !notes.trim()) {
      toast.error("Add a rejection note so the seller has context.");
      return;
    }
    setBusy(action);
    try {
      await review({ data: { id: l.id, action, notes: notes.trim() || undefined } });
      toast.success(action === "clear" ? "Cleared for publish" : "Listing rejected");
      await qc.invalidateQueries({ queryKey: ["moderation-listings"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  const score = l.moderation_score ?? 0;

  return (
    <div className="rounded-lg border border-hairline bg-surface p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-base">{l.domain}</span>
        <Badge variant="outline" className="font-mono text-[10px] uppercase">{l.listing_type}</Badge>
        <Badge variant="secondary" className="font-mono text-[10px] uppercase">{l.status}</Badge>
        <Badge variant="outline" className="font-mono text-[10px] uppercase">{l.verification}</Badge>
        <Badge variant={score >= 20 ? "destructive" : score >= 10 ? "default" : "secondary"} className="font-mono text-[10px]">
          score {score}
        </Badge>
        {l.pending_moderation && (
          <Badge variant="destructive" className="font-mono text-[10px] uppercase">quarantined</Badge>
        )}
        <span className="ml-auto text-[11px] font-mono text-muted-foreground">
          {new Date(l.created_at).toLocaleString()}
        </span>
      </div>

      <div className="mt-2 text-xs text-muted-foreground">
        Seller: {l.seller_name ?? "(no name)"} · {l.seller_id.slice(0, 8)}…
        {l.category && <> · {l.category}</>}
      </div>

      {l.description && (
        <p className="mt-3 whitespace-pre-wrap rounded border border-hairline bg-background p-3 text-sm">
          {l.description}
        </p>
      )}

      {l.flags.length > 0 && (
        <div className="mt-3 space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            Flag history ({l.flags.length})
          </p>
          {l.flags.map((f) => (
            <div key={f.id} className="rounded border border-hairline bg-background p-2 text-xs">
              <div className="flex flex-wrap items-center gap-1">
                <Badge variant="outline" className="font-mono text-[10px]">score {f.score}</Badge>
                <Badge variant="outline" className="font-mono text-[10px] uppercase">{f.status}</Badge>
                {f.reasons.map((r) => (
                  <span key={r} className="rounded-full border border-hairline px-2 py-0.5 text-[10px] font-mono uppercase text-muted-foreground">
                    {r}
                  </span>
                ))}
                <span className="ml-auto text-[10px] font-mono text-muted-foreground">
                  {new Date(f.created_at).toLocaleString()}
                </span>
              </div>
              {f.snippet && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{f.snippet}</p>}
            </div>
          ))}
        </div>
      )}

      {l.moderation_reviewed_at && scope === "all" && (
        <p className="mt-3 text-[11px] font-mono text-muted-foreground">
          Last reviewed {new Date(l.moderation_reviewed_at).toLocaleString()}
        </p>
      )}

      <div className="mt-4 space-y-2">
        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Moderation notes (required for reject) — visible to the seller."
          rows={2}
          className="text-sm"
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link to="/domains/$slug" params={{ slug: l.slug }} target="_blank" rel="noreferrer">
              View listing
            </Link>
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={busy !== null}
            onClick={() => act("clear")}
          >
            {busy === "clear" ? "Clearing…" : "Clear pending"}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={busy !== null}
            onClick={() => act("reject")}
          >
            {busy === "reject" ? "Rejecting…" : "Hard reject"}
          </Button>
        </div>
      </div>
    </div>
  );
}
