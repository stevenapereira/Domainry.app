// "Stevie's style" heading: always serif, tinted per-title from a curated
// purple / pink / green palette that matches the pillar boxes at the
// bottom of the home page.
import type { ElementType, ReactNode } from "react";
import { cn } from "@/lib/utils";

type Props = {
  as?: ElementType;
  title: string;
  /** Deterministic tint key; string is hashed, number pins the palette index (0=purple, 1=pink, 2=green). */
  tintKey?: string | number;
  className?: string;
  /** Optionally override the child (e.g. include an icon). Falls back to title. */
  children?: ReactNode;
};

// Purple, pink, green — same three-hue rhythm as the home page pillars.
const PALETTE = [
  { hue: 282, sat: 62 }, // purple
  { hue: 322, sat: 78 }, // pink (shifted from 330 which read as red)
  { hue: 152, sat: 60 }, // green
];

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function paletteFor(key: string | number) {
  const idx = typeof key === "number" ? key : hash(key);
  const p = PALETTE[((idx % PALETTE.length) + PALETTE.length) % PALETTE.length];
  const base = `hsl(${p.hue} ${p.sat}% 55%)`;
  return {
    ink: `color-mix(in oklab, ${base} 82%, currentColor)`,
    tint: `color-mix(in oklab, ${base} 10%, transparent)`,
    tintStrong: `color-mix(in oklab, ${base} 18%, transparent)`,
    border: `color-mix(in oklab, ${base} 40%, transparent)`,
    // Stronger surface pair for cards that need clearly-distinct backgrounds
    // (e.g. pricing tiers). Stays translucent so body/muted text keeps AA
    // contrast against the app background.
    surfaceStrong: `color-mix(in oklab, ${base} 28%, transparent)`,
    surfaceSoft: `color-mix(in oklab, ${base} 14%, transparent)`,
  };
}

/** Full stevie palette entry. Pass a number to pin the palette index (0=purple, 1=pink, 2=green). */
export function stevieSurface(key: string | number) {
  return paletteFor(key);
}

export function StevieHeading({
  as: Tag = "h2",
  title,
  tintKey,
  className,
  children,
}: Props) {
  const s = paletteFor(tintKey ?? title);
  return (
    <Tag className={cn("font-serif", className)} style={{ color: s.ink }}>
      {children ?? title}
    </Tag>
  );
}

/** Inline style block matching Pillar/Feature cards, keyed by title. */
export function stevieCardStyle(title: string | number) {
  const s = paletteFor(title);
  return {
    background: `linear-gradient(135deg, ${s.tint}, transparent 70%)`,
    borderColor: s.border,
  };
}

/** Deterministic ink color from the shared purple/pink/green palette. */
export function stevieInk(key: string | number) {
  return paletteFor(key).ink;
}
