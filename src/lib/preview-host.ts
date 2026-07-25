/**
 * Shared predicate for Lovable preview / sandbox hosts.
 *
 * Matches every non-production Lovable subdomain variant we've observed so a
 * single Turnstile bypass covers them all:
 *
 *   - id-preview--<id>.lovable.app        (editor preview)
 *   - <slug>-preview--<id>.lovable.app    (named preview)
 *   - preview--<id>.lovable.app           (bare preview prefix)
 *   - project--<id>-dev.lovable.app       (stable dev URL)
 *   - <slug>--<id>-dev.lovable.app        (dev alias)
 *   - <anything>.lovableproject.com       (sandbox iframe host)
 *   - <anything>.lovable.dev              (staging surface)
 *   - localhost / 127.0.0.1 / *.local     (local dev)
 *
 * Production hosts explicitly excluded:
 *   - <slug>.lovable.app                  (published apps)
 *   - custom domains (anything not ending in a Lovable suffix)
 */
export const PREVIEW_BYPASS_TOKEN = "preview-bypass";

const LOVABLE_NON_PROD_SUFFIXES = [
  ".lovableproject.com",
  ".lovable.dev",
];

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);

export function isPreviewHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const h = host.toLowerCase().split(":")[0].trim();
  if (!h) return false;

  // Local dev
  if (LOCAL_HOSTS.has(h)) return true;
  if (h.endsWith(".local") || h.endsWith(".localhost")) return true;

  // Lovable sandbox / staging surfaces — every subdomain is non-prod
  for (const suffix of LOVABLE_NON_PROD_SUFFIXES) {
    if (h === suffix.slice(1) || h.endsWith(suffix)) return true;
  }

  // *.lovable.app — must distinguish preview / dev subdomains from published apps.
  if (h.endsWith(".lovable.app")) {
    const sub = h.slice(0, -".lovable.app".length);
    if (!sub) return false;
    // Any label that contains "preview" (id-preview--…, foo-preview--…, preview--…)
    if (/(^|[.-])preview([.-]|--|$)/.test(sub)) return true;
    // Dev aliases: <anything>-dev  or  <anything>--<id>-dev
    if (/(^|[.-])dev$/.test(sub)) return true;
    // Sandbox-style hashed subdomain (32+ hex/uuid-ish chars) used by the editor
    if (/^[a-f0-9-]{32,}$/.test(sub)) return true;
    return false;
  }

  return false;
}
