// Admin dialog to override a specific dropped domain's icon, font,
// colour, and monogram. Shows a live preview of the resulting drop card.
import { useMemo, useState } from "react";
import {
  ICON_LIBRARY,
  FONT_LIBRARY,
  identityForDomain,
  type StyleOverride,
} from "@/lib/domain-category";
import { DomainLogo } from "@/components/DomainLogo";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type DomainStyleEditorState = {
  id: string;
  domain: string;
  override: StyleOverride | null;
};

const AUTO = "__auto__";
const ICON_MONOGRAM = "__monogram__";
const ICON_KEYS = Object.keys(ICON_LIBRARY).sort();
const FONT_KEYS = Object.keys(FONT_LIBRARY);

export function DomainStyleEditor({
  state,
  busy,
  onClose,
  onSave,
}: {
  state: DomainStyleEditorState | null;
  busy: boolean;
  onClose: () => void;
  onSave: (id: string, override: StyleOverride | null) => Promise<void> | void;
}) {
  const [draft, setDraft] = useState<StyleOverride>({});

  // Reset draft each time the dialog opens for a new row.
  useMemo(() => {
    setDraft(state?.override ?? {});
  }, [state?.id]);

  if (!state) return null;

  const domain = state.domain;
  const preview = identityForDomain(domain, draft);
  const PreviewIcon = preview.Icon;
  const patch = (p: Partial<StyleOverride>) => setDraft((s) => ({ ...s, ...p }));

  const iconValue =
    draft.icon === undefined ? AUTO : draft.icon === null || draft.icon === "" ? ICON_MONOGRAM : draft.icon;
  const fontValue = draft.font ?? AUTO;
  const hueVal = draft.hue ?? preview.hue;
  const satVal = draft.saturation ?? 55;

  const hasAny =
    draft.icon !== undefined ||
    (draft.font ?? null) !== null ||
    draft.hue != null ||
    draft.saturation != null ||
    (draft.monogram ?? "").trim() !== "";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Custom style — <span className="font-mono">{domain}</span></DialogTitle>
        </DialogHeader>

        {/* Live preview */}
        <div
          className="rounded-lg border p-5"
          style={{
            background: `linear-gradient(135deg, ${preview.tint}, transparent 70%)`,
            borderColor: preview.border,
          }}
        >
          <div className="flex items-center gap-4">
            <DomainLogo domain={domain} size="lg" override={draft} />
            <p
              className={`truncate text-2xl ${preview.fontClass}`}
              style={{ color: preview.ink }}
            >
              {domain}
            </p>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Preview · category <span className="font-mono">{preview.categoryLabel}</span> ·{" "}
            font <span className="font-mono">{preview.fontLabel}</span> ·{" "}
            {PreviewIcon ? "icon" : "monogram"} · hue {preview.hue}
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {/* Icon */}
          <div className="space-y-2">
            <Label>Icon</Label>
            <Select value={iconValue} onValueChange={(v) => {
              if (v === AUTO) patch({ icon: undefined });
              else if (v === ICON_MONOGRAM) patch({ icon: null });
              else patch({ icon: v });
            }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value={AUTO}>Auto (from category)</SelectItem>
                <SelectItem value={ICON_MONOGRAM}>Monogram (no icon)</SelectItem>
                {ICON_KEYS.map((k) => (
                  <SelectItem key={k} value={k}>{k}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Font */}
          <div className="space-y-2">
            <Label>Font</Label>
            <Select value={fontValue} onValueChange={(v) => patch({ font: v === AUTO ? null : v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>Auto (from category)</SelectItem>
                {FONT_KEYS.map((k) => (
                  <SelectItem key={k} value={k}>{FONT_LIBRARY[k].label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Hue */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Hue</Label>
              <span className="font-mono text-xs text-muted-foreground">{Math.round(hueVal)}°</span>
            </div>
            <Slider
              min={0} max={360} step={1}
              value={[hueVal]}
              onValueChange={(v) => patch({ hue: v[0] })}
            />
            <div
              className="h-2 rounded"
              style={{ background: "linear-gradient(to right, hsl(0 70% 55%), hsl(60 70% 55%), hsl(120 70% 55%), hsl(180 70% 55%), hsl(240 70% 55%), hsl(300 70% 55%), hsl(360 70% 55%))" }}
            />
          </div>

          {/* Saturation */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Saturation</Label>
              <span className="font-mono text-xs text-muted-foreground">{Math.round(satVal)}%</span>
            </div>
            <Slider
              min={0} max={100} step={1}
              value={[satVal]}
              onValueChange={(v) => patch({ saturation: v[0] })}
            />
          </div>

          {/* Monogram */}
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="mono">Monogram (1–3 chars, shown when icon is off)</Label>
            <Input
              id="mono"
              maxLength={3}
              placeholder="Auto (e.g. MS)"
              value={draft.monogram ?? ""}
              onChange={(e) => patch({ monogram: e.target.value })}
            />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="outline"
            disabled={busy || !hasAny}
            onClick={() => onSave(state.id, null)}
          >
            Clear override
          </Button>
          <Button
            disabled={busy}
            onClick={() => onSave(state.id, hasAny ? draft : null)}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
