import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";

export type ReleaseEntry = {
  id: string;
  version_tag: string;
  environment: string;
  notes: string | null;
  marked_known_good: boolean;
  recorded_by_email: string | null;
  created_at: string;
};

/** Most recent releases first. */
export const listReleases = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<ReleaseEntry[]> => {
    const { data, error } = await context.supabase
      .from("release_log")
      .select("id, version_tag, environment, notes, marked_known_good, recorded_by_email, created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data ?? []) as ReleaseEntry[];
  });

const recordSchema = z.object({
  version_tag: z.string().trim().min(1).max(120),
  environment: z.enum(["production", "preview"]).default("production"),
  notes: z.string().trim().max(2000).optional().nullable(),
  mark_known_good: z.boolean().optional().default(false),
  /**
   * When true, bypass the pre-publish gate (critical checklist + fresh passing
   * smoke check). Requires an override_reason and is stamped into notes so the
   * release log always records why the gate was skipped.
   */
  override_gate: z.boolean().optional().default(false),
  override_reason: z.string().trim().max(500).optional().nullable(),
});

/** Max age (minutes) for a smoke run to count as "fresh" for the gate. */
const GATE_SMOKE_FRESH_MINUTES = 60;

export const recordRelease = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => recordSchema.parse(d))
  .handler(async ({ data, context }): Promise<ReleaseEntry> => {
    // --- Server-side pre-publish gate enforcement ---------------------------
    // The admin UI disables the button when the gate is red, but we re-check
    // here so the release log can never be poisoned by a direct RPC call.
    if (!data.override_gate) {
      const failures: string[] = [];

      // 1. Latest smoke run must exist, be fresh, and be OK.
      const { data: latestSmoke, error: smokeErr } = await context.supabase
        .from("smoke_check_runs")
        .select("ok, critical_failed, created_at")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (smokeErr) throw new Error(smokeErr.message);
      if (!latestSmoke) {
        failures.push("No smoke check runs on record — run them from /admin/smoke-checks first.");
      } else {
        const ageMin = (Date.now() - new Date(latestSmoke.created_at).getTime()) / 60000;
        if (ageMin > GATE_SMOKE_FRESH_MINUTES) {
          failures.push(
            `Latest smoke run is stale (${Math.round(ageMin)}m old, max ${GATE_SMOKE_FRESH_MINUTES}m). Re-run before recording.`,
          );
        }
        if (!latestSmoke.ok || (latestSmoke.critical_failed ?? 0) > 0) {
          failures.push(
            `Latest smoke run failed (${latestSmoke.critical_failed ?? 0} critical failure(s)). Fix and re-run.`,
          );
        }
      }

      // 2. Pre-publish checklist must have zero critical items. We inline the
      //    aggregate here (rather than importing the report builder) so this
      //    module stays lean — the same signals feed the UI too.
      const { data: visRows } = await context.supabase
        .from("page_visibility")
        .select("page_slug, section_key, enabled");
      const criticalPagesOff = ((visRows ?? []) as Array<{
        page_slug: string;
        section_key: string | null;
        enabled: boolean;
      }>).filter((r) => !r.section_key && !r.enabled && (r.page_slug === "home" || r.page_slug === "auth"));
      if (criticalPagesOff.length > 0) {
        failures.push(
          `Critical page(s) switched OFF: ${criticalPagesOff.map((r) => r.page_slug).join(", ")}. Re-enable in /admin/visibility.`,
        );
      }

      if (failures.length > 0) {
        throw new Error(
          "Pre-publish gate blocked release:\n• " +
            failures.join("\n• ") +
            "\n\nResolve these, or pass override_gate=true with a reason.",
        );
      }
    } else if (!data.override_reason || data.override_reason.length < 3) {
      throw new Error("override_gate=true requires override_reason (min 3 chars).");
    }

    const finalNotes = data.override_gate
      ? `[GATE OVERRIDDEN: ${data.override_reason}]${data.notes ? `\n\n${data.notes}` : ""}`
      : (data.notes ?? null);

    const { data: row, error } = await context.supabase
      .from("release_log")
      .insert({
        version_tag: data.version_tag,
        environment: data.environment,
        notes: finalNotes,
        marked_known_good: data.mark_known_good ?? false,
        recorded_by: context.userId,
        recorded_by_email: context.claims?.email ?? null,
      })
      .select("id, version_tag, environment, notes, marked_known_good, recorded_by_email, created_at")
      .single();
    if (error) throw new Error(error.message);
    return row as ReleaseEntry;
  });

export const markKnownGood = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    // Clear any prior known-good, then set this one.
    const { error: clearErr } = await context.supabase
      .from("release_log")
      .update({ marked_known_good: false })
      .eq("marked_known_good", true);
    if (clearErr) throw new Error(clearErr.message);
    const { error } = await context.supabase
      .from("release_log")
      .update({ marked_known_good: true })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const clearKnownGood = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    const { error } = await context.supabase
      .from("release_log")
      .update({ marked_known_good: false })
      .eq("marked_known_good", true);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteRelease = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("release_log").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
