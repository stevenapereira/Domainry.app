// Deterministic per-domain visual identity: font, hue, monogram.
// Same domain always resolves to the same look, in both light and dark modes.

export type DropStyle = {
  fontClass: string;
  fontLabel: string;
  hue: number;
  tint: string;         // subtle background tint
  tintStrong: string;   // used for logo bg / accents
  border: string;
  ink: string;          // domain text colour
  monogram: string;
};

// A curated set of stacks that don't require extra network fonts.
// Each has a distinct feel so cards visibly differ.
const FONT_STACKS: { className: string; label: string; family: string }[] = [
  { className: "font-serif italic",   label: "Editorial italic", family: "serif" },
  { className: "font-mono tracking-tight", label: "Monospace",   family: "mono" },
  { className: "font-serif font-bold", label: "Serif bold",     family: "serif" },
  { className: "font-sans font-black tracking-tighter", label: "Grotesque black", family: "sans" },
  { className: "font-sans font-light tracking-wide uppercase", label: "Uppercase light", family: "sans" },
  { className: "font-serif tracking-tight", label: "Classic serif", family: "serif" },
  { className: "font-mono uppercase tracking-widest text-[0.9em]", label: "Mono caps", family: "mono" },
  { className: "font-sans italic font-semibold", label: "Sans italic", family: "sans" },
];

// Hue anchors — pick colours that read as jewel tones in dark mode
// and as pastels in light mode when composed via color-mix with the surface.
const HUES = [22, 42, 82, 152, 188, 212, 262, 292, 332, 8];

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function styleForDomain(domain: string): DropStyle {
  const h = hash(domain);
  const font = FONT_STACKS[h % FONT_STACKS.length];
  const hue = HUES[Math.floor(h / 7) % HUES.length];
  const sld = domain.split(".")[0] || domain;
  const monogram = (sld[0] || "?").toUpperCase();
  // Compose colours through color-mix so both themes read well.
  const base = `hsl(${hue} 70% 55%)`;
  return {
    fontClass: font.className,
    fontLabel: font.label,
    hue,
    tint: `color-mix(in oklab, ${base} 10%, transparent)`,
    tintStrong: `color-mix(in oklab, ${base} 22%, transparent)`,
    border: `color-mix(in oklab, ${base} 40%, transparent)`,
    ink: `color-mix(in oklab, ${base} 78%, currentColor)`,
    monogram,
  };
}
