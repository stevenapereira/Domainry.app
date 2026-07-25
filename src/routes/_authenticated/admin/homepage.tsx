import { createFileRoute, redirect } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getHomepageHero, adminUpdateHomepageHero, type HomepageHero } from "@/lib/cms.functions";
import { PageHelp } from "@/components/admin/HelpTip";

const heroQuery = queryOptions({
  queryKey: ["admin", "homepage-hero"],
  queryFn: () => getHomepageHero(),
});

export const Route = createFileRoute("/_authenticated/admin/homepage")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Homepage — Domainry admin" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(heroQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: HomepageAdmin,
});

function HomepageAdmin() {
  const { data } = useSuspenseQuery(heroQuery);
  const qc = useQueryClient();
  const update = useServerFn(adminUpdateHomepageHero);
  const [draft, setDraft] = useState<HomepageHero>(data);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof HomepageHero>(k: K, v: HomepageHero[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  const onSave = async () => {
    setSaving(true);
    try {
      await update({ data: draft });
      await qc.invalidateQueries({ queryKey: ["admin", "homepage-hero"] });
      await qc.invalidateQueries({ queryKey: ["homepage-hero"] });
      toast.success("Homepage updated");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-3xl py-10">
        <div className="mb-6">
          <div className="flex items-center gap-1"><h1 className="text-3xl font-semibold tracking-tight">Homepage hero</h1><PageHelp>Edit the headline, sub-headline, and CTA copy on the public homepage hero.</PageHelp></div>
          <p className="text-muted-foreground text-sm mt-1">
            Edit the hero eyebrow, headline, subheading, and CTA buttons shown on the homepage.
          </p>
        </div>

        <div className="rounded-lg border p-6 space-y-5">
          <div className="space-y-2">
            <Label>Eyebrow</Label>
            <Input value={draft.eyebrow} onChange={(e) => set("eyebrow", e.target.value)} />
            <p className="text-xs text-muted-foreground">Small uppercase line above the headline.</p>
          </div>

          <div className="grid gap-4 md:grid-cols-[1fr_200px]">
            <div className="space-y-2">
              <Label>Headline</Label>
              <Input value={draft.title} onChange={(e) => set("title", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Italic tail word</Label>
              <Input value={draft.title_italic} onChange={(e) => set("title_italic", e.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Subheading</Label>
            <Textarea rows={3} value={draft.subheading} onChange={(e) => set("subheading", e.target.value)} />
          </div>

          <div className="grid gap-4 md:grid-cols-2 pt-2 border-t">
            <div className="space-y-2">
              <Label>Primary button label</Label>
              <Input value={draft.primary_cta_label} onChange={(e) => set("primary_cta_label", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Primary button link</Label>
              <Input value={draft.primary_cta_href} onChange={(e) => set("primary_cta_href", e.target.value)} placeholder="/browse" />
            </div>
            <div className="space-y-2">
              <Label>Secondary button label</Label>
              <Input value={draft.secondary_cta_label} onChange={(e) => set("secondary_cta_label", e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Secondary button link</Label>
              <Input value={draft.secondary_cta_href} onChange={(e) => set("secondary_cta_href", e.target.value)} placeholder="/pricing" />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setDraft(data)} disabled={saving}>Reset</Button>
            <Button onClick={onSave} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}Save changes
            </Button>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
