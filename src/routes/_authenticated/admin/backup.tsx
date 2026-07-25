import { createFileRoute, redirect } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, useRef, useEffect } from "react";
import {
  createBackup,
  restoreBackup,
  listStorageBuckets,
  getBackupRetention,
  setBackupRetention,
  listStoredBackups,
  downloadStoredBackup,
  deleteStoredBackup,
  pruneBackupsNow,
  listBackupRetentionRuns,
  verifyBackupArchive,
  requestRestoreCancel,
  requestBackupCancel,

  type BackupResult,
  type RestoreResult,
  type StorageBucketSelection,
  type BackupRetentionPolicy,
  type StoredBackup,
  type BackupRetentionRun,
  type ManifestValidation,
} from "@/lib/backup.functions";



import { checkIsAdmin } from "@/lib/admin.functions";
import { BackupSchedulePanel } from "@/components/admin/BackupSchedulePanel";

import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import {
  Download,
  Loader2,
  Database,
  AlertTriangle,
  CheckCircle2,
  Upload,
  ShieldAlert,
  ShieldCheck,

} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type RestoreProgress = {
  job_id: string;
  phase: string;
  current_item: string | null;
  processed_rows: number;
  total_rows: number;
  processed_items: number;
  total_items: number;
  message: string | null;
  updated_at: string;
};

type BackupProgress = RestoreProgress;


// Restrict to admin only — auditors (read-only) must not see backup/restore.
// The parent /admin route allows admin OR auditor; we tighten here.
export const Route = createFileRoute("/_authenticated/admin/backup")({
  beforeLoad: async () => {
    const access = await checkIsAdmin();
    if (!access.isAdmin) throw redirect({ to: "/admin" });
    return { access };
  },
  head: () => ({ meta: [{ title: "Backup · Admin" }] }),
  component: BackupPage,
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function resultToBlobUrl(result: BackupResult): string {
  const bin = atob(result.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: "application/zip" });
  return URL.createObjectURL(blob);
}

function triggerDownload(result: BackupResult): void {
  const url = resultToBlobUrl(result);
  const a = document.createElement("a");
  a.href = url;
  a.download = result.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}


function manifestCsv(result: BackupResult): string {
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: string[] = [];
  lines.push(`# Backup manifest`);
  lines.push(`# filename,${esc(result.filename)}`);
  lines.push(`# created_at,${esc(result.createdAt)}`);
  lines.push(`# bytes,${result.bytes}`);
  lines.push(`# table_count,${result.tables.length}`);
  lines.push(`# storage_bucket_count,${result.storage.length}`);
  lines.push("");
  lines.push("section,name,rows_exported,total_in_db,truncated,error,public,included_objects,total_objects,bytes");
  for (const t of result.tables) {
    lines.push([
      "table", t.name, t.rows, t.total, t.truncated ? "true" : "false",
      t.error ?? "", "", "", "", "",
    ].map(esc).join(","));
  }
  for (const b of result.storage) {
    lines.push([
      "storage", b.name, "", "", b.truncated ? "true" : "false",
      b.error ?? "", b.public ? "true" : "false",
      b.included_objects, b.total_objects, b.bytes,
    ].map(esc).join(","));
  }
  return lines.join("\n");
}

function triggerManifestCsv(result: BackupResult): void {
  const csv = manifestCsv(result);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = result.filename.replace(/\.zip$/i, "") + "-manifest.csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEsc(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function restoreResultsCsv(result: RestoreResult): string {
  const lines: string[] = [];
  const mode = result.dryRun ? "dry-run" : "live";
  lines.push(
    [
      "kind","mode","name","parsed","written","inserted","updated",
      "skipped","skipped_no_id","failed","error",
    ].join(","),
  );
  for (const t of result.tables) {
    lines.push([
      "table", mode, t.name, t.parsed, t.written, t.inserted ?? 0,
      t.updated ?? 0, t.skipped, t.skippedNoId ?? 0, t.failed ?? 0, t.error ?? "",
    ].map(csvEsc).join(","));
  }
  for (const b of result.storage) {
    lines.push([
      "storage", mode, b.bucket, b.parsed, b.uploaded, "", "",
      b.skipped, "", "", b.error ?? "",
    ].map(csvEsc).join(","));
  }
  const totals = result.tables.reduce(
    (a, t) => ({
      parsed: a.parsed + t.parsed,
      inserted: a.inserted + (t.inserted ?? 0),
      updated: a.updated + (t.updated ?? 0),
      skippedNoId: a.skippedNoId + (t.skippedNoId ?? 0),
      failed: a.failed + (t.failed ?? 0),
      skipped: a.skipped + t.skipped,
      written: a.written + t.written,
    }),
    { parsed: 0, inserted: 0, updated: 0, skippedNoId: 0, failed: 0, skipped: 0, written: 0 },
  );
  lines.push([
    "total", mode, "__all_tables__", totals.parsed, totals.written,
    totals.inserted, totals.updated, totals.skipped, totals.skippedNoId,
    totals.failed, "",
  ].map(csvEsc).join(","));
  return lines.join("\n");
}

function restoreDriftCsv(dry: RestoreResult, live: RestoreResult): string {
  const lines: string[] = [];
  lines.push(
    [
      "table","planned_parsed","actual_parsed",
      "planned_inserted","actual_inserted","inserted_diff",
      "planned_updated","actual_updated","updated_diff",
      "planned_skipped_no_id","actual_skipped_no_id",
      "planned_failed","actual_failed",
      "drift",
    ].join(","),
  );
  const byName = new Map(live.tables.map((t) => [t.name, t]));
  const names = new Set<string>([
    ...dry.tables.map((t) => t.name),
    ...live.tables.map((t) => t.name),
  ]);
  let dIns = 0, dUpd = 0;
  for (const name of names) {
    const p = dry.tables.find((t) => t.name === name);
    const a = byName.get(name);
    const iP = p?.inserted ?? 0, iA = a?.inserted ?? 0;
    const uP = p?.updated ?? 0, uA = a?.updated ?? 0;
    const drift = iP !== iA || uP !== uA
      || (p?.skippedNoId ?? 0) !== (a?.skippedNoId ?? 0)
      || (p?.failed ?? 0) !== (a?.failed ?? 0);
    dIns += iA - iP;
    dUpd += uA - uP;
    lines.push([
      name, p?.parsed ?? 0, a?.parsed ?? 0,
      iP, iA, iA - iP,
      uP, uA, uA - uP,
      p?.skippedNoId ?? 0, a?.skippedNoId ?? 0,
      p?.failed ?? 0, a?.failed ?? 0,
      drift ? "yes" : "no",
    ].map(csvEsc).join(","));
  }
  lines.push([
    "__overall__","","","","",dIns,"","",dUpd,"","","","",
    (dIns !== 0 || dUpd !== 0) ? "yes" : "no",
  ].map(csvEsc).join(","));
  return lines.join("\n");
}

function triggerCsvDownload(csv: string, filename: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function BackupPage() {
  const runBackup = useServerFn(createBackup);
  const runRestore = useServerFn(restoreBackup);
  const runCancelRestore = useServerFn(requestRestoreCancel);
  const runCancelBackup = useServerFn(requestBackupCancel);

  const loadBuckets = useServerFn(listStorageBuckets);
  const loadRetention = useServerFn(getBackupRetention);
  const saveRetention = useServerFn(setBackupRetention);
  const loadStored = useServerFn(listStoredBackups);
  const downloadStored = useServerFn(downloadStoredBackup);
  const deleteStored = useServerFn(deleteStoredBackup);
  const pruneNow = useServerFn(pruneBackupsNow);
  const loadRuns = useServerFn(listBackupRetentionRuns);
  const runVerify = useServerFn(verifyBackupArchive);


  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BackupResult | null>(null);
  const [history, setHistory] = useState<Array<{ result: BackupResult; url: string }>>([]);
  const [detailsBackup, setDetailsBackup] = useState<BackupResult | null>(null);
  const [includeStorage, setIncludeStorage] = useState(true);
  const [persistToStorage, setPersistToStorage] = useState(false);
  const [backupProgress, setBackupProgress] = useState<BackupProgress | null>(null);
  const [backupJobId, setBackupJobId] = useState<string | null>(null);
  // Rolling event log for per-table / per-object status (last N)
  const [backupEvents, setBackupEvents] = useState<Array<{ at: string; phase: string; item: string | null; message: string | null }>>([]);
  const [cancelingBackup, setCancelingBackup] = useState(false);

  // Retention policy
  const [retention, setRetention] = useState<BackupRetentionPolicy | null>(null);
  const [retentionSaving, setRetentionSaving] = useState(false);
  const [retentionError, setRetentionError] = useState<string | null>(null);
  const [stored, setStored] = useState<StoredBackup[]>([]);
  const [storedLoading, setStoredLoading] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [pruneMsg, setPruneMsg] = useState<string | null>(null);
  const [retentionRuns, setRetentionRuns] = useState<BackupRetentionRun[]>([]);




  // Storage bucket / path-prefix selection
  const [storageAll, setStorageAll] = useState(true);
  const [availableBuckets, setAvailableBuckets] = useState<Array<{ name: string; public: boolean }> | null>(null);
  const [bucketsLoading, setBucketsLoading] = useState(false);
  const [bucketsError, setBucketsError] = useState<string | null>(null);
  // name -> { checked, include (raw text), exclude (raw text) }
  const [bucketPicks, setBucketPicks] = useState<Record<string, { checked: boolean; include: string; exclude: string }>>({});

  // Fetch bucket list when the user opts into a custom selection
  useEffect(() => {
    if (storageAll || !includeStorage || availableBuckets !== null || bucketsLoading) return;
    setBucketsLoading(true);
    setBucketsError(null);
    loadBuckets()
      .then((list) => {
        setAvailableBuckets(list);
        setBucketPicks((prev) => {
          const next = { ...prev };
          for (const b of list) {
            if (!next[b.name]) next[b.name] = { checked: true, include: "", exclude: "" };
          }
          return next;
        });
      })
      .catch((e) => setBucketsError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBucketsLoading(false));
  }, [storageAll, includeStorage, availableBuckets, bucketsLoading, loadBuckets]);


  // Restore state
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);
  // Keep the most recent dry-run result so we can compare it side-by-side
  // with the actual live restore outcome (planned vs actual).
  const [dryRunResult, setDryRunResult] = useState<RestoreResult | null>(null);
  const [liveResult, setLiveResult] = useState<RestoreResult | null>(null);
  const [confirmLive, setConfirmLive] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingStored, setPendingStored] = useState<StoredBackup | null>(null);
  const [loadingStoredForRestore, setLoadingStoredForRestore] = useState<string | null>(null);
  const [verification, setVerification] = useState<ManifestValidation | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [skipVerify, setSkipVerify] = useState(false);

  const [restoreIncludeStorage, setRestoreIncludeStorage] = useState(true);
  const [restoreProgress, setRestoreProgress] = useState<RestoreProgress | null>(null);
  const [restoreEvents, setRestoreEvents] = useState<Array<{ at: string; phase: string; item: string | null; message: string | null }>>([]);


  const [restoreJobId, setRestoreJobId] = useState<string | null>(null);
  const [cancelingRestore, setCancelingRestore] = useState(false);
  const [restoreStartMs, setRestoreStartMs] = useState<number | null>(null);
  const [backupStartMs, setBackupStartMs] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!restoreBusy && !busy) return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [restoreBusy, busy]);


  async function onCancelRestore() {
    if (!restoreJobId || cancelingRestore) return;
    setCancelingRestore(true);
    try {
      await runCancelRestore({ data: { jobId: restoreJobId } });
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : String(err));
    } finally {
      setCancelingRestore(false);
    }
  }
  async function onCancelBackup() {
    if (!backupJobId || cancelingBackup) return;
    setCancelingBackup(true);
    try {
      await runCancelBackup({ data: { jobId: backupJobId } });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCancelingBackup(false);
    }
  }


  const fileInputRef = useRef<HTMLInputElement>(null);

  // Subscribe to realtime restore progress for the active job
  useEffect(() => {
    if (!restoreJobId) return;
    // Prime with the latest row (in case events fire before subscribe completes)
    supabase
      .from("restore_progress")
      .select("*")
      .eq("job_id", restoreJobId)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setRestoreProgress(data as RestoreProgress);
      });

    const channel = supabase
      .channel(`restore-progress-${restoreJobId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "restore_progress",
          filter: `job_id=eq.${restoreJobId}`,
        },
        (payload) => {
          const row = (payload.new ?? payload.old) as RestoreProgress | undefined;
          if (!row) return;
          setRestoreProgress(row);
          setRestoreEvents((prev) => [
            { at: row.updated_at, phase: row.phase, item: row.current_item, message: row.message },
            ...prev,
          ].slice(0, 100));
        },

      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [restoreJobId]);

  // Subscribe to realtime backup progress for the active job
  useEffect(() => {
    if (!backupJobId) return;
    supabase
      .from("backup_progress")
      .select("*")
      .eq("job_id", backupJobId)
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
          const row = data as BackupProgress;
          setBackupProgress(row);
          setBackupEvents((prev) => [
            { at: row.updated_at, phase: row.phase, item: row.current_item, message: row.message },
            ...prev,
          ].slice(0, 100));
        }
      });

    const channel = supabase
      .channel(`backup-progress-${backupJobId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "backup_progress",
          filter: `job_id=eq.${backupJobId}`,
        },
        (payload) => {
          const row = (payload.new ?? payload.old) as BackupProgress | undefined;
          if (!row) return;
          setBackupProgress(row);
          setBackupEvents((prev) => [
            { at: row.updated_at, phase: row.phase, item: row.current_item, message: row.message },
            ...prev,
          ].slice(0, 100));
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [backupJobId]);

  // On first mount, hydrate the event panels with recently persisted events so
  // reopening the page shows the last backup/restore activity even if no job is
  // currently active in this browser session.
  useEffect(() => {
    let canceled = false;
    (async () => {
      const [{ data: b }, { data: r }] = await Promise.all([
        supabase
          .from("backup_event_log")
          .select("job_id, phase, current_item, message, created_at")
          .eq("kind", "backup")
          .order("created_at", { ascending: false })
          .limit(100),
        supabase
          .from("backup_event_log")
          .select("job_id, phase, current_item, message, created_at")
          .eq("kind", "restore")
          .order("created_at", { ascending: false })
          .limit(100),
      ]);
      if (canceled) return;
      if (b && b.length) {
        setBackupEvents((prev) =>
          prev.length
            ? prev
            : b.map((e) => ({
                at: e.created_at as string,
                phase: (e.phase as string) ?? "",
                item: (e.current_item as string | null) ?? null,
                message: (e.message as string | null) ?? null,
              })),
        );
      }
      if (r && r.length) {
        setRestoreEvents((prev) =>
          prev.length
            ? prev
            : r.map((e) => ({
                at: e.created_at as string,
                phase: (e.phase as string) ?? "",
                item: (e.current_item as string | null) ?? null,
                message: (e.message as string | null) ?? null,
              })),
        );
      }
    })().catch(() => {});
    return () => {
      canceled = true;
    };
  }, []);



  // Revoke all session blob URLs when the page unmounts
  useEffect(() => {
    return () => {
      for (const h of history) URL.revokeObjectURL(h.url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load retention policy + stored backups + runs
  const refreshStored = async () => {
    setStoredLoading(true);
    try {
      const [s, r] = await Promise.all([loadStored(), loadRuns()]);
      setStored(s);
      setRetentionRuns(r);
    } catch (e) {
      setRetentionError(e instanceof Error ? e.message : String(e));
    } finally {
      setStoredLoading(false);
    }
  };
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [p, s, r] = await Promise.all([loadRetention(), loadStored(), loadRuns()]);
        if (cancelled) return;
        setRetention(p);
        setPersistToStorage(p.auto_persist);
        setStored(s);
        setRetentionRuns(r);
      } catch (e) {
        if (!cancelled) setRetentionError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onSaveRetention() {
    if (!retention) return;
    setRetentionSaving(true);
    setRetentionError(null);
    try {
      const saved = await saveRetention({ data: retention });
      setRetention(saved);
      setPersistToStorage(saved.auto_persist);
    } catch (e) {
      setRetentionError(e instanceof Error ? e.message : String(e));
    } finally {
      setRetentionSaving(false);
    }
  }
  async function onPruneNow() {
    setPruning(true);
    setPruneMsg(null);
    setRetentionError(null);
    try {
      const res = await pruneNow();
      setPruneMsg(
        res.deleted > 0
          ? `Deleted ${res.deleted} backup(s). Scanned ${res.scanned}.`
          : `No backups matched the policy (scanned ${res.scanned}).`,
      );
      await refreshStored();
    } catch (e) {
      setRetentionError(e instanceof Error ? e.message : String(e));
    } finally {
      setPruning(false);
    }
  }
  async function onDownloadStored(path: string) {
    try {
      const res = await downloadStored({ data: { path } });
      const bin = atob(res.base64);
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([buf], { type: "application/zip" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setRetentionError(e instanceof Error ? e.message : String(e));
    }
  }
  async function onDeleteStored(path: string) {
    if (!confirm(`Delete backup ${path}?`)) return;
    try {
      await deleteStored({ data: { path } });
      await refreshStored();
    } catch (e) {
      setRetentionError(e instanceof Error ? e.message : String(e));
    }
  }



  function splitPrefixes(raw: string): string[] {
    return raw.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  }

  function downloadEventLog(
    kind: "backup" | "restore",
    format: "csv" | "json",
    events: Array<{ at: string; phase: string; item: string | null; message: string | null }>,
  ) {
    if (!events.length) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `${kind}-event-log-${stamp}.${format}`;
    let blob: Blob;
    if (format === "json") {
      blob = new Blob([JSON.stringify({ kind, exported_at: new Date().toISOString(), events }, null, 2)], {
        type: "application/json",
      });
    } else {
      const esc = (v: unknown) => {
        const s = v === null || v === undefined ? "" : String(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const rows = [
        ["timestamp", "kind", "phase", "item", "message"].join(","),
        ...events.map((e) => [esc(e.at), esc(kind), esc(e.phase), esc(e.item), esc(e.message)].join(",")),
      ];
      blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }


  async function onBackup() {
    setBusy(true);
    setError(null);
    setBackupProgress(null);
    setBackupEvents([]);
    const jobId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setBackupJobId(jobId);
    setBackupStartMs(Date.now());
    setNowTick(Date.now());
    try {
      const storageBuckets: StorageBucketSelection[] = storageAll
        ? []
        : Object.entries(bucketPicks)
            .filter(([, v]) => v.checked)
            .map(([name, v]) => ({
              name,
              includePrefixes: splitPrefixes(v.include),
              excludePrefixes: splitPrefixes(v.exclude),
            }));
      const res = await runBackup({
        data: { includeStorage, storageAll, storageBuckets, jobId, persistToStorage },
      });

      setResult(res);
      if (res.canceled || !res.base64) {
        setError("Backup canceled — partial progress discarded, no archive was written.");
      } else {
        const url = resultToBlobUrl(res);
        setHistory((prev) => [{ result: res, url }, ...prev]);
        const a = document.createElement("a");
        a.href = url;
        a.download = res.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err) {

      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setCancelingBackup(false);
    }
  }


  async function loadRestoreSource(): Promise<{ base64: string; filename: string; size: number } | null> {
    if (pendingFile) {
      const base64 = await fileToBase64(pendingFile);
      return { base64, filename: pendingFile.name, size: pendingFile.size };
    }
    if (pendingStored) {
      const res = await downloadStored({ data: { path: pendingStored.path } });
      return { base64: res.base64, filename: res.filename, size: res.bytes };
    }
    return null;
  }

  async function onVerify() {
    if (!pendingFile && !pendingStored) {
      setVerifyError("Choose a backup ZIP or a stored backup first");
      return;
    }
    setVerifyBusy(true);
    setVerifyError(null);
    setVerification(null);
    try {
      const src = await loadRestoreSource();
      if (!src) throw new Error("No backup selected");
      const res = await runVerify({ data: { base64: src.base64 } });
      setVerification(res);
      if (!res.ok) {
        setVerifyError(
          res.error ??
            `Verification failed — ${res.mismatched.length} mismatched, ${res.missing.length} missing`,
        );
      }
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifyBusy(false);
    }
  }

  async function onRestore(dryRun: boolean) {

    if (!pendingFile && !pendingStored) {
      setRestoreError("Choose a backup ZIP or a stored backup first");
      return;
    }
    if (!dryRun && !confirmLive) {
      setRestoreError("Tick the confirmation box before running a live restore");
      return;
    }
    setRestoreBusy(true);
    setRestoreError(null);
    setRestoreResult(null);
    setRestoreProgress(null);
    setRestoreEvents([]);

    const jobId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setRestoreJobId(jobId);
    setRestoreStartMs(Date.now());
    setNowTick(Date.now());

    try {
      const src = await loadRestoreSource();
      if (!src) throw new Error("No backup selected");
      const res = await runRestore({
        data: {
          base64: src.base64,
          filename: src.filename,
          dryRun,
          includeStorage: restoreIncludeStorage,
          skipVerify,

          jobId,
        },
      });
      setRestoreResult(res);
      if (dryRun) setDryRunResult(res);
      else setLiveResult(res);
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : String(err));
    } finally {
      setRestoreBusy(false);
    }
  }

  async function onUseStoredForRestore(b: StoredBackup) {
    setLoadingStoredForRestore(b.path);
    try {
      setPendingStored(b);
      setPendingFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setRestoreResult(null);
      setRestoreError(null);
      setVerification(null);
      setVerifyError(null);
    } finally {
      setLoadingStoredForRestore(null);
    }
  }


  const truncated = result?.tables.filter((t) => t.truncated) ?? [];
  const failed = result?.tables.filter((t) => t.error) ?? [];
  const failedBuckets = result?.storage.filter((b) => b.error) ?? [];
  const failedObjects: Array<{ bucket: string; path: string; bytes: number; error?: string }> =
    result
      ? result.storage.flatMap((b) =>
          b.objects
            .filter((o) => o.status === "error")
            .map((o) => ({ bucket: b.name, path: o.path, bytes: o.bytes, error: o.error })),
        )
      : [];
  const hasFailures = failed.length > 0 || failedBuckets.length > 0 || failedObjects.length > 0;

  async function onRetryStorageFailures() {
    if (failedObjects.length === 0 && failedBuckets.length === 0) return;
    const grouped = new Map<string, string[]>();
    for (const o of failedObjects) {
      const arr = grouped.get(o.bucket) ?? [];
      arr.push(o.path);
      grouped.set(o.bucket, arr);
    }
    for (const b of failedBuckets) if (!grouped.has(b.name)) grouped.set(b.name, []);
    const buckets: StorageBucketSelection[] = Array.from(grouped.entries()).map(
      ([name, paths]) => ({ name, includePrefixes: paths }),
    );
    setBusy(true);
    setError(null);
    setBackupProgress(null);
    setBackupEvents([]);
    const jobId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setBackupJobId(jobId);
    try {
      const res = await runBackup({
        data: {
          includeStorage: true,
          storageAll: false,
          storageBuckets: buckets,
          jobId,
          persistToStorage,
        },
      });
      setResult(res);
      if (!res.canceled && res.base64) {
        const url = resultToBlobUrl(res);
        setHistory((prev) => [{ result: res, url }, ...prev]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setCancelingBackup(false);
    }
  }
  const restoreFailed = restoreResult?.tables.filter((t) => t.error) ?? [];
  const [csvBusy, setCsvBusy] = useState<null | "results" | "drift">(null);
  const [csvStatus, setCsvStatus] = useState<
    | null
    | { kind: "success" | "error"; which: "results" | "drift"; message: string }
  >(null);

  async function handleCsvDownload(
    which: "results" | "drift",
    build: () => string,
    filename: string,
  ) {
    setCsvBusy(which);
    setCsvStatus(null);
    try {
      // Yield so the disabled/loading state paints before potentially heavy work.
      await new Promise((r) => setTimeout(r, 0));
      const csv = build();
      if (!csv || csv.trim().length === 0) {
        throw new Error("No data available to export");
      }
      triggerCsvDownload(csv, filename);
      setCsvStatus({
        kind: "success",
        which,
        message: `Downloaded ${filename}`,
      });
    } catch (e) {
      setCsvStatus({
        kind: "error",
        which,
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setCsvBusy(null);
    }
  }


  return (
    <div className="container max-w-4xl py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <Database className="h-6 w-6" />
          Backup &amp; Restore
        </h1>
        <p className="text-muted-foreground mt-1">
          Admin-only. Every backup and restore action is written to the audit log with your user.
        </p>
      </div>

      <BackupSchedulePanel />



      <Card>
        <CardHeader>
          <CardTitle>What gets backed up</CardTitle>
          <CardDescription>Snapshots the live application data in the public schema.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div>
            <div className="font-medium mb-1">Included</div>
            <ul className="list-disc pl-5 text-muted-foreground space-y-0.5">
              <li>All public database tables (listings, orders, users, drops, audit, etc.)</li>
              <li>Every Storage bucket + its objects under <code>storage/&lt;bucket&gt;/&lt;path&gt;</code></li>
              <li>A <code>manifest.json</code> with row counts, bucket summary, and any errors</li>
              <li>A <code>README.md</code> describing restore steps</li>
            </ul>
          </div>
          <div>
            <div className="font-medium mb-1">Not included (backed up elsewhere)</div>
            <ul className="list-disc pl-5 text-muted-foreground space-y-0.5">
              <li>
                <strong>Source code, scripts, and migrations</strong> — versioned in the connected
                GitHub repository. Use <em>Code → Download ZIP</em> or <code>git clone</code>.
              </li>
              <li>Auth users and secrets are managed outside the database.</li>
            </ul>
          </div>
          <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Size caps apply</AlertTitle>
            <AlertDescription>
              Tables: up to 20,000 rows each. Storage: 25MB per object, 200MB total, 5,000 objects
              per bucket. Skipped items are flagged in the manifest.
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Run a backup</CardTitle>
          <CardDescription>
            The ZIP downloads automatically. Logged as <code>admin.backup.created</code>.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-2">
            <Checkbox
              id="include-storage"
              checked={includeStorage}
              onCheckedChange={(v) => setIncludeStorage(v === true)}
            />
            <label htmlFor="include-storage" className="text-sm leading-snug">
              Include Storage uploads (files in buckets). Uncheck for a smaller,
              database-only backup.
            </label>
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id="persist-storage"
              checked={persistToStorage}
              onCheckedChange={(v) => setPersistToStorage(v === true)}
            />
            <label htmlFor="persist-storage" className="text-sm leading-snug">
              Persist archive to server storage (enables retention & later
              re-download from any device).
            </label>
          </div>


          {includeStorage && (
            <div className="rounded-md border p-3 space-y-3 bg-muted/20">
              <div className="flex items-start gap-2">
                <Checkbox
                  id="storage-all"
                  checked={storageAll}
                  onCheckedChange={(v) => setStorageAll(v === true)}
                />
                <label htmlFor="storage-all" className="text-sm leading-snug font-medium">
                  Include <span className="uppercase">everything</span> — all buckets and every path (default)
                </label>
              </div>

              {!storageAll && (
                <div className="space-y-3 pl-6">
                  <p className="text-xs text-muted-foreground">
                    Tick the buckets you want, and optionally restrict by path prefix.
                    Prefixes match the start of the object key (e.g. <code>public/</code> or
                    <code> uploads/2025/</code>). Separate multiple with commas or new lines.
                    Excludes take priority over includes.
                  </p>

                  {bucketsLoading && (
                    <div className="text-sm text-muted-foreground flex items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading buckets…
                    </div>
                  )}
                  {bucketsError && (
                    <Alert variant="destructive">
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription>{bucketsError}</AlertDescription>
                    </Alert>
                  )}

                  {availableBuckets && availableBuckets.length === 0 && (
                    <p className="text-sm text-muted-foreground">No storage buckets found.</p>
                  )}

                  {availableBuckets?.map((b) => {
                    const pick = bucketPicks[b.name] ?? { checked: true, include: "", exclude: "" };
                    const update = (patch: Partial<typeof pick>) =>
                      setBucketPicks((prev) => ({ ...prev, [b.name]: { ...pick, ...patch } }));
                    return (
                      <div key={b.name} className="rounded border bg-background p-3 space-y-2">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id={`bucket-${b.name}`}
                            checked={pick.checked}
                            onCheckedChange={(v) => update({ checked: v === true })}
                          />
                          <label htmlFor={`bucket-${b.name}`} className="text-sm font-medium">
                            {b.name}
                          </label>
                          <Badge variant="outline" className="text-[10px]">
                            {b.public ? "public" : "private"}
                          </Badge>
                        </div>
                        {pick.checked && (
                          <div className="grid gap-2 sm:grid-cols-2 pl-6">
                            <div>
                              <label className="text-xs text-muted-foreground">
                                Include prefixes (blank = all)
                              </label>
                              <textarea
                                className="mt-1 w-full rounded border bg-background px-2 py-1 text-xs font-mono"
                                rows={2}
                                placeholder="e.g. public/, avatars/"
                                value={pick.include}
                                onChange={(e) => update({ include: e.target.value })}
                              />
                            </div>
                            <div>
                              <label className="text-xs text-muted-foreground">
                                Exclude prefixes
                              </label>
                              <textarea
                                className="mt-1 w-full rounded border bg-background px-2 py-1 text-xs font-mono"
                                rows={2}
                                placeholder="e.g. tmp/, cache/"
                                value={pick.exclude}
                                onChange={(e) => update({ exclude: e.target.value })}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          <Button onClick={onBackup} disabled={busy} size="lg">
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Preparing backup…
              </>
            ) : (
              <>
                <Download className="h-4 w-4 mr-2" />
                Create &amp; download backup
              </>
            )}
          </Button>

          {(busy || backupProgress) && (
            <div className="border rounded-md p-3 space-y-3 bg-muted/30">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {busy && <Loader2 className="h-4 w-4 animate-spin shrink-0" />}
                  <span className="text-sm font-medium capitalize">{backupProgress?.phase ?? "starting"}</span>
                  {backupProgress?.current_item && (
                    <span className="text-xs text-muted-foreground font-mono truncate">
                      · {backupProgress.current_item}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Badge
                    variant={
                      backupProgress?.phase === "error"
                        ? "destructive"
                        : backupProgress?.phase === "canceled"
                        ? "outline"
                        : "secondary"
                    }
                  >
                    {backupProgress?.phase === "done"
                      ? "complete"
                      : backupProgress?.phase === "canceled"
                      ? "canceled"
                      : busy
                      ? cancelingBackup ? "canceling…" : "running"
                      : backupProgress?.phase ?? "…"}
                  </Badge>
                  {busy && (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={onCancelBackup}
                      disabled={cancelingBackup || !backupJobId}
                    >
                      {cancelingBackup ? "Canceling…" : "Cancel backup"}
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between text-xs text-muted-foreground mb-1">
                    <span>Items</span>
                    <span className="tabular-nums">
                      {(backupProgress?.processed_items ?? 0).toLocaleString()} /{" "}
                      {(backupProgress?.total_items ?? 0).toLocaleString()}
                    </span>
                  </div>
                  <Progress
                    value={
                      backupProgress?.total_items
                        ? Math.min(100, (backupProgress.processed_items / backupProgress.total_items) * 100)
                        : 0
                    }
                  />
                </div>
                <div>
                  <div className="flex justify-between text-xs text-muted-foreground mb-1">
                    <span>Rows</span>
                    <span className="tabular-nums">
                      {(backupProgress?.processed_rows ?? 0).toLocaleString()}
                      {backupProgress?.total_rows ? ` / ~${backupProgress.total_rows.toLocaleString()}` : ""}
                    </span>
                  </div>
                  <Progress
                    value={
                      backupProgress?.total_rows
                        ? Math.min(100, (backupProgress.processed_rows / backupProgress.total_rows) * 100)
                        : busy ? undefined as unknown as number : 0
                    }
                  />
                </div>
              </div>

              {(() => {
                if (!backupStartMs) return null;
                const elapsedMs = Math.max(1, nowTick - backupStartMs);
                const elapsedSec = elapsedMs / 1000;
                const itemsDone = backupProgress?.processed_items ?? 0;
                const itemsTotal = backupProgress?.total_items ?? 0;
                const rowsDone = backupProgress?.processed_rows ?? 0;
                const rowsTotal = backupProgress?.total_rows ?? 0;
                const itemsPerSec = itemsDone / elapsedSec;
                const rowsPerSec = rowsDone / elapsedSec;
                const remainingItems = Math.max(0, itemsTotal - itemsDone);
                const remainingRows = Math.max(0, rowsTotal - rowsDone);
                const etaItemsSec = itemsPerSec > 0 && itemsTotal > 0 ? remainingItems / itemsPerSec : null;
                const etaRowsSec = rowsPerSec > 0 && rowsTotal > 0 ? remainingRows / rowsPerSec : null;
                const etaSec = backupProgress?.phase === "done" || backupProgress?.phase === "canceled"
                  ? 0
                  : etaItemsSec ?? etaRowsSec;
                const fmtDur = (s: number | null) => {
                  if (s == null || !isFinite(s)) return "—";
                  if (s < 60) return `${Math.round(s)}s`;
                  const m = Math.floor(s / 60);
                  const rem = Math.round(s - m * 60);
                  if (m < 60) return `${m}m ${rem}s`;
                  const h = Math.floor(m / 60);
                  return `${h}h ${m - h * 60}m`;
                };
                const fmtRate = (r: number) =>
                  r >= 100 ? r.toFixed(0) : r >= 10 ? r.toFixed(1) : r.toFixed(2);
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md border bg-background/50 p-2 text-xs">
                    <div>
                      <div className="text-muted-foreground">Elapsed</div>
                      <div className="font-medium tabular-nums">{fmtDur(elapsedSec)}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Items / sec</div>
                      <div className="font-medium tabular-nums">
                        {itemsDone > 0 ? fmtRate(itemsPerSec) : "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Rows / sec</div>
                      <div className="font-medium tabular-nums">
                        {rowsDone > 0 ? fmtRate(rowsPerSec) : "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">ETA</div>
                      <div className="font-medium tabular-nums">{fmtDur(etaSec)}</div>
                    </div>
                  </div>
                );
              })()}


              {backupProgress?.message && (
                <div className="text-xs text-muted-foreground">{backupProgress.message}</div>
              )}

              {backupEvents.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <div className="text-xs text-muted-foreground">
                      Event log ({backupEvents.length})
                    </div>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => downloadEventLog("backup", "csv", backupEvents)}
                      >
                        Download CSV
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => downloadEventLog("backup", "json", backupEvents)}
                      >
                        Download JSON
                      </Button>
                    </div>
                  </div>
                  <div className="max-h-48 overflow-auto border rounded bg-background text-xs font-mono">
                    <ul className="divide-y">
                      {backupEvents.map((e, i) => (
                        <li key={i} className="px-2 py-1 flex gap-2">
                          <span className="text-muted-foreground shrink-0">
                            {new Date(e.at).toLocaleTimeString()}
                          </span>
                          <span className="uppercase text-[10px] text-muted-foreground shrink-0 w-16">
                            {e.phase}
                          </span>
                          {e.item && <span className="text-primary shrink-0 truncate max-w-[180px]">{e.item}</span>}
                          {e.message && <span className="truncate">{e.message}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

            </div>
          )}



          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Backup failed</AlertTitle>
              <AlertDescription className="break-words">{error}</AlertDescription>
            </Alert>
          )}

          {history.length > 0 && (
            <div className="border rounded-md">
              <div className="px-3 py-2 bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                <span>Backups from this session</span>
                <span>{history.length}</span>
              </div>
              <ul className="divide-y">
                {history.map((h, idx) => (
                  <li key={`${h.result.filename}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono text-xs truncate">{h.result.filename}</div>
                      <div className="text-xs text-muted-foreground">
                        {formatBytes(h.result.bytes)} · {h.result.tables.length} tables
                        {h.result.storage.length > 0 && ` · ${h.result.storage.length} buckets`}
                        {" · "}
                        {new Date(h.result.createdAt).toLocaleTimeString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <a
                        href={h.url}
                        download={h.result.filename}
                        className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-md border hover:bg-accent"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download ZIP
                      </a>
                      <Button variant="ghost" size="sm" onClick={() => triggerManifestCsv(h.result)}>
                        Manifest CSV
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setDetailsBackup(h.result)}>
                        View details
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="px-3 py-2 text-[11px] text-muted-foreground border-t">
                Links live only in this browser tab. Save the file locally for long-term storage.
              </div>
            </div>
          )}



          {result && (
            <div className="space-y-3">
              <Alert>
                <CheckCircle2 className="h-4 w-4" />
                <AlertTitle>Backup ready</AlertTitle>
                <AlertDescription>
                  <span className="font-mono text-xs">{result.filename}</span> ·{" "}
                  {formatBytes(result.bytes)} · {result.tables.length} tables
                  {failed.length > 0 && ` · ${failed.length} failed`}
                  {truncated.length > 0 && ` · ${truncated.length} truncated`}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => triggerDownload(result)}>
                      <Download className="h-3.5 w-3.5 mr-1.5" />
                      Download again
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => triggerManifestCsv(result)}>
                      <Download className="h-3.5 w-3.5 mr-1.5" />
                      Manifest CSV
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>

              {hasFailures && (
                <div className="border border-destructive/40 rounded-md overflow-hidden bg-destructive/5">
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-destructive/10">
                    <div className="text-sm font-medium">
                      Failures ({failed.length} table{failed.length === 1 ? "" : "s"},{" "}
                      {failedBuckets.length} bucket{failedBuckets.length === 1 ? "" : "s"},{" "}
                      {failedObjects.length} object{failedObjects.length === 1 ? "" : "s"})
                    </div>
                    <div className="flex gap-2">
                      {(failedObjects.length > 0 || failedBuckets.length > 0) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={onRetryStorageFailures}
                          disabled={busy}
                        >
                          Retry failed storage
                        </Button>
                      )}
                      <Button size="sm" onClick={onBackup} disabled={busy}>
                        Retry backup
                      </Button>
                    </div>
                  </div>
                  <ul className="divide-y text-xs">
                    {failed.map((t) => (
                      <li key={`t-${t.name}`} className="px-3 py-1.5 flex justify-between gap-3">
                        <span className="font-mono">table · {t.name}</span>
                        <span className="text-destructive truncate">{t.error}</span>
                      </li>
                    ))}
                    {failedBuckets.map((b) => (
                      <li key={`b-${b.name}`} className="px-3 py-1.5 flex justify-between gap-3">
                        <span className="font-mono">bucket · {b.name}</span>
                        <span className="text-destructive truncate">{b.error}</span>
                      </li>
                    ))}
                    {failedObjects.map((o, i) => (
                      <li key={`o-${i}`} className="px-3 py-1.5 flex justify-between gap-3">
                        <span className="font-mono truncate">
                          object · {o.bucket}/{o.path}
                        </span>
                        <span className="text-destructive truncate">{o.error ?? "error"}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="border rounded-md overflow-hidden">

                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="text-left px-3 py-2">Table</th>
                      <th className="text-right px-3 py-2">Rows exported</th>
                      <th className="text-right px-3 py-2">Total in DB</th>
                      <th className="text-left px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {result.tables.map((t) => (
                      <tr key={t.name}>
                        <td className="px-3 py-1.5 font-mono text-xs">{t.name}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">
                          {t.rows.toLocaleString()}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">
                          {t.total.toLocaleString()}
                        </td>
                        <td className="px-3 py-1.5">
                          {t.error ? (
                            <span className="text-destructive text-xs">{t.error}</span>
                          ) : t.truncated ? (
                            <span className="text-amber-600 text-xs">Truncated</span>
                          ) : (
                            <span className="text-green-600 text-xs">OK</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {result.storage.length > 0 && (
                <div className="border rounded-md overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="text-left px-3 py-2">Storage bucket</th>
                        <th className="text-right px-3 py-2">Included</th>
                        <th className="text-right px-3 py-2">Total</th>
                        <th className="text-right px-3 py-2">Bytes</th>
                        <th className="text-left px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {result.storage.map((b) => (
                        <tr key={b.name}>
                          <td className="px-3 py-1.5 font-mono text-xs">
                            {b.name}
                            {b.public && (
                              <span className="ml-2 text-[10px] uppercase text-muted-foreground">
                                public
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">
                            {b.included_objects.toLocaleString()}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">
                            {b.total_objects.toLocaleString()}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">
                            {formatBytes(b.bytes)}
                          </td>
                          <td className="px-3 py-1.5">
                            {b.error ? (
                              <span className="text-destructive text-xs">{b.error}</span>
                            ) : b.truncated ? (
                              <span className="text-amber-600 text-xs">Truncated</span>
                            ) : (
                              <span className="text-green-600 text-xs">OK</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Retention policy</CardTitle>
          <CardDescription>
            Automatically prune persisted backups by age or count. Prunes run
            after every persisted backup, or on demand.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {retentionError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{retentionError}</AlertDescription>
            </Alert>
          )}
          {!retention ? (
            <div className="text-sm text-muted-foreground">Loading policy…</div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={retention.enabled}
                    onCheckedChange={(v) =>
                      setRetention({ ...retention, enabled: v === true })
                    }
                  />
                  Enable auto-pruning
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={retention.auto_persist}
                    onCheckedChange={(v) =>
                      setRetention({ ...retention, auto_persist: v === true })
                    }
                  />
                  Persist new backups by default
                </label>
                <div className="text-sm">
                  <label className="block text-muted-foreground mb-1">
                    Max backups to keep (0 = unlimited)
                  </label>
                  <input
                    type="number"
                    min={0}
                    className="w-full rounded border bg-background px-2 py-1"
                    value={retention.max_backups}
                    onChange={(e) =>
                      setRetention({
                        ...retention,
                        max_backups: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                  />
                </div>
                <div className="text-sm">
                  <label className="block text-muted-foreground mb-1">
                    Max age in days (0 = no age limit)
                  </label>
                  <input
                    type="number"
                    min={0}
                    className="w-full rounded border bg-background px-2 py-1"
                    value={retention.max_age_days}
                    onChange={(e) =>
                      setRetention({
                        ...retention,
                        max_age_days: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={onSaveRetention} disabled={retentionSaving}>
                  {retentionSaving ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : null}
                  Save policy
                </Button>
                <Button
                  variant="outline"
                  onClick={onPruneNow}
                  disabled={pruning || !retention.enabled}
                >
                  {pruning ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : null}
                  Run prune now
                </Button>
                <Button variant="ghost" onClick={refreshStored} disabled={storedLoading}>
                  Refresh
                </Button>
              </div>
              {pruneMsg && (
                <div className="text-sm text-muted-foreground">{pruneMsg}</div>
              )}
            </>
          )}

          <div>
            <div className="text-sm font-medium mb-2">
              Stored backups ({stored.length})
            </div>
            {stored.length === 0 ? (
              <div className="text-sm text-muted-foreground">
                No persisted backups yet. Enable “Persist archive to server
                storage” on a backup run.
              </div>
            ) : (
              <div className="border rounded divide-y max-h-72 overflow-auto">
                {stored.map((b) => (
                  <div
                    key={b.path}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-mono text-xs">{b.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {(b.size / 1024).toFixed(1)} KB
                        {b.createdAt
                          ? ` • ${new Date(b.createdAt).toLocaleString()}`
                          : ""}
                      </div>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => onUseStoredForRestore(b)}
                        disabled={loadingStoredForRestore === b.path}
                        title="Select this backup for the restore panel below"
                      >
                        {loadingStoredForRestore === b.path ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          "Use for restore"
                        )}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => onDownloadStored(b.path)}>
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => onDeleteStored(b.path)}>
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {retentionRuns.length > 0 && (
            <div>
              <div className="text-sm font-medium mb-2">Recent prune runs</div>
              <div className="border rounded divide-y max-h-56 overflow-auto text-xs">
                {retentionRuns.map((r) => (
                  <div key={r.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="text-muted-foreground">
                        {new Date(r.created_at).toLocaleString()} · {r.trigger_source}
                      </span>
                      {r.error ? (
                        <span className="ml-2 text-destructive">{r.error}</span>
                      ) : (
                        <span className="ml-2">
                          scanned {r.scanned_count}, deleted {r.deleted_count}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>


      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-destructive" />
            Restore from backup
          </CardTitle>
          <CardDescription>
            Upserts rows by <code>id</code>. Existing rows with the same id are OVERWRITTEN.
            Start with a dry-run.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Destructive operation</AlertTitle>
            <AlertDescription>
              A live restore modifies production data. Take a fresh backup first. Every attempt is
              audited as <code>admin.backup.restore_dryrun</code> or{" "}
              <code>admin.backup.restored</code>.
            </AlertDescription>
          </Alert>

          <div className="space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,application/zip"
              className="block text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-muted file:px-3 file:py-1.5 file:text-sm file:font-medium"
              onChange={(e) => {
                setPendingFile(e.target.files?.[0] ?? null);
                if (e.target.files?.[0]) setPendingStored(null);
                setRestoreResult(null);
                setRestoreError(null);
                setVerification(null);
                setVerifyError(null);
              }}

            />
            {pendingFile && (
              <div className="text-xs text-muted-foreground">
                Selected file: <span className="font-mono">{pendingFile.name}</span> ·{" "}
                {formatBytes(pendingFile.size)}
              </div>
            )}
            {pendingStored && !pendingFile && (
              <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
                <span>
                  Selected stored backup:{" "}
                  <span className="font-mono">{pendingStored.name}</span> ·{" "}
                  {formatBytes(pendingStored.size)}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => {
                    setPendingStored(null);
                    setRestoreResult(null);
                    setRestoreError(null);
                    setVerification(null);
                    setVerifyError(null);
                  }}
                >
                  Clear
                </Button>
              </div>
            )}
          </div>

          {(verification || verifyError) && (
            <Alert variant={verification?.ok ? "default" : "destructive"}>
              {verification?.ok ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <ShieldAlert className="h-4 w-4" />
              )}
              <AlertTitle>
                {verification?.ok
                  ? "Archive integrity verified"
                  : "Archive integrity check failed"}
              </AlertTitle>
              <AlertDescription className="space-y-1 text-xs">
                {verification && (
                  <div>
                    Verified {verification.verified}/{verification.totalFiles} files
                    {verification.hasChecksums ? "" : " (no checksum manifest present)"}.
                    {verification.mismatched.length > 0 &&
                      ` ${verification.mismatched.length} mismatched.`}
                    {verification.missing.length > 0 &&
                      ` ${verification.missing.length} missing.`}
                  </div>
                )}
                {verifyError && <div>{verifyError}</div>}
                {verification?.mismatched.slice(0, 5).map((m) => (
                  <div key={m.path} className="font-mono">
                    ✗ {m.path}
                  </div>
                ))}
              </AlertDescription>
            </Alert>
          )}


          <div className="flex items-start gap-2">
            <Checkbox
              id="restore-include-storage"
              checked={restoreIncludeStorage}
              onCheckedChange={(v) => setRestoreIncludeStorage(v === true)}
            />
            <label htmlFor="restore-include-storage" className="text-sm leading-snug">
              Also restore Storage uploads from the archive (re-uploads every object,
              overwriting existing ones).
            </label>
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id="confirm-live"
              checked={confirmLive}
              onCheckedChange={(v) => setConfirmLive(v === true)}
            />
            <label htmlFor="confirm-live" className="text-sm leading-snug">
              I understand a live restore will overwrite existing rows in the database and I have
              taken a fresh backup.
            </label>
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id="skip-verify"
              checked={skipVerify}
              onCheckedChange={(v) => setSkipVerify(v === true)}
            />
            <label htmlFor="skip-verify" className="text-sm leading-snug text-muted-foreground">
              Skip integrity verification (not recommended — only for legacy archives without a
              checksum manifest).
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={onVerify}
              disabled={verifyBusy || (!pendingFile && !pendingStored)}
            >
              {verifyBusy ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4 mr-2" />
              )}
              Verify archive
            </Button>
            <Button
              variant="outline"
              onClick={() => onRestore(true)}
              disabled={restoreBusy || (!pendingFile && !pendingStored)}
            >
              {restoreBusy ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Upload className="h-4 w-4 mr-2" />
              )}
              Dry-run
            </Button>
            <Button
              variant="destructive"
              onClick={() => onRestore(false)}
              disabled={
                restoreBusy ||
                (!pendingFile && !pendingStored) ||
                !confirmLive ||
                (!skipVerify && (!verification || !verification.ok))
              }
            >

              {restoreBusy ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Upload className="h-4 w-4 mr-2" />
              )}
              Run live restore
            </Button>
          </div>

          {(restoreBusy || restoreProgress) && restoreProgress && (
            <div className="rounded-md border bg-muted/30 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {restoreProgress.phase === "done" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : restoreProgress.phase === "error" ? (
                    <AlertTriangle className="h-4 w-4 text-destructive" />
                  ) : (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  Live restore progress
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="capitalize">
                    {restoreProgress.phase}
                  </Badge>
                  {restoreBusy &&
                    restoreProgress.phase !== "done" &&
                    restoreProgress.phase !== "error" &&
                    restoreProgress.phase !== "canceled" && (
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={onCancelRestore}
                        disabled={cancelingRestore || !restoreJobId}
                      >
                        {cancelingRestore ? "Canceling…" : "Abort restore"}
                      </Button>
                    )}
                </div>
              </div>




              {(() => {
                if (!restoreStartMs) return null;
                const elapsedMs = Math.max(1, nowTick - restoreStartMs);
                const elapsedSec = elapsedMs / 1000;
                const rowsDone = restoreProgress.processed_rows ?? 0;
                const rowsTotal = restoreProgress.total_rows ?? 0;
                const itemsDone = restoreProgress.processed_items ?? 0;
                const itemsTotal = restoreProgress.total_items ?? 0;
                const isStorage = restoreProgress.phase === "storage";
                const rowsPerSec = rowsDone / elapsedSec;
                const objectsPerSec = itemsDone / elapsedSec;
                const remainingRows = Math.max(0, rowsTotal - rowsDone);
                const remainingObjects = Math.max(0, itemsTotal - itemsDone);
                const etaRowsSec = rowsPerSec > 0 ? remainingRows / rowsPerSec : null;
                const etaObjSec = objectsPerSec > 0 ? remainingObjects / objectsPerSec : null;
                const etaSec = isStorage ? etaObjSec : etaRowsSec ?? etaObjSec;
                const fmtDur = (s: number | null) => {
                  if (s == null || !isFinite(s)) return "—";
                  if (s < 60) return `${Math.round(s)}s`;
                  const m = Math.floor(s / 60);
                  const rem = Math.round(s - m * 60);
                  if (m < 60) return `${m}m ${rem}s`;
                  const h = Math.floor(m / 60);
                  return `${h}h ${m - h * 60}m`;
                };
                const fmtRate = (r: number) =>
                  r >= 100 ? r.toFixed(0) : r >= 10 ? r.toFixed(1) : r.toFixed(2);
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md border bg-background/50 p-2 text-xs">
                    <div>
                      <div className="text-muted-foreground">Elapsed</div>
                      <div className="font-medium tabular-nums">{fmtDur(elapsedSec)}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Rows / sec</div>
                      <div className="font-medium tabular-nums">
                        {rowsDone > 0 ? fmtRate(rowsPerSec) : "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Objects / sec</div>
                      <div className="font-medium tabular-nums">
                        {itemsDone > 0 && isStorage ? fmtRate(objectsPerSec) : "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">ETA</div>
                      <div className="font-medium tabular-nums">{fmtDur(etaSec)}</div>
                    </div>
                  </div>
                );
              })()}

              {restoreProgress.total_rows > 0 && (

                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>
                      Rows: {restoreProgress.processed_rows.toLocaleString()} /{" "}
                      {restoreProgress.total_rows.toLocaleString()}
                    </span>
                    <span>
                      {Math.min(
                        100,
                        Math.round(
                          (restoreProgress.processed_rows /
                            Math.max(1, restoreProgress.total_rows)) *
                            100,
                        ),
                      )}
                      %
                    </span>
                  </div>
                  <Progress
                    value={Math.min(
                      100,
                      (restoreProgress.processed_rows /
                        Math.max(1, restoreProgress.total_rows)) *
                        100,
                    )}
                  />
                </div>
              )}

              {restoreProgress.total_items > 0 && (
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>
                      {restoreProgress.phase === "storage" ? "Buckets" : "Tables"}:{" "}
                      {restoreProgress.processed_items} / {restoreProgress.total_items}
                    </span>
                    <span>
                      {Math.min(
                        100,
                        Math.round(
                          (restoreProgress.processed_items /
                            Math.max(1, restoreProgress.total_items)) *
                            100,
                        ),
                      )}
                      %
                    </span>
                  </div>
                  <Progress
                    value={Math.min(
                      100,
                      (restoreProgress.processed_items /
                        Math.max(1, restoreProgress.total_items)) *
                        100,
                    )}
                  />
                </div>
              )}

              <div className="text-xs text-muted-foreground break-words">
                {restoreProgress.current_item && (
                  <div>
                    <span className="font-medium text-foreground">Current: </span>
                    {restoreProgress.current_item}
                  </div>
                )}
                {restoreProgress.message && <div>{restoreProgress.message}</div>}
              </div>

              {restoreEvents.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <div className="text-xs text-muted-foreground">
                      Event log ({restoreEvents.length})
                    </div>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => downloadEventLog("restore", "csv", restoreEvents)}
                      >
                        Download CSV
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => downloadEventLog("restore", "json", restoreEvents)}
                      >
                        Download JSON
                      </Button>
                    </div>
                  </div>
                  <div className="max-h-48 overflow-auto border rounded bg-background text-xs font-mono">
                    <ul className="divide-y">
                      {restoreEvents.map((e, i) => (
                        <li key={i} className="px-2 py-1 flex gap-2">
                          <span className="text-muted-foreground shrink-0">
                            {new Date(e.at).toLocaleTimeString()}
                          </span>
                          <span className="uppercase text-[10px] text-muted-foreground shrink-0 w-16">
                            {e.phase}
                          </span>
                          {e.item && <span className="text-primary shrink-0 truncate max-w-[200px]">{e.item}</span>}
                          {e.message && <span className="truncate">{e.message}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

            </div>
          )}




          {restoreError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Restore failed</AlertTitle>
              <AlertDescription className="break-words">{restoreError}</AlertDescription>
            </Alert>
          )}

          {restoreResult && (
            <div className="space-y-3">
              <Alert>
                <CheckCircle2 className="h-4 w-4" />
                <AlertTitle>
                  {restoreResult.dryRun ? "Dry-run complete" : "Restore complete"}
                </AlertTitle>
                <AlertDescription>
                  {restoreResult.totalRows.toLocaleString()} rows across{" "}
                  {restoreResult.tables.filter((t) => t.parsed > 0).length} tables ·{" "}
                  {restoreResult.totalObjects.toLocaleString()} storage objects across{" "}
                  {restoreResult.storage.length} buckets
                  {restoreFailed.length > 0 && ` · ${restoreFailed.length} tables failed`}
                </AlertDescription>
              </Alert>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={csvBusy !== null}
                  aria-busy={csvBusy === "results"}
                  onClick={() => {
                    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
                    const base = (restoreResult.filename ?? "restore").replace(/\.zip$/i, "");
                    void handleCsvDownload(
                      "results",
                      () => restoreResultsCsv(restoreResult),
                      `${base}-${restoreResult.dryRun ? "dryrun" : "live"}-results-${stamp}.csv`,
                    );
                  }}
                >
                  {csvBusy === "results" ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4 mr-2" />
                  )}
                  {csvBusy === "results" ? "Preparing CSV…" : "Download results CSV"}
                </Button>
                {dryRunResult && liveResult && dryRunResult.filename === liveResult.filename && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={csvBusy !== null}
                    aria-busy={csvBusy === "drift"}
                    onClick={() => {
                      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
                      const base = (dryRunResult.filename ?? "restore").replace(/\.zip$/i, "");
                      void handleCsvDownload(
                        "drift",
                        () => restoreDriftCsv(dryRunResult, liveResult),
                        `${base}-drift-${stamp}.csv`,
                      );
                    }}
                  >
                    {csvBusy === "drift" ? (
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4 mr-2" />
                    )}
                    {csvBusy === "drift" ? "Preparing CSV…" : "Download drift CSV"}
                  </Button>
                )}
                {csvStatus && (
                  <span
                    role="status"
                    aria-live="polite"
                    className={`text-xs ${
                      csvStatus.kind === "success"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-destructive"
                    }`}
                  >
                    {csvStatus.kind === "success" ? "✓ " : "✗ "}
                    {csvStatus.message}
                  </span>
                )}
              </div>


              {/* Totals summary — inserted / updated / skipped */}
              {(() => {
                const totals = restoreResult.tables.reduce(
                  (a, t) => ({
                    inserted: a.inserted + (t.inserted ?? 0),
                    updated: a.updated + (t.updated ?? 0),
                    skippedNoId: a.skippedNoId + (t.skippedNoId ?? 0),
                    failed: a.failed + (t.failed ?? 0),
                  }),
                  { inserted: 0, updated: 0, skippedNoId: 0, failed: 0 },
                );
                const verb = restoreResult.dryRun ? "Would" : "";
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="rounded-md border p-3">
                      <div className="text-xs text-muted-foreground">
                        {verb ? "Would insert" : "Inserted"}
                      </div>
                      <div className="text-lg font-semibold text-green-600 tabular-nums">
                        {totals.inserted.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-md border p-3">
                      <div className="text-xs text-muted-foreground">
                        {verb ? "Would update" : "Updated"}
                      </div>
                      <div className="text-lg font-semibold text-blue-600 tabular-nums">
                        {totals.updated.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-md border p-3">
                      <div className="text-xs text-muted-foreground">Skipped (no id)</div>
                      <div className="text-lg font-semibold tabular-nums">
                        {totals.skippedNoId.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-md border p-3">
                      <div className="text-xs text-muted-foreground">Failed</div>
                      <div className={`text-lg font-semibold tabular-nums ${totals.failed ? "text-destructive" : ""}`}>
                        {totals.failed.toLocaleString()}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Per-table breakdown */}
              <div className="border rounded-md overflow-hidden overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="text-left px-3 py-2">Table</th>
                      <th className="text-right px-3 py-2">Parsed</th>
                      <th className="text-right px-3 py-2">
                        {restoreResult.dryRun ? "Would insert" : "Inserted"}
                      </th>
                      <th className="text-right px-3 py-2">
                        {restoreResult.dryRun ? "Would update" : "Updated"}
                      </th>
                      <th className="text-right px-3 py-2">Skipped</th>
                      <th className="text-right px-3 py-2">Failed</th>
                      <th className="text-left px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {restoreResult.tables
                      .filter((t) => t.parsed > 0 || t.error)
                      .map((t) => (
                        <tr key={t.name}>
                          <td className="px-3 py-1.5 font-mono text-xs">{t.name}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">
                            {t.parsed.toLocaleString()}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-green-600">
                            {(t.inserted ?? 0).toLocaleString()}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-blue-600">
                            {(t.updated ?? 0).toLocaleString()}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">
                            {(t.skippedNoId ?? 0).toLocaleString()}
                          </td>
                          <td className={`px-3 py-1.5 text-right tabular-nums ${(t.failed ?? 0) ? "text-destructive" : ""}`}>
                            {(t.failed ?? 0).toLocaleString()}
                          </td>
                          <td className="px-3 py-1.5">
                            {t.error ? (
                              <span className="text-destructive text-xs">{t.error}</span>
                            ) : restoreResult.dryRun ? (
                              <span className="text-muted-foreground text-xs">Planned</span>
                            ) : (
                              <span className="text-green-600 text-xs">OK</span>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>

              {/* Dry-run vs Live comparison */}
              {dryRunResult && liveResult && dryRunResult.filename === liveResult.filename && (
                <div className="border rounded-md">
                  <div className="px-3 py-2 bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground font-medium">
                    Dry-run vs live comparison — {dryRunResult.filename}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-xs text-muted-foreground">
                        <tr className="border-b">
                          <th className="text-left px-3 py-2">Table</th>
                          <th className="text-right px-3 py-2" colSpan={2}>Inserted (plan → actual)</th>
                          <th className="text-right px-3 py-2" colSpan={2}>Updated (plan → actual)</th>
                          <th className="text-right px-3 py-2">Diff</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {(() => {
                          const byName = new Map(liveResult.tables.map((t) => [t.name, t]));
                          const rows = dryRunResult.tables.filter(
                            (t) => t.parsed > 0 || byName.get(t.name)?.parsed,
                          );
                          return rows.map((planned) => {
                            const actual = byName.get(planned.name);
                            const iP = planned.inserted ?? 0;
                            const iA = actual?.inserted ?? 0;
                            const uP = planned.updated ?? 0;
                            const uA = actual?.updated ?? 0;
                            const diff = (iA - iP) + (uA - uP);
                            const drift = iP !== iA || uP !== uA;
                            return (
                              <tr key={planned.name} className={drift ? "bg-amber-50 dark:bg-amber-950/20" : ""}>
                                <td className="px-3 py-1.5 font-mono text-xs">{planned.name}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{iP}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-green-600">→ {iA}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{uP}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-blue-600">→ {uA}</td>
                                <td className={`px-3 py-1.5 text-right tabular-nums text-xs ${drift ? "font-medium" : "text-muted-foreground"}`}>
                                  {diff > 0 ? `+${diff}` : diff}
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-3 py-2 text-xs text-muted-foreground border-t">
                    Rows highlighted in amber drifted between the dry-run plan and the live restore
                    (typically because data changed in between, or a chunk failed mid-run).
                  </div>
                </div>
              )}



              {restoreResult.storage.length > 0 && (
                <div className="border rounded-md overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="text-left px-3 py-2">Storage bucket</th>
                        <th className="text-right px-3 py-2">Parsed</th>
                        <th className="text-right px-3 py-2">Uploaded</th>
                        <th className="text-left px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {restoreResult.storage.map((b) => (
                        <tr key={b.bucket}>
                          <td className="px-3 py-1.5 font-mono text-xs">
                            {b.bucket}
                            {b.created_bucket && (
                              <span className="ml-2 text-[10px] uppercase text-green-600">
                                created
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">
                            {b.parsed.toLocaleString()}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">
                            {b.uploaded.toLocaleString()}
                          </td>
                          <td className="px-3 py-1.5">
                            {b.error ? (
                              <span className="text-destructive text-xs">{b.error}</span>
                            ) : restoreResult.dryRun ? (
                              <span className="text-muted-foreground text-xs">Would upload</span>
                            ) : (
                              <span className="text-green-600 text-xs">OK</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!detailsBackup} onOpenChange={(o) => !o && setDetailsBackup(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Backup details</DialogTitle>
            <DialogDescription>
              Manifest fields and storage selection captured in this archive.
            </DialogDescription>
          </DialogHeader>
          {detailsBackup && (
            <div className="space-y-5 text-sm">
              <section>
                <div className="text-xs uppercase tracking-wider text-muted-foreground font-medium mb-2">
                  Manifest
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5">
                  <dt className="text-muted-foreground">Filename</dt>
                  <dd className="font-mono text-xs break-all">{detailsBackup.filename}</dd>
                  <dt className="text-muted-foreground">Created</dt>
                  <dd className="tabular-nums">{new Date(detailsBackup.createdAt).toLocaleString()}</dd>
                  <dt className="text-muted-foreground">Size</dt>
                  <dd className="tabular-nums">{formatBytes(detailsBackup.bytes)}</dd>
                  <dt className="text-muted-foreground">Tables</dt>
                  <dd className="tabular-nums">{detailsBackup.tables.length}</dd>
                  <dt className="text-muted-foreground">Total rows</dt>
                  <dd className="tabular-nums">
                    {detailsBackup.tables.reduce((a, t) => a + (t.rows ?? 0), 0).toLocaleString()}
                  </dd>
                  <dt className="text-muted-foreground">Storage buckets</dt>
                  <dd className="tabular-nums">{detailsBackup.storage.length}</dd>
                  <dt className="text-muted-foreground">Archive SHA-256</dt>
                  <dd className="font-mono text-[11px] break-all">{detailsBackup.archiveDigest}</dd>
                  <dt className="text-muted-foreground">Checksums</dt>
                  <dd className="tabular-nums">{detailsBackup.checksumCount}</dd>
                  {detailsBackup.storedPath && (
                    <>
                      <dt className="text-muted-foreground">Stored path</dt>
                      <dd className="font-mono text-xs break-all">{detailsBackup.storedPath}</dd>
                    </>
                  )}
                </dl>
              </section>

              <section>
                <div className="text-xs uppercase tracking-wider text-muted-foreground font-medium mb-2">
                  Tables ({detailsBackup.tables.length})
                </div>
                <div className="border rounded-md overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50">
                      <tr>
                        <th className="text-left px-2 py-1.5">Name</th>
                        <th className="text-right px-2 py-1.5">Rows</th>
                        <th className="text-right px-2 py-1.5">Total</th>
                        <th className="text-left px-2 py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {detailsBackup.tables.map((t) => (
                        <tr key={t.name}>
                          <td className="px-2 py-1 font-mono">{t.name}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{t.rows.toLocaleString()}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{t.total.toLocaleString()}</td>
                          <td className="px-2 py-1">
                            {t.error ? (
                              <span className="text-destructive">{t.error}</span>
                            ) : t.truncated ? (
                              <span className="text-amber-600">Truncated</span>
                            ) : (
                              <span className="text-green-600">OK</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section>
                <div className="text-xs uppercase tracking-wider text-muted-foreground font-medium mb-2">
                  Storage selection ({detailsBackup.storage.length})
                </div>
                {detailsBackup.storage.length === 0 ? (
                  <div className="text-muted-foreground text-xs">
                    Storage was not included in this backup.
                  </div>
                ) : (
                  <div className="border rounded-md overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50">
                        <tr>
                          <th className="text-left px-2 py-1.5">Bucket</th>
                          <th className="text-left px-2 py-1.5">Visibility</th>
                          <th className="text-right px-2 py-1.5">Objects</th>
                          <th className="text-right px-2 py-1.5">Bytes</th>
                          <th className="text-left px-2 py-1.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {detailsBackup.storage.map((b) => (
                          <tr key={b.name}>
                            <td className="px-2 py-1 font-mono">{b.name}</td>
                            <td className="px-2 py-1">{b.public ? "public" : "private"}</td>
                            <td className="px-2 py-1 text-right tabular-nums">
                              {b.included_objects.toLocaleString()} / {b.total_objects.toLocaleString()}
                            </td>
                            <td className="px-2 py-1 text-right tabular-nums">{formatBytes(b.bytes)}</td>
                            <td className="px-2 py-1">
                              {b.error ? (
                                <span className="text-destructive">{b.error}</span>
                              ) : b.truncated ? (
                                <span className="text-amber-600">Truncated</span>
                              ) : (
                                <span className="text-green-600">OK</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
