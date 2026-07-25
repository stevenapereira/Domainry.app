import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { adminListMarketingPages, adminUpsertMarketingPage } from "@/lib/cms.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useState } from "react";
import { toast } from "sonner";

import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
export const Route = createFileRoute("/_authenticated/admin/pages/")({
  component: PagesList,
});

function PagesList() {
  const list = useServerFn(adminListMarketingPages);
  const upsert = useServerFn(adminUpsertMarketingPage);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["admin-marketing-pages"],
    queryFn: () => list(),
  });
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);

  async function create() {
    if (!slug || !title) return;
    setCreating(true);
    try {
      await upsert({ data: { slug, title, body: "", published: false } });
      toast.success("Page created");
      setSlug("");
      setTitle("");
      refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="container max-w-4xl py-8">
      <div className="flex items-center gap-1"><StevieHeading as="h1" title="Marketing pages" className="text-3xl mb-2" /><PageHelp>Manage marketing pages (About, How it works, etc.). Add, rename, publish, or delete evergreen content pages.</PageHelp></div>
      <p className="text-sm text-muted-foreground mb-6">
        Edit Pricing, How It Works, Terms, and any other marketing page without redeploying. Published pages
        render at <code>/p/&lt;slug&gt;</code>. Pricing and How It Works also override their built-in routes when published.
      </p>

      <div className="rounded-lg border p-4 mb-6 bg-surface/40">
        <h2 className="font-medium mb-3">Create new page</h2>
        <div className="grid gap-2 md:grid-cols-[1fr_2fr_auto]">
          <Input placeholder="slug (e.g. faq)" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} />
          <Input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Button onClick={create} disabled={creating || !slug || !title}>
            Create
          </Button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : (
        <div className="rounded-lg border divide-y">
          {(data?.pages ?? []).map((p: { id: string; slug: string; title: string; published: boolean; updated_at: string }) => (
            <div key={p.id} className="p-4 flex items-center justify-between gap-4">
              <div>
                <div className="font-medium">{p.title}</div>
                <div className="text-xs text-muted-foreground font-mono">/{p.slug} · {p.published ? "Published" : "Draft"}</div>
              </div>
              <Button asChild variant="outline" size="sm">
                <Link to="/admin/pages/$slug" params={{ slug: p.slug }}>Edit</Link>
              </Button>
            </div>
          ))}
          {(data?.pages ?? []).length === 0 && (
            <div className="p-4 text-muted-foreground text-sm">No pages yet.</div>
          )}
        </div>
      )}
    </div>
  );
}
