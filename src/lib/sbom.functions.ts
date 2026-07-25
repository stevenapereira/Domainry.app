import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type SbomSnapshotRow = {
  id: string;
  commit_sha: string;
  ref: string | null;
  actor: string | null;
  event_name: string | null;
  workflow_run_url: string | null;
  component_count: number;
  added_count: number;
  removed_count: number;
  changed_count: number;
  violation_count: number;
  new_cve_count: number;
  created_at: string;
  signature_verified: boolean | null;
  signature_status: string | null;
  signature_error: string | null;
  signature_verified_at: string | null;
  sbom_sha256: string | null;
  cosign_certificate_identity: string | null;
  cosign_certificate_issuer: string | null;
  github_repository: string | null;
};


export type SbomDiffComponent = { name: string; version: string; purl?: string };
export type SbomDiffChanged = { name: string; from: string; to: string; purl?: string };
export type SbomViolation = {
  name: string;
  version?: string;
  from?: string;
  to?: string;
  kind: "added" | "upgraded";
  severity: "high" | "critical";
};
export type SbomNewCve = { name: string; severities: string[] };

export type SbomSnapshotDetail = SbomSnapshotRow & {
  diff: {
    added?: SbomDiffComponent[];
    removed?: SbomDiffComponent[];
    changed?: SbomDiffChanged[];
    violations?: SbomViolation[];
  };
  new_cves: SbomNewCve[];
  advisories: Record<string, { severity: string }[]>;
};

async function assertAdminOrAuditor(supabase: any, userId: string) {
  const [{ data: admin }, { data: auditor }] = await Promise.all([
    supabase.rpc("has_role", { _user_id: userId, _role: "admin" }),
    supabase.rpc("has_role", { _user_id: userId, _role: "auditor" }),
  ]);
  if (!admin && !auditor) throw new Error("Forbidden");
}

export const listSbomSnapshots = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SbomSnapshotRow[]> => {
    await assertAdminOrAuditor(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("sbom_snapshots")
      .select(
        "id, commit_sha, ref, actor, event_name, workflow_run_url, component_count, added_count, removed_count, changed_count, violation_count, new_cves, created_at, signature_verified, signature_status, signature_error, signature_verified_at, sbom_sha256, cosign_certificate_identity, cosign_certificate_issuer, github_repository",
      )
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => {
      const cves = Array.isArray((r as { new_cves?: unknown }).new_cves)
        ? ((r as { new_cves: unknown[] }).new_cves as unknown[])
        : [];
      const { new_cves: _drop, ...rest } = r as Record<string, unknown>;
      return { ...(rest as unknown as Omit<SbomSnapshotRow, "new_cve_count">), new_cve_count: cves.length };
    });
  });

export const getSbomSnapshot = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { commitSha: string }) => data)
  .handler(async ({ context, data }): Promise<SbomSnapshotDetail | null> => {
    await assertAdminOrAuditor(context.supabase, context.userId);
    const { data: row, error } = await context.supabase
      .from("sbom_snapshots")
      .select("*")
      .eq("commit_sha", data.commitSha)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return null;
    const r = row as Record<string, unknown>;
    const cves = Array.isArray(r.new_cves) ? (r.new_cves as SbomNewCve[]) : [];
    return {
      id: r.id as string,
      commit_sha: r.commit_sha as string,
      ref: (r.ref as string) ?? null,
      actor: (r.actor as string) ?? null,
      event_name: (r.event_name as string) ?? null,
      workflow_run_url: (r.workflow_run_url as string) ?? null,
      component_count: r.component_count as number,
      added_count: r.added_count as number,
      removed_count: r.removed_count as number,
      changed_count: r.changed_count as number,
      violation_count: r.violation_count as number,
      new_cve_count: cves.length,
      created_at: r.created_at as string,
      signature_verified: (r.signature_verified as boolean | null) ?? null,
      signature_status: (r.signature_status as string | null) ?? null,
      signature_error: (r.signature_error as string | null) ?? null,
      signature_verified_at: (r.signature_verified_at as string | null) ?? null,
      sbom_sha256: (r.sbom_sha256 as string | null) ?? null,
      cosign_certificate_identity: (r.cosign_certificate_identity as string | null) ?? null,
      cosign_certificate_issuer: (r.cosign_certificate_issuer as string | null) ?? null,
      github_repository: (r.github_repository as string | null) ?? null,
      diff: (r.diff as SbomSnapshotDetail["diff"]) ?? {},
      new_cves: cves,
      advisories: (r.advisories as Record<string, { severity: string }[]>) ?? {},
    };
  });

