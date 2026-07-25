import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Database, Download, Flame, History, Loader2, RefreshCw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import {
  clearRdapLookupCacheFn,
  getRdapLookupCache,
  resolveRecentWarmupTargetsFn,
  warmRdapLookupCacheFn,
} from "@/lib/dropped-domains.functions";


const REFRESH_MS = 10_000;
const HISTORY_KEY = "admin.rdapWarmupHistory.v1";
const HISTORY_LIMIT = 20;

type WarmupHistoryEntry = {
  id: string;
  startedAt: number;
  finishedAt: number;
  mode: "list" | "recent" | "rerun";
  targets: string[];
  total: number;
  outcome: {
    fresh: number;
    cached: number;
    failed: number;
    invalid: number;
    cancelled: number;
    pending: number;
  };
  cancelled: boolean;
};

function loadHistory(): WarmupHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WarmupHistoryEntry[]).slice(0, HISTORY_LIMIT) : [];
  } catch {
    return [];
  }
}

function saveHistory(entries: WarmupHistoryEntry[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, HISTORY_LIMIT)));
  } catch {
    /* ignore quota errors */
  }
}


export function RdapLookupCachePanel() {
  const load = useServerFn(getRdapLookupCache);
  const clear = useServerFn(clearRdapLookupCacheFn);
  const warm = useServerFn(warmRdapLookupCacheFn);
  const resolveRecent = useServerFn(resolveRecentWarmupTargetsFn);
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState<"all" | "one" | null>(null);
  const [warmInput, setWarmInput] = useState("");
  const [warming, setWarming] = useState<"list" | "recent" | null>(null);
  const cancelWarmRef = useRef(false);
  type WarmRow = {
    domain: string;
    state: "pending" | "fresh" | "cached" | "failed" | "invalid" | "cancelled";
    status?: string | null;
    error?: string | null;
  };
  const [warmRows, setWarmRows] = useState<WarmRow[]>([]);
  const [warmProgress, setWarmProgress] = useState<{ done: number; total: number; startedAt: number } | null>(null);
  const [nowTick, setNowTick] = useState(0);
  useEffect(() => {
    if (!warming) return;
    const id = setInterval(() => setNowTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [warming]);


  const { data, isLoading, isFetching, refetch, dataUpdatedAt } = useQuery({
    queryKey: ["admin", "rdap-lookup-cache"],
    queryFn: () => load(),
    refetchInterval: REFRESH_MS,
    staleTime: 5_000,
  });

  const stats = data?.stats;

  // Track deltas across refresh cycles so admins can see hit/miss activity
  // per cycle (not just lifetime totals).
  const prevRef = useRef<{ hits: number; misses: number; at: number } | null>(null);
  const [cycle, setCycle] = useState<{
    hitsDelta: number;
    missesDelta: number;
    hitRate: number | null;
    windowMs: number;
  } | null>(null);

  useEffect(() => {
    if (!stats) return;
    const prev = prevRef.current;
    const now = dataUpdatedAt || Date.now();
    if (prev) {
      const hitsDelta = Math.max(0, stats.hits - prev.hits);
      const missesDelta = Math.max(0, stats.misses - prev.misses);
      const total = hitsDelta + missesDelta;
      setCycle({
        hitsDelta,
        missesDelta,
        hitRate: total > 0 ? hitsDelta / total : null,
        windowMs: Math.max(1, now - prev.at),
      });
    }
    prevRef.current = { hits: stats.hits, misses: stats.misses, at: now };
  }, [stats, dataUpdatedAt]);

  const lifetimeHitRate =
    stats && stats.hitRate !== null ? Math.round(stats.hitRate * 100) : null;

  const doClear = async (mode: "all" | "one") => {
    if (mode === "one" && !domain.trim()) {
      toast.error("Enter a domain to clear");
      return;
    }
    setBusy(mode);
    try {
      const res = await clear({
        data: mode === "one" ? { domain: domain.trim().toLowerCase() } : {},
      });
      toast.success(
        mode === "one"
          ? res.removed > 0
            ? `Cleared cache for ${domain.trim().toLowerCase()}`
            : `No cached entry for ${domain.trim().toLowerCase()}`
          : `Cleared ${res.removed} cached entries`,
      );
      if (mode === "one") setDomain("");
      await refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Clear failed");
    } finally {
      setBusy(null);
    }
  };




  const [history, setHistory] = useState<WarmupHistoryEntry[]>(() => loadHistory());

  useEffect(() => {
    saveHistory(history);
  }, [history]);

  const runWarmup = async (targets: string[], mode: "list" | "recent" | "rerun") => {
    setWarming(mode === "rerun" ? "list" : mode);
    cancelWarmRef.current = false;
    const initial: WarmRow[] = targets.map((d) => ({ domain: d, state: "pending" }));
    setWarmRows(initial);
    setWarmProgress({ done: 0, total: targets.length, startedAt: Date.now() });

    const startedAt = Date.now();
    const invalid: string[] = [];
    const BATCH = 5;
    let done = 0;
    let fresh = 0;
    let cached = 0;
    let failed = 0;
    try {
      for (let i = 0; i < targets.length; i += BATCH) {
        if (cancelWarmRef.current) break;
        const batch = targets.slice(i, i + BATCH);
        try {
          const res = await warm({ data: { domains: batch } });
          if (!res.ok) {
            toast.error(res.error ?? "Warmup failed");
            break;
          }
          const skipSet = new Set(res.skipped);
          const byDomain = new Map(res.results.map((r) => [r.domain, r] as const));
          setWarmRows((rows) => {
            const next = rows.slice();
            for (const d of batch) {
              const idx = next.findIndex((r) => r.domain === d);
              if (idx === -1) continue;
              if (skipSet.has(d)) {
                next[idx] = { domain: d, state: "invalid" };
                invalid.push(d);
                continue;
              }
              const r = byDomain.get(d);
              if (!r) {
                next[idx] = { domain: d, state: "failed", error: "no result" };
                failed++;
                continue;
              }
              if (r.fromCache) {
                next[idx] = { domain: d, state: "cached", status: r.status };
                cached++;
              } else if (r.registered !== null) {
                next[idx] = { domain: d, state: "fresh", status: r.status };
                fresh++;
              } else {
                next[idx] = { domain: d, state: "failed", status: r.status, error: r.error };
                failed++;
              }
            }
            return next;
          });
        } catch (e) {
          setWarmRows((rows) => {
            const next = rows.slice();
            for (const d of batch) {
              const idx = next.findIndex((r) => r.domain === d);
              if (idx !== -1) next[idx] = {
                domain: d,
                state: "failed",
                error: e instanceof Error ? e.message : String(e),
              };
            }
            return next;
          });
          failed += batch.length;
        }
        done = Math.min(targets.length, i + batch.length);
        setWarmProgress((p) => ({ done, total: targets.length, startedAt: p?.startedAt ?? Date.now() }));
      }
      const wasCancelled = cancelWarmRef.current;
      let cancelledCount = 0;
      if (wasCancelled) {
        setWarmRows((rows) => {
          const next = rows.slice();
          for (let i = 0; i < next.length; i++) {
            if (next[i].state === "pending") {
              next[i] = { domain: next[i].domain, state: "cancelled" };
              cancelledCount++;
            }
          }
          return next;
        });
        toast.warning(
          `Warmup cancelled · ${done}/${targets.length} processed${cancelledCount ? `, ${cancelledCount} skipped` : ""}`,
        );
      } else {
        toast.success(
          `Warmed ${done}/${targets.length} · ${fresh} fresh, ${cached} cached${failed ? `, ${failed} failed` : ""}${invalid.length ? `, ${invalid.length} invalid` : ""}`,
        );
        if (mode === "list") setWarmInput("");
      }
      // Record history
      const entry: WarmupHistoryEntry = {
        id: `${startedAt}-${Math.random().toString(36).slice(2, 8)}`,
        startedAt,
        finishedAt: Date.now(),
        mode,
        targets: targets.slice(),
        total: targets.length,
        outcome: {
          fresh,
          cached,
          failed,
          invalid: invalid.length,
          cancelled: cancelledCount,
          pending: 0,
        },
        cancelled: wasCancelled,
      };
      setHistory((prev) => [entry, ...prev].slice(0, HISTORY_LIMIT));
      await refetch();
    } finally {
      setWarming(null);
      cancelWarmRef.current = false;
    }
  };

  const doWarm = async (mode: "list" | "recent") => {
    let targets: string[] = [];
    if (mode === "list") {
      const raw = warmInput
        .split(/[\s,]+/)
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      if (raw.length === 0) {
        toast.error("Enter one or more domains to warm");
        return;
      }
      if (raw.length > 50) {
        toast.error("Max 50 domains per warmup");
        return;
      }
      const seen = new Set<string>();
      for (const d of raw) if (!seen.has(d)) { seen.add(d); targets.push(d); }
    } else {
      try {
        const r = await resolveRecent({ data: { recent: 20 } });
        targets = r.domains;
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Failed to load recent domains");
        return;
      }
      if (targets.length === 0) {
        toast.error("No recent domains to warm");
        return;
      }
    }
    await runWarmup(targets, mode);
  };

  const rerunHistoryEntry = async (entry: WarmupHistoryEntry) => {
    if (warming !== null) return;
    if (entry.targets.length === 0) {
      toast.error("No targets recorded for this run");
      return;
    }
    await runWarmup(entry.targets.slice(0, 50), "rerun");
  };

  const retryFailed = async () => {
    if (warming !== null) return;
    const targets = warmRows.filter((r) => r.state === "failed").map((r) => r.domain);
    if (targets.length === 0) {
      toast.error("No failed domains to retry");
      return;
    }
    setWarming("list");
    cancelWarmRef.current = false;
    // Reset just the failed rows to pending; leave cached/fresh/invalid intact.
    setWarmRows((rows) =>
      rows.map((r) => (r.state === "failed" ? { domain: r.domain, state: "pending" } : r)),
    );
    setWarmProgress({ done: 0, total: targets.length, startedAt: Date.now() });

    const startedAt = Date.now();
    const invalid: string[] = [];
    const BATCH = 5;
    let done = 0;
    let fresh = 0;
    let cached = 0;
    let failed = 0;
    try {
      for (let i = 0; i < targets.length; i += BATCH) {
        if (cancelWarmRef.current) break;
        const batch = targets.slice(i, i + BATCH);
        try {
          const res = await warm({ data: { domains: batch } });
          if (!res.ok) {
            toast.error(res.error ?? "Retry failed");
            break;
          }
          const skipSet = new Set(res.skipped);
          const byDomain = new Map(res.results.map((r) => [r.domain, r] as const));
          setWarmRows((rows) => {
            const next = rows.slice();
            for (const d of batch) {
              const idx = next.findIndex((r) => r.domain === d);
              if (idx === -1) continue;
              if (skipSet.has(d)) {
                next[idx] = { domain: d, state: "invalid" };
                invalid.push(d);
                continue;
              }
              const r = byDomain.get(d);
              if (!r) {
                next[idx] = { domain: d, state: "failed", error: "no result" };
                failed++;
                continue;
              }
              if (r.fromCache) {
                next[idx] = { domain: d, state: "cached", status: r.status };
                cached++;
              } else if (r.registered !== null) {
                next[idx] = { domain: d, state: "fresh", status: r.status };
                fresh++;
              } else {
                next[idx] = { domain: d, state: "failed", status: r.status, error: r.error };
                failed++;
              }
            }
            return next;
          });
        } catch (e) {
          setWarmRows((rows) => {
            const next = rows.slice();
            for (const d of batch) {
              const idx = next.findIndex((r) => r.domain === d);
              if (idx !== -1) next[idx] = {
                domain: d,
                state: "failed",
                error: e instanceof Error ? e.message : String(e),
              };
            }
            return next;
          });
          failed += batch.length;
        }
        done = Math.min(targets.length, i + batch.length);
        setWarmProgress((p) => ({ done, total: targets.length, startedAt: p?.startedAt ?? Date.now() }));
      }
      const wasCancelled = cancelWarmRef.current;
      let cancelledCount = 0;
      if (wasCancelled) {
        setWarmRows((rows) => {
          const next = rows.slice();
          for (let i = 0; i < next.length; i++) {
            if (next[i].state === "pending") {
              // Only pending rows from this retry — revert them back to failed
              // so the user can retry again without losing prior context.
              next[i] = { domain: next[i].domain, state: "failed", error: "cancelled" };
              cancelledCount++;
            }
          }
          return next;
        });
        toast.warning(
          `Retry cancelled · ${done}/${targets.length} processed${cancelledCount ? `, ${cancelledCount} left failed` : ""}`,
        );
      } else {
        toast.success(
          `Retried ${done}/${targets.length} · ${fresh} fresh, ${cached} cached${failed ? `, ${failed} still failed` : ""}${invalid.length ? `, ${invalid.length} invalid` : ""}`,
        );
      }
      const entry: WarmupHistoryEntry = {
        id: `${startedAt}-${Math.random().toString(36).slice(2, 8)}`,
        startedAt,
        finishedAt: Date.now(),
        mode: "rerun",
        targets: targets.slice(),
        total: targets.length,
        outcome: {
          fresh,
          cached,
          failed,
          invalid: invalid.length,
          cancelled: cancelledCount,
          pending: 0,
        },
        cancelled: wasCancelled,
      };
      setHistory((prev) => [entry, ...prev].slice(0, HISTORY_LIMIT));
      await refetch();
    } finally {
      setWarming(null);
      cancelWarmRef.current = false;
    }
  };



  const warmSummary = (() => {
    if (warmRows.length === 0) return null;
    let fresh = 0, cached = 0, failed = 0, invalid = 0, pending = 0, cancelled = 0;
    for (const r of warmRows) {
      if (r.state === "fresh") fresh++;
      else if (r.state === "cached") cached++;
      else if (r.state === "failed") failed++;
      else if (r.state === "invalid") invalid++;
      else if (r.state === "cancelled") cancelled++;
      else pending++;
    }
    return { fresh, cached, failed, invalid, pending, cancelled };
  })();


  const entries = stats?.entries ?? [];
  const topEntries = entries.slice(0, 12);

  return (
    <div className="mb-6 rounded-lg border border-sky-500/20 bg-sky-500/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-sky-500" />
          <h2 className="font-serif text-lg">RDAP lookup cache</h2>
          <Badge variant="outline" className="border-sky-500/40 text-sky-500">
            {isLoading ? "…" : `${stats?.live ?? 0} live / ${stats?.size ?? 0}`}
          </Badge>
          {lifetimeHitRate !== null && (
            <Badge variant="outline" className="border-sky-500/40 text-sky-500">
              {lifetimeHitRate}% hit (lifetime)
            </Badge>
          )}
          {cycle && (cycle.hitsDelta > 0 || cycle.missesDelta > 0) && (
            <Badge
              variant="outline"
              className="border-emerald-500/40 text-emerald-500"
              title={`Since last refresh (${Math.round(cycle.windowMs / 1000)}s)`}
            >
              {cycle.hitRate !== null
                ? `${Math.round(cycle.hitRate * 100)}% this cycle`
                : "0 this cycle"}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => refetch()} disabled={isFetching}>
            {isFetching ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="mr-1 h-3 w-3" />
            )}
            Reload
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!stats}
            onClick={() => {
              if (!stats) return;
              const ts = new Date();
              const iso = ts.toISOString();
              const esc = (v: unknown) => {
                const s = v === null || v === undefined ? "" : String(v);
                return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
              };
              const lines: string[] = [];
              lines.push("# RDAP lookup cache export");
              lines.push(`# generated_at,${iso}`);
              lines.push("");
              lines.push("section,key,value");
              lines.push(`stats,size,${esc(stats.size)}`);
              lines.push(`stats,live,${esc(stats.live)}`);
              lines.push(`stats,hits,${esc(stats.hits)}`);
              lines.push(`stats,misses,${esc(stats.misses)}`);
              lines.push(`stats,hitRate,${esc(stats.hitRate ?? "")}`);
              lines.push(`stats,defaultTtlSeconds,${esc(stats.defaultTtlSeconds)}`);
              if (cycle) {
                lines.push(`cycle,hitsDelta,${esc(cycle.hitsDelta)}`);
                lines.push(`cycle,missesDelta,${esc(cycle.missesDelta)}`);
                lines.push(`cycle,hitRate,${esc(cycle.hitRate ?? "")}`);
                lines.push(`cycle,windowMs,${esc(cycle.windowMs)}`);
              }
              lines.push("");
              lines.push("domain,ttl_remaining_seconds,expires_at_iso,expired");
              for (const e of entries) {
                lines.push(
                  [
                    esc(e.domain),
                    esc(e.ttlRemainingSeconds),
                    esc(new Date(e.expiresAt).toISOString()),
                    esc(e.expired ? "true" : "false"),
                  ].join(","),
                );
              }
              const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `rdap-cache-${iso.replace(/[:.]/g, "-")}.csv`;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
              toast.success(`Exported ${entries.length} cached entries`);
            }}
          >
            <Download className="mr-1 h-3 w-3" />
            Export CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null || !stats || stats.size === 0}
            onClick={() => doClear("all")}
            className="border-sky-500/40 text-sky-500 hover:bg-sky-500/10"
          >
            {busy === "all" ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Trash2 className="mr-1 h-3 w-3" />
            )}
            Clear all
          </Button>
        </div>
      </div>

      <p className="mt-1 text-xs text-muted-foreground">
        In-memory per-domain RDAP result cache (per worker). Only definitive
        results are cached; unknown/retryable outcomes always miss. TTL default{" "}
        {stats?.defaultTtlSeconds ?? 600}s, configurable via{" "}
        <code className="font-mono">rdap_lookup_cache_ttl_seconds</code>. Auto-refreshes
        every {Math.round(REFRESH_MS / 1000)}s.
      </p>

      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="Entries" value={stats?.size ?? 0} />
        <Stat label="Live" value={stats?.live ?? 0} />
        <Stat label="Hits (total)" value={stats?.hits ?? 0} accent="emerald" />
        <Stat label="Misses (total)" value={stats?.misses ?? 0} accent="amber" />
        <Stat
          label="Hits / cycle"
          value={cycle?.hitsDelta ?? 0}
          accent="emerald"
          hint={cycle ? `${Math.round(cycle.windowMs / 1000)}s window` : undefined}
        />
        <Stat
          label="Misses / cycle"
          value={cycle?.missesDelta ?? 0}
          accent="amber"
          hint={cycle ? `${Math.round(cycle.windowMs / 1000)}s window` : undefined}
        />
      </div>

      {topEntries.length > 0 && (
        <div className="mt-4 overflow-hidden rounded border border-border/50 bg-background/40">
          <div className="flex items-center justify-between border-b border-border/50 px-3 py-2 text-[10px] uppercase tracking-wide text-muted-foreground">
            <span>Cached domains — TTL remaining</span>
            <span>
              showing {topEntries.length} of {entries.length}
            </span>
          </div>
          <table className="w-full text-xs">
            <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 text-left font-normal">Domain</th>
                <th className="px-3 py-1.5 text-right font-normal">TTL remaining</th>
                <th className="px-3 py-1.5 text-right font-normal">Expires</th>
              </tr>
            </thead>
            <tbody>
              {topEntries.map((e) => (
                <tr key={e.domain} className="border-t border-border/40">
                  <td className="px-3 py-1.5 font-mono">{e.domain}</td>
                  <td className="px-3 py-1.5 text-right font-mono">
                    {e.expired ? (
                      <span className="text-muted-foreground">expired</span>
                    ) : (
                      formatTtl(e.ttlRemainingSeconds)
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right text-muted-foreground">
                    {new Date(e.expiresAt).toLocaleTimeString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Input
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          placeholder="clear a single domain (e.g. example.com)"
          className="h-8 max-w-xs text-xs"
          onKeyDown={(e) => {
            if (e.key === "Enter") doClear("one");
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={busy !== null || !domain.trim()}
          onClick={() => doClear("one")}
        >
          {busy === "one" ? (
            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
          ) : (
            <Trash2 className="mr-1 h-3 w-3" />
          )}
          Clear domain
        </Button>
      </div>

      <div className="mt-4 rounded border border-orange-500/20 bg-orange-500/5 p-3">
        <div className="flex items-center gap-2">
          <Flame className="h-3.5 w-3.5 text-orange-500" />
          <span className="text-xs font-medium">Warm cache</span>
          <span className="text-[10px] text-muted-foreground">
            Prefetch RDAP for selected domains, or the 20 approved drops with the
            oldest availability check. Max 50 per run.
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Input
            value={warmInput}
            onChange={(e) => setWarmInput(e.target.value)}
            placeholder="example.com, another.io  (space or comma separated)"
            className="h-8 min-w-[280px] flex-1 text-xs"
            onKeyDown={(e) => {
              if (e.key === "Enter") doWarm("list");
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={warming !== null || !warmInput.trim()}
            onClick={() => doWarm("list")}
            className="border-orange-500/40 text-orange-500 hover:bg-orange-500/10"
          >
            {warming === "list" ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Flame className="mr-1 h-3 w-3" />
            )}
            Warm selected
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={warming !== null}
            onClick={() => doWarm("recent")}
            className="border-orange-500/40 text-orange-500 hover:bg-orange-500/10"
          >
            {warming === "recent" ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Flame className="mr-1 h-3 w-3" />
            )}
            Warm 20 recent
          </Button>
          {warming !== null && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (cancelWarmRef.current) return;
                cancelWarmRef.current = true;
                toast.message("Cancelling warmup — will stop after the current batch");
              }}
              disabled={cancelWarmRef.current}
              aria-label="Cancel in-flight warmup"
              className="border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
            >
              <X className="mr-1 h-3 w-3" />
              {cancelWarmRef.current ? "Cancelling…" : "Cancel"}
            </Button>
          )}
          {warming === null && warmRows.some((r) => r.state === "failed") && (
            <Button
              size="sm"
              variant="outline"
              onClick={retryFailed}
              aria-label="Retry only the domains that failed in the last run"
              className="border-amber-500/40 text-amber-500 hover:bg-amber-500/10"
            >
              <RefreshCw className="mr-1 h-3 w-3" />
              Retry failed ({warmRows.filter((r) => r.state === "failed").length})
            </Button>
          )}
        </div>


        {warmProgress && (
          <div className="mt-3">
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span>
                {warming
                  ? `Warming ${warmProgress.done} / ${warmProgress.total}…`
                  : `Completed ${warmProgress.done} / ${warmProgress.total}`}
              </span>
              <span className="flex items-center gap-2">
                {warming && warmProgress.done > 0 && warmProgress.done < warmProgress.total && (() => {
                  void nowTick;
                  const elapsed = Date.now() - warmProgress.startedAt;
                  const perItem = elapsed / warmProgress.done;
                  const remainMs = Math.max(0, Math.round(perItem * (warmProgress.total - warmProgress.done)));
                  const s = Math.ceil(remainMs / 1000);
                  const label = s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
                  return <span aria-live="polite">ETA {label}</span>;
                })()}
                <span>
                  {warmProgress.total > 0
                    ? `${Math.round((warmProgress.done / warmProgress.total) * 100)}%`
                    : "0%"}
                </span>
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={warmProgress.total}
              aria-valuenow={warmProgress.done}
              className="mt-1 h-1.5 w-full overflow-hidden rounded bg-border/50"
            >
              <div
                className="h-full bg-orange-500 transition-all"
                style={{
                  width:
                    warmProgress.total > 0
                      ? `${(warmProgress.done / warmProgress.total) * 100}%`
                      : "0%",
                }}
              />
            </div>
          </div>
        )}

        {warmSummary && (
          <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
            <Badge variant="outline" className="border-border/60">
              {warmRows.length} total
            </Badge>
            {warmSummary.pending > 0 && (
              <Badge variant="outline" className="border-border/60 text-muted-foreground">
                {warmSummary.pending} pending
              </Badge>
            )}
            <Badge variant="outline" className="border-emerald-500/40 text-emerald-500">
              {warmSummary.fresh} fresh
            </Badge>
            <Badge variant="outline" className="border-sky-500/40 text-sky-500">
              {warmSummary.cached} cached
            </Badge>
            {warmSummary.failed > 0 && (
              <Badge variant="outline" className="border-amber-500/40 text-amber-500">
                {warmSummary.failed} failed
              </Badge>
            )}
            {warmSummary.invalid > 0 && (
              <Badge variant="outline" className="border-rose-500/40 text-rose-500">
                {warmSummary.invalid} invalid
              </Badge>
            )}
            {warmSummary.cancelled > 0 && (
              <Badge variant="outline" className="border-muted-foreground/40 text-muted-foreground">
                {warmSummary.cancelled} cancelled
              </Badge>
            )}
          </div>
        )}

        {warmRows.length > 0 && (
          <div className="mt-2 max-h-64 overflow-y-auto rounded border border-border/50 bg-background/40">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-background/80 text-[10px] uppercase tracking-wide text-muted-foreground backdrop-blur">
                <tr>
                  <th className="px-3 py-1.5 text-left font-normal">Domain</th>
                  <th className="px-3 py-1.5 text-left font-normal">Result</th>
                  <th className="px-3 py-1.5 text-left font-normal">Detail</th>
                </tr>
              </thead>
              <tbody>
                {warmRows.map((r) => (
                  <tr key={r.domain} className="border-t border-border/40">
                    <td className="px-3 py-1 font-mono">{r.domain}</td>
                    <td className="px-3 py-1">
                      <WarmStateBadge state={r.state} />
                    </td>
                    <td className="px-3 py-1 text-muted-foreground">
                      {r.error ?? r.status ?? (r.state === "pending" ? "queued…" : "")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <WarmupHistoryPanel
        history={history}
        onRerun={rerunHistoryEntry}
        onClear={() => setHistory([])}
        onRemove={(id) => setHistory((prev) => prev.filter((e) => e.id !== id))}
        disabled={warming !== null}
      />
    </div>
  );
}

function WarmupHistoryPanel({
  history,
  onRerun,
  onClear,
  onRemove,
  disabled,
}: {
  history: WarmupHistoryEntry[];
  onRerun: (entry: WarmupHistoryEntry) => void;
  onClear: () => void;
  onRemove: (id: string) => void;
  disabled: boolean;
}) {
  const fmtTime = (ms: number) => {
    const d = new Date(ms);
    return `${d.toLocaleDateString()} ${d.toLocaleTimeString()}`;
  };
  const durationMs = (e: WarmupHistoryEntry) => Math.max(0, e.finishedAt - e.startedAt);
  return (
    <div className="mt-4 rounded border border-violet-500/20 bg-violet-500/5 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="h-3.5 w-3.5 text-violet-500" />
          <span className="text-xs font-medium">Warmup history</span>
          <Badge variant="outline" className="border-violet-500/40 text-violet-500">
            {history.length} / {HISTORY_LIMIT}
          </Badge>
          <span className="text-[10px] text-muted-foreground">
            Last {HISTORY_LIMIT} runs (stored locally). Re-run replays the same targets.
          </span>
        </div>
        {history.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={onClear}
            disabled={disabled}
            className="border-violet-500/40 text-violet-500 hover:bg-violet-500/10"
          >
            <Trash2 className="mr-1 h-3 w-3" />
            Clear history
          </Button>
        )}
      </div>

      {history.length === 0 ? (
        <p className="mt-2 text-[11px] text-muted-foreground">
          No runs recorded yet. Warm the cache above to populate history.
        </p>
      ) : (
        <div className="mt-2 max-h-72 overflow-y-auto rounded border border-border/50 bg-background/40">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-background/80 text-[10px] uppercase tracking-wide text-muted-foreground backdrop-blur">
              <tr>
                <th className="px-3 py-1.5 text-left font-normal">When</th>
                <th className="px-3 py-1.5 text-left font-normal">Mode</th>
                <th className="px-3 py-1.5 text-right font-normal">Targets</th>
                <th className="px-3 py-1.5 text-left font-normal">Outcome</th>
                <th className="px-3 py-1.5 text-right font-normal">Duration</th>
                <th className="px-3 py-1.5 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody>
              {history.map((e) => (
                <tr key={e.id} className="border-t border-border/40 align-top">
                  <td className="px-3 py-1.5 text-muted-foreground">
                    <div title={fmtTime(e.startedAt)}>{new Date(e.startedAt).toLocaleTimeString()}</div>
                    <div className="text-[10px] opacity-70">{new Date(e.startedAt).toLocaleDateString()}</div>
                  </td>
                  <td className="px-3 py-1.5">
                    <Badge variant="outline" className="border-border/60 text-muted-foreground">
                      {e.mode}
                    </Badge>
                    {e.cancelled && (
                      <Badge
                        variant="outline"
                        className="ml-1 border-muted-foreground/40 text-muted-foreground"
                      >
                        cancelled
                      </Badge>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono">{e.total}</td>
                  <td className="px-3 py-1.5">
                    <div className="flex flex-wrap gap-1">
                      {e.outcome.fresh > 0 && (
                        <Badge variant="outline" className="border-emerald-500/40 text-emerald-500">
                          {e.outcome.fresh} fresh
                        </Badge>
                      )}
                      {e.outcome.cached > 0 && (
                        <Badge variant="outline" className="border-sky-500/40 text-sky-500">
                          {e.outcome.cached} cached
                        </Badge>
                      )}
                      {e.outcome.failed > 0 && (
                        <Badge variant="outline" className="border-amber-500/40 text-amber-500">
                          {e.outcome.failed} failed
                        </Badge>
                      )}
                      {e.outcome.invalid > 0 && (
                        <Badge variant="outline" className="border-rose-500/40 text-rose-500">
                          {e.outcome.invalid} invalid
                        </Badge>
                      )}
                      {e.outcome.cancelled > 0 && (
                        <Badge
                          variant="outline"
                          className="border-muted-foreground/40 text-muted-foreground"
                        >
                          {e.outcome.cancelled} cancelled
                        </Badge>
                      )}
                    </div>
                    <div
                      className="mt-1 truncate text-[10px] text-muted-foreground"
                      title={e.targets.join(", ")}
                    >
                      {e.targets.slice(0, 4).join(", ")}
                      {e.targets.length > 4 ? ` +${e.targets.length - 4} more` : ""}
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono text-muted-foreground">
                    {(durationMs(e) / 1000).toFixed(1)}s
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <div className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => onRerun(e)}
                        className="h-6 border-violet-500/40 px-2 text-[10px] text-violet-500 hover:bg-violet-500/10"
                        aria-label={`Re-run warmup for ${e.total} targets`}
                      >
                        <Flame className="mr-1 h-3 w-3" />
                        Re-run
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onRemove(e.id)}
                        className="h-6 px-2 text-[10px]"
                        aria-label="Remove this history entry"
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}


function formatTtl(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m < 60) return `${m}m ${s.toString().padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${(m % 60).toString().padStart(2, "0")}m`;
}

function Stat({
  label,
  value,
  accent,
  hint,
}: {
  label: string;
  value: number;
  accent?: "emerald" | "amber";
  hint?: string;
}) {
  const color =
    accent === "emerald"
      ? "text-emerald-500"
      : accent === "amber"
        ? "text-amber-500"
        : "text-foreground";
  return (
    <div className="rounded border border-border/50 bg-background/40 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`font-mono text-lg ${color}`}>{value.toLocaleString()}</div>
      {hint && <div className="text-[10px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

function WarmStateBadge({
  state,
}: {
  state: "pending" | "fresh" | "cached" | "failed" | "invalid" | "cancelled";
}) {
  const map = {
    pending: { label: "pending", cls: "border-border/60 text-muted-foreground" },
    fresh: { label: "fresh", cls: "border-emerald-500/40 text-emerald-500" },
    cached: { label: "cached", cls: "border-sky-500/40 text-sky-500" },
    failed: { label: "failed", cls: "border-amber-500/40 text-amber-500" },
    invalid: { label: "invalid", cls: "border-rose-500/40 text-rose-500" },
    cancelled: { label: "cancelled", cls: "border-muted-foreground/40 text-muted-foreground line-through" },
  } as const;
  const { label, cls } = map[state];
  return (
    <Badge variant="outline" className={cls}>
      {label}
    </Badge>
  );
}
