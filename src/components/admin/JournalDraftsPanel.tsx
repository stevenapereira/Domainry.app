import { useState } from "react";
import { useQueryClient, useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Loader2, Pencil, Trash2, ExternalLink, Send, Save, Eye, Link2, CalendarClock, Sparkles, Pause, Play } from "lucide-react";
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
} from "@/lib/cms.functions";
import { adminRegenerateDraft, toggleDraftAutoRegen } from "@/lib/blog-news.functions";

const DEFAULT_REGEN_PROMPT =
  "Rewrite this post to be more engaging and concise. Keep all citations intact and preserve the Sources list.";


const draftsListQuery = queryOptions({
  queryKey: ["admin", "blog", "list"],
  queryFn: () => adminListPosts(),
});

type EditorState = {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  body: string;
  cover_image_url: string;
  seo_title: string;
  seo_description: string;
  published: boolean;
  category_id: string;
  scheduled_publish_at: string; // local datetime-local value or ""
};

// Convert ISO -> "YYYY-MM-DDTHH:mm" in local time for <input type="datetime-local">.
function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function localInputToIso(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export function JournalDraftsPanel() {
  const { data } = useSuspenseQuery(draftsListQuery);
  const qc = useQueryClient();
  const load = useServerFn(adminGetPost);
  const upsert = useServerFn(adminUpsertPost);
  const del = useServerFn(adminDeletePost);
  const regenerate = useServerFn(adminRegenerateDraft);
  const togglePause = useServerFn(toggleDraftAutoRegen);
  const [pausingId, setPausingId] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [regenPrompt, setRegenPrompt] = useState<string>(DEFAULT_REGEN_PROMPT);
  const [regenerating, setRegenerating] = useState(false);

  const drafts = data.posts.filter((p) => !p.published).slice(0, 20);


  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ["admin", "blog"] });
    await qc.invalidateQueries({ queryKey: ["blog"] });
  };

  const openEditor = async (id: string) => {
    try {
      const p = await load({ data: { id } });
      if (!p) return;
      setEditor({
        id: p.id,
        slug: p.slug,
        title: p.title,
        excerpt: p.excerpt ?? "",
        body: p.body,
        cover_image_url: p.cover_image_url ?? "",
        seo_title: (p as unknown as { seo_title?: string | null }).seo_title ?? "",
        seo_description: p.seo_description ?? "",
        published: p.published,
        category_id:
          (p as unknown as { category_id?: string | null }).category_id ?? "",
        scheduled_publish_at: isoToLocalInput(
          (p as unknown as { scheduled_publish_at?: string | null })
            .scheduled_publish_at,
        ),
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const saveEditor = async (mode: "draft" | "publish" | "schedule") => {
    if (!editor) return;
    const scheduledIso = localInputToIso(editor.scheduled_publish_at);
    if (mode === "schedule") {
      if (!scheduledIso) {
        toast.error("Pick a date and time to schedule");
        return;
      }
      if (new Date(scheduledIso).getTime() <= Date.now()) {
        toast.error("Schedule must be in the future");
        return;
      }
    }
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
          seo_title: editor.seo_title.trim() || null,
          seo_description: editor.seo_description || null,
          published: mode === "publish" ? true : editor.published,
          category_id: editor.category_id || null,
          scheduled_publish_at:
            mode === "publish"
              ? null
              : mode === "schedule"
                ? scheduledIso
                : scheduledIso,
        },
      });
      await invalidate();
      toast.success(
        mode === "publish"
          ? "Published"
          : mode === "schedule"
            ? `Scheduled for ${new Date(scheduledIso!).toLocaleString()}`
            : "Draft saved",
      );
      setEditor(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const quickPublish = async (id: string) => {
    setPublishingId(id);
    try {
      const p = await load({ data: { id } });
      if (!p) throw new Error("Post not found");
      await upsert({
        data: {
          id: p.id,
          slug: p.slug,
          title: p.title,
          excerpt: p.excerpt,
          body: p.body,
          cover_image_url: p.cover_image_url,
          seo_title: (p as unknown as { seo_title?: string | null }).seo_title ?? null,
          seo_description: p.seo_description,
          published: true,
          category_id:
            (p as unknown as { category_id?: string | null }).category_id ??
            null,
          scheduled_publish_at: null,
        },
      });
      await invalidate();
      toast.success("Published");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPublishingId(null);
    }
  };

  const onTogglePause = async (id: string, next: boolean) => {
    setPausingId(id);
    try {
      await togglePause({ data: { id, paused: next } });
      await invalidate();
      toast.success(next ? "Auto-regen paused for this draft" : "Auto-regen resumed");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPausingId(null);
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Delete this draft?")) return;
    try {
      await del({ data: { id } });
      await invalidate();
      toast.success("Deleted");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const runRegenerate = async () => {
    if (!editor) return;
    const instructions = regenPrompt.trim() || DEFAULT_REGEN_PROMPT;
    setRegenerating(true);
    try {
      const result = await regenerate({ data: { id: editor.id, instructions } });
      setEditor({
        ...editor,
        title: result.title,
        excerpt: result.excerpt,
        seo_description: result.seo_description || editor.seo_description,
        body: result.body,
      });
      await invalidate();
      toast.success("Draft regenerated — review and save");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRegenerating(false);
    }
  };


  const copyPermalink = async (slug: string) => {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/admin/blog-preview/${slug}`
        : `/admin/blog-preview/${slug}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Preview permalink copied");
    } catch {
      toast.error("Copy failed");
    }
  };

  return (
    <div className="mt-6 rounded-lg border p-6">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="font-medium">Draft posts</h2>
          <p className="text-xs text-muted-foreground">
            AI-generated drafts awaiting review. Edit, publish, or delete
            without leaving this page.
          </p>
        </div>
        <Link
          to="/admin/blog"
          className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
        >
          All posts <ExternalLink className="h-3 w-3" />
        </Link>
      </div>

      {editor ? (
        <div className="rounded-md border p-4 space-y-3 mb-4 bg-muted/20">
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Title</Label>
                  <Input
                    value={editor.title}
                    onChange={(e) =>
                      setEditor({ ...editor, title: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>Slug</Label>
                    <button
                      type="button"
                      className="text-[10px] font-mono uppercase tracking-[0.15em] text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        setEditor({
                          ...editor,
                          slug: editor.title
                            .toLowerCase()
                            .trim()
                            .replace(/[^a-z0-9]+/g, "-")
                            .replace(/^-+|-+$/g, "")
                            .slice(0, 80),
                        })
                      }
                    >
                      Generate from title
                    </button>
                  </div>
                  <Input
                    value={editor.slug}
                    onChange={(e) =>
                      setEditor({ ...editor, slug: e.target.value })
                    }
                    placeholder="lowercase-with-hyphens"
                  />
                  <p className="text-[11px] text-muted-foreground font-mono">
                    /blog/{editor.slug || "your-slug"}
                  </p>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Excerpt</Label>
                <Input
                  value={editor.excerpt}
                  onChange={(e) =>
                    setEditor({ ...editor, excerpt: e.target.value })
                  }
                />
              </div>

              <div className="rounded-md border border-dashed p-3 space-y-3">
                <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
                  SEO
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>SEO title</Label>
                    <span
                      className={`text-[10px] font-mono ${editor.seo_title.length > 60 ? "text-destructive" : "text-muted-foreground"}`}
                    >
                      {editor.seo_title.length}/60
                    </span>
                  </div>
                  <Input
                    value={editor.seo_title}
                    onChange={(e) =>
                      setEditor({ ...editor, seo_title: e.target.value })
                    }
                    maxLength={70}
                    placeholder="Overrides the post title in search results & social cards"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>SEO description</Label>
                    <span
                      className={`text-[10px] font-mono ${editor.seo_description.length > 155 ? "text-destructive" : "text-muted-foreground"}`}
                    >
                      {editor.seo_description.length}/155
                    </span>
                  </div>
                  <Input
                    value={editor.seo_description}
                    onChange={(e) =>
                      setEditor({ ...editor, seo_description: e.target.value })
                    }
                    maxLength={160}
                    placeholder="Under 160 characters"
                  />
                </div>
                <div className="rounded-sm border bg-background p-3">
                  <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground mb-2">
                    Search result preview
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    domainry.app › blog › {editor.slug || "your-slug"}
                  </div>
                  <div className="text-[#1a0dab] dark:text-[#8ab4f8] text-base leading-snug truncate mt-0.5">
                    {(editor.seo_title || editor.title || "Untitled").slice(0, 60)}
                    {(editor.seo_title || editor.title || "").length > 60 ? "…" : ""}
                  </div>
                  <div className="text-xs text-muted-foreground leading-snug mt-1 line-clamp-2">
                    {editor.seo_description ||
                      editor.excerpt ||
                      "Add an SEO description to control how this post appears in search results."}
                  </div>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Cover image URL</Label>
                <Input
                  value={editor.cover_image_url}
                  onChange={(e) =>
                    setEditor({ ...editor, cover_image_url: e.target.value })
                  }
                  placeholder="https://..."
                />
              </div>
              <div className="space-y-1.5">
                <Label>Body</Label>
                <Textarea
                  rows={18}
                  value={editor.body}
                  onChange={(e) =>
                    setEditor({ ...editor, body: e.target.value })
                  }
                />
              </div>
              <div className="flex items-center gap-3">
                <Switch
                  checked={editor.published}
                  onCheckedChange={(v) =>
                    setEditor({ ...editor, published: v })
                  }
                />
                <Label>Published</Label>
              </div>
              <div className="space-y-1.5 rounded-md border border-dashed p-3">
                <Label className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-muted-foreground">
                  <CalendarClock className="h-3.5 w-3.5" /> Scheduled publish
                </Label>
                <div className="flex gap-2">
                  <Input
                    type="datetime-local"
                    value={editor.scheduled_publish_at}
                    onChange={(e) =>
                      setEditor({
                        ...editor,
                        scheduled_publish_at: e.target.value,
                      })
                    }
                  />
                  {editor.scheduled_publish_at && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setEditor({ ...editor, scheduled_publish_at: "" })
                      }
                    >
                      Clear
                    </Button>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Local time. The post stays a draft and auto-publishes at
                  the scheduled minute. Leave blank for no schedule.
                </p>
              </div>
              <div className="space-y-1.5 rounded-md border border-dashed p-3">
                <div className="flex items-center justify-between">
                  <Label className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-muted-foreground">
                    <Sparkles className="h-3.5 w-3.5" /> Regenerate draft
                  </Label>
                  <button
                    type="button"
                    className="text-[10px] font-mono uppercase tracking-[0.15em] text-muted-foreground hover:text-foreground"
                    onClick={() => setRegenPrompt(DEFAULT_REGEN_PROMPT)}
                  >
                    Reset prompt
                  </button>
                </div>
                <Textarea
                  rows={3}
                  value={regenPrompt}
                  onChange={(e) => setRegenPrompt(e.target.value)}
                  placeholder="Instructions for the AI rewrite…"
                />
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-muted-foreground">
                    Re-runs the AI on this draft using its original source and
                    your instructions. Overwrites title, excerpt, SEO
                    description, and body.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={runRegenerate}
                    disabled={regenerating || saving}
                  >
                    {regenerating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-2" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 mr-2" />
                    )}
                    Regenerate
                  </Button>
                </div>
              </div>
            </div>



            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs uppercase tracking-[0.2em] text-muted-foreground">
                  Live preview
                </Label>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => copyPermalink(editor.slug)}
                    title="Copy admin preview permalink"
                  >
                    <Link2 className="h-3.5 w-3.5 mr-1" /> Permalink
                  </Button>
                  <Link
                    to="/admin/blog-preview/$slug"
                    params={{ slug: editor.slug }}
                    target="_blank"
                    className="inline-flex items-center gap-1 text-xs text-brass hover:underline"
                  >
                    Open <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              </div>
              <div className="rounded-md border bg-background p-5 max-h-[640px] overflow-y-auto">
                <h1 className="font-serif text-2xl md:text-3xl leading-tight">
                  {editor.title || "Untitled"}
                </h1>
                <div className="mt-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                  /blog/{editor.slug || "slug"} ·{" "}
                  {editor.published ? "Live" : "Draft"}
                </div>
                {editor.cover_image_url ? (
                  <img
                    src={editor.cover_image_url}
                    alt={editor.title}
                    className="mt-4 w-full rounded-md border border-hairline"
                    loading="lazy"
                  />
                ) : null}
                {editor.excerpt ? (
                  <p className="mt-4 font-serif text-base text-muted-foreground">
                    {editor.excerpt}
                  </p>
                ) : null}
                <article className="prose prose-invert mt-6 max-w-none whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                  {editor.body || "Body preview will appear here…"}
                </article>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              onClick={() => saveEditor("draft")}
              disabled={saving}
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                <Save className="h-4 w-4 mr-2" />
              )}
              Save draft
            </Button>
            <Button
              variant="outline"
              onClick={() => saveEditor("schedule")}
              disabled={saving || !editor.scheduled_publish_at}
            >
              <CalendarClock className="h-4 w-4 mr-2" />
              Save & schedule
            </Button>
            <Button onClick={() => saveEditor("publish")} disabled={saving}>
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                <Send className="h-4 w-4 mr-2" />
              )}
              Save & publish
            </Button>
          </div>
        </div>
      ) : null}

      {drafts.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No drafts. Turn off auto-publish and run the automation to generate
          drafts for review.
        </p>
      ) : (
        <div className="rounded-md border divide-y">
          {drafts.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between p-3 gap-3"
            >
              <div className="min-w-0">
                <div className="font-medium truncate">{p.title}</div>
                <div className="text-xs text-muted-foreground font-mono truncate">
                  /{p.slug} · updated{" "}
                  {new Date(p.updated_at).toLocaleString()}
                </div>
                {(p as unknown as { scheduled_publish_at?: string | null })
                  .scheduled_publish_at && (
                  <div className="mt-1 inline-flex items-center gap-1 rounded-sm bg-brass/10 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-[0.15em] text-brass">
                    <CalendarClock className="h-3 w-3" />
                    Scheduled{" "}
                    {new Date(
                      (p as unknown as { scheduled_publish_at: string })
                        .scheduled_publish_at,
                    ).toLocaleString()}
                  </div>
                )}
                {(p as unknown as { auto_regen_paused?: boolean }).auto_regen_paused && (
                  <div className="mt-1 ml-1 inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-[0.15em] text-muted-foreground">
                    <Pause className="h-3 w-3" />
                    Auto-regen paused
                  </div>
                )}
              </div>
              <div className="flex gap-1 shrink-0">
                <Link
                  to="/admin/blog-preview/$slug"
                  params={{ slug: p.slug }}
                  target="_blank"
                  title="Open live preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-accent"
                >
                  <Eye className="h-4 w-4" />
                </Link>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => copyPermalink(p.slug)}
                  title="Copy preview permalink"
                >
                  <Link2 className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    onTogglePause(
                      p.id,
                      !(p as unknown as { auto_regen_paused?: boolean }).auto_regen_paused,
                    )
                  }
                  disabled={pausingId === p.id}
                  title={
                    (p as unknown as { auto_regen_paused?: boolean }).auto_regen_paused
                      ? "Resume auto-regenerate"
                      : "Pause auto-regenerate"
                  }
                >
                  {pausingId === p.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (p as unknown as { auto_regen_paused?: boolean }).auto_regen_paused ? (
                    <Play className="h-4 w-4" />
                  ) : (
                    <Pause className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openEditor(p.id)}
                  disabled={editor?.id === p.id}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => quickPublish(p.id)}
                  disabled={publishingId === p.id}
                  title="Publish now"
                >
                  {publishingId === p.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => remove(p.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
