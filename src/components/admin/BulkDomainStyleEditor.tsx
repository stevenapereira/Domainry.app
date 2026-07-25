// Admin bulk editor: apply icon / font / hue / saturation / monogram overrides
// to many dropped domains at once. Each field has an "apply" toggle so admins
// can update just one attribute (e.g. only recolor) without touching the rest.
import { useMemo, useState } from "react";
import { ICON_LIBRARY, FONT_LIBRARY, identityForDomain } from "@/lib/domain-category";
import type { StyleOverridePayload } from "@/lib/dropped-domains.functions";
import { DomainLogo } from "@/components/DomainLogo";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

const ICON_MONOGRAM = "__monogram__";
const ICON_KEYS = Object.keys(ICON_LIBRARY).sort();
const FONT_KEYS = Object.keys(FONT_LIBRARY);

export type BulkStyleMode = "merge" | "replace" | "clear";

export type BulkStyleSubmit = {
  mode: BulkStyleMode;
  patch: StyleOverridePayload;
};

export function BulkDomainStyleEditor({
  open,
  count,
  sampleDomains,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  count: number;
  sampleDomains: string[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: BulkStyleSubmit) => Promise<void> | void;
}) {
  const [mode, setMode] = useState<BulkStyleMode>("merge");
  const [apply, setApply] = useState({
    icon: false,
    font: false,
    hue: false,
    saturation: false,
    monogram: false,
  });
  const [iconValue, setIconValue] = useState<string>(ICON_KEYS[0] ?? ICON_MONOGRAM);
  const [fontValue, setFontValue] = useState<string>(FONT_KEYS[0] ?? "");
  const [hue, setHue] = useState<number>(210);
  const [saturation, setSaturation] = useState<number>(55);
  const [monogram, setMonogram] = useState<string>("");

  const [confirmOpen, setConfirmOpen] = useState(false);

  const patch: StyleOverridePayload = useMemo(() => {
    const p: StyleOverridePayload = {};
    if (apply.icon) p.icon = iconValue === ICON_MONOGRAM ? null : iconValue;
    if (apply.font) p.font = fontValue || null;
    if (apply.hue) p.hue = hue;
    if (apply.saturation) p.saturation = saturation;
    if (apply.monogram && monogram.trim()) p.monogram = monogram.trim();
    return p;
  }, [apply, iconValue, fontValue, hue, saturation, monogram]);

  const previewDomain = sampleDomains[0] ?? "example.com";
  const preview = identityForDomain(previewDomain, patch);
  const anyApplied = Object.keys(patch).length > 0;

  const canSave = mode === "clear" ? true : anyApplied;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            Bulk style — <span className="font-mono">{count}</span> domain{count === 1 ? "" : "s"}
          </DialogTitle>
        </DialogHeader>

        <Tabs value={mode} onValueChange={(v) => setMode(v as BulkStyleMode)}>
          <TabsList>
            <TabsTrigger value="merge">Merge</TabsTrigger>
            <TabsTrigger value="replace">Replace</TabsTrigger>
            <TabsTrigger value="clear">Clear all</TabsTrigger>
          </TabsList>
        </Tabs>
        <p className="text-xs text-muted-foreground">
          {mode === "merge" && "Only the checked fields are applied; other existing per-domain overrides stay intact."}
          {mode === "replace" && "Each selected domain's override is fully replaced by the checked fields (unchecked = auto)."}
          {mode === "clear" && "Removes every custom style override on the selected domains. They return to the category defaults."}
        </p>

        {mode !== "clear" && (
          <>
            {/* Live preview using the first selected domain */}
            <div
              className="rounded-lg border p-4"
              style={{
                background: `linear-gradient(135deg, ${preview.tint}, transparent 70%)`,
                borderColor: preview.border,
              }}
            >
              <div className="flex items-center gap-4">
                <DomainLogo domain={previewDomain} size="lg" override={patch} />
                <div className="min-w-0">
                  <p className={`truncate text-2xl ${preview.fontClass}`} style={{ color: preview.ink }}>
                    {previewDomain}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Preview using first selected domain · applies to {count} row{count === 1 ? "" : "s"}
                  </p>
                </div>
              </div>
              {sampleDomains.length > 1 && (
                <p className="mt-2 truncate text-[11px] text-muted-foreground">
                  Also: {sampleDomains.slice(1, 5).join(", ")}
                  {sampleDomains.length > 5 && ` +${sampleDomains.length - 5} more`}
                </p>
              )}
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {/* Icon */}
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="apply-icon"
                    checked={apply.icon}
                    onCheckedChange={(c) => setApply((s) => ({ ...s, icon: !!c }))}
                  />
                  <Label htmlFor="apply-icon">Icon</Label>
                </div>
                <Select value={iconValue} onValueChange={setIconValue} disabled={!apply.icon}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value={ICON_MONOGRAM}>Monogram (no icon)</SelectItem>
                    {ICON_KEYS.map((k) => (
                      <SelectItem key={k} value={k}>{k}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Font */}
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="apply-font"
                    checked={apply.font}
                    onCheckedChange={(c) => setApply((s) => ({ ...s, font: !!c }))}
                  />
                  <Label htmlFor="apply-font">Font</Label>
                </div>
                <Select value={fontValue} onValueChange={setFontValue} disabled={!apply.font}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {FONT_KEYS.map((k) => (
                      <SelectItem key={k} value={k}>{FONT_LIBRARY[k].label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Hue */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="apply-hue"
                      checked={apply.hue}
                      onCheckedChange={(c) => setApply((s) => ({ ...s, hue: !!c }))}
                    />
                    <Label htmlFor="apply-hue">Hue (tint)</Label>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">{Math.round(hue)}°</span>
                </div>
                <Slider
                  min={0}
                  max={360}
                  step={1}
                  value={[hue]}
                  onValueChange={(v) => setHue(v[0])}
                  disabled={!apply.hue}
                />
                <div
                  className="h-2 rounded"
                  style={{
                    background:
                      "linear-gradient(to right, hsl(0 70% 55%), hsl(60 70% 55%), hsl(120 70% 55%), hsl(180 70% 55%), hsl(240 70% 55%), hsl(300 70% 55%), hsl(360 70% 55%))",
                  }}
                />
              </div>

              {/* Saturation */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="apply-sat"
                      checked={apply.saturation}
                      onCheckedChange={(c) => setApply((s) => ({ ...s, saturation: !!c }))}
                    />
                    <Label htmlFor="apply-sat">Saturation</Label>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">{Math.round(saturation)}%</span>
                </div>
                <Slider
                  min={0}
                  max={100}
                  step={1}
                  value={[saturation]}
                  onValueChange={(v) => setSaturation(v[0])}
                  disabled={!apply.saturation}
                />
              </div>

              {/* Monogram */}
              <div className="space-y-2 md:col-span-2">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="apply-mono"
                    checked={apply.monogram}
                    onCheckedChange={(c) => setApply((s) => ({ ...s, monogram: !!c }))}
                  />
                  <Label htmlFor="apply-mono">Monogram (1–3 chars)</Label>
                </div>
                <Input
                  maxLength={3}
                  placeholder="e.g. MS"
                  value={monogram}
                  onChange={(e) => setMonogram(e.target.value)}
                  disabled={!apply.monogram}
                />
                <p className="text-[11px] text-muted-foreground">
                  Applying the same monogram to many unrelated domains is rarely what you want — usually leave this off.
                </p>
              </div>
            </div>
          </>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            variant={mode === "clear" ? "destructive" : "default"}
            disabled={busy || !canSave}
            onClick={() => setConfirmOpen(true)}
          >
            {mode === "clear"
              ? `Clear ${count} override${count === 1 ? "" : "s"}`
              : `Review & apply to ${count} domain${count === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>

        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {mode === "clear"
                  ? `Clear overrides on ${count} domain${count === 1 ? "" : "s"}?`
                  : `Apply ${mode === "replace" ? "replacement" : "merged"} style to ${count} domain${count === 1 ? "" : "s"}?`}
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-3 text-sm">
                  <p>
                    {mode === "merge" && "The checked fields below will overwrite those attributes on each selected domain. Other existing overrides stay intact."}
                    {mode === "replace" && "Each selected domain's existing override will be fully replaced by the fields below. Unchecked attributes revert to auto (category default)."}
                    {mode === "clear" && "Every custom style override on the selected domains will be removed. They will render using their category defaults."}
                  </p>

                  {mode !== "clear" && (
                    <div className="rounded-md border border-hairline bg-surface/40 p-3">
                      <p className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                        Fields that will change
                      </p>
                      {Object.keys(patch).length === 0 ? (
                        <p className="text-xs text-muted-foreground">No fields selected.</p>
                      ) : (
                        <ul className="space-y-1 text-xs">
                          {"icon" in patch && (
                            <li>
                              <span className="text-muted-foreground">Icon → </span>
                              <span className="font-mono">{patch.icon ?? "monogram (no icon)"}</span>
                            </li>
                          )}
                          {"font" in patch && (
                            <li>
                              <span className="text-muted-foreground">Font → </span>
                              <span>{patch.font ? (FONT_LIBRARY[patch.font]?.label ?? patch.font) : "auto"}</span>
                            </li>
                          )}
                          {"hue" in patch && (
                            <li>
                              <span className="text-muted-foreground">Hue → </span>
                              <span className="font-mono">{Math.round(patch.hue as number)}°</span>
                            </li>
                          )}
                          {"saturation" in patch && (
                            <li>
                              <span className="text-muted-foreground">Saturation → </span>
                              <span className="font-mono">{Math.round(patch.saturation as number)}%</span>
                            </li>
                          )}
                          {"monogram" in patch && (
                            <li>
                              <span className="text-muted-foreground">Monogram → </span>
                              <span className="font-mono">{patch.monogram}</span>
                            </li>
                          )}
                        </ul>
                      )}
                    </div>
                  )}

                  <div>
                    <p className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                      Affected domains ({count})
                    </p>
                    <p className="truncate text-xs">
                      {sampleDomains.slice(0, 5).join(", ")}
                      {count > 5 && ` +${count - 5} more`}
                    </p>
                  </div>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>Back</AlertDialogCancel>
              <AlertDialogAction
                disabled={busy}
                onClick={async (e) => {
                  e.preventDefault();
                  await onSubmit({ mode, patch });
                  setConfirmOpen(false);
                }}
                className={mode === "clear" ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : ""}
              >
                {mode === "clear"
                  ? `Yes, clear ${count} override${count === 1 ? "" : "s"}`
                  : `Yes, apply to ${count} domain${count === 1 ? "" : "s"}`}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
