/**
 * Code-level defaults for page visibility and feature flags, keyed by
 * environment. When no row exists in `public.page_visibility` or
 * `public.feature_flags`, these values determine what a visitor sees.
 *
 * The point is to keep dev/preview permissive (everything ON so we can
 * work) while production defaults to whatever the launch plan says —
 * without needing an admin to seed rows manually per environment.
 *
 * Admin-configured DB rows ALWAYS win; defaults only apply when a row is
 * missing.
 */
export type EnvKind = "production" | "preview" | "development";

/**
 * Determine the environment. On the client we can read the location host
 * directly. On the server callers that need the request-derived env should
 * use `getEnvKindFromRequest` from `./visibility-defaults.server`. Falls
 * back to Vite's build MODE otherwise so this module stays client-safe.
 */
export function getEnvKind(): EnvKind {
  if (typeof window !== "undefined") {
    const host = window.location.host;
    if (host.includes("localhost") || host.startsWith("127.")) return "development";
    if (
      host.includes("id-preview--") ||
      host.endsWith("-dev.lovable.app") ||
      host.includes("--dev.lovable.app")
    ) {
      return "preview";
    }
    return "production";
  }
  const mode = (import.meta as { env?: { MODE?: string; PROD?: boolean } }).env?.MODE;
  if (mode === "development") return "development";
  return "production";
}




/** Default enabled-state for each known page slug. */
type PageDefaults = Record<string, boolean>;
/** Default enabled-state for each `page:section` combo. */
type SectionDefaults = Record<string, boolean>;
/** Default enabled-state for each feature-flag key. */
type FlagDefaults = Record<string, boolean>;

type EnvDefaults = {
  pages: PageDefaults;
  sections: SectionDefaults;
  flags: FlagDefaults;
};

/**
 * Everything not listed here falls back to `true` (fail-open). Only list
 * the entries whose default differs from ON, or which we want to lock down
 * explicitly per environment.
 */
const DEFAULTS: Record<EnvKind, EnvDefaults> = {
  // Local dev: everything ON so contributors can see every surface.
  development: {
    pages: {},
    sections: {},
    flags: {},
  },
  // Preview build (Lovable preview URL): everything ON — this is where we
  // rehearse and test, including the pages that are OFF in production.
  preview: {
    pages: {},
    sections: {},
    flags: {},
  },
  // Production defaults reflect the launch plan: only Drops-facing pages
  // ship to visitors. Anything else defaults to OFF (Coming Soon) until an
  // admin explicitly enables it via /admin/visibility.
  production: {
    pages: {
      home: true,
      drops: true,
      "how-it-works": true,
      faq: true,
      blog: true,
      // Pages we're gating behind Coming Soon at launch:
      browse: false,
      auctions: false,
      pricing: false,
    },
    sections: {
      // Only the drops rail is on for the home page at launch.
      "home:recent_drops": true,
      "home:on_the_block": false,
      "home:featured_lots": false,
      "home:the_blog": true,
    },
    flags: {
      // Sign-ups + listings stay gated at launch — matches the Control
      // Room defaults from earlier in the project.
      signups_enabled: false,
      listings_enabled: false,
      marketplace_enabled: false,
      // Drops are the whole launch surface.
      drops_enabled: true,
    },
  },
};

export function defaultPageEnabled(slug: string, env: EnvKind = getEnvKind()): boolean {
  const v = DEFAULTS[env].pages[slug];
  return v === undefined ? true : v;
}

export function defaultSectionEnabled(
  slug: string,
  key: string,
  env: EnvKind = getEnvKind(),
): boolean {
  const v = DEFAULTS[env].sections[`${slug}:${key}`];
  return v === undefined ? true : v;
}

export function defaultFlagEnabled(key: string, env: EnvKind = getEnvKind()): boolean {
  const v = DEFAULTS[env].flags[key];
  return v === undefined ? true : v;
}

/** Introspection for the admin visibility audit. */
export function getAllDefaults(env: EnvKind = getEnvKind()): EnvDefaults & { env: EnvKind } {
  return { env, ...DEFAULTS[env] };
}
