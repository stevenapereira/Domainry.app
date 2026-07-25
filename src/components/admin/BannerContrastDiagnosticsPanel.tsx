import { useMemo, useState } from "react";
import type { BannerSlot } from "@/lib/homepage-banner.functions";

/**
 * Small accessibility / contrast diagnostics for advert slot colours.
 *
 * Explains for each slot with a custom brand colour:
 *   • the chosen ink colour on light vs dark themes,
 *   • the WCAG contrast ratio the ink achieves against each theme's app
 *     background (#fafafa / #0b0b0f), and
 *   • whether the slot's glow will render — glow is auto-suppressed by
 *     TopBanner.slotColors() when the brand colour has poor contrast
 *     against BOTH backgrounds (contrast < 1.6 vs white AND vs black).
 *
 * Slots without a custom hex brand colour are marked "Auto (theme-derived)"
 * — they use color-mix() expressions and cannot be resolved to a single
 * ratio without measuring the rendered pixels.
 */

const LIGHT_BG = { r: 250 / 255, g: 250 / 255, b: 250 / 255 }; // #fafafa
const DARK_BG = { r: 11 / 255, g: 11 / 255, b: 15 / 255 };     // #0b0b0f

function parseHex(input: string): { r: number; g: number; b: number } | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(input.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
  return {
    r: parseInt(h.slice(0, 2), 16) / 255,
    g: parseInt(h.slice(2, 4), 16) / 255,
    b: parseInt(h.slice(4, 6), 16) / 255,
  };
}

function relLuminance(rgb: { r: number; g: number; b: number }): number {
  const chan = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * chan(rgb.r) + 0.7152 * chan(rgb.g) + 0.0722 * chan(rgb.b);
}

function contrastRatio(l1: number, l2: number): number {
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

function mix(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }, pctA: number) {
  const t = pctA / 100;
  return { r: a.r * t + b.r * (1 - t), g: a.g * t + b.g * (1 - t), b: a.b * t + b.b * (1 - t) };
}

function toHex(rgb: { r: number; g: number; b: number }): string {
  const c = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");
  return `#${c(rgb.r)}${c(rgb.g)}${c(rgb.b)}`;
}

/**
 * Mirrors slotColors() in TopBanner.tsx for the "custom hex" branch so
 * ink hex and contrast can be computed without rendering.
 */
function inkFor(brand: { r: number; g: number; b: number }) {
  const lum = relLuminance(brand);
  const lightInkMix = lum > 0.55 ? 55 : 70; // brand mixed with #0b0b0f
  const darkInkMix = lum < 0.25 ? 45 : 65;  // brand mixed with #fafafa
  const inkLightRgb = mix(brand, { r: 11 / 255, g: 11 / 255, b: 15 / 255 }, lightInkMix);
  const inkDarkRgb = mix(brand, { r: 250 / 255, g: 250 / 255, b: 250 / 255 }, darkInkMix);
  return { inkLightRgb, inkDarkRgb };
}

type Diagnostic = {
  slot: BannerSlot;
  brandHex: string | null;
  inkLightHex: string | null;
  inkDarkHex: string | null;
  ratioLight: number | null;
  ratioDark: number | null;
  brandVsWhite: number | null;
  brandVsBlack: number | null;
  glowActive: boolean;
  glowSuppressed: boolean;
  verdict: "aa" | "aa-large" | "fail" | "auto";
  notes: string[];
};

function grade(minRatio: number): Diagnostic["verdict"] {
  if (minRatio >= 4.5) return "aa";
  if (minRatio >= 3) return "aa-large";
  return "fail";
}

function diagnose(slot: BannerSlot): Diagnostic {
  const wantsGlow = !!slot.glow;
  if (slot.color_source !== "custom" || !slot.brand_color) {
    return {
      slot,
      brandHex: null,
      inkLightHex: null,
      inkDarkHex: null,
      ratioLight: null,
      ratioDark: null,
      brandVsWhite: null,
      brandVsBlack: null,
      glowActive: wantsGlow,
      glowSuppressed: false,
      verdict: "auto",
      notes: [
        "Colours are derived from the domain at render time (color-mix), so a pixel-exact WCAG ratio can't be computed here.",
      ],
    };
  }
  const brand = parseHex(slot.brand_color);
  if (!brand) {
    return {
      slot,
      brandHex: slot.brand_color,
      inkLightHex: null,
      inkDarkHex: null,
      ratioLight: null,
      ratioDark: null,
      brandVsWhite: null,
      brandVsBlack: null,
      glowActive: wantsGlow,
      glowSuppressed: false,
      verdict: "auto",
      notes: [`Brand colour "${slot.brand_color}" isn't a plain hex — treated as theme-derived.`],
    };
  }
  const { inkLightRgb, inkDarkRgb } = inkFor(brand);
  const ratioLight = contrastRatio(relLuminance(inkLightRgb), relLuminance(LIGHT_BG));
  const ratioDark = contrastRatio(relLuminance(inkDarkRgb), relLuminance(DARK_BG));
  const brandLum = relLuminance(brand);
  const brandVsWhite = contrastRatio(brandLum, relLuminance(LIGHT_BG));
  const brandVsBlack = contrastRatio(brandLum, relLuminance(DARK_BG));
  const lowContrastBrand = brandVsWhite < 1.6 && brandVsBlack < 1.6;
  const glowSuppressed = wantsGlow && lowContrastBrand;

  const minRatio = Math.min(ratioLight, ratioDark);
  const verdict = grade(minRatio);

  const notes: string[] = [];
  notes.push(
    `Ink is mixed toward ${brandLum > 0.55 ? "black on light themes" : "the brand's own hue on light themes"} and ${brandLum < 0.25 ? "white on dark themes" : "the brand's own hue on dark themes"}, biased by brand luminance (${brandLum.toFixed(2)}).`,
  );
  if (glowSuppressed) {
    notes.push(
      `Glow requested but auto-suppressed: brand vs white ${brandVsWhite.toFixed(2)}:1 and vs black ${brandVsBlack.toFixed(2)}:1 are both under the 1.6:1 fringe threshold — a glow ring would blur the text edges.`,
    );
  } else if (wantsGlow) {
    notes.push(`Glow enabled — brand fringe reads on at least one theme (vs white ${brandVsWhite.toFixed(2)}:1, vs black ${brandVsBlack.toFixed(2)}:1).`);
  }
  if (verdict === "fail") {
    notes.push("Below WCAG AA even for large text — pick a brand colour closer to pure hue or higher chroma.");
  } else if (verdict === "aa-large") {
    notes.push("Passes AA for large text only (≥18pt / 14pt bold). Fine for the marquee, tight for body captions.");
  }

  return {
    slot,
    brandHex: toHex(brand),
    inkLightHex: toHex(inkLightRgb),
    inkDarkHex: toHex(inkDarkRgb),
    ratioLight,
    ratioDark,
    brandVsWhite,
    brandVsBlack,
    glowActive: wantsGlow && !glowSuppressed,
    glowSuppressed,
    verdict,
    notes,
  };
}

function VerdictBadge({ v }: { v: Diagnostic["verdict"] }) {
  const map: Record<Diagnostic["verdict"], { label: string; cls: string }> = {
    aa: { label: "WCAG AA", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40" },
    "aa-large": { label: "AA large only", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40" },
    fail: { label: "Below AA", cls: "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/40" },
    auto: { label: "Auto (theme)", cls: "bg-muted text-muted-foreground border-hairline" },
  };
  const { label, cls } = map[v];
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wide ${cls}`}>
      {label}
    </span>
  );
}

function Swatch({ hex, title }: { hex: string; title: string }) {
  return (
    <span
      title={`${title}: ${hex}`}
      className="inline-block size-4 rounded border border-hairline align-middle"
      style={{ background: hex }}
    />
  );
}

export function BannerContrastDiagnosticsPanel({ slots }: { slots: BannerSlot[] }) {
  const [showAll, setShowAll] = useState(false);
  const rows = useMemo(() => slots.map(diagnose), [slots]);
  const problems = rows.filter((r) => r.verdict === "fail" || r.glowSuppressed);
  const visible = showAll ? rows : problems.length > 0 ? problems : rows.slice(0, 6);

  const summary = useMemo(() => {
    let aa = 0, aaLarge = 0, fail = 0, auto = 0, glowSuppressed = 0;
    for (const r of rows) {
      if (r.verdict === "aa") aa++;
      else if (r.verdict === "aa-large") aaLarge++;
      else if (r.verdict === "fail") fail++;
      else auto++;
      if (r.glowSuppressed) glowSuppressed++;
    }
    return { aa, aaLarge, fail, auto, glowSuppressed };
  }, [rows]);

  if (rows.length === 0) return null;

  return (
    <section
      aria-labelledby="banner-contrast-diagnostics"
      className="rounded-lg border border-hairline bg-card p-4"
    >
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id="banner-contrast-diagnostics" className="font-serif text-lg">
            Contrast &amp; glow diagnostics
          </h2>
          <p className="text-xs text-muted-foreground">
            WCAG ink contrast against light (#fafafa) and dark (#0b0b0f) backgrounds, plus why glow was
            kept or suppressed for each slot.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">{summary.aa} AA</span>
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">{summary.aaLarge} AA-large</span>
          <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-red-700 dark:text-red-300">{summary.fail} fail</span>
          <span className="rounded bg-muted px-1.5 py-0.5">{summary.auto} auto</span>
          <span className="rounded border border-hairline px-1.5 py-0.5">{summary.glowSuppressed} glow suppressed</span>
        </div>
      </header>

      <ul className="divide-y divide-hairline">
        {visible.map((r) => (
          <li key={r.slot.id} className="py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm">{r.slot.domain || "(untitled)"}</span>
              <VerdictBadge v={r.verdict} />
              {r.glowSuppressed && (
                <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-amber-700 dark:text-amber-300">
                  Glow off
                </span>
              )}
              <span className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
                {r.brandHex && (
                  <span className="inline-flex items-center gap-1">
                    <Swatch hex={r.brandHex} title="Brand" /> brand
                  </span>
                )}
                {r.inkLightHex && (
                  <span className="inline-flex items-center gap-1">
                    <Swatch hex={r.inkLightHex} title="Ink (light theme)" /> ink · light
                  </span>
                )}
                {r.inkDarkHex && (
                  <span className="inline-flex items-center gap-1">
                    <Swatch hex={r.inkDarkHex} title="Ink (dark theme)" /> ink · dark
                  </span>
                )}
              </span>
            </div>
            {(r.ratioLight != null || r.ratioDark != null) && (
              <div className="mt-1 grid grid-cols-1 gap-x-6 gap-y-0.5 text-[11px] text-muted-foreground sm:grid-cols-2">
                {r.ratioLight != null && (
                  <span>
                    Light bg: <strong className="text-foreground">{r.ratioLight.toFixed(2)}:1</strong>
                    {r.ratioLight < 4.5 && r.ratioLight >= 3 && " (large text only)"}
                    {r.ratioLight < 3 && " (below AA)"}
                  </span>
                )}
                {r.ratioDark != null && (
                  <span>
                    Dark bg: <strong className="text-foreground">{r.ratioDark.toFixed(2)}:1</strong>
                    {r.ratioDark < 4.5 && r.ratioDark >= 3 && " (large text only)"}
                    {r.ratioDark < 3 && " (below AA)"}
                  </span>
                )}
              </div>
            )}
            {r.notes.length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-[11px] text-muted-foreground">
                {r.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>

      {rows.length > visible.length && (
        <button
          type="button"
          onClick={() => setShowAll((s) => !s)}
          className="mt-2 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          {showAll ? "Show only problems" : `Show all ${rows.length} slots`}
        </button>
      )}
    </section>
  );
}
