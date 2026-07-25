// Admin editor for keyword → category mappings that power the drops grid.
// Each row is a full category def: icon, hue, saturation, font, keywords,
// sort order, enabled. "Seed defaults" bootstraps the table from the
// built-in DEFAULT_CATEGORY_DEFS snapshot; "Reset to defaults" overwrites
// with the same set.
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Loader2, Plus, Trash2, RotateCcw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  listAllCategoryDefs,
  listCategoryLibraries,
  upsertCategoryDef,
  deleteCategoryDef,
  resetCategoryDefsToDefaults,
} from "@/lib/domain-categories.functions";
import { ICON_LIBRARY, FONT_LIBRARY, identityForDomain, type CategoryDef } from "@/lib/domain-category";
import { DomainLogo } from "@/components/DomainLogo";

import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
const listQuery = queryOptions({
  queryKey: ["admin", "domain-categories"],
  queryFn: () => listAllCategoryDefs(),
});
const libQuery = queryOptions({
  queryKey: ["admin", "domain-categories", "libraries"],
  queryFn: () => listCategoryLibraries(),
});

export const Route = createFileRoute("/_authenticated/admin/domain-categories")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Domain categories — Domainry admin" }] }),
  loader: ({ context }) => Promise.all([
    context.queryClient.ensureQueryData(listQuery),
    context.queryClient.ensureQueryData(libQuery),
  ]),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: DomainCategoriesAdmin,
});

type Draft = {
  isNew: boolean;
  key: string;
  label: string;
  icon_key: string;
  hue: number;
  saturation: number;
  font_key: string;
  keywordsText: string;
  sort_order: number;
  enabled: boolean;
};

function emptyDraft(sort: number): Draft {
  return {
    isNew: true,
    key: "",
    label: "",
    icon_key: "Sparkles",
    hue: 210,
    saturation: 55,
    font_key: "sans-black",
    keywordsText: "",
    sort_order: sort,
    enabled: true,
  };
}

function fromDef(def: CategoryDef): Draft {
  return {
    isNew: false,
    key: def.key,
    label: def.label,
    icon_key: def.icon_key,
    hue: def.hue,
    saturation: def.saturation,
    font_key: def.font_key,
    keywordsText: def.keywords.join(", "),
    sort_order: def.sort_order ?? 100,
    enabled: def.enabled ?? true,
  };
}

function DomainCategoriesAdmin() {
  const { data } = useSuspenseQuery(listQuery);
  const { data: libs } = useSuspenseQuery(libQuery);
  const qc = useQueryClient();
  const upsertFn = useServerFn(upsertCategoryDef);
  const deleteFn = useServerFn(deleteCategoryDef);
  const resetFn = useServerFn(resetCategoryDefsToDefaults);

  const cats = data.categories;
  const [editing, setEditing] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return cats;
    return cats.filter(
      (c) =>
        c.key.toLowerCase().includes(term) ||
        c.label.toLowerCase().includes(term) ||
        c.keywords.some((k) => k.includes(term)),
    );
  }, [cats, q]);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["admin", "domain-categories"] });

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      const kws = editing.keywordsText
        .split(/[,\n]/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      await upsertFn({
        data: {
          key: editing.key,
          label: editing.label,
          icon_key: editing.icon_key,
          hue: editing.hue,
          saturation: editing.saturation,
          font_key: editing.font_key,
          keywords: kws,
          sort_order: editing.sort_order,
          enabled: editing.enabled,
        },
      });
      toast.success(editing.isNew ? "Category added" : "Category saved");
      setEditing(null);
      await invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setBusy(false);
    }
  };

  const del = async (key: string) => {
    if (!confirm(`Delete category "${key}"?`)) return;
    setBusy(true);
    try {
      await deleteFn({ data: { key } });
      toast.success("Deleted");
      await invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const seedOrReset = async () => {
    const msg = cats.length === 0
      ? `Seed ${libs.defaultsCount} built-in categories?`
      : `Reset to defaults? This overwrites the ${libs.defaultsCount} built-in categories (custom rows are kept).`;
    if (!confirm(msg)) return;
    setBusy(true);
    try {
      const r = await resetFn({});
      toast.success(`Loaded ${r.count} categories`);
      await invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-10 md:px-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.35em] text-brass">Admin</p>
            <div className="flex items-center gap-1"><StevieHeading as="h1" title="Domain categories" className="mt-2 text-3xl" /><PageHelp>Keyword → category mappings that power the drops grid's per-domain identity (icon, colour hue, font). Editing a category re-styles every matching card.</PageHelp></div>
            <p className="mt-1 text-sm text-muted-foreground">
              Keyword → category mappings that decide each domain's icon, palette, and font
              in the drops grid.{" "}
              <Link to="/drops" className="underline hover:text-brass">See drops →</Link>
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={seedOrReset} disabled={busy}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              {cats.length === 0 ? "Seed defaults" : "Reset to defaults"}
            </Button>
            <Button size="sm" onClick={() => setEditing(emptyDraft((cats.at(-1)?.sort_order ?? 0) + 10))}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> New category
            </Button>
          </div>
        </div>

        <div className="mb-4">
          <Input
            placeholder="Search by key, label, or keyword…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="max-w-sm"
          />
        </div>

        {cats.length === 0 ? (
          <div className="rounded-lg border border-dashed border-hairline bg-surface/40 p-12 text-center">
            <Sparkles className="mx-auto h-6 w-6 text-brass" />
            <h3 className="mt-3 font-serif text-xl">No categories in the database yet</h3>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
              The drops grid is currently using built-in defaults. Click <b>Seed defaults</b> above
              to load them into the database so you can edit them.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-hairline bg-surface/40">
            <div className="grid grid-cols-[auto_1fr_2fr_auto] gap-3 border-b border-hairline bg-surface/60 px-4 py-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              <span>Preview</span><span>Category</span><span>Keywords</span><span className="text-right">Actions</span>
            </div>
            {filtered.map((c) => (
              <CategoryRow key={c.key} def={c} onEdit={() => setEditing(fromDef(c))} onDelete={() => del(c.key)} />
            ))}
          </div>
        )}
      </main>
      <SiteFooter />

      <EditorDialog
        draft={editing}
        setDraft={setEditing}
        icons={libs.icons}
        fonts={libs.fonts}
        busy={busy}
        onSave={save}
      />
    </div>
  );
}

function CategoryRow({ def, onEdit, onDelete }: { def: CategoryDef; onEdit: () => void; onDelete: () => void }) {
  // Preview using a synthetic domain matching the first keyword or the key
  // so the row shows the identity the classifier will produce.
  const sample = `${(def.keywords[0] ?? def.key).replace(/[^a-z0-9]/gi, "")}.com` || `${def.key}.com`;
  const id = identityForDomain(sample, null, [def]);
  return (
    <div className="grid grid-cols-[auto_1fr_2fr_auto] items-center gap-3 border-b border-hairline/60 px-4 py-3 last:border-b-0">
      <DomainLogo domain={sample} size="sm" categories={[def]} />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className={`truncate text-sm ${id.fontClass}`} style={{ color: id.ink }}>{def.label}</span>
          {!def.enabled && <Badge variant="outline" className="text-[9px] uppercase">off</Badge>}
        </div>
        <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          <span>{def.key}</span>
          <span>·</span>
          <span>{def.icon_key}</span>
          <span>·</span>
          <span>hsl({def.hue} {def.saturation}%)</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        {def.keywords.slice(0, 12).map((k) => (
          <Badge key={k} variant="secondary" className="font-mono text-[10px]">{k}</Badge>
        ))}
        {def.keywords.length > 12 && (
          <Badge variant="outline" className="font-mono text-[10px]">+{def.keywords.length - 12}</Badge>
        )}
      </div>
      <div className="flex justify-end gap-1">
        <Button variant="ghost" size="sm" onClick={onEdit}>Edit</Button>
        <Button variant="ghost" size="icon" onClick={onDelete} title="Delete">
          <Trash2 className="h-4 w-4 text-red-500" />
        </Button>
      </div>
    </div>
  );
}

function EditorDialog({
  draft, setDraft, icons, fonts, busy, onSave,
}: {
  draft: Draft | null;
  setDraft: (d: Draft | null) => void;
  icons: string[];
  fonts: { key: string; label: string; className: string }[];
  busy: boolean;
  onSave: () => void;
}) {
  if (!draft) return null;
  const patch = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const previewDomain = `${(draft.key || draft.label || "example").replace(/[^a-z0-9]/gi, "").toLowerCase() || "example"}.com`;
  const previewDef: CategoryDef = {
    key: draft.key || "preview",
    label: draft.label || "Preview",
    icon_key: draft.icon_key,
    hue: draft.hue,
    saturation: draft.saturation,
    font_key: draft.font_key,
    keywords: draft.keywordsText.split(/[,\n]/).map((s) => s.trim().toLowerCase()).filter(Boolean),
    enabled: true,
  };

  return (
    <Dialog open onOpenChange={(o) => !o && setDraft(null)}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{draft.isNew ? "New category" : `Edit "${draft.key}"`}</DialogTitle>
        </DialogHeader>

        <div className="grid gap-6 md:grid-cols-[1fr_240px]">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cat-key">Key</Label>
                <Input
                  id="cat-key"
                  placeholder="football"
                  value={draft.key}
                  disabled={!draft.isNew}
                  onChange={(e) => patch({ key: e.target.value.toLowerCase() })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cat-label">Label</Label>
                <Input
                  id="cat-label"
                  placeholder="Football"
                  value={draft.label}
                  onChange={(e) => patch({ label: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Icon</Label>
                <Select value={draft.icon_key} onValueChange={(v) => patch({ icon_key: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    {icons.map((k) => {
                      const I = ICON_LIBRARY[k];
                      return (
                        <SelectItem key={k} value={k}>
                          <span className="flex items-center gap-2">
                            {I && <I className="h-3.5 w-3.5" />}
                            {k}
                          </span>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Font</Label>
                <Select value={draft.font_key} onValueChange={(v) => patch({ font_key: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {fonts.map((f) => (
                      <SelectItem key={f.key} value={f.key}>
                        <span className={FONT_LIBRARY[f.key]?.className}>{f.label}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>Hue</Label>
                <span className="font-mono text-xs text-muted-foreground">{draft.hue}°</span>
              </div>
              <Slider min={0} max={360} step={1} value={[draft.hue]} onValueChange={([v]) => patch({ hue: v })} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>Saturation</Label>
                <span className="font-mono text-xs text-muted-foreground">{draft.saturation}%</span>
              </div>
              <Slider min={0} max={100} step={1} value={[draft.saturation]} onValueChange={([v]) => patch({ saturation: v })} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cat-kw">Keywords <span className="text-muted-foreground">(comma or newline separated)</span></Label>
              <Textarea
                id="cat-kw"
                rows={5}
                placeholder="football, soccer, fc, united, kicks, goal, stadium…"
                value={draft.keywordsText}
                onChange={(e) => patch({ keywordsText: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-2 items-end gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cat-sort">Sort order</Label>
                <Input
                  id="cat-sort"
                  type="number"
                  value={draft.sort_order}
                  onChange={(e) => patch({ sort_order: parseInt(e.target.value || "0", 10) })}
                />
              </div>
              <div className="flex items-center justify-between rounded-md border border-hairline px-3 py-2">
                <Label htmlFor="cat-enabled" className="cursor-pointer">Enabled</Label>
                <Switch id="cat-enabled" checked={draft.enabled} onCheckedChange={(v) => patch({ enabled: v })} />
              </div>
            </div>
          </div>

          <aside className="space-y-3 rounded-md border border-hairline bg-surface/60 p-3">
            <p className="font-mono text-[10px] uppercase tracking-widest text-brass">Live preview</p>
            <div className="rounded border border-hairline bg-background p-3">
              <DomainLogo domain={previewDomain} size="lg" categories={[previewDef]} />
              <p className="mt-3 truncate text-lg" style={{ color: `hsl(${draft.hue} ${draft.saturation}% 55%)` }}>
                <span className={FONT_LIBRARY[draft.font_key]?.className}>{previewDomain}</span>
              </p>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Anything containing your keywords (as tokens or ≥5-char substrings) will match.
              Earlier <span className="font-mono">sort order</span> wins ties.
            </p>
          </aside>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setDraft(null)} disabled={busy}>Cancel</Button>
          <Button onClick={onSave} disabled={busy || !draft.key || !draft.label}>
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
