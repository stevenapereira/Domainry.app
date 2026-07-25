/**
 * Background/batched re-encryption of `drop_source_settings.credentials`.
 *
 * The synchronous entry point (`reencryptPlaintextCredentials`) processes
 * every row inside one admin request. That's fine for the current 4-source
 * table, but ties the whole run to a single request/response cycle and would
 * time out if the credential surface grows.
 *
 * This module implements a job-oriented flow:
 *   1. `startReencryptJob({ dryRun })` snapshots the row list and inserts a
 *      `credential_reencrypt_jobs` row with `status='running'`.
 *   2. `processReencryptJobBatch({ jobId, batchSize })` processes up to
 *      `batchSize` sources per call, updating progress and returning the
 *      current job snapshot. The client loops (or polls) until
 *      `status !== 'running'`.
 *   3. `getReencryptJob({ jobId })` returns the latest snapshot for polling.
 *
 * Every run — dry or real — writes exactly one audit entry when it
 * terminates, matching the shape of the synchronous path.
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
type DropSourceId = z.infer<typeof SOURCE_ENUM>;

const SECRET_KEYS = ["api_key", "api_secret", "password"] as const;

export type ReencryptJobDetailEntry = {
  source: DropSourceId;
  fields: string[];
  reasons: Record<string, "plaintext" | "rotated">;
};

export type ReencryptJobStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

import type { VerificationReport } from "@/lib/reencrypt-verify.server";

export type ReencryptJob = {
  id: string;
  status: ReencryptJobStatus;
  dryRun: boolean;
  totalRows: number;
  processedRows: number;
  updatedRows: number;
  updatedFields: number;
  primaryKid: string | null;
  legacyKids: string[];
  pendingSources: DropSourceId[];
  details: ReencryptJobDetailEntry[];
  verification: VerificationReport | null;
  error: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

type JobRow = {
  id: string;
  status: ReencryptJobStatus;
  dry_run: boolean;
  total_rows: number;
  processed_rows: number;
  updated_rows: number;
  updated_fields: number;
  primary_kid: string | null;
  legacy_kids: string[] | null;
  pending_sources: string[] | null;
  details: unknown;
  verification: unknown;
  error: string | null;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
};

function toJob(row: JobRow): ReencryptJob {
  return {
    id: row.id,
    status: row.status,
    dryRun: row.dry_run,
    totalRows: row.total_rows,
    processedRows: row.processed_rows,
    updatedRows: row.updated_rows,
    updatedFields: row.updated_fields,
    primaryKid: row.primary_kid,
    legacyKids: row.legacy_kids ?? [],
    pendingSources: (row.pending_sources ?? []) as DropSourceId[],
    details: (Array.isArray(row.details) ? row.details : []) as ReencryptJobDetailEntry[],
    verification: (row.verification ?? null) as VerificationReport | null,
    error: row.error,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}


async function assertCryptoConfigured() {
  if (!process.env.CREDENTIAL_ENCRYPTION_KEY) {
    throw new Error(
      "CREDENTIAL_ENCRYPTION_KEY is not configured — cannot re-encrypt credentials.",
    );
  }
}

export const startReencryptJob = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z.object({ dryRun: z.boolean().optional() }).parse(data ?? {}),
  )
  .handler(async ({ data, context }): Promise<ReencryptJob> => {
    await assertCryptoConfigured();
    const dryRun = data.dryRun === true;
    const primaryKid = await getPrimaryKid();
    const legacyKids = (await listConfiguredKids())
      .filter((k) => k.role === "legacy")
      .map((k) => k.kid);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error: listErr } = await supabaseAdmin
      .from("drop_source_settings")
      .select("source");
    if (listErr) throw listErr;

    const sources = (rows ?? []).map((r) => r.source as DropSourceId);

    const { data: inserted, error: insertErr } = await supabaseAdmin
      .from("credential_reencrypt_jobs")
      .insert({
        actor_id: context.userId ?? null,
        actor_email: (context.claims?.email as string | undefined) ?? null,
        dry_run: dryRun,
        status: sources.length === 0 ? "completed" : "running",
        total_rows: sources.length,
        processed_rows: 0,
        updated_rows: 0,
        updated_fields: 0,
        primary_kid: primaryKid,
        legacy_kids: legacyKids,
        pending_sources: sources,
        details: [],
        finished_at: sources.length === 0 ? new Date().toISOString() : null,
      })
      .select("*")
      .single();
    if (insertErr) throw insertErr;

    if (sources.length === 0) {
      // Nothing to scan — still audit for review.
      const { writeAudit } = await import("./audit.server");
      await writeAudit({
        category: "security",
        action: dryRun
          ? "drop_source.credentials.reencrypt_previewed"
          : "drop_source.credentials.reencrypted",
        actor_id: context.userId ?? null,
        actor_email: (context.claims?.email as string | undefined) ?? null,
        target_type: "drop_source",
        target_id: inserted.id,
        details: {
          job_id: inserted.id,
          batched: true,
          dry_run: dryRun,
          scanned: 0,
          updated_rows: 0,
          updated_fields: 0,
          primary_kid: primaryKid,
          legacy_kids: legacyKids,
          per_source: [],
        },
      });
    }

    return toJob(inserted as JobRow);
  });

export const getReencryptJob = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z.object({ jobId: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data }): Promise<ReencryptJob> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("credential_reencrypt_jobs")
      .select("*")
      .eq("id", data.jobId)
      .single();
    if (error) throw error;
    return toJob(row as JobRow);
  });

export const listRecentReencryptJobs = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z.object({ limit: z.number().int().min(1).max(50).optional() }).parse(data ?? {}),
  )
  .handler(async ({ data }): Promise<ReencryptJob[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("credential_reencrypt_jobs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(data.limit ?? 10);
    if (error) throw error;
    return (rows ?? []).map((r) => toJob(r as JobRow));
  });

export const processReencryptJobBatch = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        jobId: z.string().uuid(),
        batchSize: z.number().int().min(1).max(10).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<ReencryptJob> => {
    await assertCryptoConfigured();
    const batchSize = data.batchSize ?? 1;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: jobRow, error: jobErr } = await supabaseAdmin
      .from("credential_reencrypt_jobs")
      .select("*")
      .eq("id", data.jobId)
      .single();
    if (jobErr) throw jobErr;
    let job = jobRow as JobRow;

    if (job.status !== "running") {
      return toJob(job);
    }

    const pending = [...((job.pending_sources ?? []) as DropSourceId[])];
    const primaryKid = job.primary_kid ?? (await getPrimaryKid());
    const details = (Array.isArray(job.details)
      ? [...(job.details as ReencryptJobDetailEntry[])]
      : []) as ReencryptJobDetailEntry[];
    let processedRows = job.processed_rows;
    let updatedRows = job.updated_rows;
    let updatedFields = job.updated_fields;

    const slice = pending.splice(0, batchSize);

    try {
      for (const source of slice) {
        const { data: row, error: rowErr } = await supabaseAdmin
          .from("drop_source_settings")
          .select("source, credentials")
          .eq("source", source)
          .maybeSingle();
        if (rowErr) throw rowErr;

        processedRows += 1;
        if (!row) continue;

        const creds = (row.credentials as Record<string, unknown> | null) ?? {};
        const next: Record<string, unknown> = { ...creds };
        const touched: string[] = [];
        const reasons: Record<string, "plaintext" | "rotated"> = {};

        for (const key of SECRET_KEYS) {
          const v = creds[key];
          if (typeof v === "string" && v.length > 0 && !isEncrypted(v)) {
            if (!job.dry_run) next[key] = await encryptSecret(v);
            touched.push(key);
            reasons[key] = "plaintext";
            continue;
          }
          if (isEncrypted(v)) {
            const currentKid = kidOf(v);
            if (currentKid === primaryKid) continue;
            if (!job.dry_run) {
              const plain = await decryptSecret(v);
              if (plain === null) {
                throw new Error(
                  `Failed to decrypt ${source}.${key} (kid=${currentKid ?? "v1"}). ` +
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
          if (!job.dry_run) {
            const { error: upErr } = await supabaseAdmin
              .from("drop_source_settings")
              .update({ credentials: next as never })
              .eq("source", source);
            if (upErr) throw upErr;
          }
          updatedRows += 1;
          updatedFields += touched.length;
          details.push({ source, fields: touched, reasons });
        }
      }
    } catch (err) {
      const message = (err as Error).message || "Batch failed";
      const { data: failed } = await supabaseAdmin
        .from("credential_reencrypt_jobs")
        .update({
          status: "failed",
          processed_rows: processedRows,
          updated_rows: updatedRows,
          updated_fields: updatedFields,
          pending_sources: pending,
          details,
          error: message,
          updated_at: new Date().toISOString(),
          finished_at: new Date().toISOString(),
        })
        .eq("id", job.id)
        .select("*")
        .single();

      const { writeAudit } = await import("./audit.server");
      await writeAudit({
        category: "security",
        action: "drop_source.credentials.reencrypt_failed",
        actor_id: context.userId ?? null,
        actor_email: (context.claims?.email as string | undefined) ?? null,
        target_type: "drop_source",
        target_id: job.id,
        details: {
          job_id: job.id,
          batched: true,
          dry_run: job.dry_run,
          scanned: processedRows,
          updated_rows: updatedRows,
          updated_fields: updatedFields,
          primary_kid: primaryKid,
          legacy_kids: job.legacy_kids ?? [],
          per_source: details,
          error: message,
        },
      });

      return toJob((failed ?? job) as JobRow);
    }

    const done = pending.length === 0;

    // On the final batch of a real (non-dry-run) job that actually wrote
    // something, re-read every touched source and confirm the stored
    // envelopes still decrypt under the current primary key. If any field
    // fails, mark the whole job as failed so the admin sees it before
    // continuing.
    let verification: VerificationReport | null = null;
    let verificationError: string | null = null;
    if (done && !job.dry_run && updatedRows > 0) {
      try {
        const { verifyReencryptedSources } = await import(
          "@/lib/reencrypt-verify.server"
        );
        const touchedSources = Array.from(new Set(details.map((d) => d.source)));
        verification = await verifyReencryptedSources(touchedSources, primaryKid);
        if (!verification.ok) {
          verificationError = `Verification failed: ${verification.failedFields} field(s) across ${verification.sources.filter((s) => !s.ok).length} source(s) did not decrypt cleanly.`;
        }
      } catch (e) {
        verificationError =
          `Verification threw: ${(e as Error).message || "unknown error"}`;
      }
    }

    const terminalStatus: ReencryptJobStatus = done
      ? verificationError
        ? "failed"
        : "completed"
      : "running";

    const { data: updated, error: updErr } = await supabaseAdmin
      .from("credential_reencrypt_jobs")
      .update({
        status: terminalStatus,
        processed_rows: processedRows,
        updated_rows: updatedRows,
        updated_fields: updatedFields,
        pending_sources: pending,
        details,
        verification: verification as never,
        error: verificationError,
        updated_at: new Date().toISOString(),
        finished_at: done ? new Date().toISOString() : null,
      })
      .eq("id", job.id)
      .select("*")
      .single();
    if (updErr) throw updErr;
    job = updated as JobRow;

    if (done) {
      const { writeAudit } = await import("./audit.server");
      const action = verificationError
        ? "drop_source.credentials.reencrypt_verification_failed"
        : job.dry_run
          ? "drop_source.credentials.reencrypt_previewed"
          : "drop_source.credentials.reencrypted";
      await writeAudit({
        category: "security",
        action,
        actor_id: context.userId ?? null,
        actor_email: (context.claims?.email as string | undefined) ?? null,
        target_type: "drop_source",
        target_id: job.id,
        details: {
          job_id: job.id,
          batched: true,
          dry_run: job.dry_run,
          scanned: processedRows,
          updated_rows: updatedRows,
          updated_fields: updatedFields,
          primary_kid: primaryKid,
          legacy_kids: job.legacy_kids ?? [],
          per_source: details,
          verification,
          verification_error: verificationError,
        },
      });
    }

    return toJob(job);
  });

