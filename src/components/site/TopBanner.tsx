import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import {
  applyRotationRules,
  listActiveBannerSlots,
  trackBannerSlotMetric,
  type BannerSlot,
} from "@/lib/homepage-banner.functions";
import { styleForDomain } from "@/lib/drop-style";
import { cn } from "@/lib/utils";

/** Dedupe metric bumps per slot per session so counters aren't inflated by rerenders. */
const seen = new Set<string>();
function trackOnce(slotId: string, kind: "impression" | "click", seconds?: number) {
  const key = `${slotId}:${kind}`;
  if (kind !== "click") {
    if (seen.has(key)) return;
    seen.add(key);
  }
  try {
    void trackBannerSlotMetric({ data: { slotId, kind, seconds } });
  } catch {
    /* best-effort */
  }
}

function useImpression(slotId: string | undefined) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!slotId || !ref.current || typeof IntersectionObserver === "undefined") return;
    const el = ref.current;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            trackOnce(slotId, "impression");
            obs.disconnect();
            break;
          }
        }
      },
      { threshold: 0.5 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [slotId]);
  return ref;
}


const DISMISS_KEY = "domainry:top-banner-dismissed-until";
const DISMISS_HOURS = 12;

function useDismissed() {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DISMISS_KEY);
      if (raw && Number(raw) > Date.now()) setDismissed(true);
    } catch {
      /* no-op */
    }
  }, []);
  return {
    dismissed,
    dismiss() {
      try {
        localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_HOURS * 3600 * 1000));
      } catch {
        /* no-op */
      }
      setDismissed(true);
    },
  };
}

/**
 * Parse a #hex / #hexa color to sRGB [0..1]. Returns null for anything else
 * (e.g. a CSS color-mix() expression), which signals "fall back to the
 * theme-relative color-mix path" below.
 */
function parseHex(input: string): { r: number; g: number; b: number } | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(input.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  return { r, g, b };
}

/** WCAG relative luminance (0 = black, 1 = white). */
function relLuminance(rgb: { r: number; g: number; b: number }): number {
  const chan = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * chan(rgb.r) + 0.7152 * chan(rgb.g) + 0.0722 * chan(rgb.b);
}

function contrastRatio(l1: number, l2: number): number {
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Choose text ("ink") and glow colours that stay readable against either
 * theme. `light-dark()` lets the browser pick the correct variant based on
 * `color-scheme`. For the dark-mode variant we bias the mix toward white
 * (and vice versa) so pastel brand colours still contrast against the app
 * background rather than washing out.
 */
function slotColors(slot: BannerSlot) {
  if (slot.color_source === "custom" && slot.brand_color) {
    const base = slot.brand_color;
    const rgb = parseHex(base);
    // Bias the ink toward the theme's opposite when the brand color would
    // otherwise disappear against it. Very light brand colors get pulled
    // toward black on light themes; very dark ones get pulled toward white
    // on dark themes. These ratios are higher than the site-wide cards so the
    // banner listings read as richer/darker in the narrow strip.
    const lum = rgb ? relLuminance(rgb) : 0.5;
    const lightInkMix = lum > 0.55 ? 72 : 85; // more black when brand is light
    const darkInkMix = lum < 0.25 ? 62 : 78; // more white when brand is dark
    const inkLight = `color-mix(in oklab, ${base} ${lightInkMix}%, #0b0b0f)`;
    const inkDark = `color-mix(in oklab, ${base} ${darkInkMix}%, #fafafa)`;
    const ink = `light-dark(${inkLight}, ${inkDark})`;
    // If the brand color has poor contrast against BOTH themes' backgrounds,
    // flag it so the glow can be suppressed (glow amplifies the fringe color
    // and hurts readability of low-contrast text).
    const contrastVsWhite = rgb ? contrastRatio(lum, 1) : 4;
    const contrastVsBlack = rgb ? contrastRatio(lum, 0) : 4;
    const lowContrast = contrastVsWhite < 1.6 && contrastVsBlack < 1.6;
    return {
      ink,
      tint: `color-mix(in oklab, ${base} 28%, transparent)`,
      tintStrong: `color-mix(in oklab, ${base} 48%, transparent)`,
      border: `color-mix(in oklab, ${base} 65%, transparent)`,
      lowContrast,
    };
  }
  const s = styleForDomain(slot.domain);
  // Auto-colour slots: use a deeper, more saturated derivation of the domain
  // hue so the banner strip pops instead of washing out against the bar.
  const darkBase = `hsl(${s.hue} 88% 36%)`;
  const deeperBase = `hsl(${s.hue} 92% 26%)`;
  return {
    ink: `color-mix(in oklab, ${deeperBase} 90%, currentColor)`,
    tint: `color-mix(in oklab, ${darkBase} 26%, transparent)`,
    tintStrong: `color-mix(in oklab, ${darkBase} 48%, transparent)`,
    border: `color-mix(in oklab, ${darkBase} 70%, transparent)`,
    lowContrast: false,
  };
}


function slotHref(slot: BannerSlot): string {
  if (slot.cta_url) return slot.cta_url;
  return `/domains/${encodeURIComponent(slot.domain)}`;
}

function formatPrice(slot: BannerSlot) {
  if (slot.label_price == null) return null;
  const symbol = slot.currency === "USD" || !slot.currency ? "$" : `${slot.currency} `;
  const label =
    slot.label_kind === "bid"
      ? "Current bid"
      : slot.label_kind === "rent"
        ? "/mo"
        : slot.label_kind === "drop"
          ? "Drop"
          : null;
  const price = `${symbol}${Number(slot.label_price).toLocaleString()}`;
  if (slot.label_kind === "rent") return `${price}/mo`;
  return label ? `${label}: ${price}` : price;
}

function SlotChip({ slot }: { slot: BannerSlot }) {
  const kind = slot.label_kind ?? slot.source;
  const map: Record<string, string> = {
    buy: "BUY",
    bid: "AUCTION",
    rent: "RENT",
    drop: "DROP",
    listing: "PROMOTED",
    manual: slot.is_paid ? "PROMOTED" : "FEATURED",
  };
  return (
    <span className="font-mono text-[9px] uppercase tracking-[0.24em] opacity-80">
      {map[kind ?? ""] ?? "FEATURED"}
    </span>
  );
}

function SlotLogo({ slot }: { slot: BannerSlot }) {
  if (slot.logo_url) {
    return (
      <img
        src={slot.logo_url}
        alt=""
        loading="lazy"
        className="h-6 w-6 rounded-sm object-contain"
      />
    );
  }
  const monogram = (slot.domain.split(".")[0] || "?")[0]?.toUpperCase();
  const c = slotColors(slot);
  return (
    <span
      className="grid h-6 w-6 place-items-center rounded-sm font-serif text-xs"
      style={{ background: c.tintStrong, color: c.ink }}
    >
      {monogram}
    </span>
  );
}

/** Compact interior of one banner slot — used by all style variants. */
function SlotInner({ slot }: { slot: BannerSlot }) {
  const c = slotColors(slot);
  const price = formatPrice(slot);
  return (
    <a
      href={slotHref(slot)}
      onClick={() => trackOnce(slot.id, "click")}
      className="group flex min-w-0 items-center gap-3 rounded px-3 py-1.5 transition-colors"
      style={{ color: c.ink }}
    >
      <SlotLogo slot={slot} />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="flex items-center gap-2">
          <SlotChip slot={slot} />
          {price && (
            <span className="hidden text-[10px] text-muted-foreground sm:inline">{price}</span>
          )}
        </span>
        <span className="truncate font-serif text-sm">{slot.domain}</span>
      </span>
      <span className="ml-auto hidden text-[10px] uppercase tracking-widest opacity-70 group-hover:opacity-100 md:inline">
        View →
      </span>
    </a>
  );
}

function GlowWrap({
  slot,
  children,
  className,
}: {
  slot: BannerSlot;
  children: React.ReactNode;
  className?: string;
}) {
  const c = slotColors(slot);
  // Glow is controlled by the slot's glow flag, independent of paid status,
  // but is suppressed when the brand colour has poor contrast against both
  // light and dark themes — glow would blur the text edges and worsen legibility.
  const glow = slot.glow && !c.lowContrast;
  const ref = useImpression(slot.id);



  return (
    <div
      ref={ref}
      className={cn(
        "relative rounded-md border transition-colors",
        glow && "banner-glow",
        className,
      )}
      style={{
        background: `linear-gradient(180deg, ${c.tintStrong}, color-mix(in oklab, var(--background) 90%, var(--foreground) 10%) 92%)`,
        borderColor: c.border,
        // custom css variable used by .banner-glow keyframes
        ["--banner-glow-color" as string]: c.ink,
      } as React.CSSProperties}
    >
      {children}
    </div>
  );
}




// ----- Style variants -----

function TickerVariant({ slots }: { slots: BannerSlot[] }) {
  // Continuous marquee, duplicated for seamless loop, pauses on hover.
  const doubled = [...slots, ...slots];
  return (
    <div
      className="group relative overflow-hidden"
      style={{ maskImage: "linear-gradient(90deg, transparent, #000 5%, #000 95%, transparent)" }}
    >
      <div
        className="flex w-max animate-[banner-marquee_60s_linear_infinite] gap-3 py-1.5 group-hover:[animation-play-state:paused]"
      >
        {doubled.map((s, i) => (
          <GlowWrap key={`${s.id}-${i}`} slot={s} className="shrink-0">
            <SlotInner slot={s} />
          </GlowWrap>
        ))}
      </div>
    </div>
  );
}

function MarqueeVariant({ slots }: { slots: BannerSlot[] }) {
  // Centered pill with left/right arrows, crossfades every 7s.
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    if (slots.length <= 1) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % slots.length), 7000);
    return () => clearInterval(t);
  }, [slots.length]);
  const prev = () => setIdx((i) => (i - 1 + slots.length) % slots.length);
  const next = () => setIdx((i) => (i + 1) % slots.length);
  const slot = slots[idx];
  if (!slot) return null;
  return (
    <div className="flex items-center justify-center gap-2 py-1.5">
      <button
        onClick={prev}
        aria-label="Previous"
        className="rounded p-1 text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <GlowWrap slot={slot} className="max-w-[560px] flex-1 animate-fade-in">
        <SlotInner slot={slot} />
      </GlowWrap>
      <button
        onClick={next}
        aria-label="Next"
        className="rounded p-1 text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
      <span className="ml-2 hidden gap-1 sm:flex">
        {slots.map((_, i) => (
          <span
            key={i}
            className={cn(
              "h-1 w-1 rounded-full",
              i === idx ? "bg-foreground" : "bg-foreground/25",
            )}
          />
        ))}
      </span>
    </div>
  );
}

function SplitVariant({ slots }: { slots: BannerSlot[] }) {
  // Two panels side-by-side. Left rotates paid, right rotates drops.
  const paid = slots.filter((s) => s.is_paid);
  const rest = slots.filter((s) => !s.is_paid);
  const [a, setA] = useState(0);
  const [b, setB] = useState(0);
  useEffect(() => {
    const t = setInterval(() => {
      setA((i) => (paid.length ? (i + 1) % paid.length : 0));
      setB((i) => (rest.length ? (i + 1) % rest.length : 0));
    }, 6000);
    return () => clearInterval(t);
  }, [paid.length, rest.length]);
  const left = paid[a] ?? slots[0];
  const right = rest[b] ?? slots[1] ?? slots[0];
  return (
    <div className="grid grid-cols-1 gap-2 py-1.5 sm:grid-cols-2">
      {left && (
        <GlowWrap slot={left}>
          <SlotInner slot={left} />
        </GlowWrap>
      )}
      {right && right !== left && (
        <GlowWrap slot={right}>
          <SlotInner slot={right} />
        </GlowWrap>
      )}
    </div>
  );
}

function StackVariant({ slots }: { slots: BannerSlot[] }) {
  // Compact stacked pills that scroll on small screens.
  return (
    <div className="flex snap-x snap-mandatory gap-2 overflow-x-auto py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {slots.slice(0, 8).map((s) => (
        <GlowWrap key={s.id} slot={s} className="shrink-0 snap-start">
          <SlotInner slot={s} />
        </GlowWrap>
      ))}
    </div>
  );
}

export function TopBanner() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { dismissed, dismiss } = useDismissed();
  const { data } = useQuery({
    queryKey: ["top-banner"],
    queryFn: () => listActiveBannerSlots(),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const hideOnPath = useMemo(() => {
    const paths = data?.settings.disabled_paths ?? [
      "/admin",
      "/checkout",
      "/auth",
      "/reset-password",
    ];
    return paths.some((p) => pathname === p || pathname.startsWith(p + "/") || pathname.startsWith(p));
  }, [data?.settings.disabled_paths, pathname]);

  // Hourly ticker: when auto_rotate is on, cycle the variant every hour based
  // on the wall clock. Poll once a minute so the flip happens promptly at the
  // top of the next hour without depending on a single long-lived setTimeout.
  const [hourTick, setHourTick] = useState(() => Math.floor(Date.now() / 3600_000));
  useEffect(() => {
    if (!data?.settings.auto_rotate) return;
    const update = () => setHourTick(Math.floor(Date.now() / 3600_000));
    update();
    const t = setInterval(update, 60_000);
    return () => clearInterval(t);
  }, [data?.settings.auto_rotate]);

  if (!data || !data.enabled || dismissed || hideOnPath || data.slots.length === 0) return null;

  const ROTATION: Array<"ticker" | "marquee" | "split" | "stack"> = [
    "ticker",
    "marquee",
    "split",
    "stack",
  ];
  const variant = data.settings.auto_rotate
    ? ROTATION[hourTick % ROTATION.length]
    : data.settings.style_variant;
  const slots = applyRotationRules(data.slots, data.settings);

  return (
    <div
      className="top-banner-shell relative w-full border-b border-hairline backdrop-blur"
      style={{
        ["--banner-glow-intensity" as string]: String(data.settings.glow_intensity ?? 1),
      } as React.CSSProperties}
    >
      <div className="mx-auto flex max-w-7xl items-center gap-2 px-2 sm:px-4">
        <div className="min-w-0 flex-1">
          <BannerStrip slots={slots} variant={variant} />
        </div>
        <button
          onClick={dismiss}
          aria-label="Dismiss banner"
          className="rounded p-1 text-muted-foreground hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}


/** Renders just the rotating strip (no dismiss, no data fetching). Used by the admin preview. */
export function BannerStrip({
  slots,
  variant,
}: {
  slots: BannerSlot[];
  variant: "ticker" | "marquee" | "split" | "stack";
}) {
  if (!slots.length) return null;
  if (variant === "ticker") return <TickerVariant slots={slots} />;
  if (variant === "marquee") return <MarqueeVariant slots={slots} />;
  if (variant === "split") return <SplitVariant slots={slots} />;
  return <StackVariant slots={slots} />;
}

