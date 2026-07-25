import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/require-admin";
import { KNOWN_PAGES } from "@/lib/visibility.functions";

export type ChecklistItem = {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  fixTo?: string;
  fixLabel?: string;
};

export type PrepublishReport = {
  generated_at: string;
  counts: { critical: number; warning: number; info: number };
  items: ChecklistItem[];
};

/**
 * Aggregates every signal a human would want to double-check right before
 * hitting Publish:
 *   • Which pages / homepage sections are currently switched OFF
 *   • Which feature flags (launch controls) are OFF
 *   • Whether the drops pipeline is armed and has a default registrar
 *   • Whether the homepage drops-takeover scheduler is armed
 * All checks are best-effort — a probe failure surfaces as a warning
 * rather than blocking the report.
 */
export const getPrepublishChecklist = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<PrepublishReport> => {
    const items: ChecklistItem[] = [];
    const push = (i: ChecklistItem) => items.push(i);

    // --- Page & section visibility ---
    try {
      const { data: rows } = await context.supabase
        .from("page_visibility")
        .select("page_slug, section_key, enabled");
      const knownLabel = (slug: string) =>
        KNOWN_PAGES.find((p) => p.slug === slug)?.label ?? slug;
      const knownSectionLabel = (slug: string, key: string) =>
        KNOWN_PAGES.find((p) => p.slug === slug)?.sections.find((s) => s.key === key)
          ?.label ?? key;
      for (const r of (rows ?? []) as Array<{
        page_slug: string;
        section_key: string | null;
        enabled: boolean;
      }>) {
        if (r.enabled) continue;
        const isPage = !r.section_key;
        push({
          id: `vis:${r.page_slug}:${r.section_key ?? ""}`,
          severity: isPage ? "warning" : "info",
          title: isPage
            ? `Page OFF — ${knownLabel(r.page_slug)}`
            : `Section OFF — ${knownLabel(r.page_slug)} › ${knownSectionLabel(
                r.page_slug,
                r.section_key!,
              )}`,
          detail: isPage
            ? "Visitors will see the Coming Soon placeholder instead of this page."
            : "This homepage/section block is hidden from visitors.",
          fixTo: "/admin/visibility",
          fixLabel: "Open Launch & visibility",
        });
      }
    } catch (e) {
      push({
        id: "vis:probe-failed",
        severity: "warning",
        title: "Could not read page_visibility",
        detail: (e as Error).message,
      });
    }

    // --- Feature flags (launch controls) ---
    try {
      const { data: flags } = await context.supabase
        .from("feature_flags")
        .select("key, enabled, label");
      for (const f of (flags ?? []) as Array<{
        key: string;
        enabled: boolean;
        label: string | null;
      }>) {
        if (f.enabled) continue;
        push({
          id: `flag:${f.key}`,
          severity: "warning",
          title: `Feature OFF — ${f.label ?? f.key}`,
          detail: `Launch control "${f.key}" is disabled. Any surface gated by this flag is off.`,
          fixTo: "/admin/visibility",
          fixLabel: "Toggle in Launch controls",
        });
      }
    } catch (e) {
      push({
        id: "flags:probe-failed",
        severity: "warning",
        title: "Could not read feature_flags",
        detail: (e as Error).message,
      });
    }

    // --- Drops config: cron active, default registrar, affiliate id set ---
    try {
      const { data: drops } = await context.supabase.rpc("admin_get_drops_schedule");
      const d = (drops ?? {}) as { schedule?: string; active?: boolean; import_cap?: number };
      if (d.active === false) {
        push({
          id: "drops:cron-inactive",
          severity: "critical",
          title: "Drops import cron is PAUSED",
          detail: `Schedule "${d.schedule ?? "?"}" exists but is inactive — no new drops will be imported automatically.`,
          fixTo: "/admin/drops",
          fixLabel: "Open Drops schedule",
        });
      }
      if (!d.schedule) {
        push({
          id: "drops:no-schedule",
          severity: "critical",
          title: "Drops import cron is missing",
          detail: "No refresh-dropped-domains-daily job is configured.",
          fixTo: "/admin/drops",
          fixLabel: "Configure schedule",
        });
      }
    } catch (e) {
      push({
        id: "drops:probe-failed",
        severity: "warning",
        title: "Could not read drops schedule",
        detail: (e as Error).message,
      });
    }

    try {
      const { data: reg } = await context.supabase
        .from("platform_settings")
        .select("value")
        .eq("key", "default_registrar")
        .maybeSingle();
      const raw = (reg as { value?: unknown } | null)?.value;
      const v = typeof raw === "string" ? raw : (raw as { registrar?: string } | null)?.registrar;
      if (!v) {
        push({
          id: "drops:default-registrar",
          severity: "warning",
          title: "No default registrar selected for drops",
          detail: "Newly imported drops will fall back to a hard-coded default.",
          fixTo: "/admin/drops",
          fixLabel: "Pick default registrar",
        });
      }
    } catch {
      // ignore
    }

    try {
      const AFFILIATE_KEYS = [
        "namecheap_affiliate_id",
        "godaddy_affiliate_id",
        "dynadot_affiliate_id",
        "porkbun_affiliate_id",
      ] as const;
      const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
      const ENV_FALLBACKS: Record<(typeof AFFILIATE_KEYS)[number], string | undefined> = {
        namecheap_affiliate_id: env.NAMECHEAP_AFFILIATE_ID,
        godaddy_affiliate_id: env.GODADDY_AFFILIATE_ID,
        dynadot_affiliate_id: env.DYNADOT_AFFILIATE_ID,
        porkbun_affiliate_id: env.PORKBUN_AFFILIATE_ID,
      };
      const { data: aff } = await context.supabase
        .from("platform_settings")
        .select("key, value")
        .in("key", AFFILIATE_KEYS as unknown as string[]);
      const dbSet = new Set(
        ((aff ?? []) as Array<{ key: string; value: unknown }>)
          .filter((r) => typeof r.value === "string" && (r.value as string).trim().length > 0)
          .map((r) => r.key),
      );
      // Rule: at least one registrar affiliate ID configured (DB or env) is enough to publish.
      const effective = AFFILIATE_KEYS.filter(
        (k) => dbSet.has(k) || (ENV_FALLBACKS[k] ?? "").trim().length > 0,
      );
      const missing = AFFILIATE_KEYS.filter((k) => !effective.includes(k));
      if (effective.length === 0) {
        push({
          id: "drops:no-affiliate-ids",
          severity: "critical",
          title: "No affiliate IDs configured",
          detail: "Outbound registrar links will not be attributed to Domainry.",
          fixTo: "/admin/affiliates",
          fixLabel: "Set affiliate IDs",
        });
      } else if (missing.length > 0) {
        push({
          id: "drops:partial-affiliate-ids",
          severity: "info",
          title: `${effective.length}/${AFFILIATE_KEYS.length} registrar affiliate IDs configured`,
          detail: `Publishing is fine with one configured (${effective
            .map((k) => k.replace("_affiliate_id", ""))
            .join(", ")}). Optional: add ${missing
            .map((k) => k.replace("_affiliate_id", ""))
            .join(", ")}.`,
          fixTo: "/admin/affiliates",
          fixLabel: "Fill remaining IDs",
        });
      }
    } catch {
      // ignore
    }


    // --- Drops-takeover scheduler (armed / not armed) ---
    try {
      const { data: t } = await context.supabase.rpc("admin_get_takeover_schedule");
      const cfg = ((t as { config?: Record<string, unknown> } | null)?.config ?? {}) as {
        enabled?: boolean;
        activate_cron?: string;
      };
      const activate = (t as {
        activate?: { schedule: string; active: boolean } | null;
      } | null)?.activate;
      if (cfg.enabled) {
        if (!activate) {
          push({
            id: "takeover:enabled-no-cron",
            severity: "warning",
            title: "Drops takeover enabled but no cron job registered",
            detail: "Config says takeover is on, but no banner-drops-takeover-activate job exists.",
            fixTo: "/admin/homepage-banner",
            fixLabel: "Re-arm schedule",
          });
        } else if (!activate.active) {
          push({
            id: "takeover:cron-inactive",
            severity: "warning",
            title: "Drops takeover cron is PAUSED",
            detail: `Job exists on schedule "${activate.schedule}" but is currently inactive.`,
            fixTo: "/admin/homepage-banner",
            fixLabel: "Resume takeover cron",
          });
        } else {
          push({
            id: "takeover:armed",
            severity: "info",
            title: "Drops takeover is ARMED",
            detail: `Cron "${activate.schedule}" will replace banner slots automatically.`,
            fixTo: "/admin/homepage-banner",
            fixLabel: "Review takeover",
          });
        }
      }
    } catch {
      // ignore
    }

    const counts = {
      critical: items.filter((i) => i.severity === "critical").length,
      warning: items.filter((i) => i.severity === "warning").length,
      info: items.filter((i) => i.severity === "info").length,
    };
    // Sort: critical → warning → info, keep insertion order within each group.
    const rank: Record<ChecklistItem["severity"], number> = { critical: 0, warning: 1, info: 2 };
    items.sort((a, b) => rank[a.severity] - rank[b.severity]);

    return { generated_at: new Date().toISOString(), counts, items };
  });
