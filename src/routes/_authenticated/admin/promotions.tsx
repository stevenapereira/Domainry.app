import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { StevieHeading } from "@/components/site/StevieHeading";
import {
  adminListAddons,
  adminUpsertAddon,
  adminDeleteAddon,
  type PromotionAddon,
} from "@/lib/pricing.functions";
import { PageHelp } from "@/components/admin/HelpTip";

export const Route = createFileRoute("/_authenticated/admin/promotions")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Promotion add-ons — Domainry admin" }, { name: "robots", content: "noindex" }] }),
  component: PromotionsAdmin,
});

type Draft = Omit<PromotionAddon, "id"> & { id?: string };

function emptyDraft(sort = 100): Draft {
  return {
    slug: "",
    name: "",
    description: "",
    price_cents: 1000,
    duration_days: 7,
    active: true,
    sort_order: sort,
  };
}

function PromotionsAdmin() {
  const qc = useQueryClient();
  const list = useServerFn(adminListAddons);
  const upsert = useServerFn(adminUpsertAddon);
  const del = useServerFn(adminDeleteAddon);

  const { data: addons = [], isLoading } = useQuery({
    queryKey: ["admin", "promotion_addons"],
    queryFn: () => list(),
  });

  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [newDraft, setNewDraft] = useState<Draft | null>(null);

  const draftFor = (a: PromotionAddon): Draft => drafts[a.id] ?? { ...a };
  const patch = (id: string, changes: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [id]: { ...(d[id] ?? addons.find((a) => a.id === id)!), ...changes } }));

  const upsertMut = useMutation({
    mutationFn: (d: Draft) => upsert({ data: d as never }),
    onSuccess: async () => {
      toast.success("Add-on saved");
      setNewDraft(null);
      setDrafts({});
      await qc.invalidateQueries({ queryKey: ["admin", "promotion_addons"] });
      await qc.invalidateQueries({ queryKey: ["pricing", "addons"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Save failed"),
  });

  const delMut = useMutation({
    mutationFn: (id: string) => del({ data: { id } }),
    onSuccess: async () => {
      toast.success("Add-on deleted");
      await qc.invalidateQueries({ queryKey: ["admin", "promotion_addons"] });
      await qc.invalidateQueries({ queryKey: ["pricing", "addons"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Delete failed"),
  });

  return (
    <div className="container max-w-5xl py-10">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Admin</p>
          <div className="flex items-center gap-1"><StevieHeading as="h1" title="Promotion add-ons" className="mt-2 text-3xl" /><PageHelp>Configure the paid boost add-ons visitors and members can buy (price, duration, description, stackability).</PageHelp></div>
          <p className="mt-1 text-sm text-muted-foreground">
            One-off paid boosts (browse bump, homepage feature, verified badge). Users apply from their dashboard.
          </p>
        </div>
        {!newDraft && (
          <Button onClick={() => setNewDraft(emptyDraft((addons.at(-1)?.sort_order ?? 100) + 10))}>
            <Plus className="mr-2 h-4 w-4" /> Add promotion
          </Button>
        )}
      </header>

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="space-y-4">
          {newDraft && (
            <Editor
              draft={newDraft}
              onChange={(c) => setNewDraft((d) => ({ ...(d ?? emptyDraft()), ...c }))}
              onSave={() => upsertMut.mutate(newDraft)}
              onCancel={() => setNewDraft(null)}
              saving={upsertMut.isPending}
              isNew
            />
          )}
          {addons.map((a) => (
            <Editor
              key={a.id}
              draft={draftFor(a)}
              onChange={(c) => patch(a.id, c)}
              onSave={() => upsertMut.mutate(draftFor(a))}
              onDelete={() => {
                if (confirm(`Delete ${a.name}?`)) delMut.mutate(a.id);
              }}
              saving={upsertMut.isPending}
              deleting={delMut.isPending}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Editor({
  draft,
  onChange,
  onSave,
  onDelete,
  onCancel,
  saving,
  deleting,
  isNew,
}: {
  draft: Draft;
  onChange: (c: Partial<Draft>) => void;
  onSave: () => void;
  onDelete?: () => void;
  onCancel?: () => void;
  saving?: boolean;
  deleting?: boolean;
  isNew?: boolean;
}) {
  return (
    <div className="rounded-lg border bg-card p-5">
      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <Label>Slug</Label>
          <Input value={draft.slug} onChange={(e) => onChange({ slug: e.target.value })} disabled={!isNew} />
        </div>
        <div>
          <Label>Name</Label>
          <Input value={draft.name} onChange={(e) => onChange({ name: e.target.value })} />
        </div>
        <div>
          <Label>Price (USD)</Label>
          <Input
            type="number"
            min={0}
            step={1}
            value={(draft.price_cents / 100).toString()}
            onChange={(e) => onChange({ price_cents: Math.round(Number(e.target.value) * 100) })}
          />
        </div>
        <div>
          <Label>Duration (days)</Label>
          <Input
            type="number"
            min={1}
            value={draft.duration_days}
            onChange={(e) => onChange({ duration_days: Math.max(1, Math.floor(Number(e.target.value))) })}
          />
        </div>
        <div>
          <Label>Sort order</Label>
          <Input
            type="number"
            value={draft.sort_order}
            onChange={(e) => onChange({ sort_order: Number(e.target.value) })}
          />
        </div>
        <div className="flex items-center justify-between rounded-md border bg-background px-3 py-2 mt-6">
          <span className="text-sm">Active</span>
          <Switch checked={draft.active} onCheckedChange={(v) => onChange({ active: v })} />
        </div>
      </div>

      <div className="mt-4">
        <Label>Description</Label>
        <Textarea
          rows={2}
          value={draft.description ?? ""}
          onChange={(e) => onChange({ description: e.target.value })}
        />
      </div>

      <div className="mt-4 flex justify-end gap-2">
        {onCancel && (
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {onDelete && (
          <Button variant="destructive" onClick={onDelete} disabled={deleting}>
            <Trash2 className="mr-2 h-4 w-4" /> Delete
          </Button>
        )}
        <Button onClick={onSave} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save
        </Button>
      </div>
    </div>
  );
}
