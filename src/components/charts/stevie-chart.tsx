// Reusable chart primitives themed with the Stevie palette. Every dashboard
// should compose charts from these wrappers so axes, grids, tooltips, and
// gradients stay identical across the app.
import type { ComponentProps, ReactNode } from "react";
import {
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
  Legend,
} from "recharts";
import {
  STEVIE_AXIS_LINE,
  STEVIE_AXIS_TICK,
  STEVIE_CURSOR,
  STEVIE_GRID,
  STEVIE_TOOLTIP_STYLE,
  stevieColor,
} from "@/lib/stevie-chart-palette";

/** Standard dashed grid, horizontal lines only by default. */
export function ChartGrid(props: ComponentProps<typeof CartesianGrid>) {
  return (
    <CartesianGrid
      strokeDasharray={STEVIE_GRID.strokeDasharray}
      stroke={STEVIE_GRID.stroke}
      opacity={STEVIE_GRID.opacity}
      vertical={false}
      {...props}
    />
  );
}

/** Themed X axis. Pass overrides normally; theme defaults are pre-applied. */
export function ChartXAxis(props: ComponentProps<typeof XAxis>) {
  return (
    <XAxis
      tick={STEVIE_AXIS_TICK}
      tickLine={false}
      axisLine={STEVIE_AXIS_LINE}
      {...props}
    />
  );
}

/** Themed Y axis. */
export function ChartYAxis(props: ComponentProps<typeof YAxis>) {
  return (
    <YAxis
      tick={STEVIE_AXIS_TICK}
      tickLine={false}
      axisLine={STEVIE_AXIS_LINE}
      {...props}
    />
  );
}

/** Tooltip with card surface + hairline border, matching the design system. */
export function ChartTooltip(props: ComponentProps<typeof Tooltip>) {
  return (
    <Tooltip
      contentStyle={STEVIE_TOOLTIP_STYLE}
      cursor={STEVIE_CURSOR}
      {...props}
    />
  );
}

/** Themed legend with 12px labels. */
export function ChartLegend(props: React.ComponentProps<typeof Legend>) {
  const { wrapperStyle, ref: _ref, ...rest } = props as { wrapperStyle?: React.CSSProperties; ref?: unknown } & Record<string, unknown>;
  // Cast: Recharts Legend's typed ref is a class instance we don't forward.
  const LegendAny = Legend as unknown as React.ComponentType<Record<string, unknown>>;
  return <LegendAny wrapperStyle={{ fontSize: 12, ...(wrapperStyle ?? {}) }} {...rest} />;
}

/**
 * Convenience SVG <defs> block that emits a vertical linear gradient per
 * series, keyed by id. Use with `fill={\`url(#${id})\`}` on Bar/Area.
 */
export function ChartGradientDefs({
  gradients,
}: {
  gradients: Array<{ id: string; color: string; from?: number; to?: number }>;
}) {
  return (
    <defs>
      {gradients.map((g) => (
        <linearGradient key={g.id} id={g.id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={g.color} stopOpacity={g.from ?? 0.9} />
          <stop offset="100%" stopColor={g.color} stopOpacity={g.to ?? 0.35} />
        </linearGradient>
      ))}
    </defs>
  );
}

/** Small wrapper around a chart card: title + optional right-side meta + body. */
export function ChartCard({
  title,
  meta,
  children,
  className = "",
}: {
  title: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-md border border-hairline bg-background/40 p-3 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">{title}</p>
        {meta ? <div className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">{meta}</div> : null}
      </div>
      <div className="mt-2">{children}</div>
    </div>
  );
}

export { stevieColor };
