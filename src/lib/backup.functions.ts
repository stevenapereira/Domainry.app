// Admin-only backup: exports every public table as JSON, packaged in a ZIP.
//
// Notes on scope: on Lovable Cloud we cannot run pg_dump or emit binary
// database dumps, and the actual source code / scripts live in the GitHub
// repo attached to this project — those are backed up by GitHub. This
// function covers the piece that isn't already versioned: the live
// application data plus every Supabase Storage object.
import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/require-admin";
import JSZip from "jszip";

// ---------------------------------------------------------------------------
// Checksum helpers (SHA-256, hex) — used for manifest & archive integrity.
// ---------------------------------------------------------------------------
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  const view = new Uint8Array(digest);
  let out = "";
  for (let i = 0; i < view.length; i++) {
    out += view[i].toString(16).padStart(2, "0");
  }
  return out;
}

export type ChecksumMap = Record<string, { algo: "sha256"; digest: string; bytes: number }>;

async function computeZipChecksums(zip: JSZip, exclude: string[] = []): Promise<ChecksumMap> {
  const excl = new Set(exclude);
  const map: ChecksumMap = {};
  const entries: Array<{ path: string; entry: JSZip.JSZipObject }> = [];
  zip.forEach((path, entry) => {
    if (entry.dir) return;
    if (excl.has(path)) return;
    entries.push({ path, entry });
  });
  for (const { path, entry } of entries) {
    const data = await entry.async("uint8array");
    map[path] = { algo: "sha256", digest: await sha256Hex(data), bytes: data.length };
  }
  return map;
}

export type ManifestValidation = {
  ok: boolean;
  hasManifest: boolean;
  hasChecksums: boolean;
  totalFiles: number;
  verified: number;
  missing: string[]; // in manifest but not in zip
  extra: string[]; // in zip but not in manifest
  mismatched: Array<{ path: string; expected: string; actual: string }>;
  archive?: { expected?: string; actual?: string; ok: boolean };
  manifestSummary?: {
    generated_at?: string;
    generator?: string;
    tableCount?: number;
    storageBucketCount?: number;
  };
  error?: string;
};

/**
 * Validate a backup archive's manifest and per-file checksums. Also verifies
 * the overall archive digest when `expectedArchiveDigest` is provided.
 */
export async function validateBackupArchive(
  bytes: Uint8Array,
  opts?: { expectedArchiveDigest?: string | null },
): Promise<ManifestValidation> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch (err) {
    return {
      ok: false,
      hasManifest: false,
      hasChecksums: false,
      totalFiles: 0,
      verified: 0,
      missing: [],
      extra: [],
      mismatched: [],
      error: `Invalid zip: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) {
    return {
      ok: false,
      hasManifest: false,
      hasChecksums: false,
      totalFiles: 0,
      verified: 0,
      missing: [],
      extra: [],
      mismatched: [],
      error: "manifest.json missing from archive",
    };
  }

  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(await manifestFile.async("string"));
  } catch (err) {
    return {
      ok: false,
      hasManifest: true,
      hasChecksums: false,
      totalFiles: 0,
      verified: 0,
      missing: [],
      extra: [],
      mismatched: [],
      error: `manifest.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const declared = (manifest.checksums as ChecksumMap | undefined) ?? undefined;
  const actual = await computeZipChecksums(zip, ["manifest.json"]);
  const totalFiles = Object.keys(actual).length;

  const missing: string[] = [];
  const extra: string[] = [];
  const mismatched: Array<{ path: string; expected: string; actual: string }> = [];
  let verified = 0;

  if (declared) {
    for (const path of Object.keys(declared)) {
      if (!(path in actual)) missing.push(path);
    }
    for (const path of Object.keys(actual)) {
      if (!(path in declared)) {
        extra.push(path);
        continue;
      }
      if (declared[path].digest !== actual[path].digest) {
        mismatched.push({
          path,
          expected: declared[path].digest,
          actual: actual[path].digest,
        });
      } else {
        verified++;
      }
    }
  }

  const archiveDigest = await sha256Hex(bytes);
  const expectedArchive = opts?.expectedArchiveDigest ?? null;
  const archiveOk = expectedArchive ? archiveDigest === expectedArchive : true;

  const summary = {
    generated_at: typeof manifest.generated_at === "string" ? manifest.generated_at : undefined,
    generator: typeof manifest.generator === "string" ? manifest.generator : undefined,
    tableCount: Array.isArray(manifest.tables) ? manifest.tables.length : undefined,
    storageBucketCount: Array.isArray(manifest.storage) ? manifest.storage.length : undefined,
  };

  const ok =
    !!declared &&
    missing.length === 0 &&
    mismatched.length === 0 &&
    archiveOk;

  return {
    ok,
    hasManifest: true,
    hasChecksums: !!declared,
    totalFiles,
    verified,
    missing,
    extra,
    mismatched,
    archive: {
      expected: expectedArchive ?? undefined,
      actual: archiveDigest,
      ok: archiveOk,
    },
    manifestSummary: summary,
    error: !declared
      ? "Archive predates checksum support — cannot verify integrity"
      : missing.length || mismatched.length
        ? `Integrity check failed: ${missing.length} missing, ${mismatched.length} mismatched`
        : !archiveOk
          ? "Overall archive digest does not match expected value"
          : undefined,
  };
}


// Static allow-list of tables we snapshot. Hardcoded (rather than reading
// pg_tables at runtime) so a compromised session can't add hostile tables
// and because the set changes rarely — bump it alongside new migrations.
const TABLES = [
  "affiliate_postback_logs",
  "affiliate_validation_runs",
  "analytics_events",
  "auction_events",
  "auction_notifications",
  "auctions",
  "audit_filter_presets",
  "audit_logs",
  "banner_paid_slot_audit",
  "banner_rotation_audit",
  "banner_simulator_presets",
  "bidder_bans",
  "bids",
  "blog_categories",
  "blog_news_runs",
  "blog_posts",
  "content_flags",
  "domain_category_defs",
  "domain_valuation_history",
  "domain_watches",
  "drop_clicks",
  "drop_favorites",
  "dropped_domain_checks",
  "dropped_domains",
  "faqs",
  "favorite_snapshots",
  "favorites",
  "feature_flags",
  "homepage_banner_slots",
  "homepage_banner_slots_history",
  "humbleworth_upstream_events",
  "issue_reports",
  "listing_metric_events",
  "listing_metrics",
  "listing_promotions",
  "listings",
  "loader_failure_logs",
  "marketing_pages",
  "membership_tiers",
  "messages",
  "offers",
  "orders",
  "page_visibility",
  "platform_settings",
  "profiles",
  "promotion_addons",
  "public_drops_refresh_logs",
  "rate_limits",
  "rentals",
  "sbom_snapshots",
  "seller_badges",
  "seo_reports",
  "site_content",
  "smoke_check_runs",
  "spam_keywords",
  "user_memberships",
  "user_notifications",
  "user_roles",
  "watch_alerts",
  "webhook_events",
] as const;

// Cap per table to protect memory / response size. If a table has more rows,
// the manifest flags it as truncated so the admin knows to split the job.
const ROW_CAP_PER_TABLE = 20_000;

// Storage caps. Individual objects larger than this are skipped and flagged
// in the manifest; the total bytes cap protects the worker from OOM when a
// bucket has thousands of files.
const STORAGE_MAX_OBJECT_BYTES = 25 * 1024 * 1024; // 25MB
const STORAGE_MAX_TOTAL_BYTES = 200 * 1024 * 1024; // 200MB
const STORAGE_MAX_OBJECTS_PER_BUCKET = 5_000;
const STORAGE_LIST_PAGE_SIZE = 1_000;

// Small helper to fetch a table in pages so we don't hit PostgREST's
// default 1000-row response limit.
async function dumpTable(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  table: string,
): Promise<{ rows: unknown[]; total: number; truncated: boolean }> {
  const pageSize = 1000;
  const rows: unknown[] = [];
  let total = 0;
  for (let from = 0; from < ROW_CAP_PER_TABLE; from += pageSize) {
    const to = Math.min(from + pageSize - 1, ROW_CAP_PER_TABLE - 1);
    const { data, count, error } = await admin
      .from(table)
      .select("*", { count: "exact" })
      .range(from, to);
    if (error) throw error;
    if (typeof count === "number") total = count;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return { rows, total, truncated: total > rows.length };
}

// Recursively list every object in a bucket by walking sub-"folders".
// Supabase Storage exposes a flat key space but `list()` returns entries
// with an `id` of null for prefixes. We enumerate breadth-first and stop
// at STORAGE_MAX_OBJECTS_PER_BUCKET.
async function listAllObjects(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  bucket: string,
): Promise<Array<{ path: string; size: number | null }>> {
  const out: Array<{ path: string; size: number | null }> = [];
  const stack: string[] = [""];
  while (stack.length > 0 && out.length < STORAGE_MAX_OBJECTS_PER_BUCKET) {
    const prefix = stack.pop()!;
    let offset = 0;
    // Paginate within this prefix
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { data, error } = await admin.storage.from(bucket).list(prefix, {
        limit: STORAGE_LIST_PAGE_SIZE,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) throw error;
      if (!data || data.length === 0) break;
      for (const entry of data) {
        const full = prefix ? `${prefix}/${entry.name}` : entry.name;
        // A "folder" entry has id === null and no metadata.
        if (entry.id === null) {
          stack.push(full);
        } else {
          out.push({
            path: full,
            size: entry.metadata?.size ?? null,
          });
          if (out.length >= STORAGE_MAX_OBJECTS_PER_BUCKET) break;
        }
      }
      if (data.length < STORAGE_LIST_PAGE_SIZE) break;
      offset += STORAGE_LIST_PAGE_SIZE;
    }
  }
  return out;
}

type StorageObjectSummary = {
  path: string;
  bytes: number;
  status: "included" | "skipped_too_large" | "skipped_budget" | "error";
  error?: string;
};

type StorageBucketSummary = {
  name: string;
  public: boolean;
  total_objects: number;
  included_objects: number;
  bytes: number;
  truncated: boolean;
  error?: string;
  objects: StorageObjectSummary[];
};

export type BackupResult = {
  ok: boolean;
  canceled?: boolean;
  filename: string;
  base64: string;
  bytes: number;
  createdAt: string;
  tables: Array<{
    name: string;
    rows: number;
    total: number;
    truncated: boolean;
    error?: string;
  }>;
  storage: StorageBucketSummary[];
  storedPath?: string | null;
  archiveDigest: string; // sha256 hex of the final zip bytes
  checksumCount: number; // number of per-file checksums embedded in manifest
};



export type StorageBucketSelection = {
  name: string;
  includePrefixes?: string[];
  excludePrefixes?: string[];
};

export const listStorageBuckets = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<Array<{ name: string; public: boolean }>> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.storage.listBuckets();
    if (error) throw error;
    return (data ?? []).map((b) => ({ name: b.name, public: !!b.public }));
  });

export const createBackup = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input?: {
    includeStorage?: boolean;
    storageAll?: boolean;
    storageBuckets?: StorageBucketSelection[];
    jobId?: string;
    persistToStorage?: boolean;
  }) => ({
    includeStorage: input?.includeStorage !== false,
    storageAll: input?.storageAll !== false,
    storageBuckets: Array.isArray(input?.storageBuckets) ? input!.storageBuckets : [],
    jobId: input?.jobId ?? null,
    persistToStorage: input?.persistToStorage === true,
  }))

  .handler(async ({ data, context }): Promise<BackupResult> =>
    runBackupJob(data, { userId: context.userId, claims: { email: context.claims?.email ?? null } }),
  );

export type BackupJobActor = { userId: string | null; claims: { email: string | null } | null };

export async function runBackupJob(
  data: {
    includeStorage: boolean;
    storageAll: boolean;
    storageBuckets: StorageBucketSelection[];
    jobId: string | null;
    persistToStorage: boolean;
  },
  context: BackupJobActor,
): Promise<BackupResult> {


    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");

    const jobId = data.jobId;
    async function progress(patch: {
      phase?: string;
      current_item?: string | null;
      processed_rows?: number;
      total_rows?: number;
      processed_items?: number;
      total_items?: number;
      message?: string | null;
    }) {
      if (!jobId) return;
      try {
        await supabaseAdmin
          .from("backup_progress")
          .upsert(
            { job_id: jobId, ...patch, updated_at: new Date().toISOString() },
            { onConflict: "job_id" },
          );
      } catch {
        // best effort — never fail backup because progress write failed
      }
      try {
        await supabaseAdmin.from("backup_event_log").insert({
          job_id: jobId,
          kind: "backup",
          phase: patch.phase ?? null,
          current_item: patch.current_item ?? null,
          message: patch.message ?? null,
          processed_rows: patch.processed_rows ?? null,
          total_rows: patch.total_rows ?? null,
          processed_items: patch.processed_items ?? null,
          total_items: patch.total_items ?? null,
        });
      } catch {
        // best effort — event log is advisory
      }
    }


    // Poll the shared backup_progress row for a cancel request. Cheap;
    // called between tables and between storage buckets/objects.
    async function isCanceled(): Promise<boolean> {
      if (!jobId) return false;
      try {
        const { data: row } = await supabaseAdmin
          .from("backup_progress")
          .select("cancel_requested")
          .eq("job_id", jobId)
          .maybeSingle();
        return !!(row as { cancel_requested?: boolean } | null)?.cancel_requested;
      } catch {
        return false;
      }
    }

    const zip = new JSZip();
    const dataDir = zip.folder("data")!;
    const storageDir = zip.folder("storage")!;
    const summary: BackupResult["tables"] = [];
    const createdAt = new Date().toISOString();
    let canceled = false;

    await progress({
      phase: "tables",
      total_items: TABLES.length,
      processed_items: 0,
      processed_rows: 0,
      total_rows: 0,
      current_item: null,
      message: `Exporting ${TABLES.length} tables…`,
    });

    // ---- Tables ----
    let tProcessed = 0;
    let tRows = 0;
    for (const table of TABLES) {
      if (await isCanceled()) { canceled = true; break; }
      await progress({ current_item: table, message: `Dumping ${table}…` });
      try {
        const { rows, total, truncated } = await dumpTable(supabaseAdmin, table);
        dataDir.file(`${table}.json`, JSON.stringify(rows, null, 2));
        summary.push({ name: table, rows: rows.length, total, truncated });
        tRows += rows.length;
        tProcessed += 1;
        await progress({
          processed_items: tProcessed,
          processed_rows: tRows,
          current_item: table,
          message: `${table}: ${rows.length.toLocaleString()} rows${truncated ? " (truncated)" : ""}`,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        dataDir.file(`${table}.error.txt`, message);
        summary.push({ name: table, rows: 0, total: 0, truncated: false, error: message });
        tProcessed += 1;
        await progress({
          processed_items: tProcessed,
          current_item: table,
          message: `${table} failed: ${message}`,
        });
      }
    }


    // ---- Storage buckets & objects (opt-out via includeStorage=false) ----
    const storageSummary: StorageBucketSummary[] = [];
    let totalStorageBytes = 0;
    if (!canceled && data.includeStorage) try {
      const { data: buckets, error: bErr } =
        await supabaseAdmin.storage.listBuckets();
      if (bErr) throw bErr;
      // Build per-bucket selection map when not exporting everything
      const selectionMap = new Map<string, StorageBucketSelection>();
      if (!data.storageAll) {
        for (const sel of data.storageBuckets) {
          selectionMap.set(sel.name, sel);
        }
      }
      const normalizePrefixes = (arr?: string[]) =>
        (arr ?? [])
          .map((p) => p.trim().replace(/^\/+/, ""))
          .filter((p) => p.length > 0);
      const bucketsToProcess = (buckets ?? []).filter(
        (b) => data.storageAll || selectionMap.has(b.name),
      );
      await progress({
        phase: "storage",
        current_item: null,
        processed_items: 0,
        total_items: bucketsToProcess.length,
        message: `Exporting ${bucketsToProcess.length} bucket(s)…`,
      });
      let bucketIdx = 0;
      for (const bucket of bucketsToProcess) {
        if (await isCanceled()) { canceled = true; break; }
        // Skip buckets not in the selection when "all" is off
        if (!data.storageAll && !selectionMap.has(bucket.name)) continue;

        const sel = selectionMap.get(bucket.name);
        const includes = normalizePrefixes(sel?.includePrefixes);
        const excludes = normalizePrefixes(sel?.excludePrefixes);
        const passesFilter = (path: string): boolean => {
          if (includes.length > 0 && !includes.some((p) => path === p || path.startsWith(p.endsWith("/") ? p : p + "/") || path.startsWith(p))) {
            return false;
          }
          if (excludes.some((p) => path === p || path.startsWith(p.endsWith("/") ? p : p + "/") || path.startsWith(p))) {
            return false;
          }
          return true;
        };
        const bucketDir = storageDir.folder(bucket.name)!;
        const bSummary: StorageBucketSummary = {
          name: bucket.name,
          public: !!bucket.public,
          total_objects: 0,
          included_objects: 0,
          bytes: 0,
          truncated: false,
          objects: [],
        };

        try {
          const objects = await listAllObjects(supabaseAdmin, bucket.name);
          bSummary.total_objects = objects.length;
          if (objects.length >= STORAGE_MAX_OBJECTS_PER_BUCKET) {
            bSummary.truncated = true;
          }
          let checkedForCancel = 0;
          for (const obj of objects) {
            if (checkedForCancel++ % 25 === 0 && await isCanceled()) { canceled = true; break; }
            if (!passesFilter(obj.path)) continue;
            if (totalStorageBytes >= STORAGE_MAX_TOTAL_BYTES) {
              bSummary.objects.push({
                path: obj.path,
                bytes: obj.size ?? 0,
                status: "skipped_budget",
              });
              bSummary.truncated = true;
              continue;
            }

            if (typeof obj.size === "number" && obj.size > STORAGE_MAX_OBJECT_BYTES) {
              bSummary.objects.push({
                path: obj.path,
                bytes: obj.size,
                status: "skipped_too_large",
              });
              continue;
            }
            try {
              const { data: blob, error: dErr } = await supabaseAdmin.storage
                .from(bucket.name)
                .download(obj.path);
              if (dErr || !blob) throw dErr ?? new Error("empty download");
              const bytes = new Uint8Array(await blob.arrayBuffer());
              bucketDir.file(obj.path, bytes);
              bSummary.objects.push({
                path: obj.path,
                bytes: bytes.length,
                status: "included",
              });
              bSummary.included_objects += 1;
              bSummary.bytes += bytes.length;
              totalStorageBytes += bytes.length;
              if ((bSummary.included_objects) % 5 === 0) {
                await progress({
                  current_item: `${bucket.name}/${obj.path}`,
                  message: `${bucket.name}: ${bSummary.included_objects}/${bSummary.total_objects} objects`,
                });
              }
            } catch (err) {
              bSummary.objects.push({
                path: obj.path,
                bytes: obj.size ?? 0,
                status: "error",
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }
        } catch (err) {
          bSummary.error = err instanceof Error ? err.message : String(err);
        }
        // Per-bucket manifest for easy restore
        bucketDir.file(
          "_bucket.json",
          JSON.stringify(
            { name: bucket.name, public: bSummary.public, objects: bSummary.objects },
            null,
            2,
          ),
        );
        storageSummary.push(bSummary);
        bucketIdx += 1;
        await progress({
          processed_items: bucketIdx,
          current_item: `bucket: ${bucket.name}`,
          message: `${bucket.name} done (${bSummary.included_objects}/${bSummary.total_objects} objects)`,
        });
        if (canceled) break;
      }

    } catch (err) {
      storageDir.file(
        "_error.txt",
        err instanceof Error ? err.message : String(err),
      );
    }

    if (canceled) {
      await progress({
        phase: "canceled",
        current_item: null,
        message: `Backup canceled — stopped after ${tProcessed}/${TABLES.length} table(s), ${tRows.toLocaleString()} row(s)`,
      });
      await writeAudit({
        category: "admin",
        action: "admin.backup.canceled",
        actor_id: context.userId,
        actor_email: context.claims?.email ?? null,
        target_type: "backup",
        target_id: jobId ?? "unknown",
        details: {
          tables_processed: tProcessed,
          rows_dumped: tRows,
          storage_included: data.includeStorage,
        },
      }).catch(() => undefined);
      return {
        ok: false,
        canceled: true,
        filename: "",
        base64: "",
        bytes: 0,
        createdAt,
        tables: summary,
        storage: storageSummary,
        storedPath: null,
        archiveDigest: "",
        checksumCount: 0,
      };
    }

    const manifest = {
      generated_at: createdAt,
      generator: "domainry admin backup",
      actor_id: context.userId,
      row_cap_per_table: ROW_CAP_PER_TABLE,
      storage_limits: {
        max_object_bytes: STORAGE_MAX_OBJECT_BYTES,
        max_total_bytes: STORAGE_MAX_TOTAL_BYTES,
        max_objects_per_bucket: STORAGE_MAX_OBJECTS_PER_BUCKET,
      },
      tables: summary,
      storage: storageSummary,
      include_storage: data.includeStorage,
      storage_selection: data.includeStorage
        ? (data.storageAll
            ? { mode: "all" }
            : { mode: "custom", buckets: data.storageBuckets })
        : null,

      notes: [
        "Contains a JSON snapshot of every user-facing table in the public schema.",
        data.includeStorage
          ? "Also contains every Storage bucket's objects under storage/<bucket>/<path>."
          : "Storage buckets were EXCLUDED from this backup (uploads option was off).",
        "Codebase, migrations, and edge functions live in the connected GitHub repo — clone that repo for a full source backup.",
        "Auth users and secrets are NOT included.",
      ],
    };
    // README is added first so it's included in the checksum map alongside data/ + storage/.
    const readme = `# Domainry backup

Generated: ${createdAt}

## What's inside

- \`manifest.json\` — table list, row counts, storage bucket summary, per-file SHA-256 checksums, and any per-item errors.
- \`data/<table>.json\` — one JSON array per public table, up to ${ROW_CAP_PER_TABLE.toLocaleString()} rows.
- \`data/<table>.error.txt\` — appears only if a specific table failed to export.
- \`storage/<bucket>/<path>\` — Storage objects, preserving their key path within each bucket.
- \`storage/<bucket>/_bucket.json\` — per-bucket metadata (public flag, per-object status).

## Integrity

Every file in the archive (except \`manifest.json\`) has a SHA-256 digest
recorded in \`manifest.json → checksums\`. The restore step re-hashes each
file and refuses to proceed on any mismatch. A whole-archive SHA-256 is
returned by the backup call and stored alongside the archive in server
storage so tampered downloads can be detected.

## What is NOT inside

- **Source code** — stored in the connected GitHub repository. Clone it for a full code backup.
- **Auth users** — managed by the auth provider; export via the admin dashboard.
- **Secrets / API keys** — managed outside the database.

## Storage limits

- Per object: ${STORAGE_MAX_OBJECT_BYTES.toLocaleString()} bytes
- Total across all buckets: ${STORAGE_MAX_TOTAL_BYTES.toLocaleString()} bytes
- Objects per bucket: ${STORAGE_MAX_OBJECTS_PER_BUCKET.toLocaleString()}

Objects that exceed a limit are recorded in \`manifest.json\` with a status of
\`skipped_too_large\` or \`skipped_budget\` so you can fetch them separately.

## Restore

Use the admin Restore panel. Table rows are upserted by \`id\`; storage objects
are re-uploaded to their original bucket and path (existing objects are
overwritten). Missing buckets are created when possible.
`;
    zip.file("README.md", readme);

    // Compute per-file SHA-256 across everything but manifest.json itself,
    // then embed the map inside the manifest before writing it.
    await progress({ phase: "hashing", current_item: null, message: "Computing checksums…" });
    const checksums = await computeZipChecksums(zip, ["manifest.json"]);
    const manifestWithChecksums = {
      ...manifest,
      integrity: {
        algo: "sha256",
        file_count: Object.keys(checksums).length,
        generated_at: createdAt,
      },
      checksums,
    };
    zip.file("manifest.json", JSON.stringify(manifestWithChecksums, null, 2));

    await progress({ phase: "packaging", current_item: null, message: "Compressing archive…" });
    const buf = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    const archiveDigest = await sha256Hex(buf);




    // Base64 encode chunked to avoid stack overflow on large arrays.
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < buf.length; i += chunk) {
      binary += String.fromCharCode(...buf.subarray(i, i + chunk));
    }
    const base64 = btoa(binary);

    const filename = `domainry-backup-${createdAt.replace(/[:.]/g, "-")}.zip`;

    await writeAudit({
      category: "admin",
      action: "admin.backup.created",
      actor_id: context.userId,
      actor_email: context.claims?.email ?? null,
      target_type: "backup",
      target_id: filename,
      details: {
        bytes: buf.length,
        table_count: TABLES.length,
        truncated_tables: summary.filter((t) => t.truncated).map((t) => t.name),
        failed_tables: summary.filter((t) => t.error).map((t) => t.name),
        storage_buckets: storageSummary.map((b) => ({
          name: b.name,
          included: b.included_objects,
          total: b.total_objects,
          bytes: b.bytes,
          truncated: b.truncated,
          error: b.error,
        })),
        storage_total_bytes: totalStorageBytes,
        include_storage: data.includeStorage,
      },
    });

    // Optionally persist archive to the private 'backups' storage bucket, then apply retention.
    let storedPath: string | null = null;
    if (data.persistToStorage) {
      try {
        await progress({ phase: "uploading", current_item: filename, message: "Uploading archive to storage…" });
        const path = `archives/${filename}`;
        const { error: upErr } = await supabaseAdmin.storage
          .from("backups")
          .upload(path, buf, { contentType: "application/zip", upsert: false });
        if (upErr) throw upErr;
        storedPath = path;
        // Sidecar checksum file so anyone can independently verify the archive.
        await supabaseAdmin.storage
          .from("backups")
          .upload(
            `${path}.sha256`,
            new TextEncoder().encode(`${archiveDigest}  ${filename}\n`),
            { contentType: "text/plain", upsert: true },
          )
          .catch(() => undefined);
        // Apply retention automatically after each persisted backup
        await runRetentionPrune("auto_after_backup", context.userId).catch(() => undefined);
      } catch (err) {
        // Non-fatal: user still receives the downloadable base64
        await progress({ phase: "warn", message: `Upload failed: ${err instanceof Error ? err.message : String(err)}` });
      }
    }

    await progress({
      phase: summary.some((t) => t.error) ? "error" : "done",
      current_item: null,
      message: `Complete — ${tRows.toLocaleString()} rows, ${storageSummary.reduce((a, b) => a + b.included_objects, 0)} object(s), ${buf.length.toLocaleString()} bytes`,
    });

    return {
      ok: true,
      filename,
      base64,
      bytes: buf.length,
      createdAt,
      tables: summary,
      storage: storageSummary,
      storedPath,
      archiveDigest,
      checksumCount: Object.keys(checksums).length,
    };
}





// ---------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------
// Admin-only. Accepts a base64-encoded ZIP produced by createBackup and
// upserts each table's rows using the primary key `id`, then re-uploads
// Storage objects to their original bucket + path. Tables not present in
// the allow-list above are ignored. A dry-run mode reports what WOULD be
// written without touching the database or storage. Every attempt is
// written to the audit log with the acting user.

export type RestoreTableResult = {
  name: string;
  parsed: number;
  written: number;
  skipped: number;
  // Detailed classification. In dry-run, `inserted` == wouldInsert and
  // `updated` == wouldUpdate. `skippedNoId` counts rows missing a primary
  // key. `failed` counts rows in chunks that errored out during live write.
  inserted: number;
  updated: number;
  skippedNoId: number;
  failed: number;
  error?: string;
};


export type RestoreStorageResult = {
  bucket: string;
  parsed: number;
  uploaded: number;
  skipped: number;
  created_bucket: boolean;
  error?: string;
};

export type RestoreResult = {
  ok: boolean;
  dryRun: boolean;
  filename: string | null;
  totalRows: number;
  totalObjects: number;
  tables: RestoreTableResult[];
  storage: RestoreStorageResult[];
  createdAt: string;
  validation?: ManifestValidation;
  canceled?: boolean;
};



const TABLE_SET = new Set<string>(TABLES);

export const restoreBackup = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator(
    (input: {
      base64: string;
      filename?: string;
      dryRun?: boolean;
      includeStorage?: boolean;
      jobId?: string;
      skipVerify?: boolean;
      expectedArchiveDigest?: string | null;
    }) => {
      if (!input || typeof input.base64 !== "string" || input.base64.length === 0) {
        throw new Error("base64 backup payload required");
      }
      if (input.base64.length > 250 * 1024 * 1024) {
        throw new Error("Backup file too large (max 250MB)");
      }
      return {
        base64: input.base64,
        filename: input.filename ?? null,
        dryRun: input.dryRun !== false,
        includeStorage: input.includeStorage !== false,
        jobId: input.jobId ?? null,
        skipVerify: input.skipVerify === true,
        expectedArchiveDigest: input.expectedArchiveDigest ?? null,
      };
    },

  )
  .handler(async ({ data, context }): Promise<RestoreResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");


    const { writeAudit } = await import("@/lib/audit.server");

    const createdAt = new Date().toISOString();
    const jobId = data.jobId;

    async function progress(patch: {
      phase?: string;
      current_item?: string | null;
      processed_rows?: number;
      total_rows?: number;
      processed_items?: number;
      total_items?: number;
      message?: string | null;
    }) {
      if (!jobId) return;
      try {
        await supabaseAdmin
          .from("restore_progress")
          .upsert(
            { job_id: jobId, ...patch, updated_at: new Date().toISOString() },
            { onConflict: "job_id" },
          );
      } catch {
        // best effort — never fail restore because progress write failed
      }
      try {
        await supabaseAdmin.from("backup_event_log").insert({
          job_id: jobId,
          kind: "restore",
          phase: patch.phase ?? null,
          current_item: patch.current_item ?? null,
          message: patch.message ?? null,
          processed_rows: patch.processed_rows ?? null,
          total_rows: patch.total_rows ?? null,
          processed_items: patch.processed_items ?? null,
          total_items: patch.total_items ?? null,
        });
      } catch {
        // best effort — event log is advisory
      }
    }




    // Poll the shared restore_progress row for a cancel request. Cheap; called
    // between tables, between chunks, and between storage buckets/objects.
    async function isCanceled(): Promise<boolean> {
      if (!jobId) return false;
      try {
        const { data: row } = await supabaseAdmin
          .from("restore_progress")
          .select("cancel_requested")
          .eq("job_id", jobId)
          .maybeSingle();
        return !!row?.cancel_requested;
      } catch {
        return false;
      }
    }
    const CANCEL_SENTINEL = "__RESTORE_CANCELED__";
    try {



    await progress({
      phase: "starting",
      current_item: data.filename,
      processed_rows: 0,
      processed_items: 0,
      message: data.dryRun ? "Parsing archive (dry-run)…" : "Parsing archive…",
    });

    // Decode base64 -> Uint8Array (chunked to avoid stack overflow)
    const bin = atob(data.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await progress({ phase: "error", message: `Invalid archive: ${msg}` });
      await writeAudit({
        category: "admin",
        action: "admin.backup.restore_failed",
        actor_id: context.userId,
        actor_email: context.claims?.email ?? null,
        target_type: "backup",
        target_id: data.filename,
        details: { reason: "invalid_zip", error: msg, dry_run: data.dryRun },
      });
      throw new Error(`Invalid backup archive: ${msg}`);
    }

    // Verify checksums & manifest integrity BEFORE touching the database.
    await progress({ phase: "verifying", message: "Verifying manifest & checksums…" });
    const validation = await validateBackupArchive(bytes, {
      expectedArchiveDigest: data.expectedArchiveDigest,
    });
    if (!validation.ok && !data.skipVerify) {
      const msg =
        validation.error ??
        `Archive verification failed: ${validation.mismatched.length} mismatched, ${validation.missing.length} missing`;
      await progress({ phase: "error", message: msg });
      await writeAudit({
        category: "admin",
        action: "admin.backup.restore_failed",
        actor_id: context.userId,
        actor_email: context.claims?.email ?? null,
        target_type: "backup",
        target_id: data.filename,
        details: {
          reason: "integrity_check_failed",
          dry_run: data.dryRun,
          validation: {
            hasManifest: validation.hasManifest,
            hasChecksums: validation.hasChecksums,
            totalFiles: validation.totalFiles,
            verified: validation.verified,
            missing: validation.missing.slice(0, 20),
            mismatched: validation.mismatched.slice(0, 20).map((m) => m.path),
            archive: validation.archive,
          },
        },
      });
      throw new Error(msg);
    }


    const results: RestoreTableResult[] = [];
    let totalRows = 0;

    // Pre-scan tables to compute total row estimate & item count for progress
    const tablePlan: Array<{ table: string; rows: number }> = [];
    for (const table of TABLES) {
      const file = zip.file(`data/${table}.json`);
      if (!file) continue;
      try {
        const raw = await file.async("string");
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) tablePlan.push({ table, rows: parsed.length });
      } catch {
        tablePlan.push({ table, rows: 0 });
      }
    }
    const totalRowsPlanned = tablePlan.reduce((a, b) => a + b.rows, 0);
    await progress({
      phase: "tables",
      total_items: tablePlan.length,
      total_rows: totalRowsPlanned,
      processed_items: 0,
      processed_rows: 0,
      current_item: null,
      message: `Restoring ${tablePlan.length} tables (${totalRowsPlanned.toLocaleString()} rows)…`,
    });

    // ---- Tables ----
    let processedItems = 0;
    let processedRows = 0;
    for (const table of TABLES) {
      if (await isCanceled()) throw new Error(CANCEL_SENTINEL);

      const file = zip.file(`data/${table}.json`);
      if (!file) continue;
      const raw = await file.async("string");
      let rows: unknown[];
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error("expected JSON array");
        rows = parsed;
      } catch (err) {
        results.push({
          name: table,
          parsed: 0,
          written: 0,
          skipped: 0,
          inserted: 0,
          updated: 0,
          skippedNoId: 0,
          failed: 0,
          error: `parse error: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }

      if (rows.length === 0) {
        results.push({
          name: table, parsed: 0, written: 0, skipped: 0,
          inserted: 0, updated: 0, skippedNoId: 0, failed: 0,
        });
        continue;
      }

      if (!TABLE_SET.has(table)) {
        results.push({
          name: table, parsed: rows.length, written: 0, skipped: rows.length,
          inserted: 0, updated: 0, skippedNoId: 0, failed: 0,
        });
        continue;
      }

      // ----- Classify rows: inserted (new id) vs updated (id exists) vs skippedNoId
      const ids: string[] = [];
      let skippedNoId = 0;
      for (const r of rows) {
        const rid = (r as { id?: unknown } | null)?.id;
        if (rid === undefined || rid === null || rid === "") skippedNoId += 1;
        else ids.push(String(rid));
      }
      // Fetch existing ids in batches (PostgREST .in() supports large arrays but keep safe)
      const existing = new Set<string>();
      const idBatch = 500;
      for (let i = 0; i < ids.length; i += idBatch) {
        const slice = ids.slice(i, i + idBatch);
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data: found } = await (supabaseAdmin as any)
            .from(table)
            .select("id")
            .in("id", slice);
          if (Array.isArray(found)) {
            for (const f of found) if (f?.id != null) existing.add(String(f.id));
          }
        } catch {
          // If classification fails, treat that slice as unknown; counts fall back to "written"
        }
      }
      let wouldUpdate = 0;
      let wouldInsert = 0;
      for (const id of ids) {
        if (existing.has(id)) wouldUpdate += 1;
        else wouldInsert += 1;
      }

      if (data.dryRun) {
        results.push({
          name: table,
          parsed: rows.length,
          written: 0,
          skipped: 0,
          inserted: wouldInsert,
          updated: wouldUpdate,
          skippedNoId,
          failed: 0,
        });
        totalRows += rows.length;
        processedItems += 1;
        processedRows += rows.length;
        await progress({
          current_item: table,
          processed_items: processedItems,
          processed_rows: processedRows,
          message: `Parsed ${table} (${rows.length} rows: +${wouldInsert} / ~${wouldUpdate}${skippedNoId ? ` / ${skippedNoId} no-id` : ""})`,
        });
        continue;
      }

      await progress({
        current_item: table,
        message: `Writing ${table} (${rows.length} rows)…`,
      });

      const chunkSize = 500;
      let written = 0;
      let insertedLive = 0;
      let updatedLive = 0;
      let failedLive = 0;
      let tableError: string | undefined;
      // Iterate over rows with id (skippedNoId rows are already excluded from writes)
      const rowsWithId = rows.filter((r) => {
        const rid = (r as { id?: unknown } | null)?.id;
        return rid !== undefined && rid !== null && rid !== "";
      });
      for (let i = 0; i < rowsWithId.length; i += chunkSize) {
        if (await isCanceled()) throw new Error(CANCEL_SENTINEL);
        const chunk = rowsWithId.slice(i, i + chunkSize);

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error } = await (supabaseAdmin as any)
          .from(table)
          .upsert(chunk, { onConflict: "id", ignoreDuplicates: false });
        if (error) {
          tableError = error.message ?? String(error);
          failedLive += rowsWithId.length - i;
          break;
        }
        for (const r of chunk) {
          const rid = String((r as { id: unknown }).id);
          if (existing.has(rid)) updatedLive += 1;
          else insertedLive += 1;
        }
        written += chunk.length;
        processedRows += chunk.length;
        await progress({
          current_item: table,
          processed_rows: processedRows,
          message: `${table}: ${written}/${rowsWithId.length} rows (+${insertedLive} / ~${updatedLive})`,
        });
      }
      results.push({
        name: table,
        parsed: rows.length,
        written,
        skipped: 0,
        inserted: insertedLive,
        updated: updatedLive,
        skippedNoId,
        failed: failedLive,
        error: tableError,
      });
      totalRows += rows.length;
      processedItems += 1;
      await progress({
        processed_items: processedItems,
        processed_rows: processedRows,
        message: tableError
          ? `${table} failed: ${tableError}`
          : `${table} done (+${insertedLive} inserted / ~${updatedLive} updated${skippedNoId ? ` / ${skippedNoId} skipped` : ""})`,
      });
    }


    // ---- Storage ----
    const storageResults: RestoreStorageResult[] = [];
    let totalObjects = 0;

    // Enumerate top-level entries in storage/ folder from the zip.
    // JSZip flat file map — pick anything under storage/<bucket>/.
    const bucketNames = new Set<string>();
    if (data.includeStorage) {
      zip.forEach((relPath) => {
        const m = /^storage\/([^/]+)\//.exec(relPath);
        if (m) bucketNames.add(m[1]);
      });
    }

    // Load existing buckets once (only needed for live mode).
    let existingBuckets = new Set<string>();
    if (!data.dryRun && bucketNames.size > 0) {
      const { data: buckets, error } = await supabaseAdmin.storage.listBuckets();
      if (!error && buckets) {
        existingBuckets = new Set(buckets.map((b) => b.name));
      }
    }

    if (bucketNames.size > 0) {
      await progress({
        phase: "storage",
        current_item: null,
        processed_items: 0,
        total_items: bucketNames.size,
        message: `Restoring ${bucketNames.size} storage bucket(s)…`,
      });
    }

    let bucketIndex = 0;
    for (const bucket of bucketNames) {
      if (await isCanceled()) throw new Error(CANCEL_SENTINEL);

      const summary: RestoreStorageResult = {
        bucket,
        parsed: 0,
        uploaded: 0,
        skipped: 0,
        created_bucket: false,
      };

      // Read the per-bucket manifest to recover the `public` flag.
      let bucketPublic = false;
      const manifestFile = zip.file(`storage/${bucket}/_bucket.json`);
      if (manifestFile) {
        try {
          const parsed = JSON.parse(await manifestFile.async("string"));
          bucketPublic = !!parsed.public;
        } catch {
          // ignore; default private
        }
      }

      // Collect object entries for this bucket (skip the _bucket.json manifest).
      const objectFiles: Array<{ path: string; file: JSZip.JSZipObject }> = [];
      zip.forEach((relPath, entry) => {
        if (entry.dir) return;
        const prefix = `storage/${bucket}/`;
        if (!relPath.startsWith(prefix)) return;
        const inner = relPath.slice(prefix.length);
        if (inner === "_bucket.json" || inner.length === 0) return;
        objectFiles.push({ path: inner, file: entry });
      });

      summary.parsed = objectFiles.length;

      await progress({
        current_item: `bucket: ${bucket}`,
        message: `${bucket}: ${objectFiles.length} object(s)`,
      });

      if (data.dryRun) {
        totalObjects += objectFiles.length;
        storageResults.push(summary);
        bucketIndex += 1;
        await progress({ processed_items: bucketIndex });
        continue;
      }

      // Ensure the bucket exists.
      if (!existingBuckets.has(bucket)) {
        const { error } = await supabaseAdmin.storage.createBucket(bucket, {
          public: bucketPublic,
        });
        if (error) {
          summary.error = `create bucket: ${error.message ?? String(error)}`;
          storageResults.push(summary);
          bucketIndex += 1;
          await progress({ processed_items: bucketIndex, message: summary.error });
          continue;
        }
        summary.created_bucket = true;
        existingBuckets.add(bucket);
      }

      for (const { path, file } of objectFiles) {
        if (await isCanceled()) throw new Error(CANCEL_SENTINEL);

        try {
          const buf = new Uint8Array(await file.async("uint8array"));
          const { error } = await supabaseAdmin.storage
            .from(bucket)
            .upload(path, buf, { upsert: true });
          if (error) throw error;
          summary.uploaded += 1;
        } catch (err) {
          summary.skipped += 1;
          summary.error = err instanceof Error ? err.message : String(err);
        }
        // Emit progress every 5 objects to avoid spamming
        if ((summary.uploaded + summary.skipped) % 5 === 0) {
          await progress({
            current_item: `${bucket}/${path}`,
            message: `${bucket}: ${summary.uploaded}/${objectFiles.length} uploaded`,
          });
        }
      }

      totalObjects += summary.parsed;
      storageResults.push(summary);
      bucketIndex += 1;
      await progress({
        processed_items: bucketIndex,
        message: `${bucket} done (${summary.uploaded} uploaded, ${summary.skipped} skipped)`,
      });
    }

    const failedTables = results.filter((r) => r.error).map((r) => r.name);
    const failedBuckets = storageResults.filter((r) => r.error).map((r) => r.bucket);

    await writeAudit({
      category: "admin",
      action: data.dryRun ? "admin.backup.restore_dryrun" : "admin.backup.restored",
      actor_id: context.userId,
      actor_email: context.claims?.email ?? null,
      target_type: "backup",
      target_id: data.filename,
      details: {
        dry_run: data.dryRun,
        total_rows: totalRows,
        total_objects: totalObjects,
        tables_touched: results.filter((r) => r.parsed > 0).map((r) => r.name),
        failed_tables: failedTables,
        buckets_touched: storageResults.map((r) => r.bucket),
        failed_buckets: failedBuckets,
        source_bytes: bytes.length,
        include_storage: data.includeStorage,
      },
    });

    await progress({
      phase: failedTables.length || failedBuckets.length ? "error" : "done",
      current_item: null,
      message: `Complete — ${totalRows.toLocaleString()} rows, ${totalObjects} object(s)${
        failedTables.length ? `, failed tables: ${failedTables.join(", ")}` : ""
      }${failedBuckets.length ? `, failed buckets: ${failedBuckets.join(", ")}` : ""}`,
    });

    return {
      ok: failedTables.length === 0 && failedBuckets.length === 0,
      dryRun: data.dryRun,
      filename: data.filename,
      totalRows,
      totalObjects,
      tables: results,
      storage: storageResults,
      createdAt,
      validation,
    };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "__RESTORE_CANCELED__") {
        await progress({
          phase: "canceled",
          current_item: null,
          message: "Restore canceled by admin",
        }).catch(() => undefined);
        await writeAudit({
          category: "admin",
          action: "admin.backup.restore_canceled",
          actor_id: context.userId,
          actor_email: context.claims?.email ?? null,
          target_type: "backup",
          target_id: data.filename,
          details: { dry_run: data.dryRun, job_id: data.jobId },
        }).catch(() => undefined);
        throw new Error("Restore canceled by admin");
      }
      throw err;
    }
  });


// ---------------------------------------------------------------------------
// Retention policy for persisted backups (bucket: 'backups', prefix: 'archives/')
// ---------------------------------------------------------------------------

export type BackupRetentionPolicy = {
  enabled: boolean;
  max_backups: number; // 0 disables count-based pruning
  max_age_days: number; // 0 disables age-based pruning
  auto_persist: boolean; // default persistToStorage=true from UI
};

const DEFAULT_RETENTION: BackupRetentionPolicy = {
  enabled: false,
  max_backups: 20,
  max_age_days: 30,
  auto_persist: false,
};

function normalizePolicy(v: unknown): BackupRetentionPolicy {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const n = (x: unknown, d: number) => {
    const num = typeof x === "number" ? x : Number(x);
    return Number.isFinite(num) && num >= 0 ? Math.floor(num) : d;
  };
  return {
    enabled: o.enabled === true,
    max_backups: n(o.max_backups, DEFAULT_RETENTION.max_backups),
    max_age_days: n(o.max_age_days, DEFAULT_RETENTION.max_age_days),
    auto_persist: o.auto_persist === true,
  };
}

async function loadRetentionPolicy(): Promise<BackupRetentionPolicy> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("platform_settings")
    .select("value")
    .eq("key", "backup_retention")
    .maybeSingle();
  return normalizePolicy(data?.value);
}

async function runRetentionPrune(
  source: string,
  actorId: string | null,
): Promise<{
  scanned: number;
  deleted: number;
  deletedPaths: string[];
  policy: BackupRetentionPolicy;
  error?: string;
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const policy = await loadRetentionPolicy();
  if (!policy.enabled || (policy.max_backups === 0 && policy.max_age_days === 0)) {
    return { scanned: 0, deleted: 0, deletedPaths: [], policy };
  }

  const { data: objs, error } = await supabaseAdmin.storage
    .from("backups")
    .list("archives", { limit: 1000, sortBy: { column: "created_at", order: "desc" } });
  if (error) {
    await supabaseAdmin.from("backup_retention_runs").insert({
      triggered_by: actorId,
      trigger_source: source,
      policy: policy as unknown as never,
      scanned_count: 0,
      deleted_count: 0,
      deleted_paths: [],
      error: error.message,
    });
    return { scanned: 0, deleted: 0, deletedPaths: [], policy, error: error.message };
  }

  const items = (objs ?? []).filter((o) => o.name);
  const now = Date.now();
  const toDelete = new Set<string>();

  if (policy.max_age_days > 0) {
    const cutoff = now - policy.max_age_days * 86_400_000;
    for (const o of items) {
      const created = o.created_at ? new Date(o.created_at).getTime() : now;
      if (created < cutoff) toDelete.add(`archives/${o.name}`);
    }
  }
  if (policy.max_backups > 0 && items.length > policy.max_backups) {
    // items sorted desc by created_at — keep the newest N
    for (const o of items.slice(policy.max_backups)) {
      toDelete.add(`archives/${o.name}`);
    }
  }

  let deleted = 0;
  const deletedPaths: string[] = [];
  if (toDelete.size > 0) {
    const paths = Array.from(toDelete);
    const { data: del, error: dErr } = await supabaseAdmin.storage.from("backups").remove(paths);
    if (!dErr) {
      deleted = del?.length ?? paths.length;
      deletedPaths.push(...paths);
    }
    if (dErr) {
      await supabaseAdmin.from("backup_retention_runs").insert({
        triggered_by: actorId,
        trigger_source: source,
        policy: policy as unknown as never,
        scanned_count: items.length,
        deleted_count: 0,
        deleted_paths: [],
        error: dErr.message,
      });
      return { scanned: items.length, deleted: 0, deletedPaths: [], policy, error: dErr.message };
    }
  }

  await supabaseAdmin.from("backup_retention_runs").insert({
    triggered_by: actorId,
    trigger_source: source,
    policy: policy as unknown as never,
    scanned_count: items.length,
    deleted_count: deleted,
    deleted_paths: deletedPaths as unknown as never,
  });

  return { scanned: items.length, deleted, deletedPaths, policy };
}

export const getBackupRetention = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<BackupRetentionPolicy> => loadRetentionPolicy());

export const setBackupRetention = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: {
    enabled: boolean;
    max_backups: number;
    max_age_days: number;
    auto_persist: boolean;
  }) => input)
  .handler(async ({ data, context }): Promise<BackupRetentionPolicy> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");
    const policy = normalizePolicy(data);
    await supabaseAdmin
      .from("platform_settings")
      .upsert(
        { key: "backup_retention", value: policy as unknown as never, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
    await writeAudit({
      category: "admin",
      action: "admin.backup.retention.updated",
      actor_id: context.userId,
      actor_email: context.claims?.email ?? null,
      target_type: "backup_retention",
      target_id: null,
      details: policy as unknown as never,
    });
    return policy;
  });

export type StoredBackup = {
  path: string;
  name: string;
  size: number;
  createdAt: string | null;
  updatedAt: string | null;
};

export const listStoredBackups = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<StoredBackup[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.storage
      .from("backups")
      .list("archives", { limit: 1000, sortBy: { column: "created_at", order: "desc" } });
    if (error) throw error;
    return (data ?? [])
      .filter((o) => o.name)
      .map((o) => ({
        path: `archives/${o.name}`,
        name: o.name,
        size: (o.metadata as { size?: number } | null)?.size ?? 0,
        createdAt: o.created_at ?? null,
        updatedAt: o.updated_at ?? null,
      }));
  });

export const downloadStoredBackup = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { path: string }) => input)
  .handler(async ({ data }): Promise<{ filename: string; base64: string; bytes: number }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (!data.path.startsWith("archives/")) throw new Error("Invalid path");
    const { data: blob, error } = await supabaseAdmin.storage.from("backups").download(data.path);
    if (error || !blob) throw error ?? new Error("Not found");
    const buf = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < buf.length; i += chunk) binary += String.fromCharCode(...buf.subarray(i, i + chunk));
    return {
      filename: data.path.replace(/^archives\//, ""),
      base64: btoa(binary),
      bytes: buf.length,
    };
  });

export const deleteStoredBackup = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { path: string }) => input)
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");
    if (!data.path.startsWith("archives/")) throw new Error("Invalid path");
    const { error } = await supabaseAdmin.storage.from("backups").remove([data.path]);
    if (error) throw error;
    await writeAudit({
      category: "admin",
      action: "admin.backup.deleted",
      actor_id: context.userId,
      actor_email: context.claims?.email ?? null,
      target_type: "backup",
      target_id: data.path,
      details: {},
    });
    return { ok: true };
  });

export const pruneBackupsNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => runRetentionPrune("manual", context.userId));

export type BackupRetentionRun = {
  id: string;
  triggered_by: string | null;
  trigger_source: string;
  policy: BackupRetentionPolicy;
  scanned_count: number;
  deleted_count: number;
  deleted_paths: string[];
  error: string | null;
  created_at: string;
};

export const listBackupRetentionRuns = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<BackupRetentionRun[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("backup_retention_runs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data ?? []).map((r) => ({
      id: r.id as string,
      triggered_by: (r.triggered_by as string | null) ?? null,
      trigger_source: (r.trigger_source as string) ?? "manual",
      policy: normalizePolicy(r.policy),
      scanned_count: (r.scanned_count as number) ?? 0,
      deleted_count: (r.deleted_count as number) ?? 0,
      deleted_paths: Array.isArray(r.deleted_paths) ? (r.deleted_paths as string[]) : [],
      error: (r.error as string | null) ?? null,
      created_at: r.created_at as string,
    }));
  });

/**
 * Verify an uploaded backup archive without touching the database. Returns
 * the full manifest/checksum validation report so the admin UI can display
 * findings before enabling the "Restore" button.
 */
export const verifyBackupArchive = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { base64: string; expectedArchiveDigest?: string | null }) => {
    if (!input || typeof input.base64 !== "string" || input.base64.length === 0) {
      throw new Error("base64 backup payload required");
    }
    if (input.base64.length > 250 * 1024 * 1024) {
      throw new Error("Backup file too large (max 250MB)");
    }
    return {
      base64: input.base64,
      expectedArchiveDigest: input.expectedArchiveDigest ?? null,
    };
  })
  .handler(async ({ data }): Promise<ManifestValidation> => {
    const bin = atob(data.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return validateBackupArchive(bytes, {
      expectedArchiveDigest: data.expectedArchiveDigest,
    });
  });

/**
 * Request cancellation of an in-flight restore identified by its jobId.
 * The running restore handler polls the `cancel_requested` flag between
 * tables/chunks/objects and exits cleanly with a canceled result.
 */
export const requestRestoreCancel = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { jobId: string }) => {
    if (!input || typeof input.jobId !== "string" || input.jobId.length === 0) {
      throw new Error("jobId required");
    }
    return { jobId: input.jobId };
  })
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");
    const { error } = await supabaseAdmin
      .from("restore_progress")
      .update({
        cancel_requested: true,
        cancel_requested_at: new Date().toISOString(),
        cancel_requested_by: context.userId,
        updated_at: new Date().toISOString(),
      })
      .eq("job_id", data.jobId);
    if (error) throw new Error(error.message ?? String(error));
    await writeAudit({
      category: "admin",
      action: "admin.backup.restore_cancel_requested",
      actor_id: context.userId,
      actor_email: context.claims?.email ?? null,
      target_type: "backup",
      target_id: data.jobId,
      details: { job_id: data.jobId },
    }).catch(() => undefined);
    return { ok: true };
  });

/**
 * Request cancellation of an in-flight backup identified by its jobId.
 * The running backup handler polls `backup_progress.cancel_requested`
 * between tables and between storage buckets/objects and exits cleanly.
 */
export const requestBackupCancel = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { jobId: string }) => {
    if (!input || typeof input.jobId !== "string" || input.jobId.length === 0) {
      throw new Error("jobId required");
    }
    return { jobId: input.jobId };
  })
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");
    const { error } = await supabaseAdmin
      .from("backup_progress")
      .update({
        cancel_requested: true,
        cancel_requested_at: new Date().toISOString(),
        cancel_requested_by: context.userId,
        updated_at: new Date().toISOString(),
      })
      .eq("job_id", data.jobId);
    if (error) throw new Error(error.message ?? String(error));
    await writeAudit({
      category: "admin",
      action: "admin.backup.cancel_requested",
      actor_id: context.userId,
      actor_email: context.claims?.email ?? null,
      target_type: "backup",
      target_id: data.jobId,
      details: { job_id: data.jobId },
    }).catch(() => undefined);
    return { ok: true };
  });

// ---------------------------------------------------------------------------
// Backup scheduler — persisted in platform_settings.backup_schedule, executed
// via a pg_cron job that POSTs /api/public/hooks/scheduled-backup.
// ---------------------------------------------------------------------------

export type BackupSchedule = {
  enabled: boolean;
  cron: string;                // pg_cron expression (UTC)
  include_storage: boolean;
  window_start_hour: number | null; // 0-23 UTC, inclusive
  window_end_hour: number | null;   // 0-23 UTC, exclusive
};

const DEFAULT_SCHEDULE: BackupSchedule = {
  enabled: false,
  cron: "0 3 * * *",
  include_storage: true,
  window_start_hour: null,
  window_end_hour: null,
};

function normalizeSchedule(v: unknown): BackupSchedule {
  const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const clampHour = (h: unknown): number | null => {
    if (h === null || h === undefined || h === "") return null;
    const n = Number(h);
    if (!Number.isFinite(n)) return null;
    const i = Math.trunc(n);
    return i >= 0 && i <= 23 ? i : null;
  };
  const cron = typeof r.cron === "string" && r.cron.trim().length > 0 ? r.cron.trim() : DEFAULT_SCHEDULE.cron;
  return {
    enabled: r.enabled === true,
    cron,
    include_storage: r.include_storage !== false,
    window_start_hour: clampHour(r.window_start_hour),
    window_end_hour: clampHour(r.window_end_hour),
  };
}

export const getBackupSchedule = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<BackupSchedule & { last_run: null | { started_at: string | null; phase: string | null; message: string | null; } }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("platform_settings")
      .select("value")
      .eq("key", "backup_schedule")
      .maybeSingle();
    const cfg = normalizeSchedule(row?.value ?? {});
    const { data: last } = await supabaseAdmin
      .from("backup_event_log")
      .select("created_at, phase, message")
      .eq("kind", "scheduled")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return {
      ...cfg,
      last_run: last
        ? {
            started_at: (last.created_at as string) ?? null,
            phase: (last.phase as string) ?? null,
            message: (last.message as string) ?? null,
          }
        : null,
    };
  });

export const setBackupSchedule = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: Partial<BackupSchedule>) => input ?? {})
  .handler(async ({ data, context }): Promise<{ ok: true; schedule: BackupSchedule }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");
    const schedule = normalizeSchedule(data);

    // Persist config
    await supabaseAdmin
      .from("platform_settings")
      .upsert(
        { key: "backup_schedule", value: schedule as unknown as never, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );

    // (Re)configure the pg_cron job to hit our hook
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) throw new Error("CRON_SECRET is not configured");
    const projectId = process.env.VITE_SUPABASE_PROJECT_ID ?? process.env.SUPABASE_PROJECT_ID ?? "";
    // Prefer explicit override; fall back to stable production URL.
    const baseUrl =
      process.env.BACKUP_HOOK_BASE_URL ??
      (projectId ? `https://project--${projectId}.lovable.app` : "");
    if (!baseUrl) throw new Error("No hook base URL — set BACKUP_HOOK_BASE_URL");
    const hookUrl = `${baseUrl.replace(/\/$/, "")}/api/public/hooks/scheduled-backup`;

    let cronApplied = false;
    let cronError: string | null = null;
    try {
      
      const { error } = await supabaseAdmin.rpc("admin_set_backup_cron", {
        p_enabled: schedule.enabled,
        p_schedule: schedule.cron,
        p_hook_url: hookUrl,
        p_secret: cronSecret,
      });
      if (error) throw error;
      cronApplied = true;
    } catch (err) {
      cronError = err instanceof Error ? err.message : String(err);
    }


    await writeAudit({
      category: "admin",
      action: "admin.backup.schedule.updated",
      actor_id: context.userId,
      actor_email: context.claims?.email ?? null,
      target_type: "backup_schedule",
      target_id: null,
      details: { ...schedule, cronApplied, cronError, hookUrl },
    });

    return { ok: true, schedule };
  });

export const runScheduledBackupNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    const jobId = `scheduled-manual-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    return runBackupJob(
      {
        includeStorage: true,
        storageAll: true,
        storageBuckets: [],
        jobId,
        persistToStorage: true,
      },
      { userId: context.userId, claims: { email: context.claims?.email ?? null } },
    );
  });
