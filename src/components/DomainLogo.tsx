// Semantic domain logo — renders a category-matched lucide icon when the
// domain classifier recognises a theme (e.g. football, tools, crypto),
// otherwise falls back to a deterministic initials monogram (e.g. "MS").
// Colour, icon, and font all come from the same category so every tile
// reads as one identity.
import { useState } from "react";
import { identityForDomain, type StyleOverride, type CategoryDef } from "@/lib/domain-category";
import { cn } from "@/lib/utils";

type Size = "sm" | "md" | "lg";

const SIZES: Record<Size, { box: string; icon: string; mono: string; tld: string }> = {
  sm: { box: "h-9 w-9 rounded",      icon: "h-4 w-4",  mono: "text-sm",  tld: "text-[8px]" },
  md: { box: "h-12 w-12 rounded-md", icon: "h-6 w-6",  mono: "text-lg",  tld: "text-[9px]" },
  lg: { box: "h-14 w-14 rounded-lg", icon: "h-7 w-7",  mono: "text-lg",  tld: "text-[10px]" },
};

export function DomainLogo({
  domain,
  size = "md",
  src,
  className,
  showTld = true,
  override,
  categories,
}: {
  domain: string;
  size?: Size;
  /** Optional remote logo URL. Falls back to category icon / monogram on error. */
  src?: string | null;
  className?: string;
  showTld?: boolean;
  override?: StyleOverride | null;
  categories?: CategoryDef[] | null;
}) {
  const id = identityForDomain(domain, override, categories);
  const sz = SIZES[size];
  const [broken, setBroken] = useState(false);
  const useRemote = !!src && !broken;
  const tld = domain.split(".").slice(1).join(".") || "";
  const Icon = id.Icon;
  const kind = Icon ? `${id.categoryLabel} icon` : `monogram ${id.monogram}`;
  const label = useRemote ? `${domain} — logo` : `${domain} — ${kind}`;
  const statusText = useRemote
    ? "Loading logo image"
    : broken
      ? `Logo image unavailable; showing ${kind} fallback`
      : `${domain} identity: ${kind}`;

  return (
    <div
      className={cn(
        "relative flex shrink-0 flex-col overflow-hidden border",
        sz.box,
        className,
      )}
      style={{
        background: useRemote ? "transparent" : id.tintStrong,
        borderColor: id.border,
        color: id.ink,
      }}
      aria-label={label}
      role="img"
      title={label}
    >
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {statusText}
      </span>
      <div className="flex min-h-0 flex-1 items-center justify-center">
        {useRemote ? (
          <img
            src={src!}
            alt={`${domain} logo`}
            className="h-full w-full object-contain p-1"
            loading="lazy"
            decoding="async"
            onError={() => setBroken(true)}
          />
        ) : Icon ? (
          <Icon className={sz.icon} strokeWidth={1.75} aria-hidden="true" focusable="false" />
        ) : (
          <span
            className={cn("font-semibold leading-none tracking-tight", sz.mono, id.fontClass)}
            aria-hidden="true"
          >
            {id.monogram}
          </span>
        )}
      </div>
      {showTld && tld && !useRemote && (
        <span
          className={cn(
            "truncate px-1 py-[1px] text-center font-mono font-bold uppercase leading-none tracking-widest",
            sz.tld,
          )}
          style={{ background: id.border, color: id.ink }}
          aria-hidden="true"
        >
          .{tld}
        </span>
      )}
    </div>
  );
}
