/**
 * CZDS readiness check — admin-only verification that:
 *   1. Credentials are present in drop_source_settings.
 *   2. The stored password envelope decrypts under a currently-configured
 *      encryption key (surfaces plaintext / unknown-kid / bad ciphertext).
 *   3. CZDS authentication (username + decrypted password) succeeds.
 *   4. A test API call (the /downloads/links endpoint) returns 2xx with the
 *      bearer token, proving end-to-end reachability.
 *
 * No secret material ever leaves the server. The result is a structured list
 * of checks with pass / warn / fail statuses and human-readable messages
 * suitable for rendering on /admin/czds-status. Every run writes a
 * `czds.readiness_check` entry to the audit log.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/require-admin";

const AUTH_URL = "https://account-api.icann.org/api/authenticate";
const DOWNLOAD_LINKS_URL = "https://czds-api.icann.org/czds/downloads/links";

export type CzdsReadinessCheckStatus = "pass" | "warn" | "fail" | "skipped";

export type CzdsReadinessCheck = {
  id:
    | "credentials_present"
    | "password_encrypted"
    | "password_decrypts"
    | "czds_authenticate"
    | "czds_test_connection";
  label: string;
  status: CzdsReadinessCheckStatus;
  message: string;
  /** Optional additional non-sensitive detail (kid, latency, etc). */
  detail?: string;
};

export type CzdsReadinessResult = {
  overall: "pass" | "warn" | "fail";
  checks: CzdsReadinessCheck[];
  checkedAt: string;
  /** Total wall-clock for the network portion. */
  durationMs: number;
};

export const runCzdsReadinessCheck = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<CzdsReadinessResult> => {
    const started = Date.now();
    const checks: CzdsReadinessCheck[] = [];

    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const {
      decryptSecret,
      isEncrypted,
      kidOf,
      listConfiguredKids,
    } = await import("@/lib/credential-crypto.server");

    const { data: settings } = await supabaseAdmin
      .from("drop_source_settings")
      .select("credentials")
      .eq("source", "czds")
      .maybeSingle();

    const creds = (settings?.credentials as Record<string, unknown> | null) ?? {};
    const username = typeof creds.username === "string" ? creds.username.trim() : "";
    const passwordField = creds.password;

    // 1. Credentials present
    if (!username || passwordField == null || passwordField === "") {
      const missing = [
        !username ? "username" : null,
        !passwordField ? "password" : null,
      ].filter(Boolean);
      checks.push({
        id: "credentials_present",
        label: "Credentials configured",
        status: "fail",
        message: `Missing ${missing.join(", ")} in the CZDS credentials panel.`,
      });
      const result: CzdsReadinessResult = {
        overall: "fail",
        checks: withSkipped(checks, [
          "password_encrypted",
          "password_decrypts",
          "czds_authenticate",
          "czds_test_connection",
        ]),
        checkedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
      };
      await recordAudit(context, result);
      return result;
    }
    checks.push({
      id: "credentials_present",
      label: "Credentials configured",
      status: "pass",
      message: `Username set (${username.length} chars); password stored.`,
    });

    // 2. Password envelope shape
    const configuredKids = await listConfiguredKids();
    if (typeof passwordField === "string") {
      checks.push({
        id: "password_encrypted",
        label: "Password encrypted at rest",
        status: "warn",
        message:
          "Stored as plaintext. Run 'Re-encrypt legacy credentials' to wrap it with the current key.",
      });
    } else if (!isEncrypted(passwordField)) {
      checks.push({
        id: "password_encrypted",
        label: "Password encrypted at rest",
        status: "fail",
        message: "Password value is not a recognized encryption envelope.",
      });
    } else {
      const kid = kidOf(passwordField);
      const known = kid ? configuredKids.find((k) => k.kid === kid) : null;
      if (!kid) {
        checks.push({
          id: "password_encrypted",
          label: "Password encrypted at rest",
          status: "warn",
          message:
            "Legacy v1 envelope (no key id). Re-encrypt to tag it with the current key.",
        });
      } else if (!known) {
        checks.push({
          id: "password_encrypted",
          label: "Password encrypted at rest",
          status: "fail",
          message:
            `Envelope tagged with kid ${kid}, which is not currently configured. ` +
            `Add it to CREDENTIAL_ENCRYPTION_KEYS_OLD or restore the key.`,
        });
      } else {
        checks.push({
          id: "password_encrypted",
          label: "Password encrypted at rest",
          status: "pass",
          message: `AES-256-GCM (v2) under ${known.role} key.`,
          detail: `kid ${kid}`,
        });
      }
    }

    // 3. Decrypt
    let password: string | null = null;
    try {
      password = await decryptSecret(passwordField);
    } catch (e) {
      password = null;
      checks.push({
        id: "password_decrypts",
        label: "Password decrypts",
        status: "fail",
        message:
          e instanceof Error
            ? `Decryption threw: ${e.message}`
            : "Decryption threw an unknown error.",
      });
    }
    if (password === null && !checks.find((c) => c.id === "password_decrypts")) {
      checks.push({
        id: "password_decrypts",
        label: "Password decrypts",
        status: "fail",
        message:
          "No configured encryption key can decrypt the stored password.",
      });
    } else if (password !== null) {
      checks.push({
        id: "password_decrypts",
        label: "Password decrypts",
        status: "pass",
        message: `Recovered ${password.length}-character secret in-memory.`,
      });
    }

    if (!password) {
      const result: CzdsReadinessResult = {
        overall: "fail",
        checks: withSkipped(checks, ["czds_authenticate", "czds_test_connection"]),
        checkedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
      };
      await recordAudit(context, result);
      return result;
    }

    // 4. Authenticate
    const authStart = Date.now();
    let token: string | null = null;
    try {
      const res = await fetch(AUTH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        checks.push({
          id: "czds_authenticate",
          label: "CZDS authentication",
          status: "fail",
          message: `Auth returned ${res.status} ${res.statusText}.`,
          detail: redactBody(body),
        });
      } else {
        const json = (await res.json().catch(() => null)) as
          | { accessToken?: string }
          | null;
        if (!json?.accessToken) {
          checks.push({
            id: "czds_authenticate",
            label: "CZDS authentication",
            status: "fail",
            message: "Auth response missing accessToken.",
          });
        } else {
          token = json.accessToken;
          checks.push({
            id: "czds_authenticate",
            label: "CZDS authentication",
            status: "pass",
            message: `Bearer token issued in ${Date.now() - authStart} ms.`,
          });
        }
      }
    } catch (e) {
      checks.push({
        id: "czds_authenticate",
        label: "CZDS authentication",
        status: "fail",
        message:
          e instanceof Error ? `Network error: ${e.message}` : "Network error.",
      });
    }

    if (!token) {
      const result: CzdsReadinessResult = {
        overall: "fail",
        checks: withSkipped(checks, ["czds_test_connection"]),
        checkedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
      };
      await recordAudit(context, result);
      return result;
    }

    // 5. Test connection: /downloads/links
    const linkStart = Date.now();
    try {
      const res = await fetch(DOWNLOAD_LINKS_URL, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        checks.push({
          id: "czds_test_connection",
          label: "CZDS test API call",
          status: "fail",
          message: `/downloads/links returned ${res.status} ${res.statusText}.`,
          detail: redactBody(body),
        });
      } else {
        const json = (await res.json().catch(() => null)) as unknown;
        const linkCount = Array.isArray(json) ? json.length : 0;
        checks.push({
          id: "czds_test_connection",
          label: "CZDS test API call",
          status: linkCount > 0 ? "pass" : "warn",
          message:
            linkCount > 0
              ? `/downloads/links returned ${linkCount} zone link${linkCount === 1 ? "" : "s"} in ${Date.now() - linkStart} ms.`
              : "Authenticated but no zone links are currently available. TLD approvals may still be pending.",
        });
      }
    } catch (e) {
      checks.push({
        id: "czds_test_connection",
        label: "CZDS test API call",
        status: "fail",
        message:
          e instanceof Error ? `Network error: ${e.message}` : "Network error.",
      });
    }

    const overall = deriveOverall(checks);
    const result: CzdsReadinessResult = {
      overall,
      checks,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
    };
    await recordAudit(context, result);
    return result;
  });

function withSkipped(
  checks: CzdsReadinessCheck[],
  skipped: CzdsReadinessCheck["id"][],
): CzdsReadinessCheck[] {
  const labels: Record<CzdsReadinessCheck["id"], string> = {
    credentials_present: "Credentials configured",
    password_encrypted: "Password encrypted at rest",
    password_decrypts: "Password decrypts",
    czds_authenticate: "CZDS authentication",
    czds_test_connection: "CZDS test API call",
  };
  const seen = new Set(checks.map((c) => c.id));
  for (const id of skipped) {
    if (seen.has(id)) continue;
    checks.push({
      id,
      label: labels[id],
      status: "skipped",
      message: "Skipped because an earlier check failed.",
    });
  }
  return checks;
}

function deriveOverall(
  checks: CzdsReadinessCheck[],
): CzdsReadinessResult["overall"] {
  if (checks.some((c) => c.status === "fail")) return "fail";
  if (checks.some((c) => c.status === "warn")) return "warn";
  return "pass";
}

/** Trim provider bodies to avoid leaking anything unexpected into logs. */
function redactBody(body: string): string {
  return body.slice(0, 160).replace(/\s+/g, " ").trim();
}

async function recordAudit(
  context: unknown,
  result: CzdsReadinessResult,
): Promise<void> {
  const ctx = (context ?? {}) as {
    userId?: string;
    claims?: { email?: string };
  };
  const { writeAudit } = await import("@/lib/audit.server");
  await writeAudit({
    category: "security",
    action: "czds.readiness_check",
    actor_id: ctx.userId ?? null,
    actor_email: ctx.claims?.email ?? null,
    target_type: "drop_source",
    target_id: "czds",
    details: {
      overall: result.overall,
      duration_ms: result.durationMs,
      checks: result.checks.map((c) => ({
        id: c.id,
        status: c.status,
      })),
    },
  });
}
