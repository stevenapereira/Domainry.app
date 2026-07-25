// Shared Stevie chart palette — a widened jewel-tone set derived from the
// StevieHeading purple/pink/green trio. Import from every admin analytics
// dashboard so complex charts stay legible without leaving the brand.

export const STEVIE_PALETTE = {
  purple: "hsl(282 62% 55%)",
  pink:   "hsl(322 78% 60%)",
  green:  "hsl(152 60% 45%)",
  teal:   "hsl(182 60% 44%)",
  cyan:   "hsl(198 70% 52%)",
  indigo: "hsl(248 60% 60%)",
  amber:  "hsl(38 90% 55%)",
  coral:  "hsl(12 82% 60%)",
  rose:   "hsl(342 70% 58%)",
  lime:   "hsl(88 62% 48%)",
  violet: "hsl(262 65% 62%)",
  gold:   "hsl(48 85% 55%)",
} as const;

// Ordered array for charts that need N distinct colors.
export const STEVIE_CHART_COLORS: string[] = [
  STEVIE_PALETTE.purple,
  STEVIE_PALETTE.pink,
  STEVIE_PALETTE.green,
  STEVIE_PALETTE.teal,
  STEVIE_PALETTE.amber,
  STEVIE_PALETTE.indigo,
  STEVIE_PALETTE.coral,
  STEVIE_PALETTE.cyan,
  STEVIE_PALETTE.rose,
  STEVIE_PALETTE.lime,
  STEVIE_PALETTE.violet,
  STEVIE_PALETTE.gold,
];

export const stevieColor = (i: number): string =>
  STEVIE_CHART_COLORS[((i % STEVIE_CHART_COLORS.length) + STEVIE_CHART_COLORS.length) % STEVIE_CHART_COLORS.length];

// Semantic role → palette color. Use these instead of hardcoded hex when a
// series carries meaning (success/failure/warning/etc.).
export const STEVIE_SEMANTIC = {
  positive: STEVIE_PALETTE.green,
  negative: STEVIE_PALETTE.coral,
  warning:  STEVIE_PALETTE.amber,
  info:     STEVIE_PALETTE.cyan,
  accent:   STEVIE_PALETTE.purple,
  highlight: STEVIE_PALETTE.pink,
  premium:  STEVIE_PALETTE.gold,
  neutral:  "hsl(var(--muted-foreground))",
} as const;

// Reusable tooltip style token for Recharts.
export const STEVIE_TOOLTIP_STYLE = {
  background: "hsl(var(--card))",
  border: "1px solid hsl(var(--border))",
  borderRadius: 8,
  fontSize: 12,
  color: "hsl(var(--foreground))",
} as const;

// Shared axis/grid presets so every dashboard reads the same at a glance.
export const STEVIE_AXIS_TICK = {
  fontSize: 11,
  fill: "hsl(var(--muted-foreground))",
} as const;

export const STEVIE_AXIS_LINE = {
  stroke: "hsl(var(--border))",
} as const;

export const STEVIE_GRID = {
  strokeDasharray: "3 3",
  stroke: "hsl(var(--border))",
  opacity: 0.4,
} as const;

export const STEVIE_CURSOR = {
  fill: "hsl(var(--muted) / 0.3)",
} as const;

// Deterministic tint from an arbitrary label — used to color KPI cards.
export function stevieTint(label: string): string {
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) | 0;
  }
  return stevieColor(Math.abs(hash));
}
