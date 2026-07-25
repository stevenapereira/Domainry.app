import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  adminGetMarketingPage,
  adminUpsertMarketingPage,
  adminDeleteMarketingPage,
} from "@/lib/cms.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Markdown } from "@/components/site/Markdown";

import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
export const Route = createFileRoute("/_authenticated/admin/pages/$slug")({
  component: PageEditor,
});

function PageEditor() {
  const { slug } = Route.useParams();
  const navigate = useNavigate();
  const getPage = useServerFn(adminGetMarketingPage);
  const upsert = useServerFn(adminUpsertMarketingPage);
  const remove = useServerFn(adminDeleteMarketingPage);

  const { data, isLoading } = useQuery({
    queryKey: ["admin-marketing-page", slug],
    queryFn: () => getPage({ data: { slug } }),
  });

  const [form, setForm] = useState({
    id: undefined as string | undefined,
    slug,
    title: "",
    subtitle: "",
    body: "",
    seo_description: "",
    published: false,
  });
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    if (data) {
      setForm({
        id: data.id,
        slug: data.slug,
        title: data.title,
        subtitle: data.subtitle ?? "",
        body: data.body,
        seo_description: data.seo_description ?? "",
        published: data.published,
      });
    }
  }, [data]);

  async function save() {
    setSaving(true);
    try {
      await upsert({
        data: {
          id: form.id,
          slug: form.slug,
          title: form.title,
          subtitle: form.subtitle || null,
          body: form.body,
          seo_description: form.seo_description || null,
          published: form.published,
        },
      });
      toast.success("Saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function del() {
    if (!form.id) return;
    if (!confirm("Delete this page?")) return;
    try {
      await remove({ data: { id: form.id } });
      toast.success("Deleted");
      navigate({ to: "/admin/pages" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  }

  if (isLoading) return <div className="container max-w-4xl py-8 text-muted-foreground">Loading…</div>;

  return (
    <div className="container max-w-4xl py-8">
      <div className="mb-4 flex items-center justify-between">
        <Link to="/admin/pages" className="text-sm text-muted-foreground hover:underline">← All pages</Link>
        <div className="flex items-center gap-2 text-sm">
          <Label htmlFor="pub" className="cursor-pointer">Published</Label>
          <Switch id="pub" checked={form.published} onCheckedChange={(v) => setForm({ ...form, published: v })} />
        </div>
      </div>

      <div className="flex items-center gap-1"><StevieHeading as="h1" title="Edit page" className="text-3xl mb-1" /><PageHelp>Edit an individual marketing page's title, body (Markdown), and SEO metadata.</PageHelp></div>
      <p className="text-xs text-muted-foreground mb-6 font-mono">/p/{form.slug}</p>

      <div className="space-y-4">
        <div>
          <Label>Slug</Label>
          <Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} />
        </div>
        <div>
          <Label>Title</Label>
          <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </div>
        <div>
          <Label>Subtitle</Label>
          <Input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
        </div>
        <div>
          <Label>SEO description</Label>
          <Input
            value={form.seo_description}
            onChange={(e) => setForm({ ...form, seo_description: e.target.value })}
            maxLength={160}
          />
        </div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <Label>Body (Markdown)</Label>
            <button
              type="button"
              className="text-xs text-muted-foreground hover:underline"
              onClick={() => setPreview((p) => !p)}
            >
              {preview ? "Edit" : "Preview"}
            </button>
          </div>
          {preview ? (
            <div className="rounded-md border p-4 min-h-64 bg-background">
              <Markdown>{form.body || "_Nothing to preview_"}</Markdown>
            </div>
          ) : (
            <Textarea
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              className="min-h-96 font-mono text-sm"
              placeholder="## Section heading&#10;&#10;Body text with **markdown** support."
            />
          )}
        </div>

        <div className="flex items-center gap-3 pt-4">
          <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
          {form.id && (
            <Button variant="destructive" onClick={del}>Delete</Button>
          )}
          {form.published && (
            <Link to="/p/$slug" params={{ slug: form.slug }} className="text-sm text-muted-foreground hover:underline ml-auto">
              View live →
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
