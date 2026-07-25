/**
 * Admin-only server functions for reading/writing per-source credentials
 * and non-secret config for the four drop sources.
 *
 * Values live in `public.drop_source_settings.credentials` (jsonb) and
 * `.config` (jsonb). RLS is admin-only, and the columns are revoked from
 * anon at the database layer — see the accompanying migration.
 *
 * NOTE: These fields are for admin-managed bootstrap values. Production
 * high-secret keys should still live in the Secrets store; this panel is
 * for provider IDs, sandbox toggles, and endpoint overrides that the
 * admin needs to edit through the UI.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";
import {
  decryptSecret,
  encryptSecret,
  getPrimaryKid,
  isEncrypted,
  kidOf,
  listConfiguredKids,
} from "@/lib/credential-crypto.server";


const SOURCE_ENUM = z.enum(["dynadot", "godaddy_auctions", "sav", "czds"]);
export type DropSourceId = z.infer<typeof SOURCE_ENUM>;

/**
 * Per-source credential schemas. Each field is optional so a partially
 * configured source can still save. Empty strings are stripped so the
 * jsonb blob stays clean.
 */
const dynadotSchema = z.object({
  api_key: z.string().trim().max(256).optional(),
  affiliate_id: z.string().trim().max(64).optional(),
});
const godaddySchema = z.object({
  api_key: z.string().trim().max(256).optional(),
  api_secret: z.string().trim().max(256).optional(),
  shopper_id: z.string().trim().max(64).optional(),
});
const savSchema = z.object({
  api_key: z.string().trim().max(256).optional(),
  affiliate_id: z.string().trim().max(64).optional(),
});
const czdsSchema = z.object({
  username: z.string().trim().max(128).optional(),
  password: z.string().trim().max(256).optional(),
  approved_tlds: z.string().trim().max(1024).optional(), // comma-separated list, validated below
});

const configSchema = z.object({
  sandbox: z.boolean().optional(),
  endpoint_override: z
    .string()
    .trim()
    .max(512)
    .optional()
    .refine((v) => !v || /^https:\/\//i.test(v), {
      message: "Endpoint override must be an https:// URL",
    }),
  rate_limit_per_hour: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional(),
});

export type DropSourceConfig = z.infer<typeof configSchema>;

const CREDENTIAL_SCHEMAS = {
  dynadot: dynadotSchema,
  godaddy_auctions: godaddySchema,
  sav: savSchema,
  czds: czdsSchema,
} as const;

/** Strip empty strings so `{}` is the canonical "unset" state. */
function pruneEmpty<T extends Record<string, unknown>>(obj: T): T {
  const out = {} as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.trim() === "") continue;
    out[k] = v;
  }
  return out as T;
}

/**
 * Redact secret-looking values before returning to the browser. The admin
 * UI shows placeholders like "••••••••" so a shoulder-surfer can't lift
 * the full key by opening the panel, while still confirming a value is set.
 */
const SECRET_KEYS = new Set([
  "api_key",
  "api_secret",
  "password",
]);
function redactSecrets(creds: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(creds ?? {})) {
    if (SECRET_KEYS.has(k)) {
      const isSet = isEncrypted(v) || (typeof v === "string" && v.length > 0);
      if (isSet) {
        out[k] = "••••••••";
        out[`${k}_set`] = true;
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}


export type SourceCredentialsRow = {
  source: DropSourceId;
  enabled: boolean;
  notes: string | null;
  credentials: Record<string, string | boolean | number | null>;
  config: DropSourceConfig;
  updated_at: string | null;
};

export const listDropSourceCredentials = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async (): Promise<SourceCredentialsRow[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("drop_source_settings")
      .select("source, enabled, notes, credentials, config, updated_at")
      .order("source");
    if (error) throw error;
    return (data ?? []).map((row) => ({
      source: row.source as DropSourceId,
      enabled: row.enabled,
      notes: row.notes,
      credentials: redactSecrets(
        (row.credentials as Record<string, unknown> | null) ?? {},
      ) as Record<string, string | boolean | number | null>,
      config: (row.config as DropSourceConfig | null) ?? {},
      updated_at: row.updated_at,
    }));
  });

const saveInputSchema = z.object({
  source: SOURCE_ENUM,
  // `credentials` is a loose record — validated per-source below.
  credentials: z.record(z.string(), z.unknown()).default({}),
  config: configSchema.default({}),
});

export const saveDropSourceCredentials = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) => saveInputSchema.parse(raw))
  .handler(async ({ data, context }) => {
    const schema = CREDENTIAL_SCHEMAS[data.source];
    // Drop any redaction placeholders the client echoed back — those mean
    // "leave the existing value alone", not "overwrite with dots".
    const incoming: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data.credentials)) {
      if (typeof v === "string" && v === "••••••••") continue;
      if (k.endsWith("_set")) continue;
      incoming[k] = v;
    }
    const parsed = schema.safeParse(incoming);
    if (!parsed.success) {
      throw new Error(
        `Invalid credentials: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
      );
    }

    // CZDS: validate approved_tlds is a comma list of lowercase TLD labels.
    if (data.source === "czds") {
      const parsedCzds = parsed.data as { approved_tlds?: string };
      if (parsedCzds.approved_tlds) {
        const bad = parsedCzds.approved_tlds
          .split(",")
          .map((t: string) => t.trim())
          .filter((t: string) => t.length > 0 && !/^[a-z0-9-]{2,63}$/.test(t));
        if (bad.length > 0) {
          throw new Error(`Invalid TLD label(s): ${bad.join(", ")}`);
        }
      }
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Merge redacted-existing secrets forward: if the admin left a secret
    // field untouched (placeholder), preserve whatever's already stored.
    const { data: existing, error: readErr } = await supabaseAdmin
      .from("drop_source_settings")
      .select("credentials, config")
      .eq("source", data.source)
      .maybeSingle();
    if (readErr) throw readErr;
    const existingCreds =
      (existing?.credentials as Record<string, unknown> | null) ?? {};
    const existingConfig =
      (existing?.config as Record<string, unknown> | null) ?? {};

    // Track name-only changes for the audit log. NEVER include values.
    const secretFieldsSet: string[] = [];
    const secretFieldsCleared: string[] = [];
    const nonSecretFieldsChanged: string[] = [];

    const merged = { ...existingCreds } as Record<string, unknown>;
    for (const [k, v] of Object.entries(parsed.data)) {
      if (v === undefined) continue;
      if (typeof v === "string" && v.trim() === "") {
        // Explicit clear: an empty string wipes the stored value.
        if (k in merged) {
          delete merged[k];
          if (SECRET_KEYS.has(k)) secretFieldsCleared.push(k);
          else nonSecretFieldsChanged.push(k);
        }
      } else if (SECRET_KEYS.has(k) && typeof v === "string") {
        // Secret fields are encrypted at rest with AES-256-GCM.
        merged[k] = await encryptSecret(v);
        secretFieldsSet.push(k);
      } else {
        if (JSON.stringify(existingCreds[k]) !== JSON.stringify(v)) {
          nonSecretFieldsChanged.push(k);
        }
        merged[k] = v;
      }
    }

    const nextConfig = pruneEmpty({ ...data.config }) as Record<string, unknown>;
    const configKeysChanged: string[] = [];
    const allConfigKeys = new Set([
      ...Object.keys(existingConfig),
      ...Object.keys(nextConfig),
    ]);
    for (const k of allConfigKeys) {
      if (JSON.stringify(existingConfig[k]) !== JSON.stringify(nextConfig[k])) {
        configKeysChanged.push(k);
      }
    }

    const { error } = await supabaseAdmin
      .from("drop_source_settings")
      .update({
        credentials: pruneEmpty(merged) as never,
        config: nextConfig as never,
        updated_at: new Date().toISOString(),
      })
      .eq("source", data.source);
    if (error) throw error;

    // Audit — record WHAT changed, never the values.
    const hadAnyChange =
      secretFieldsSet.length > 0 ||
      secretFieldsCleared.length > 0 ||
      nonSecretFieldsChanged.length > 0 ||
      configKeysChanged.length > 0;
    if (hadAnyChange) {
      const { writeAudit } = await import("./audit.server");
      const wasNew =
        Object.keys(existingCreds).length === 0 &&
        Object.keys(existingConfig).length === 0;
      await writeAudit({
        category: "security",
        action: wasNew
          ? "drop_source.credentials.saved"
          : "drop_source.credentials.updated",
        actor_id: context.userId ?? null,
        actor_email:
          (context.claims?.email as string | undefined) ?? null,
        target_type: "drop_source",
        target_id: data.source,
        details: {
          source: data.source,
          secret_fields_set: secretFieldsSet,
          secret_fields_cleared: secretFieldsCleared,
          non_secret_fields_changed: nonSecretFieldsChanged,
          config_keys_changed: configKeysChanged,
        },
      });
    }

    return { ok: true, source: data.source };
  });

/**
 * Lightweight "does it look plausibly configured" check used by the UI
 * to surface a status pill next to each source. Does not call the
 * upstream API — that lives in the per-source scan flow.
 */
export const checkDropSourceReadiness = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) => z.object({ source: SOURCE_ENUM }).parse(raw))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("drop_source_settings")
      .select("credentials, config, enabled")
      .eq("source", data.source)
      .maybeSingle();
    if (error) throw error;
    const creds = (row?.credentials as Record<string, unknown> | null) ?? {};
    const missing: string[] = [];
    if (data.source === "dynadot" && !creds.api_key) missing.push("api_key");
    if (data.source === "godaddy_auctions") {
      if (!creds.api_key) missing.push("api_key");
      if (!creds.api_secret) missing.push("api_secret");
    }
    if (data.source === "sav" && !creds.api_key) missing.push("api_key");
    if (data.source === "czds") {
      if (!creds.username) missing.push("username");
      if (!creds.password) missing.push("password");
      if (!creds.approved_tlds) missing.push("approved_tlds");
    }
    return {
      ok: missing.length === 0,
      enabled: row?.enabled ?? false,
      missing,
    };
  });

/**
 * One-shot maintenance action used both for the initial at-rest migration
 * and for completing a key rotation. In one pass it:
 *
 *   1. Encrypts any secret-shaped field still stored as plaintext (legacy
 *      rows from before at-rest encryption shipped).
 *   2. Re-wraps any encrypted field that was written with a *legacy* key
 *      (kid != current primary) so all ciphertext is now bound to the new
 *      CREDENTIAL_ENCRYPTION_KEY.
 *
 * Idempotent — rows already encrypted under the primary key are skipped.
 * Legacy keys stay configured in CREDENTIAL_ENCRYPTION_KEYS_OLD until this
 * runs cleanly; after that they can be removed.
 */
export type ReencryptSummaryEntry = {
  source: DropSourceId;
  fields: string[];
  reasons: Record<string, "plaintext" | "rotated">;
};
import type { VerificationReport } from "@/lib/reencrypt-verify.server";
export type ReencryptSummary = {
  scanned: number;
  updatedRows: number;
  updatedFields: number;
  primaryKid: string;
  legacyKids: string[];
  details: ReencryptSummaryEntry[];
  dryRun: boolean;
  verification: VerificationReport | null;
  verificationError: string | null;
};


const reencryptInputSchema = z
  .object({ dryRun: z.boolean().optional() })
  .optional();

export const reencryptPlaintextCredentials = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) => reencryptInputSchema.parse(data) ?? {})
  .handler(async ({ data, context }): Promise<ReencryptSummary> => {
    const dryRun = data?.dryRun === true;
    if (!process.env.CREDENTIAL_ENCRYPTION_KEY) {
      throw new Error(
        "CREDENTIAL_ENCRYPTION_KEY is not configured — cannot re-encrypt credentials.",
      );
    }
    const primaryKid = await getPrimaryKid();
    const allKids = await listConfiguredKids();
    const legacyKids = allKids.filter((k) => k.role === "legacy").map((k) => k.kid);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rowsData, error } = await supabaseAdmin
      .from("drop_source_settings")
      .select("source, credentials");
    if (error) throw error;

    const rows = rowsData ?? [];
    const details: ReencryptSummaryEntry[] = [];
    let updatedRows = 0;
    let updatedFields = 0;

    for (const row of rows) {
      const creds = (row.credentials as Record<string, unknown> | null) ?? {};
      const next: Record<string, unknown> = { ...creds };
      const touched: string[] = [];
      const reasons: Record<string, "plaintext" | "rotated"> = {};
      for (const key of SECRET_KEYS) {
        const v = creds[key];
        if (typeof v === "string" && v.length > 0 && !isEncrypted(v)) {
          if (!dryRun) next[key] = await encryptSecret(v);
          touched.push(key);
          reasons[key] = "plaintext";
          continue;
        }
        if (isEncrypted(v)) {
          const currentKid = kidOf(v);
          if (currentKid === primaryKid) continue;
          if (!dryRun) {
            const plain = await decryptSecret(v);
            if (plain === null) {
              throw new Error(
                `Failed to decrypt ${row.source}.${key} (kid=${currentKid ?? "v1"}). ` +
                  `Add the previous key to CREDENTIAL_ENCRYPTION_KEYS_OLD before rotating.`,
              );
            }
            next[key] = await encryptSecret(plain);
          }
          touched.push(key);
          reasons[key] = "rotated";
        }
      }
      if (touched.length > 0) {
        if (!dryRun) {
          const { error: upErr } = await supabaseAdmin
            .from("drop_source_settings")
            .update({ credentials: next as never })
            .eq("source", row.source);
          if (upErr) throw upErr;
        }
        updatedRows++;
        updatedFields += touched.length;
        details.push({
          source: row.source as DropSourceId,
          fields: touched,
          reasons,
        });
      }
    }

    // Post-run verification: re-decrypt every touched field to confirm the
    // stored envelopes are valid before we return success.
    let verification: VerificationReport | null = null;
    let verificationError: string | null = null;
    if (!dryRun && updatedRows > 0) {
      try {
        const { verifyReencryptedSources } = await import(
          "@/lib/reencrypt-verify.server"
        );
        const touched = Array.from(new Set(details.map((d) => d.source)));
        verification = await verifyReencryptedSources(touched, primaryKid);
        if (!verification.ok) {
          verificationError = `Verification failed: ${verification.failedFields} field(s) across ${verification.sources.filter((s) => !s.ok).length} source(s) did not decrypt cleanly.`;
        }
      } catch (e) {
        verificationError =
          `Verification threw: ${(e as Error).message || "unknown error"}`;
      }
    }

    {
      const { writeAudit } = await import("./audit.server");
      const action = verificationError
        ? "drop_source.credentials.reencrypt_verification_failed"
        : dryRun
          ? "drop_source.credentials.reencrypt_previewed"
          : "drop_source.credentials.reencrypted";
      await writeAudit({
        category: "security",
        action,
        actor_id: context.userId ?? null,
        actor_email: (context.claims?.email as string | undefined) ?? null,
        target_type: "drop_source",
        target_id: null,
        details: {
          dry_run: dryRun,
          scanned: rows.length,
          updated_rows: updatedRows,
          updated_fields: updatedFields,
          primary_kid: primaryKid,
          legacy_kids: legacyKids,
          per_source: details.map((d) => ({
            source: d.source,
            fields: d.fields,
            reasons: d.reasons,
          })),
          verification,
          verification_error: verificationError,
        },
      });
    }

    if (verificationError) {
      throw new Error(verificationError);
    }

    return {
      scanned: rows.length,
      updatedRows,
      updatedFields,
      primaryKid,
      legacyKids,
      details,
      dryRun,
      verification,
      verificationError,
    };
  });



