import { useRef } from "react";
import { stevieSurface } from "@/components/site/StevieHeading";

/**
 * Shared All / Buy & Rent / Auction pill toggle used by the home hero search
 * and the /browse filter bar. A bronze indicator slides between options over
 * the purple/pink/green Stevie gradient. Keep this the single source of truth
 * so the two entry points can never drift in styling or behavior.
 */
export type MarketTypeKey = "all" | "sale" | "auction";

const OPTIONS: { key: MarketTypeKey; label: string; description: string }[] = [
  { key: "all", label: "All", description: "Show all listing kinds" },
  { key: "sale", label: "Buy & Rent", description: "Show domains for sale or rent" },
  { key: "auction", label: "Auction", description: "Show live auction listings" },
];

export function MarketTypeToggle({
  value,
  onChange,
  className = "",
  fullWidthClass = "sm:w-auto",
  minWidthClass = "sm:min-w-[7rem]",
}: {
  value: MarketTypeKey;
  onChange: (v: MarketTypeKey) => void;
  className?: string;
  /** Tailwind class controlling when the toggle stops filling width. */
  fullWidthClass?: string;
  /** Tailwind class controlling the per-pill min width at breakpoint. */
  minWidthClass?: string;
}) {
  const activeIdx = Math.max(0, OPTIONS.findIndex((o) => o.key === value));
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function focusIdx(i: number) {
    const next = (i + OPTIONS.length) % OPTIONS.length;
    onChange(OPTIONS[next].key);
    // Move focus so the roving tabindex follows the selection.
    requestAnimationFrame(() => btnRefs.current[next]?.focus());
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        e.preventDefault();
        focusIdx(activeIdx + 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        e.preventDefault();
        focusIdx(activeIdx - 1);
        break;
      case "Home":
        e.preventDefault();
        focusIdx(0);
        break;
      case "End":
        e.preventDefault();
        focusIdx(OPTIONS.length - 1);
        break;
    }
  }

  return (
    <div
      className={`relative inline-grid w-full grid-cols-3 rounded-full border p-1 ${fullWidthClass} ${className}`}
      role="tablist"
      aria-label="Filter listings by kind"
      onKeyDown={onKeyDown}
      style={{
        background: `linear-gradient(90deg, ${stevieSurface(0).tint}, ${stevieSurface(1).tint}, ${stevieSurface(2).tint})`,
        borderColor: stevieSurface(0).border,
      }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute top-1 bottom-1 rounded-full bg-primary shadow-sm transition-[left,width] duration-300 ease-out"
        style={{ left: `calc(${activeIdx} * (100% / 3) + 0.25rem)`, width: "calc(100% / 3 - 0.5rem)" }}
      />
      {OPTIONS.map((opt, i) => {
        const active = i === activeIdx;
        return (
          <button
            key={opt.key}
            ref={(el) => {
              btnRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={opt.description}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(opt.key)}
            className={
              `relative z-10 rounded-full px-4 py-1.5 font-mono text-xs uppercase tracking-widest transition ${minWidthClass} ` +
              "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background " +
              (active
                ? "text-primary-foreground hover:text-primary-foreground"
                : "text-muted-foreground hover:bg-foreground/10 hover:text-foreground")
            }
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
