import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Trash2, Plus, ArrowUp, ArrowDown, Eye, EyeOff, GripVertical } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  adminGetTickerSettings,
  adminSetTickerSettings,
  adminGetTickerClickCounts,
  type TickerSettings,
  type TickerMessage,
} from "@/lib/homepage-ticker.functions";

export const Route = createFileRoute("/_authenticated/admin/ticker")({
  component: TickerAdminPage,
});

/** Convert ISO string → value for <input type="datetime-local"> in the viewer's local tz. */
function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Convert datetime-local input value → ISO string (local tz interpreted). Empty → null. */
function localInputToIso(v: string): string | null {
  if (!v) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

function getScheduleStatus(startAt: string | null, endAt: string | null): {
  label: string;
  tone: "always" | "live" | "scheduled" | "expired";
  title: string;
} {
  if (!startAt && !endAt) return { label: "Always on", tone: "always", title: "No schedule — shown whenever the ticker is enabled." };
  const now = Date.now();
  const s = startAt ? Date.parse(startAt) : null;
  const e = endAt ? Date.parse(endAt) : null;
  if (s !== null && s > now) {
    return { label: "Scheduled", tone: "scheduled", title: `Starts ${new Date(s).toLocaleString()}` };
  }
  if (e !== null && e <= now) {
    return { label: "Expired", tone: "expired", title: `Ended ${new Date(e).toLocaleString()}` };
  }
  return {
    label: "Live",
    tone: "live",
    title: e ? `Ends ${new Date(e).toLocaleString()}` : "Currently visible",
  };
}

function TickerAdminPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["admin-ticker-settings"],
    queryFn: () => adminGetTickerSettings(),
  });
  const { data: clicks } = useQuery({
    queryKey: ["admin-ticker-clicks"],
    queryFn: () => adminGetTickerClickCounts(),
    staleTime: 30_000,
  });
  const clicksByMsg = new Map<string, { total: number; last7: number; last: string | null }>();
  for (const c of clicks ?? []) {
    if (!c.message_id) continue;
    clicksByMsg.set(c.message_id, { total: c.total_clicks, last7: c.clicks_7d, last: c.last_click_at });
  }

  const [draft, setDraft] = useState<TickerSettings | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  useEffect(() => {
    if (data && !draft) setDraft(data);
  }, [data, draft]);

  const save = useMutation({
    mutationFn: (v: TickerSettings) => adminSetTickerSettings({ data: v }),
    onSuccess: () => {
      toast.success("Ticker settings saved");
      qc.invalidateQueries({ queryKey: ["admin-ticker-settings"] });
      qc.invalidateQueries({ queryKey: ["ticker-settings"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Save failed"),
  });

  if (isLoading || !draft) {
    return <div className="p-6 text-sm text-muted-foreground">Loading ticker settings…</div>;
  }

  function patch(p: Partial<TickerSettings>) {
    setDraft((d) => (d ? { ...d, ...p } : d));
  }
  function updateMessage(i: number, m: Partial<TickerMessage>) {
    setDraft((d) => {
      if (!d) return d;
      const messages = d.messages.slice();
      messages[i] = { ...messages[i], ...m };
      return { ...d, messages };
    });
  }
  function addMessage() {
    setDraft((d) =>
      d
        ? {
            ...d,
            messages: [
              ...d.messages,
              { id: crypto.randomUUID(), text: "New message", href: null, emphasis: null },
            ],
          }
        : d,
    );
  }
  function removeMessage(i: number) {
    setDraft((d) => (d ? { ...d, messages: d.messages.filter((_, j) => j !== i) } : d));
  }
  function moveMessage(i: number, dir: -1 | 1) {
    setDraft((d) => {
      if (!d) return d;
      const j = i + dir;
      if (j < 0 || j >= d.messages.length) return d;
      const messages = d.messages.slice();
      [messages[i], messages[j]] = [messages[j], messages[i]];
      return { ...d, messages };
    });
  }
  function reorderMessage(from: number, to: number) {
    setDraft((d) => {
      if (!d) return d;
      if (from === to || from < 0 || to < 0 || from >= d.messages.length || to >= d.messages.length) return d;
      const messages = d.messages.slice();
      const [moved] = messages.splice(from, 1);
      messages.splice(to, 0, moved);
      return { ...d, messages };
    });
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 p-4 md:p-8">
      <header>
        <h1 className="font-serif text-3xl">Homepage ticker bar</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The scrolling strip that renders on the homepage directly under the top promo banner.
        </p>
      </header>

      {/* Master switch */}
      <section className="rounded-lg border border-hairline bg-surface/40 p-4">
        <div className="flex items-center justify-between">
          <div>
            <Label className="text-base">Show the ticker</Label>
            <p className="text-xs text-muted-foreground">
              Master toggle. When off, the strip is hidden on every page it would normally appear.
            </p>
          </div>
          <Switch
            checked={draft.enabled}
            onCheckedChange={(v) => patch({ enabled: v })}
          />
        </div>
      </section>

      {/* Content source */}
      <section className="space-y-4 rounded-lg border border-hairline bg-surface/40 p-4">
        <h2 className="font-semibold">Content</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label>Source</Label>
            <Select
              value={draft.source}
              onValueChange={(v) =>
                patch({ source: v as TickerSettings["source"] })
              }
            >
              <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="listings">Live listings (auto)</SelectItem>
                <SelectItem value="custom">Custom messages only</SelectItem>
                <SelectItem value="mixed">Mixed — interleaved</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Max items on screen</Label>
            <Input
              type="number"
              min={4}
              max={40}
              value={draft.max_items}
              onChange={(e) =>
                patch({ max_items: Math.max(4, Math.min(40, Number(e.target.value) || 16)) })
              }
              className="mt-1"
            />
          </div>
        </div>

        <div className="flex items-center justify-between rounded border border-hairline p-3">
          <div>
            <Label>Show prices next to listings</Label>
            <p className="text-xs text-muted-foreground">
              Only affects the “listings” items.
            </p>
          </div>
          <Switch
            checked={draft.show_prices}
            onCheckedChange={(v) => patch({ show_prices: v })}
          />
        </div>
      </section>

      {/* Custom messages */}
      <section className="space-y-3 rounded-lg border border-hairline bg-surface/40 p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold">Custom messages</h2>
            <p className="text-xs text-muted-foreground">
              Shown when Source is Custom or Mixed. Drag the grip handle to reorder. Optional link and accent per row.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={addMessage}>
            <Plus className="mr-1 h-4 w-4" /> Add
          </Button>
        </div>
        {draft.messages.length === 0 ? (
          <div className="rounded border border-dashed border-hairline p-6 text-center text-sm text-muted-foreground">
            No custom messages yet. Add one above.
          </div>
        ) : (
          <div className="space-y-2">
            {draft.messages.map((m, i) => {
              const status = getScheduleStatus(m.start_at ?? null, m.end_at ?? null);
              const isEnabled = m.enabled !== false;
              return (
              <div
                key={m.id}
                onDragOver={(e) => {
                  if (dragIndex === null) return;
                  e.preventDefault();
                  if (dragOverIndex !== i) setDragOverIndex(i);
                }}
                onDragLeave={() => {
                  if (dragOverIndex === i) setDragOverIndex(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null && dragIndex !== i) reorderMessage(dragIndex, i);
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
                className={
                  "grid gap-2 rounded border bg-background/40 p-2 transition-colors " +
                  (dragOverIndex === i && dragIndex !== null && dragIndex !== i
                    ? "border-primary ring-1 ring-primary/40 "
                    : "border-hairline ") +
                  (dragIndex === i ? "opacity-40 " : "") +
                  (isEnabled ? "" : "opacity-60")
                }
              >
                <div className="flex items-center gap-2 border-b border-hairline/60 pb-2">
                  <button
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      setDragIndex(i);
                      e.dataTransfer.effectAllowed = "move";
                      try { e.dataTransfer.setData("text/plain", String(i)); } catch { /* noop */ }
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    aria-label="Drag to reorder"
                    title="Drag to reorder"
                    className="-ml-1 cursor-grab rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
                  >
                    <GripVertical className="h-4 w-4" />
                  </button>
                  <Switch
                    checked={isEnabled}
                    onCheckedChange={(v) => updateMessage(i, { enabled: v })}
                    aria-label={isEnabled ? "Disable message" : "Enable message"}
                  />
                  <span className="text-xs font-medium">
                    {isEnabled ? "Enabled" : "Disabled — hidden from ticker"}
                  </span>
                  {(() => {
                    const c = clicksByMsg.get(m.id);
                    const total = c?.total ?? 0;
                    const last7 = c?.last7 ?? 0;
                    return (
                      <span
                        className="ml-auto inline-flex items-center gap-2 rounded bg-muted px-2 py-0.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground"
                        title={
                          c?.last
                            ? `Last click: ${new Date(c.last).toLocaleString()}`
                            : "No clicks recorded yet"
                        }
                      >
                        <span>Clicks: <span className="text-foreground">{total}</span></span>
                        <span className="opacity-60">7d: {last7}</span>
                      </span>
                    );
                  })()}
                </div>
                <div className="grid gap-2 sm:grid-cols-[1fr_180px_180px_auto]">
                  <Input
                    placeholder="Message text"
                    value={m.text}
                    maxLength={240}
                    onChange={(e) => updateMessage(i, { text: e.target.value })}
                  />
                  <Input
                    placeholder="Accent (e.g. NEW, $99)"
                    value={m.emphasis ?? ""}
                    maxLength={60}
                    onChange={(e) => updateMessage(i, { emphasis: e.target.value || null })}
                  />
                  <Input
                    placeholder="Optional link URL"
                    value={m.href ?? ""}
                    maxLength={2048}
                    onChange={(e) => updateMessage(i, { href: e.target.value || null })}
                  />
                  <div className="flex items-center gap-1">
                    <Button size="icon" variant="ghost" onClick={() => moveMessage(i, -1)} aria-label="Move up">
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button size="icon" variant="ghost" onClick={() => moveMessage(i, 1)} aria-label="Move down">
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => removeMessage(i)}
                      aria-label="Delete"
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                  <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                    Start (optional)
                    <Input
                      type="datetime-local"
                      value={isoToLocalInput(m.start_at ?? null)}
                      onChange={(e) =>
                        updateMessage(i, { start_at: localInputToIso(e.target.value) })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                    End (optional)
                    <Input
                      type="datetime-local"
                      value={isoToLocalInput(m.end_at ?? null)}
                      onChange={(e) =>
                        updateMessage(i, { end_at: localInputToIso(e.target.value) })
                      }
                    />
                  </label>
                  <div className="flex items-center gap-2 pb-1">
                    <span
                      className={
                        "inline-flex items-center rounded px-2 py-0.5 text-[10px] uppercase tracking-wide " +
                        (status.tone === "live"
                          ? "bg-green-500/15 text-green-400"
                          : status.tone === "scheduled"
                          ? "bg-amber-500/15 text-amber-400"
                          : status.tone === "expired"
                          ? "bg-muted text-muted-foreground"
                          : "bg-muted text-muted-foreground")
                      }
                      title={status.title}
                    >
                      {status.label}
                    </span>
                    {(m.start_at || m.end_at) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => updateMessage(i, { start_at: null, end_at: null })}
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Bulk edit as JSON</summary>
          <Textarea
            className="mt-2 h-32 font-mono text-xs"
            value={JSON.stringify(draft.messages, null, 2)}
            onChange={(e) => {
              try {
                const parsed = JSON.parse(e.target.value);
                if (Array.isArray(parsed)) patch({ messages: parsed });
              } catch {
                /* keep typing */
              }
            }}
          />
        </details>
      </section>

      {/* Look & motion */}
      <section className="space-y-4 rounded-lg border border-hairline bg-surface/40 p-4">
        <h2 className="font-semibold">Look &amp; motion</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="ticker-speed">Scroll speed</Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {draft.speed_seconds}s per loop
              </span>
            </div>
            <input
              id="ticker-speed"
              type="range"
              min={15}
              max={240}
              step={1}
              value={draft.speed_seconds}
              onChange={(e) => patch({ speed_seconds: Number(e.target.value) })}
              className="mt-2 w-full accent-primary"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Lower = faster. Under 30s can feel frantic on wide screens.
            </p>
          </div>
          <div>
            <Label>Direction</Label>
            <Select
              value={draft.direction}
              onValueChange={(v) => patch({ direction: v as "left" | "right" })}
            >
              <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="left">Scroll left ←</SelectItem>
                <SelectItem value="right">Scroll right →</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Background style</Label>
            <Select
              value={draft.background}
              onValueChange={(v) => patch({ background: v as TickerSettings["background"] })}
            >
              <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="default">Default surface</SelectItem>
                <SelectItem value="brass">Brass tint</SelectItem>
                <SelectItem value="dark">Dark inverted</SelectItem>
                <SelectItem value="hidden">Hidden</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between rounded border border-hairline p-3">
            <div>
              <Label>Pause on hover</Label>
              <p className="text-xs text-muted-foreground">
                Freezes the animation while a user hovers over the strip.
              </p>
            </div>
            <Switch
              checked={draft.pause_on_hover}
              onCheckedChange={(v) => patch({ pause_on_hover: v })}
            />
          </div>
        </div>
      </section>

      {/* Preview */}
      <section className="space-y-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {draft.enabled && draft.background !== "hidden" ? (
            <><Eye className="h-4 w-4" /> Live preview</>
          ) : (
            <><EyeOff className="h-4 w-4" /> Ticker is currently hidden on the site</>
          )}
        </div>
        <TickerPreview settings={draft} />
      </section>

      <div className="sticky bottom-4 flex justify-end">
        <Button
          size="lg"
          onClick={() => save.mutate(draft)}
          disabled={save.isPending}
        >
          {save.isPending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}

function TickerPreview({ settings }: { settings: TickerSettings }) {
  if (!settings.enabled || settings.background === "hidden") {
    return (
      <div className="rounded border border-dashed border-hairline p-6 text-center text-sm text-muted-foreground">
        Hidden.
      </div>
    );
  }
  const samples =
    settings.source === "listings"
      ? [
          { text: "example.com", emphasis: "$1,200" },
          { text: "vault.io", emphasis: "$8,500" },
          { text: "north.co", emphasis: "$450" },
        ]
      : settings.messages.length > 0
      ? settings.messages
      : [{ text: "Add your first custom message", emphasis: "NEW" }];
  const doubled = [...samples, ...samples];
  const bgClass =
    settings.background === "brass"
      ? "border-b border-hairline bg-brass/10"
      : settings.background === "dark"
      ? "border-b border-hairline bg-foreground text-background"
      : "border-b border-hairline bg-surface/30";
  const dirName = settings.direction === "right" ? "ticker-rtl-preview" : "ticker-preview";

  return (
    <div className={`group ${bgClass} py-3 overflow-hidden rounded`}>
      <div
        className="flex gap-10 whitespace-nowrap group-hover:[animation-play-state:paused]"
        style={{ animation: `${dirName} ${settings.speed_seconds}s linear infinite` }}
      >
        {doubled.map((m, i) => (
          <span
            key={`${m.text}-${i}`}
            className="flex items-center gap-3 font-mono text-xs uppercase tracking-widest text-muted-foreground"
          >
            <span className="h-1 w-1 rounded-full bg-brass" />
            <span className="text-foreground normal-case tracking-normal">{m.text}</span>
            {m.emphasis && <span className="text-brass">{m.emphasis}</span>}
          </span>
        ))}
      </div>
      <style>{`
        @keyframes ticker-preview { from { transform: translateX(0) } to { transform: translateX(-50%) } }
        @keyframes ticker-rtl-preview { from { transform: translateX(-50%) } to { transform: translateX(0) } }
      `}</style>
    </div>
  );
}
