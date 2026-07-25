import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Save } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  adminListVisibility,
  adminUpsertVisibility,
  KNOWN_PAGES,
  type VisibilityRow,
} from "@/lib/visibility.functions";
import { GRAPHIC_OPTIONS } from "@/components/site/ComingSoon";
import { LaunchControlsPanel } from "@/components/admin/LaunchControlsPanel";
import { PageHelp } from "@/components/admin/HelpTip";

export const Route = createFileRoute("/_authenticated/admin/visibility")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Visibility — Domainry admin" }] }),
  component: VisibilityAdmin,
});

type RowDraft = {
  enabled: boolean;
  title: string;
  message: string;
  graphic: string;
};

function keyOf(page: string, section: string) {
  return `${page}::${section}`;
}

function VisibilityAdmin() {
  const list = useServerFn(adminListVisibility);
  const upsert = useServerFn(adminUpsertVisibility);
  const qc = useQueryClient();
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["admin-page-visibility"],
    queryFn: () => list(),
  });

  const initial = useMemo<Record<string, RowDraft>>(() => {
    const map: Record<string, RowDraft> = {};
    for (const r of (data ?? []) as VisibilityRow[]) {
      map[keyOf(r.page_slug, r.section_key)] = {
        enabled: r.enabled,
        title: r.placeholder_title ?? "",
        message: r.placeholder_message ?? "",
        graphic: r.placeholder_graphic ?? "default",
      };
    }
    return map;
  }, [data]);

  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const merged: Record<string, RowDraft> = { ...initial, ...drafts };

  function get(page: string, section: string): RowDraft {
    return (
      merged[keyOf(page, section)] ?? {
        enabled: true,
        title: "",
        message: "",
        graphic: "default",
      }
    );
  }
  function set(page: string, section: string, patch: Partial<RowDraft>) {
    const cur = get(page, section);
    setDrafts((d) => ({ ...d, [keyOf(page, section)]: { ...cur, ...patch } }));
  }

  const [savingAll, setSavingAll] = useState(false);

  async function save(page: string, section: string) {
    const row = get(page, section);
    try {
      await upsert({
        data: {
          page_slug: page,
          section_key: section,
          enabled: row.enabled,
          placeholder_title: row.title || null,
          placeholder_message: row.message || null,
          placeholder_graphic: row.graphic || null,
        },
      });
      toast.success("Saved");
      await qc.invalidateQueries({ queryKey: ["admin-page-visibility"] });
      await qc.invalidateQueries({ queryKey: ["page-visibility"] });
      refetch();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function saveAll() {
    const entries = Object.entries(drafts);
    if (entries.length === 0) {
      toast.info("No unsaved changes");
      return;
    }
    setSavingAll(true);
    let ok = 0;
    let fail = 0;
    for (const [k, row] of entries) {
      const [page_slug, section_key] = k.split("::");
      try {
        await upsert({
          data: {
            page_slug,
            section_key,
            enabled: row.enabled,
            placeholder_title: row.title || null,
            placeholder_message: row.message || null,
            placeholder_graphic: row.graphic || null,
          },
        });
        ok++;
      } catch {
        fail++;
      }
    }
    setSavingAll(false);
    setDrafts({});
    await qc.invalidateQueries({ queryKey: ["admin-page-visibility"] });
    await qc.invalidateQueries({ queryKey: ["page-visibility"] });
    refetch();
    if (fail === 0) toast.success(`Saved ${ok} change${ok === 1 ? "" : "s"}`);
    else toast.error(`Saved ${ok}, failed ${fail}`);
  }


  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-4xl py-10">
        <div className="mb-6 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 sm:flex sm:flex-wrap sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-1"><h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">Launch &amp; visibility</h1><PageHelp>Master launch controls — toggle sign-ups, listings, marketplace sections, and per-page 'Coming soon' overlays. Combined with page visibility switches.</PageHelp></div>
            <p className="text-muted-foreground text-sm mt-1">
              Feature kill-switches sit at the top. Below, turn whole pages or individual sections off and show a "coming soon" placeholder to the public.
            </p>
          </div>
          <Button onClick={saveAll} disabled={savingAll || Object.keys(drafts).length === 0} className="shrink-0">
            {savingAll ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />}
            Save all{Object.keys(drafts).length > 0 ? ` (${Object.keys(drafts).length})` : ""}
          </Button>
        </div>

        <LaunchControlsPanel />

        <h2 className="mb-3 mt-2 font-serif text-lg sm:text-xl">Pages &amp; sections</h2>
        {isLoading && <Loader2 className="h-5 w-5 animate-spin" />}
        <div className="space-y-8">
          {KNOWN_PAGES.map((p) => (
            <div key={p.slug} className="rounded-lg border">
              <div className="px-5 py-4 border-b bg-surface/40">
                <h2 className="font-serif text-xl">{p.label}</h2>
                <p className="text-xs text-muted-foreground font-mono">/{p.slug === "home" ? "" : p.slug}</p>
              </div>
              <RowEditor
                title="Whole page"
                subtitle="When off, the entire page shows the placeholder."
                row={get(p.slug, "")}
                onChange={(patch) => set(p.slug, "", patch)}
                onSave={() => save(p.slug, "")}
              />
              {p.sections.map((s) => (
                <RowEditor
                  key={s.key}
                  title={s.label}
                  subtitle="When off, only this section shows the placeholder."
                  row={get(p.slug, s.key)}
                  onChange={(patch) => set(p.slug, s.key, patch)}
                  onSave={() => save(p.slug, s.key)}
                />
              ))}
            </div>
          ))}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function RowEditor({
  title,
  subtitle,
  row,
  onChange,
  onSave,
}: {
  title: string;
  subtitle: string;
  row: RowDraft;
  onChange: (p: Partial<RowDraft>) => void;
  onSave: () => void;
}) {
  return (
    <div className="border-t px-5 py-4 grid gap-4 md:grid-cols-[220px_1fr_auto] items-start">
      <div>
        <div className="flex items-center gap-3">
          <Switch checked={row.enabled} onCheckedChange={(v) => onChange({ enabled: v })} />
          <div>
            <div className="font-medium text-sm">{title}</div>
            <div className="text-xs text-muted-foreground">{row.enabled ? "On" : "Off"}</div>
          </div>
        </div>
        <p className="text-xs text-muted-foreground mt-2">{subtitle}</p>
      </div>
      <div className="space-y-2">
        <div className="grid gap-2 md:grid-cols-2">
          <div className="space-y-1">
            <Label className="text-xs">Placeholder title</Label>
            <Input
              value={row.title}
              onChange={(e) => onChange({ title: e.target.value })}
              placeholder="Coming soon"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Graphic</Label>
            <Select value={row.graphic} onValueChange={(v) => onChange({ graphic: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {GRAPHIC_OPTIONS.map((g) => (
                  <SelectItem key={g.key} value={g.key}>{g.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Placeholder message</Label>
          <Textarea
            rows={2}
            value={row.message}
            onChange={(e) => onChange({ message: e.target.value })}
            placeholder="We're polishing this up. Check back shortly."
          />
        </div>
      </div>
      <Button size="sm" onClick={onSave}>
        <Save className="h-4 w-4 mr-1" /> Save
      </Button>
    </div>
  );
}
