import type { ReactElement } from "react";
import { motion } from "framer-motion";
import { Sparkles } from "lucide-react";

type Props = {
  title?: string | null;
  message?: string | null;
  graphic?: string | null;
  variant?: "page" | "section";
  label?: string;
  sectionName?: string;
};

const GRAPHICS: Record<string, ReactElement> = {
  default: <ArtDecoFan />,
  gears: <Gears />,
  keys: <Keys />,
};

export function ComingSoon({
  title,
  message,
  graphic,
  variant = "page",
  label,
  sectionName,
}: Props) {
  const isSection = variant === "section";
  const t =
    title ||
    (isSection && sectionName
      ? `The ${sectionName} section is coming soon`
      : "Coming soon");
  const m =
    message ||
    (isSection && sectionName
      ? `The ${sectionName} section is temporarily unavailable while we polish it up. The rest of the page is still open — check back shortly.`
      : "We're polishing this up. Check back shortly — it's going to be worth the wait.");
  const g =
    (graphic && GRAPHICS[graphic]) ||
    (graphic && !GRAPHICS[graphic] ? (
      <img src={graphic} alt="" className="h-28 w-28 object-contain opacity-90" />
    ) : (
      GRAPHICS.default
    ));

  const wrapper = isSection
    ? "py-16 px-4 border-y border-hairline bg-surface/30"
    : "min-h-[60vh] flex items-center justify-center px-4 py-24";

  return (
    <section
      aria-label={label ?? (sectionName ? `${sectionName} coming soon` : "Coming soon")}
      className={wrapper}
    >
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
        className="mx-auto max-w-xl text-center"
      >
        <div className="mx-auto mb-6 flex h-32 w-32 items-center justify-center rounded-full border border-hairline bg-surface/60 shadow-inner">
          {g}
        </div>
        <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-brass inline-flex items-center gap-1.5">
          <Sparkles className="h-3 w-3" />
          {sectionName ? `${sectionName} — in the workshop` : "In the workshop"}
        </p>
        <h2 className="mt-3 font-serif text-3xl md:text-4xl leading-tight text-foreground">
          {t}
        </h2>
        <p className="mt-4 text-muted-foreground">{m}</p>
      </motion.div>
    </section>
  );
}


function ArtDecoFan() {
  return (
    <svg viewBox="0 0 100 100" className="h-20 w-20 text-brass" aria-hidden>
      <g fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="50" cy="70" r="4" />
        <path d="M50 66 L20 30" />
        <path d="M50 66 L35 22" />
        <path d="M50 66 L50 18" />
        <path d="M50 66 L65 22" />
        <path d="M50 66 L80 30" />
        <path d="M18 32 Q50 8 82 32" />
        <path d="M24 40 Q50 20 76 40" />
        <path d="M30 48 Q50 32 70 48" />
      </g>
    </svg>
  );
}
function Gears() {
  return (
    <svg viewBox="0 0 100 100" className="h-20 w-20 text-brass animate-[spin_12s_linear_infinite]" aria-hidden>
      <g fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="50" cy="50" r="16" />
        <circle cx="50" cy="50" r="6" />
        {Array.from({ length: 8 }).map((_, i) => {
          const a = (i * Math.PI * 2) / 8;
          const x1 = 50 + Math.cos(a) * 20;
          const y1 = 50 + Math.sin(a) * 20;
          const x2 = 50 + Math.cos(a) * 28;
          const y2 = 50 + Math.sin(a) * 28;
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />;
        })}
      </g>
    </svg>
  );
}
function Keys() {
  return (
    <svg viewBox="0 0 100 100" className="h-20 w-20 text-brass" aria-hidden>
      <g fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="35" cy="50" r="12" />
        <path d="M47 50 L82 50 L82 62 M72 50 L72 60" />
      </g>
    </svg>
  );
}

export const GRAPHIC_OPTIONS = [
  { key: "default", label: "Art deco fan" },
  { key: "gears", label: "Workshop gears" },
  { key: "keys", label: "Vault keys" },
];
