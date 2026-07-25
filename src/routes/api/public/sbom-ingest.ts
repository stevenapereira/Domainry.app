import { createFileRoute } from "@tanstack/react-router";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

// CI posts the SBOM + diff + audit payload here after each build so the
// admin dashboard can render historical component and CVE deltas.
// Auth is HMAC-SHA256 over the raw body using SBOM_INGEST_SECRET.

type IngestPayload = {
  commit_sha: string;
  ref?: string | null;
  actor?: string | null;
  event_name?: string | null;
  workflow_run_id?: string | null;
  workflow_run_url?: string | null;
  github_repository?: string | null;
  sbom_sha256?: string | null;
  signature_verified?: boolean | null;
  signature_status?: string | null;
  signature_error?: string | null;
  cosign_certificate_identity?: string | null;
  cosign_certificate_issuer?: string | null;
  sbom: { components?: Array<Record<string, unknown>> };
  diff: {
    added?: unknown[];
    removed?: unknown[];
    changed?: unknown[];
    violations?: unknown[];
  };
  audit?: unknown;
};


function verifySignature(body: string, sig: string | null, secret: string): boolean {
  if (!sig) return false;
  const clean = sig.startsWith("sha256=") ? sig.slice(7) : sig;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  const a = Buffer.from(clean, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function normalizeComponents(sbom: IngestPayload["sbom"]) {
  const list = Array.isArray(sbom?.components) ? sbom.components : [];
  return list
    .map((c) => ({
      name: String((c as { name?: unknown }).name ?? ""),
      version: String((c as { version?: unknown }).version ?? ""),
      purl: String((c as { purl?: unknown }).purl ?? ""),
      licenses: Array.isArray((c as { licenses?: unknown }).licenses)
        ? (c as { licenses: unknown[] }).licenses
            .map((l) => {
              if (typeof l !== "object" || !l) return null;
              const entry = l as { expression?: string; license?: { id?: string; name?: string } };
              return entry.expression ?? entry.license?.id ?? entry.license?.name ?? null;
            })
            .filter(Boolean)
        : [],
    }))
    .filter((c) => c.name);
}

function extractAdvisories(audit: unknown): Record<string, { severity: string }[]> {
  if (!audit || typeof audit !== "object") return {};
  const out: Record<string, { severity: string }[]> = {};
  const push = (name: unknown, severity: unknown) => {
    if (!name || !severity) return;
    const n = String(name);
    const s = String(severity).toLowerCase();
    if (!out[n]) out[n] = [];
    out[n].push({ severity: s });
  };
  const raw = audit as Record<string, unknown>;
  const source =
    (raw.advisories as Record<string, unknown> | undefined) ??
    (raw.vulnerabilities as Record<string, unknown> | undefined) ??
    raw;
  if (Array.isArray(source)) {
    for (const a of source) {
      if (a && typeof a === "object") {
        const v = a as Record<string, unknown>;
        push(v.module_name ?? v.package ?? v.name, v.severity);
      }
    }
  } else if (source && typeof source === "object") {
    for (const [k, v] of Object.entries(source)) {
      if (v && typeof v === "object") {
        const val = v as Record<string, unknown>;
        push(val.module_name ?? val.package ?? val.name ?? k, val.severity);
        if (Array.isArray(val.via)) {
          for (const via of val.via) {
            if (via && typeof via === "object") {
              const ve = via as Record<string, unknown>;
              push(ve.name, ve.severity);
            }
          }
        }
      }
    }
  }
  return out;
}

export const Route = createFileRoute("/api/public/sbom-ingest")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const secret = process.env.SBOM_INGEST_SECRET;
        if (!secret) return new Response("Not configured", { status: 503 });

        const raw = await request.text();
        const sig = request.headers.get("x-sbom-signature");
        if (!verifySignature(raw, sig, secret)) {
          return new Response("Invalid signature", { status: 401 });
        }

        let payload: IngestPayload;
        try {
          payload = JSON.parse(raw) as IngestPayload;
        } catch {
          return new Response("Invalid JSON", { status: 400 });
        }
        if (!payload?.commit_sha || !payload.sbom) {
          return new Response("Missing fields", { status: 400 });
        }

        const components = normalizeComponents(payload.sbom);
        const advisories = extractAdvisories(payload.audit);
        const diff = payload.diff ?? {};
        const violations = Array.isArray(diff.violations) ? diff.violations : [];

        // "New CVEs" = advisories affecting packages that were added or version-changed.
        const changedNames = new Set<string>();
        for (const a of (diff.added ?? []) as Array<{ name?: string }>) {
          if (a?.name) changedNames.add(a.name);
        }
        for (const c of (diff.changed ?? []) as Array<{ name?: string }>) {
          if (c?.name) changedNames.add(c.name);
        }
        const newCves: Array<{ name: string; severities: string[] }> = [];
        for (const name of changedNames) {
          const sevs = advisories[name];
          if (sevs?.length) {
            newCves.push({ name, severities: [...new Set(sevs.map((s) => s.severity))] });
          }
        }

        const supabase = createClient<Database>(
          process.env.SUPABASE_URL!,
          process.env.SUPABASE_SERVICE_ROLE_KEY!,
          { auth: { persistSession: false, autoRefreshToken: false } },
        );

        const { error } = await supabase
          .from("sbom_snapshots")
          .upsert(
            {
              commit_sha: payload.commit_sha,
              ref: payload.ref ?? null,
              actor: payload.actor ?? null,
              event_name: payload.event_name ?? null,
              workflow_run_id: payload.workflow_run_id ?? null,
              workflow_run_url: payload.workflow_run_url ?? null,
              component_count: components.length,
              added_count: Array.isArray(diff.added) ? diff.added.length : 0,
              removed_count: Array.isArray(diff.removed) ? diff.removed.length : 0,
              changed_count: Array.isArray(diff.changed) ? diff.changed.length : 0,
              violation_count: violations.length,
              components,
              diff: diff as any,
              advisories,
              new_cves: newCves,
              github_repository: payload.github_repository ?? null,
              sbom_sha256: payload.sbom_sha256 ?? null,
              signature_verified: payload.signature_verified ?? null,
              signature_status: payload.signature_status ?? null,
              signature_error: payload.signature_error ?? null,
              signature_verified_at:
                payload.signature_verified === true ? new Date().toISOString() : null,
              cosign_certificate_identity: payload.cosign_certificate_identity ?? null,
              cosign_certificate_issuer: payload.cosign_certificate_issuer ?? null,
            },
            { onConflict: "commit_sha" },
          );

        if (error) {
          console.error("sbom-ingest upsert failed:", error);
          return new Response(`DB error: ${error.message}`, { status: 500 });
        }

        return Response.json({ ok: true, commit_sha: payload.commit_sha });
      },
    },
  },
});
