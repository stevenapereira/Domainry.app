// Client-safe fallback art-deco vault covers. Relative paths so they work
// in preview and prod. Deterministic pick keeps a stable image per slug.
export const DEFAULT_COVERS = [
  "/blog-covers/welcome-to-domainry-launch.jpg",
  "/blog-covers/guide-domain-investing-101.jpg",
  "/blog-covers/guide-marketplace-strategy.jpg",
  "/blog-covers/guide-buying-premium-names.jpg",
];

export function pickDefaultCover(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return DEFAULT_COVERS[Math.abs(h) % DEFAULT_COVERS.length];
}

export function resolveCover(
  coverImageUrl: string | null | undefined,
  seed: string,
): { src: string; isFallback: boolean } {
  const hasCover = !!(coverImageUrl && coverImageUrl.trim());
  return {
    src: hasCover ? (coverImageUrl as string) : pickDefaultCover(seed),
    isFallback: !hasCover,
  };
}

export function coverAlt(
  title: string,
  isFallback: boolean,
): string {
  return isFallback
    ? `Art-deco vault illustration — Domainry Journal cover for "${title}"`
    : title;
}

