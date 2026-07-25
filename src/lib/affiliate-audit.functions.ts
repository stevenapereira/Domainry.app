import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  REGISTRARS,
  buildRegisterUrl,
  detectAffiliate,
  type AffiliateMap,
  type Registrar,
} from "@/lib/dropped-domains.functions";

export const ISSUE_TYPES = ["ok", "missing_id", "marker_missing", "error"] as const;
export type AffiliateIssueType = (typeof ISSUE_TYPES)[number];

export type AffiliateValidationRow = {
  id: string;
  run_id: string;
  registrar: Registrar;
  effective_source: "database" | "environment" | "none";
  effective_id_masked: string | null;
  sample_domain: string;
  sample_url: string;
  marker: string | null;
  detected: boolean;
  issue_type: AffiliateIssueType;
  message: string | null;
  actor_id: string | null;
  created_at: string;
};

async function ensureAdmin(ctx: { supabase: { rpc: (n: string, args: unknown) => Promise<{ data: unknown; error: { message: string } | null }> }; userId: string }) {
  const { data, error } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Forbidden");
}

function maskId(id: string | null): string | null {
  if (!id) return null;
  if (id.length <= 4) return "•".repeat(id.length);
  return `${id.slice(0, 2)}${"•".repeat(Math.max(id.length - 4, 2))}${id.slice(-2)}`;
}

export const runAffiliateValidation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        domain: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9-]+\.[a-z]{2,24}$/i, "Enter a valid domain like example.com")
          .default("example.com"),
        registrars: z
          .array(z.enum(["namecheap", "godaddy", "dynadot", "porkbun", "sav"]))
          .optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);

    // Read affiliate config inline to record source
    const envKeys: Record<Registrar, string> = {
      namecheap: "NAMECHEAP_AFFILIATE_ID",
      godaddy: "GODADDY_AFFILIATE_ID",
      dynadot: "DYNADOT_AFFILIATE_ID",
      porkbun: "PORKBUN_AFFILIATE_ID",
      sav: "SAV_AFFILIATE_ID",
    };
    const settingKeys: Record<Registrar, string> = {
      namecheap: "affiliate.namecheap",
      godaddy: "affiliate.godaddy",
      dynadot: "affiliate.dynadot",
      porkbun: "affiliate.porkbun",
      sav: "affiliate.sav",
    };
    const env: AffiliateMap = {};
    for (const r of REGISTRARS) {
      const v = process.env[envKeys[r.id]];
      env[r.id] = v && v.trim() ? v.trim() : null;
    }
    const { data: settingRows } = await context.supabase
      .from("platform_settings")
      .select("key, value")
      .in("key", Object.values(settingKeys));
    const settingMap = new Map((settingRows ?? []).map((r) => [r.key, r.value]));

    const targets = (data.registrars ?? REGISTRARS.map((r) => r.id)) as Registrar[];
    const runId = crypto.randomUUID();
    const inserts: Array<Omit<AffiliateValidationRow, "id" | "created_at">> = [];
    const summary: Record<AffiliateIssueType, number> = { ok: 0, missing_id: 0, marker_missing: 0, error: 0 };

    for (const registrar of targets) {
      const raw = settingMap.get(settingKeys[registrar]);
      const dbValue = typeof raw === "string" ? raw.trim() || null : raw == null ? null : String(raw).trim() || null;
      const envValue = env[registrar] ?? null;
      const effective = dbValue ?? envValue ?? null;
      const source: AffiliateValidationRow["effective_source"] = dbValue
        ? "database"
        : envValue
          ? "environment"
          : "none";

      let issue: AffiliateIssueType = "ok";
      let detected = false;
      let marker: string | null = null;
      let message: string | null = null;
      let sampleUrl = "";

      try {
        sampleUrl = buildRegisterUrl(data.domain, registrar, { [registrar]: effective } as AffiliateMap);
        const det = detectAffiliate(registrar, sampleUrl, effective);
        marker = det.marker;
        detected = !!effective && det.detected;
        if (!effective) {
          issue = "missing_id";
          message = "No affiliate ID set in database or environment; outbound clicks will not earn commission.";
        } else if (!detected) {
          issue = "marker_missing";
          message = `Built URL is missing expected affiliate marker: ${det.marker}`;
        }
      } catch (e) {
        issue = "error";
        message = e instanceof Error ? e.message : "Unknown error building URL";
      }

      summary[issue] += 1;
      inserts.push({
        run_id: runId,
        registrar,
        effective_source: source,
        effective_id_masked: maskId(effective),
        sample_domain: data.domain,
        sample_url: sampleUrl,
        marker,
        detected,
        issue_type: issue,
        message,
        actor_id: context.userId,
      });
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("affiliate_validation_runs").insert(inserts);
    if (error) throw new Error(error.message);

    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "security",
      action: "affiliate_ids.validate",
      actor_id: context.userId,
      target_type: "affiliate_validation_run",
      target_id: runId,
      details: { domain: data.domain, registrars: targets, summary },
    });

    return { runId, summary, count: inserts.length };
  });

export const listAffiliateValidationRuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        registrar: z.enum(["namecheap", "godaddy", "dynadot", "porkbun", "sav"]).optional(),
        issueType: z.enum(ISSUE_TYPES).optional(),
        limit: z.number().min(1).max(500).default(200),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: AffiliateValidationRow[] }> => {
    await ensureAdmin(context as never);
    let q = context.supabase
      .from("affiliate_validation_runs")
      .select(
        "id, run_id, registrar, effective_source, effective_id_masked, sample_domain, sample_url, marker, detected, issue_type, message, actor_id, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.registrar) q = q.eq("registrar", data.registrar);
    if (data.issueType) q = q.eq("issue_type", data.issueType);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return { rows: (rows ?? []) as AffiliateValidationRow[] };
  });
