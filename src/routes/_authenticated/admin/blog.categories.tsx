import { createFileRoute, redirect } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  adminListCategories,
  adminUpsertCategory,
  adminDeleteCategory,
} from "@/lib/cms.functions";
import { PageHelp } from "@/components/admin/HelpTip";

const listQuery = queryOptions({
  queryKey: ["admin", "blog", "categories"],
  queryFn: () => adminListCategories(),
});

export const Route = createFileRoute("/_authenticated/admin/blog/categories")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Blog categories — Domainry admin" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(listQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: CategoriesAdmin,
});

type Editor = { id?: string; name: string; slug: string; sort_order: number };
const empty: Editor = { name: "", slug: "", sort_order: 0 };

function slugify(s: string) {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function CategoriesAdmin() {
  const { data } = useSuspenseQuery(listQuery);
  const qc = useQueryClient();
  const upsert = useServerFn(adminUpsertCategory);
  const del = useServerFn(adminDeleteCategory);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setSaving] = useState(false);

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ["admin", "blog"] });
    await qc.invalidateQueries({ queryKey: ["blog"] });
  };

  const onSave = async () => {
    if (!editor) return;
    setSaving(true);
    try {
      await upsert({
        data: {
          id: editor.id,
          name: editor.name.trim(),
          slug: (editor.slug || slugify(editor.name)).trim(),
          sort_order: Number(editor.sort_order) || 0,
        },
      });
      await invalidate();
      toast.success("Saved");
      setEditor(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (id: string) => {
    if (!confirm("Delete this category? Posts will keep existing but become uncategorised.")) return;
    try {
      await del({ data: { id } });
      await invalidate();
      toast.success("Deleted");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-3xl py-10">
        <div className="flex items-center justify-between mb-6">
          <div>
            <div className="flex items-center gap-1"><h1 className="text-3xl font-semibold tracking-tight">Blog categories</h1><PageHelp>Manage the taxonomy used by blog posts. Renaming a slug will 301 old URLs; deletion is blocked while a category has posts.</PageHelp></div>
            <p className="text-muted-foreground text-sm mt-1">
              Group posts into topics like Guides, Market notes, or Case studies.
            </p>
          </div>
          <Button onClick={() => setEditor({ ...empty })}>
            <Plus className="h-4 w-4 mr-2" />New category
          </Button>
        </div>

        {editor ? (
          <div className="rounded-lg border p-6 space-y-4">
            <h2 className="text-xl font-semibold">{editor.id ? "Edit category" : "New category"}</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Name</Label>
                <Input
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value, slug: editor.slug || slugify(e.target.value) })}
                />
              </div>
              <div className="space-y-2">
                <Label>Slug</Label>
                <Input value={editor.slug} onChange={(e) => setEditor({ ...editor, slug: e.target.value })} placeholder="guides" />
              </div>
              <div className="space-y-2">
                <Label>Sort order</Label>
                <Input
                  type="number"
                  value={editor.sort_order}
                  onChange={(e) => setEditor({ ...editor, sort_order: Number(e.target.value) })}
                />
              </div>
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="ghost" onClick={() => setEditor(null)}>Cancel</Button>
              <Button onClick={onSave} disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}Save
              </Button>
            </div>
          </div>
        ) : null}

        <div className="mt-8 rounded-lg border divide-y">
          {data.categories.length === 0 && (
            <p className="p-6 text-sm text-muted-foreground">No categories yet.</p>
          )}
          {data.categories.map((c) => (
            <div key={c.id} className="flex items-center justify-between p-4 gap-4">
              <div className="min-w-0">
                <div className="font-medium">{c.name}</div>
                <div className="text-xs text-muted-foreground mt-1 font-mono">/{c.slug} · sort {c.sort_order}</div>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setEditor({ id: c.id, name: c.name, slug: c.slug, sort_order: c.sort_order })}>
                  Edit
                </Button>
                <Button variant="ghost" size="sm" onClick={() => onDelete(c.id)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          ))}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
