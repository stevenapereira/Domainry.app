import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2, Plus, Trash2, Pencil } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import {
  adminListPosts,
  adminGetPost,
  adminUpsertPost,
  adminDeletePost,
  adminListCategories,
} from "@/lib/cms.functions";
import { FieldTip, PageHelp } from "@/components/admin/HelpTip";

const listQuery = queryOptions({
  queryKey: ["admin", "blog", "list"],
  queryFn: () => adminListPosts(),
});

const categoriesQuery = queryOptions({
  queryKey: ["admin", "blog", "categories"],
  queryFn: () => adminListCategories(),
});

export const Route = createFileRoute("/_authenticated/admin/blog")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Blog posts — Domainry admin" }] }),
  loader: ({ context }) => {
    context.queryClient.ensureQueryData(listQuery);
    context.queryClient.ensureQueryData(categoriesQuery);
  },
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: BlogAdmin,
});

type EditorState = {
  id?: string;
  slug: string;
  title: string;
  excerpt: string;
  body: string;
  cover_image_url: string;
  seo_description: string;
  published: boolean;
  category_id: string;
};

const empty: EditorState = {
  slug: "",
  title: "",
  excerpt: "",
  body: "",
  cover_image_url: "",
  seo_description: "",
  published: false,
  category_id: "",
};

function BlogAdmin() {
  const { data } = useSuspenseQuery(listQuery);
  const { data: catData } = useSuspenseQuery(categoriesQuery);
  const qc = useQueryClient();
  const upsert = useServerFn(adminUpsertPost);
  const del = useServerFn(adminDeletePost);
  const load = useServerFn(adminGetPost);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);

  const startNew = () => setEditor({ ...empty });
  const startEdit = async (id: string) => {
    const p = await load({ data: { id } });
    if (!p) return;
    setEditor({
      id: p.id,
      slug: p.slug,
      title: p.title,
      excerpt: p.excerpt ?? "",
      body: p.body,
      cover_image_url: p.cover_image_url ?? "",
      seo_description: p.seo_description ?? "",
      published: p.published,
      category_id: (p as unknown as { category_id?: string | null }).category_id ?? "",
    });
  };

  const onSave = async () => {
    if (!editor) return;
    setSaving(true);
    try {
      await upsert({
        data: {
          id: editor.id,
          slug: editor.slug.trim(),
          title: editor.title.trim(),
          excerpt: editor.excerpt || null,
          body: editor.body,
          cover_image_url: editor.cover_image_url || null,
          seo_description: editor.seo_description || null,
          published: editor.published,
          category_id: editor.category_id || null,
        },
      });
      await qc.invalidateQueries({ queryKey: ["admin", "blog"] });
      await qc.invalidateQueries({ queryKey: ["blog"] });
      toast.success("Saved");
      setEditor(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (id: string) => {
    if (!confirm("Delete this post?")) return;
    try {
      await del({ data: { id } });
      await qc.invalidateQueries({ queryKey: ["admin", "blog"] });
      await qc.invalidateQueries({ queryKey: ["blog"] });
      toast.success("Deleted");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-4xl py-10">
        <div className="flex items-center justify-between mb-6">
          <div>
            <div className="flex items-center gap-1"><h1 className="text-3xl font-semibold tracking-tight">Blog posts</h1><PageHelp>Write, schedule, and publish blog posts. Drafts stay hidden from the public feed and RSS until you flip Published on.</PageHelp></div>
            <p className="text-muted-foreground text-sm mt-1">
              Manage The Vault Journal. Published posts appear at <Link to="/blog" className="underline">/blog</Link>.
            </p>
          </div>
          <Button onClick={startNew}><Plus className="h-4 w-4 mr-2" />New post</Button>
        </div>

        {editor ? (
          <div className="rounded-lg border p-6 space-y-4">
            <h2 className="text-xl font-semibold">{editor.id ? "Edit post" : "New post"}</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <FieldTip label="Title" help="Headline shown on the post page, the /blog index card, RSS feed, and the default browser tab title. Keep under ~65 characters for clean search snippets." />
                <Input value={editor.title} onChange={(e) => setEditor({ ...editor, title: e.target.value })} />
              </div>
              <div className="space-y-2">
                <FieldTip label="Slug" help="URL segment for the post: /blog/your-slug. Use lowercase words separated by hyphens. Changing this on a live post breaks any existing links or shares to the old URL." />
                <Input value={editor.slug} onChange={(e) => setEditor({ ...editor, slug: e.target.value })} placeholder="my-post" />
              </div>
            </div>
            <div className="space-y-2">
              <FieldTip label="Excerpt" help="One-line summary shown under the title on the /blog index and in category listings. If left blank we fall back to the opening of the body." />
              <Input value={editor.excerpt} onChange={(e) => setEditor({ ...editor, excerpt: e.target.value })} placeholder="One-line summary for the index page" />
            </div>
            <div className="space-y-2">
              <FieldTip label="Category" help="Groups the post under a topic on /blog and enables category archive pages. Leave as None if the post doesn't fit an existing category." />
              <select
                className="w-full h-10 rounded-md border bg-background px-3 text-sm"
                value={editor.category_id}
                onChange={(e) => setEditor({ ...editor, category_id: e.target.value })}
              >
                <option value="">— None —</option>
                {catData.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <FieldTip label="SEO description (meta description)" help="The <meta name='description'> Google shows in search results and social platforms show when unfurling the link. Aim for 140–160 characters, active voice, and include the main keyword." />
              <Input value={editor.seo_description} onChange={(e) => setEditor({ ...editor, seo_description: e.target.value })} placeholder="Under 160 characters" maxLength={160} />
            </div>
            <div className="space-y-2">
              <FieldTip label="Cover image URL" help="Absolute https URL of the hero image at the top of the post. The same image is used as the Open Graph / Twitter card preview when the post is shared. 1200×630 works well." />
              <Input value={editor.cover_image_url} onChange={(e) => setEditor({ ...editor, cover_image_url: e.target.value })} placeholder="https://..." />
            </div>
            <div className="space-y-2">
              <FieldTip label="Body" help="Post content in plain text. Blank lines separate paragraphs. HTML/Markdown is not rendered — write clean prose and paste any external URLs as plain links." />
              <Textarea rows={16} value={editor.body} onChange={(e) => setEditor({ ...editor, body: e.target.value })} placeholder="Plain text; blank lines separate paragraphs." />
            </div>
            <div className="flex items-center gap-3">
              <Switch checked={editor.published} onCheckedChange={(v) => setEditor({ ...editor, published: v })} />
              <FieldTip label="Published" help="On: the post is live at /blog/your-slug, appears in the index, and is included in the RSS feed and sitemap. Off: saved as a draft only visible to admins." />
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
          {data.posts.length === 0 && (
            <p className="p-6 text-sm text-muted-foreground">No posts yet.</p>
          )}
          {data.posts.map((p) => (
            <div key={p.id} className="flex items-center justify-between p-4 gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium truncate">{p.title}</span>
                  <span className={`text-xs rounded px-2 py-0.5 ${p.published ? "bg-brass/20 text-brass" : "bg-muted text-muted-foreground"}`}>
                    {p.published ? "Published" : "Draft"}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground mt-1 font-mono">/{p.slug}</div>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => startEdit(p.id)}><Pencil className="h-4 w-4" /></Button>
                <Button variant="ghost" size="sm" onClick={() => onDelete(p.id)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          ))}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
