import { useQuery } from "@tanstack/react-query";
import { getRibbonConfig, RIBBON_DEFAULTS, type RibbonConfig } from "@/lib/ribbon-config.functions";

function toCss(cfg: RibbonConfig): string {
  return `:root{
--ribbon-offset-x:${cfg.offset_x_px}px;
--ribbon-padding-x:${cfg.padding_x_rem}rem;
--ribbon-padding-y:${cfg.padding_y_rem}rem;
--ribbon-font-size:${cfg.font_size_px}px;
--ribbon-tracking:${cfg.tracking_em}em;
--ribbon-radius:${cfg.radius_rem}rem;
--ribbon-opacity:${cfg.opacity};
--ribbon-gap:${cfg.gap_rem}rem;
--ribbon-premium-bg:${cfg.premium_bg};
--ribbon-premium-fg:${cfg.premium_fg};
--ribbon-premium-border:${cfg.premium_border};
--ribbon-featured-bg:${cfg.featured_bg};
--ribbon-featured-fg:${cfg.featured_fg};
--ribbon-featured-border:${cfg.featured_border};
}`;
}

/**
 * Injects the current ribbon config into <head> as CSS variable overrides.
 * Fails-open: if the fetch fails, the defaults baked into styles.css apply.
 */
export function RibbonConfigProvider() {
  const { data } = useQuery({
    queryKey: ["ribbon-config"],
    queryFn: () => getRibbonConfig(),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  });
  const cfg = data ?? RIBBON_DEFAULTS;
  return <style dangerouslySetInnerHTML={{ __html: toCss(cfg) }} />;
}
