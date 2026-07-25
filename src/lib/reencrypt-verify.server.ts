/**
 * Post-re-encryption verification.
 *
 * After a real re-encryption run, we re-read the affected rows and try to
 * decrypt every stored secret field. This catches:
 *   - fields we thought we encrypted but were left as plaintext
 *   - envelopes stamped with a `kid` that isn't the current primary
 *   - envelopes that fail to decrypt under any configured key (would happen
 *     if the crypto config changed mid-run)
 *
 * Verification NEVER returns plaintext to the caller — it only reports
 * whether each field could be decrypted and matches the primary kid.
 */
import {
  decryptSecret,
  isEncrypted,
  kidOf,
} from "@/lib/credential-crypto.server";

const SECRET_KEYS = ["api_key", "api_secret", "password"] as const;

export type VerificationFieldResult = {
  field: string;
  ok: boolean;
  kid: string | null;
  error?: "not_encrypted" | "decrypt_failed" | "empty_plaintext" | "kid_mismatch";
};

export type VerificationSourceResult = {
  source: string;
  ok: boolean;
  fields: VerificationFieldResult[];
};

export type VerificationReport = {
  ok: boolean;
  checkedSources: number;
  checkedFields: number;
  failedFields: number;
  primaryKid: string;
  sources: VerificationSourceResult[];
};

export async function verifyReencryptedSources(
  sources: string[],
  primaryKid: string,
): Promise<VerificationReport> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const results: VerificationSourceResult[] = [];
  let checkedFields = 0;
  let failedFields = 0;

  for (const source of sources) {
    const { data: row, error } = await supabaseAdmin
      .from("drop_source_settings")
      .select("credentials")
      .eq("source", source)
      .maybeSingle();
    if (error) throw error;

    const creds = (row?.credentials as Record<string, unknown> | null) ?? {};
    const fields: VerificationFieldResult[] = [];
    let srcOk = true;

    for (const key of SECRET_KEYS) {
      const v = creds[key];
      if (typeof v !== "string" || v.length === 0) continue;
      checkedFields += 1;

      if (!isEncrypted(v)) {
        failedFields += 1;
        srcOk = false;
        fields.push({ field: key, ok: false, kid: null, error: "not_encrypted" });
        continue;
      }

      const currentKid = kidOf(v);
      try {
        const plain = await decryptSecret(v);
        if (plain === null) {
          failedFields += 1;
          srcOk = false;
          fields.push({ field: key, ok: false, kid: currentKid, error: "decrypt_failed" });
          continue;
        }
        if (plain.length === 0) {
          failedFields += 1;
          srcOk = false;
          fields.push({ field: key, ok: false, kid: currentKid, error: "empty_plaintext" });
          continue;
        }
        if (currentKid !== primaryKid) {
          failedFields += 1;
          srcOk = false;
          fields.push({ field: key, ok: false, kid: currentKid, error: "kid_mismatch" });
          continue;
        }
        fields.push({ field: key, ok: true, kid: currentKid });
      } catch {
        failedFields += 1;
        srcOk = false;
        fields.push({ field: key, ok: false, kid: currentKid, error: "decrypt_failed" });
      }
    }

    results.push({ source, ok: srcOk, fields });
  }

  return {
    ok: failedFields === 0,
    checkedSources: sources.length,
    checkedFields,
    failedFields,
    primaryKid,
    sources: results,
  };
}
