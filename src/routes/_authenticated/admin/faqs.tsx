import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2, Plus, Trash2, GripVertical } from "lucide-react";
import { DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { adminListFaqs, adminUpsertFaq, adminDeleteFaq, adminReorderFaqs, type Faq } from "@/lib/cms.functions";
import { PageHelp } from "@/components/admin/HelpTip";

const listQuery = queryOptions({
  queryKey: ["admin", "faqs"],
  queryFn: () => adminListFaqs(),
});

export const Route = createFileRoute("/_authenticated/admin/faqs")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "FAQs — Domainry admin" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(listQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: FaqAdmin,
});

type Draft = { id?: string; question: string; answer: string; sort_order: number; published: boolean };
const emptyDraft: Draft = { question: "", answer: "", sort_order: 0, published: true };

function FaqAdmin() {
  const { data } = useSuspenseQuery(listQuery);
  const qc = useQueryClient();
  const upsert = useServerFn(adminUpsertFaq);
  const del = useServerFn(adminDeleteFaq);
  const reorderFn = useServerFn(adminReorderFaqs);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const startNew = () => setDraft({ ...emptyDraft, sort_order: (data.faqs[data.faqs.length - 1]?.sort_order ?? 0) + 10 });
  const startEdit = (f: Faq) => setDraft({
    id: f.id, question: f.question, answer: f.answer, sort_order: f.sort_order, published: f.published,
  });

  const onSave = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await upsert({ data: draft });
      await qc.invalidateQueries({ queryKey: ["admin", "faqs"] });
      await qc.invalidateQueries({ queryKey: ["faqs"] });
      toast.success("Saved");
      setDraft(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (id: string) => {
    if (!confirm("Delete this FAQ?")) return;
    try {
      await del({ data: { id } });
      await qc.invalidateQueries({ queryKey: ["admin", "faqs"] });
      await qc.invalidateQueries({ queryKey: ["faqs"] });
      toast.success("Deleted");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const reorder = async (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    const next = arrayMove(data.faqs, fromIndex, toIndex);
    // Optimistic update with renumbered sort_order in increments of 10.
    qc.setQueryData(["admin", "faqs"], {
      faqs: next.map((f, i) => ({ ...f, sort_order: (i + 1) * 10 })),
    });
    try {
      await reorderFn({ data: { ids: next.map((f) => f.id) } });
      await qc.invalidateQueries({ queryKey: ["admin", "faqs"] });
      await qc.invalidateQueries({ queryKey: ["faqs"] });
    } catch (e) {
      toast.error((e as Error).message);
      await qc.invalidateQueries({ queryKey: ["admin", "faqs"] });
    }
  };

  const togglePublished = async (f: Faq, next: boolean) => {
    try {
      await upsert({ data: { id: f.id, question: f.question, answer: f.answer, sort_order: f.sort_order, published: next } });
      await qc.invalidateQueries({ queryKey: ["admin", "faqs"] });
      await qc.invalidateQueries({ queryKey: ["faqs"] });
      toast.success(next ? "Published" : "Unpublished");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = data.faqs.findIndex((f) => f.id === active.id);
    const to = data.faqs.findIndex((f) => f.id === over.id);
    if (from < 0 || to < 0) return;
    void reorder(from, to);
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-5xl py-10">
        <div className="flex items-center justify-between mb-6">
          <div>
            <div className="flex items-center gap-1"><h1 className="text-3xl font-semibold tracking-tight">FAQs</h1><PageHelp>Manage the Q&A shown on /faq. Changes go live immediately and appear in the FAQ JSON-LD structured data.</PageHelp></div>
            <p className="text-muted-foreground text-sm mt-1">
              Live at <Link to="/faq" className="underline">/faq</Link>. Emits FAQ schema for Google rich results.
            </p>
          </div>
          <Button onClick={startNew}><Plus className="h-4 w-4 mr-2" />New FAQ</Button>
        </div>

        {draft && (
          <div className="grid gap-6 md:grid-cols-2">
            <div className="rounded-lg border p-6 space-y-4">
              <h2 className="text-xl font-semibold">{draft.id ? "Edit FAQ" : "New FAQ"}</h2>
              <div className="space-y-2">
                <Label>Question</Label>
                <Input value={draft.question} onChange={(e) => setDraft({ ...draft, question: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Answer</Label>
                <Textarea rows={8} value={draft.answer} onChange={(e) => setDraft({ ...draft, answer: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Sort order</Label>
                  <Input type="number" value={draft.sort_order} onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) })} />
                </div>
                <div className="flex items-end gap-3">
                  <Switch checked={draft.published} onCheckedChange={(v) => setDraft({ ...draft, published: v })} />
                  <Label>Published</Label>
                </div>
              </div>
              <div className="flex gap-2 justify-end">
                <Button variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
                <Button onClick={onSave} disabled={saving}>
                  {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}Save
                </Button>
              </div>
            </div>
            <FaqLivePreview question={draft.question} answer={draft.answer} published={draft.published} />
          </div>
        )}

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={data.faqs.map((f) => f.id)} strategy={verticalListSortingStrategy}>
            <div className="mt-8 rounded-lg border divide-y">
              {data.faqs.length === 0 && <p className="p-6 text-sm text-muted-foreground">No FAQs yet. Drag rows to reorder.</p>}
              {data.faqs.map((f) => (
                <SortableFaqRow
                  key={f.id}
                  faq={f}
                  onEdit={() => startEdit(f)}
                  onDelete={() => onDelete(f.id)}
                  onTogglePublished={(v) => togglePublished(f, v)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      </main>
      <SiteFooter />
    </div>
  );
}

function SortableFaqRow({
  faq: f,
  onEdit,
  onDelete,
  onTogglePublished,
}: {
  faq: Faq;
  onEdit: () => void;
  onDelete: () => void;
  onTogglePublished: (v: boolean) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: f.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };
  return (
    <div ref={setNodeRef} style={style} className="p-4 bg-background">
      <div className="flex items-start justify-between gap-4">
        <button
          type="button"
          className="mt-1 cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground touch-none"
          aria-label="Drag to reorder"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">{f.sort_order}</span>
            <span className="font-medium">{f.question}</span>
            {!f.published && <span className="text-xs rounded bg-muted px-2 py-0.5 text-muted-foreground">Hidden</span>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground line-clamp-2">{f.answer}</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2" title={f.published ? "Published" : "Draft"}>
            <Switch checked={f.published} onCheckedChange={onTogglePublished} aria-label="Toggle published" />
            <span className="text-xs text-muted-foreground w-12">{f.published ? "Live" : "Draft"}</span>
          </div>
          <Button variant="ghost" size="sm" onClick={onEdit}>Edit</Button>
          <Button variant="ghost" size="sm" onClick={onDelete}><Trash2 className="h-4 w-4" /></Button>
        </div>
      </div>
    </div>
  );
}

function FaqLivePreview({ question, answer, published }: { question: string; answer: string; published: boolean }) {
  const [open, setOpen] = useState(true);
  const q = question.trim() || "Your question will appear here";
  const a = answer.trim() || "Your answer will appear here. Line breaks are preserved on /faq.";
  return (
    <div className="rounded-lg border p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">Live preview</h2>
        <span className={`text-xs rounded px-2 py-0.5 ${published ? "bg-brass/10 text-brass" : "bg-muted text-muted-foreground"}`}>
          {published ? "Will be live" : "Draft — hidden on /faq"}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">Matches the /faq page styling.</p>
      <div className="rounded-md border border-hairline bg-background p-6">
        <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-brass">Answers</p>
        <div className="mt-6 divide-y divide-hairline border-y border-hairline">
          <div className="group py-6">
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="flex w-full cursor-pointer list-none items-start justify-between gap-4 text-left"
              aria-expanded={open}
            >
              <h3 className="font-serif text-xl md:text-2xl">{q}</h3>
              <span className={`font-mono text-brass transition-transform ${open ? "rotate-45" : ""}`}>+</span>
            </button>
            {open && (
              <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{a}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
