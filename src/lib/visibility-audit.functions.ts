import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/require-admin";
import { KNOWN_PAGES, type VisibilityRow } from "@/lib/visibility.functions";

export type AuditEntry = {
  page_slug: string;
  page_label: string;
  section_key: string | null; // null = whole page
  section_label: string | null;
  enabled: boolean; // effective state (defaults to true when unconfigured)
  configured: boolean; // does a row exist in page_visibility?
  hides: string; // human summary of what visitors would see instead
  placeholder_title: string | null;
  placeholder_message: string | null;
  placeholder_graphic: string | null;
  updated_at: string | null;
};

export type VisibilityAudit = {
  generated_at: string;
  totals: { pages_off: number; sections_off: number; pages_total: number; sections_total: number };
  pages: Array<{
    page_slug: string;
    page_label: string;
    page: AuditEntry;
    sections: AuditEntry[];
  }>;
};

/**
 * Combines the static KNOWN_PAGES catalog with the live page_visibility rows
 * so every homepage / app section shows up — including ones that have never
 * been touched (default ON). The "hides" summary is what a visitor would see
 * if the row is OFF: the configured placeholder title/message, or a generic
 * fallback if none was set.
 */
export const getVisibilityAudit = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<VisibilityAudit> => {
    const { data, error } = await context.supabase
      .from("page_visibility")
      .select("*");
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as VisibilityRow[];

    const byKey = new Map<string, VisibilityRow>();
    for (const r of rows) byKey.set(`${r.page_slug}::${r.section_key ?? ""}`, r);

    const describeHidden = (
      enabled: boolean,
      title: string | null,
      message: string | null,
      kind: "page" | "section",
    ): string => {
      if (enabled) return "Visible to visitors.";
      if (title || message) {
        return `Visitors see “${title ?? "Coming soon"}”${message ? ` — ${message}` : ""}`;
      }
      return kind === "page"
        ? "Whole page replaced by the default Coming Soon overlay."
        : "Section is hidden from the layout entirely.";
    };

    const buildEntry = (
      page_slug: string,
      page_label: string,
      section_key: string | null,
      section_label: string | null,
    ): AuditEntry => {
      const row = byKey.get(`${page_slug}::${section_key ?? ""}`);
      const enabled = row ? row.enabled : true;
      return {
        page_slug,
        page_label,
        section_key,
        section_label,
        enabled,
        configured: !!row,
        hides: describeHidden(
          enabled,
          row?.placeholder_title ?? null,
          row?.placeholder_message ?? null,
          section_key ? "section" : "page",
        ),
        placeholder_title: row?.placeholder_title ?? null,
        placeholder_message: row?.placeholder_message ?? null,
        placeholder_graphic: row?.placeholder_graphic ?? null,
        updated_at: row?.updated_at ?? null,
      };
    };

    let pages_off = 0;
    let sections_off = 0;
    let sections_total = 0;

    const pages = KNOWN_PAGES.map((p) => {
      const page = buildEntry(p.slug, p.label, null, null);
      if (!page.enabled) pages_off += 1;
      const sections = p.sections.map((s) => {
        const e = buildEntry(p.slug, p.label, s.key, s.label);
        sections_total += 1;
        if (!e.enabled) sections_off += 1;
        return e;
      });
      return { page_slug: p.slug, page_label: p.label, page, sections };
    });

    // Surface any DB rows that aren't in KNOWN_PAGES so nothing hides silently.
    const known = new Set(
      KNOWN_PAGES.flatMap((p) => [
        `${p.slug}::`,
        ...p.sections.map((s) => `${p.slug}::${s.key}`),
      ]),
    );
    const orphanBySlug = new Map<string, AuditEntry[]>();
    for (const r of rows) {
      const key = `${r.page_slug}::${r.section_key ?? ""}`;
      if (known.has(key)) continue;
      const list = orphanBySlug.get(r.page_slug) ?? [];
      const isPage = !r.section_key;
      const entry = buildEntry(
        r.page_slug,
        r.page_slug,
        isPage ? null : r.section_key,
        isPage ? null : r.section_key,
      );
      list.push(entry);
      orphanBySlug.set(r.page_slug, list);
    }
    for (const [slug, entries] of orphanBySlug) {
      const pageEntry = entries.find((e) => e.section_key === null);
      const sectionEntries = entries.filter((e) => e.section_key !== null);
      pages.push({
        page_slug: slug,
        page_label: `${slug} (unlisted)`,
        page:
          pageEntry ??
          buildEntry(slug, `${slug} (unlisted)`, null, null),
        sections: sectionEntries,
      });
      if (pageEntry && !pageEntry.enabled) pages_off += 1;
      for (const s of sectionEntries) {
        sections_total += 1;
        if (!s.enabled) sections_off += 1;
      }
    }

    return {
      generated_at: new Date().toISOString(),
      totals: {
        pages_off,
        sections_off,
        pages_total: pages.length,
        sections_total,
      },
      pages,
    };
  });
