import { useState } from "react";
import { pickDefaultCover, coverAlt } from "@/lib/default-covers";

type Props = {
  src: string;
  isFallback: boolean;
  title: string;
  seed: string;
  className?: string;
  loading?: "lazy" | "eager";
};

/**
 * Renders a blog cover image with a shimmering skeleton until it loads.
 * If the given src fails to load (broken remote URL from AI-generated news
 * posts, etc.), swaps to the deterministic art-deco vault fallback based
 * on the slug seed.
 */
export function CoverImage({
  src,
  isFallback,
  title,
  seed,
  className,
  loading = "lazy",
}: Props) {
  const [currentSrc, setCurrentSrc] = useState(src);
  const [fallback, setFallback] = useState(isFallback);
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

  const liveStatus = !loaded && !errored
    ? "Cover image loading"
    : fallback && errored
      ? "Cover image unavailable; showing art-deco vault fallback"
      : fallback
        ? "Showing art-deco vault fallback cover"
        : "Cover image loaded";

  return (
    <div className="relative h-full w-full">
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </span>
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-gradient-to-br from-card/60 via-card/40 to-card/60"
        />
      )}
      <img
        src={currentSrc}
        alt={coverAlt(title, fallback)}
        loading={loading}
        className={`${className ?? ""} transition-opacity duration-500 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
        onLoad={() => setLoaded(true)}
        onError={() => {
          if (!fallback) {
            setCurrentSrc(pickDefaultCover(seed));
            setFallback(true);
            setLoaded(false);
            setErrored(true);
          } else {
            setLoaded(true);
          }
        }}
      />
      {fallback && loaded && (
        <div className="absolute right-2 top-2 z-10 rounded border border-border/60 bg-background/90 px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground shadow-sm backdrop-blur-sm">
          Image unavailable
        </div>
      )}
    </div>
  );
}
