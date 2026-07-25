import { createFileRoute, redirect } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2, Save, RotateCcw } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { toast } from "sonner";
import { Crown } from "lucide-react";
import {
  getRibbonConfig,
  updateRibbonConfig,
  RIBBON_DEFAULTS,
  type RibbonConfig,
} from "@/lib/ribbon-config.functions";

const ribbonQuery = queryOptions({
  queryKey: ["ribbon-config"],
  queryFn: () => getRibbonConfig(),
});

export const Route = createFileRoute("/_authenticated/admin/ribbon-config")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Ribbon config — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(ribbonQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: RibbonConfigPage,
});

function RibbonConfigPage() {
  const { data } = useSuspenseQuery(ribbonQuery);
  const qc = useQueryClient();
  const update = useServerFn(updateRibbonConfig);
  const [cfg, setCfg] = useState<RibbonConfig>(data);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof RibbonConfig>(k: K, v: RibbonConfig[K]) =>
    setCfg((c) => ({ ...c, [k]: v }));

  const previewStyle: React.CSSProperties = {
    ["--ribbon-offset-x" as string]: `${cfg.offset_x_px}px`,
    ["--ribbon-padding-x" as string]: `${cfg.padding_x_rem}rem`,
    ["--ribbon-padding-y" as string]: `${cfg.padding_y_rem}rem`,
    ["--ribbon-font-size" as string]: `${cfg.font_size_px}px`,
    ["--ribbon-tracking" as string]: `${cfg.tracking_em}em`,
    ["--ribbon-radius" as string]: `${cfg.radius_rem}rem`,
    ["--ribbon-opacity" as string]: `${cfg.opacity}`,
    ["--ribbon-gap" as string]: `${cfg.gap_rem}rem`,
    ["--ribbon-premium-bg" as string]: cfg.premium_bg,
    ["--ribbon-premium-fg" as string]: cfg.premium_fg,
    ["--ribbon-premium-border" as string]: cfg.premium_border,
    ["--ribbon-featured-bg" as string]: cfg.featured_bg,
    ["--ribbon-featured-fg" as string]: cfg.featured_fg,
    ["--ribbon-featured-border" as string]: cfg.featured_border,
  };

  const onSave = async () => {
    setSaving(true);
    try {
      await update({ data: cfg });
      await qc.invalidateQueries({ queryKey: ["ribbon-config"] });
      toast.success("Ribbon config saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const onReset = () => setCfg(RIBBON_DEFAULTS);

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-4xl py-10 space-y-8">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight mb-2">Ribbon config</h1>
          <p className="text-muted-foreground">
            Size, spacing, opacity, and colors for the Premium / Featured rectangular tabs on every
            domain card. Changes apply site-wide after save (fresh page load).
          </p>
        </div>

        {/* Live preview */}
        <div className="rounded-lg border p-6" style={previewStyle}>
          <p className="text-sm font-medium mb-4 text-muted-foreground">Live preview</p>
          <div className="flex gap-8">
            {(["premium", "featured", "both"] as const).map((mode) => (
              <div
                key={mode}
                className="relative w-56 h-32 rounded-lg border bg-card shadow-sm"
              >
                <div className="ribbon-tab-row">
                  {(mode === "premium" || mode === "both") && (
                    <span className="ribbon-tab ribbon-tab--premium">
                      <Crown aria-hidden className="mr-1 inline h-2.5 w-2.5" /> Premium
                    </span>
                  )}
                  {(mode === "featured" || mode === "both") && (
                    <span className="ribbon-tab ribbon-tab--featured">
                      <Crown aria-hidden className="mr-1 inline h-2.5 w-2.5" /> Featured
                    </span>
                  )}
                </div>
                <div className="absolute bottom-3 left-3 text-xs text-muted-foreground uppercase tracking-wider">
                  {mode}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Layout & typography */}
        <section className="space-y-6 rounded-lg border p-6">
          <h2 className="text-xl font-semibold">Size &amp; spacing</h2>
          <div className="grid gap-6 sm:grid-cols-2">
            <SliderField
              label="Horizontal offset (px)"
              hint="Nudge from the center of the card. Negative shifts left."
              value={cfg.offset_x_px} min={-200} max={200} step={1}
              onChange={(v) => set("offset_x_px", v)}
            />
            <SliderField
              label="Padding X (rem)"
              value={cfg.padding_x_rem} min={0} max={2} step={0.05}
              onChange={(v) => set("padding_x_rem", v)}
            />
            <SliderField
              label="Padding Y (rem)"
              value={cfg.padding_y_rem} min={0} max={1} step={0.025}
              onChange={(v) => set("padding_y_rem", v)}
            />
            <SliderField
              label="Font size (px)"
              value={cfg.font_size_px} min={6} max={20} step={1}
              onChange={(v) => set("font_size_px", v)}
            />
            <SliderField
              label="Letter tracking (em)"
              value={cfg.tracking_em} min={0} max={0.5} step={0.01}
              onChange={(v) => set("tracking_em", v)}
            />
            <SliderField
              label="Corner radius (rem)"
              value={cfg.radius_rem} min={0} max={1.5} step={0.025}
              onChange={(v) => set("radius_rem", v)}
            />
            <SliderField
              label="Opacity"
              value={cfg.opacity} min={0} max={1} step={0.05}
              onChange={(v) => set("opacity", v)}
            />
            <SliderField
              label="Gap between tabs (rem)"
              value={cfg.gap_rem} min={0} max={1} step={0.025}
              onChange={(v) => set("gap_rem", v)}
            />
          </div>
        </section>

        {/* Colors */}
        <section className="space-y-6 rounded-lg border p-6">
          <h2 className="text-xl font-semibold">Colors</h2>
          <div className="grid gap-6 sm:grid-cols-2">
            <ColorField label="Premium background" value={cfg.premium_bg} onChange={(v) => set("premium_bg", v)} />
            <ColorField label="Premium text" value={cfg.premium_fg} onChange={(v) => set("premium_fg", v)} />
            <ColorField label="Premium border" value={cfg.premium_border} onChange={(v) => set("premium_border", v)} />
            <ColorField label="Featured background" value={cfg.featured_bg} onChange={(v) => set("featured_bg", v)} />
            <ColorField label="Featured text" value={cfg.featured_fg} onChange={(v) => set("featured_fg", v)} />
            <ColorField label="Featured border" value={cfg.featured_border} onChange={(v) => set("featured_border", v)} />
          </div>
          <p className="text-xs text-muted-foreground">
            Accepts any valid CSS color (hex, rgb, hsl, oklch, rgba with alpha).
          </p>
        </section>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onReset} type="button">
            <RotateCcw className="h-4 w-4 mr-2" /> Reset to defaults
          </Button>
          <Button onClick={onSave} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
            Save ribbon config
          </Button>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function SliderField({
  label, hint, value, min, max, step, onChange,
}: {
  label: string; hint?: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label>{label}</Label>
        <span className="text-xs font-mono text-muted-foreground">{value}</span>
      </div>
      <Slider
        value={[value]} min={min} max={max} step={step}
        onValueChange={(v) => onChange(Number(v[0]))}
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ColorField({
  label, value, onChange,
}: { label: string; value: string; onChange: (v: string) => void }) {
  const isHex = /^#[0-9a-fA-F]{6}$/.test(value);
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          className="h-9 w-12 cursor-pointer rounded border bg-transparent"
          value={isHex ? value : "#000000"}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${label} color picker`}
        />
        <Input value={value} onChange={(e) => onChange(e.target.value)} className="font-mono text-xs" />
      </div>
    </div>
  );
}
