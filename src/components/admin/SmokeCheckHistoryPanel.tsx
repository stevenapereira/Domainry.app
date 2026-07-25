import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  ShieldAlert,
  History,
  Loader2,
  ChevronDown,
  ChevronRight,
  Search,
  X,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

import {
  listSmokeCheckHistory,
  getSmokeCheckRun,
  type SmokeCheckHistoryRow,
  type SmokeCheckHistoryDetail,
} from "@/lib/smoke-checks.functions";
type SortKey = "time" | "domain" | "status" | "critical";
type SortDir = "asc" | "desc";


type Filter = "all" | "pre_publish" | "post_publish";
type StatusFilter = "all" | "pass" | "fail";
type RangeFilter = "all" | "24h" | "7d" | "30d";

const RANGE_MS: Record<RangeFilter, number | null> = {
  all: null,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};


/**
 * Smoke-check run history — pass/fail results over time for each publish gate
 * and post-publish verification. Expand a row to inspect the per-route findings
 * captured at that run.
 */
export function SmokeCheckHistoryPanel() {
  const list = useServerFn(listSmokeCheckHistory);
  const load = useServerFn(getSmokeCheckRun);
  const [rows, setRows] = useState<SmokeCheckHistoryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [range, setRange] = useState<RangeFilter>("all");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("time");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [expanded, setExpanded] = useState<Record<string, SmokeCheckHistoryDetail | "loading" | "error" | undefined>>({});

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      // sensible defaults per column
      setSortDir(key === "time" ? "desc" : key === "critical" || key === "status" ? "desc" : "asc");
    }
  }



  async function refresh(kind: Filter = filter) {
    setLoading(true);
    setError(null);
    try {
      const data = await list({ data: { kind, limit: 50 } });
      setRows(data);
    } catch (e) {
      setError((e as Error).message || "Failed to load smoke check history");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh(filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function toggle(id: string) {
    const current = expanded[id];
    if (current && current !== "loading" && current !== "error") {
      setExpanded((s) => ({ ...s, [id]: undefined }));
      return;
    }
    setExpanded((s) => ({ ...s, [id]: "loading" }));
    try {
      const detail = await load({ data: { id } });
      setExpanded((s) => ({ ...s, [id]: detail ?? "error" }));
    } catch {
      setExpanded((s) => ({ ...s, [id]: "error" }));
    }
  }

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rangeMs = RANGE_MS[range];
    const cutoff = rangeMs ? Date.now() - rangeMs : null;
    const filtered = rows.filter((r) => {
      if (status === "pass" && !r.ok) return false;
      if (status === "fail" && r.ok) return false;
      if (criticalOnly && r.critical_failed === 0) return false;
      if (cutoff !== null && new Date(r.created_at).getTime() < cutoff) return false;
      if (q && !r.origin.toLowerCase().includes(q)) return false;
      return true;
    });
    const dir = sortDir === "asc" ? 1 : -1;
    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "time":
          cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
          break;
        case "domain":
          cmp = a.origin.localeCompare(b.origin);
          break;
        case "status":
          // fail (0) < pass (1); with desc this puts failures on top
          cmp = (a.ok ? 1 : 0) - (b.ok ? 1 : 0);
          break;
        case "critical":
          cmp = a.critical_failed - b.critical_failed;
          break;
      }
      if (cmp === 0) {
        // stable tiebreaker: newest first
        cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        return -cmp;
      }
      return cmp * dir;
    });
    return sorted;
  }, [rows, search, status, criticalOnly, range, sortKey, sortDir]);


  const activeFilterCount =
    (status !== "all" ? 1 : 0) +
    (criticalOnly ? 1 : 0) +
    (range !== "all" ? 1 : 0) +
    (search.trim() ? 1 : 0);

  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="mb-3 flex items-center gap-3">
        <History className="h-5 w-5 text-primary" />
        <div className="flex-1">
          <h2 className="text-base font-semibold">Smoke check history</h2>
          <p className="text-xs text-muted-foreground">
            Pass/fail results over time for each pre-publish gate and post-publish verification.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-md border bg-background/60 p-0.5 text-xs">
          {(["all", "pre_publish", "post_publish"] as Filter[]).map((k) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={
                "rounded px-2 py-1 " +
                (filter === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")
              }
            >
              {k === "all" ? "All" : k === "pre_publish" ? "Pre-publish" : "Post-publish"}
            </button>
          ))}
        </div>
        <Button size="sm" variant="outline" onClick={() => refresh()} disabled={loading}>
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : "Refresh"}
        </Button>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search domain / origin…"
            className="h-8 pl-7 text-xs"
          />
        </div>
        <div className="flex items-center gap-1 rounded-md border bg-background/60 p-0.5">
          {(["all", "pass", "fail"] as StatusFilter[]).map((s) => (
            <button
              key={s}
              onClick={() => setStatus(s)}
              className={
                "rounded px-2 py-1 capitalize " +
                (status === s ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")
              }
            >
              {s}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 rounded-md border bg-background/60 px-2 py-1">
          <input
            type="checkbox"
            checked={criticalOnly}
            onChange={(e) => setCriticalOnly(e.target.checked)}
            className="h-3 w-3"
          />
          Critical only
        </label>
        <div className="flex items-center gap-1 rounded-md border bg-background/60 p-0.5">
          {(["all", "24h", "7d", "30d"] as RangeFilter[]).map((rg) => (
            <button
              key={rg}
              onClick={() => setRange(rg)}
              className={
                "rounded px-2 py-1 " +
                (range === rg ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")
              }
            >
              {rg === "all" ? "All time" : `Last ${rg}`}
            </button>
          ))}
        </div>
        {activeFilterCount > 0 && (
          <button
            onClick={() => {
              setSearch("");
              setStatus("all");
              setCriticalOnly(false);
              setRange("all");
            }}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-muted-foreground hover:bg-muted"
          >
            <X className="h-3 w-3" /> Clear ({activeFilterCount})
          </button>
        )}
        <span className="ml-auto text-muted-foreground">
          {filteredRows.length} of {rows.length}
        </span>
      </div>

      {error && (
        <div className="mb-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      {!loading && filteredRows.length === 0 && !error && (
        <p className="text-xs text-muted-foreground">
          {rows.length === 0 ? "No smoke check runs recorded yet." : "No runs match the current filters."}
        </p>
      )}


      {filteredRows.length > 0 && (
        <div className="mb-1 flex items-center gap-2 border-b px-2 pb-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
          <span className="mr-1">Sort:</span>
          {(
            [
              ["time", "Time"],
              ["domain", "Domain"],
              ["status", "Status"],
              ["critical", "Critical"],
            ] as Array<[SortKey, string]>
          ).map(([key, label]) => {
            const active = sortKey === key;
            const Icon = !active ? ArrowUpDown : sortDir === "asc" ? ArrowUp : ArrowDown;
            return (
              <button
                key={key}
                onClick={() => toggleSort(key)}
                aria-pressed={active}
                aria-label={`Sort by ${label}${active ? ` (${sortDir === "asc" ? "ascending" : "descending"})` : ""}`}
                className={
                  "inline-flex items-center gap-1 rounded px-1.5 py-0.5 " +
                  (active ? "bg-primary/10 text-foreground" : "hover:bg-muted")
                }
              >
                {label}
                <Icon className="h-3 w-3" />
              </button>
            );
          })}
        </div>
      )}

      <ul className="divide-y">

        {filteredRows.map((r) => {
          const detail = expanded[r.id];
          const isOpen = detail && detail !== "loading" && detail !== "error";
          return (
            <li key={r.id} className="py-2">
              <button
                onClick={() => toggle(r.id)}
                className="flex w-full items-start gap-3 text-left hover:bg-muted/40 rounded-md p-2"
              >
                {isOpen ? (
                  <ChevronDown className="mt-0.5 h-4 w-4 text-muted-foreground" />
                ) : (
                  <ChevronRight className="mt-0.5 h-4 w-4 text-muted-foreground" />
                )}
                {r.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" />
                ) : (
                  <ShieldAlert className="mt-0.5 h-4 w-4 text-destructive" />
                )}
                <div className="flex-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {r.kind === "pre_publish" ? "Pre-publish gate" : "Post-publish verification"}
                    </span>
                    <Badge variant={r.ok ? "outline" : "destructive"} className="text-[10px]">
                      {r.ok ? "PASS" : "FAIL"}
                    </Badge>
                    <span className="text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span>
                  </div>
                  <div className="mt-0.5 text-muted-foreground">
                    {r.passed}/{r.total} passed · {r.failed} failed · {r.warned} warned
                    {r.critical_failed > 0 && ` · ${r.critical_failed} critical`}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{r.origin}</div>
                </div>
              </button>
              {detail === "loading" && (
                <div className="pl-11 text-xs text-muted-foreground">Loading…</div>
              )}
              {detail === "error" && (
                <div className="pl-11 text-xs text-destructive">Failed to load run details.</div>
              )}
              {isOpen && (
                <ul className="mt-1 space-y-1 pl-11 text-xs">
                  {detail.results.map((res) => (
                    <li key={res.path} className="flex items-start gap-2">
                      {res.ok ? (
                        <CheckCircle2 className="mt-0.5 h-3 w-3 text-emerald-600" />
                      ) : (
                        <ShieldAlert className="mt-0.5 h-3 w-3 text-destructive" />
                      )}
                      <span>
                        <span className="font-medium">{res.label}</span>{" "}
                        <span className="text-muted-foreground">
                          ({res.path}) · HTTP {res.status ?? "—"} · {res.ms}ms
                        </span>
                        {res.preview_wall_detected && (
                          <span className="ml-1 rounded bg-amber-500/10 px-1 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                            preview-wall
                          </span>
                        )}
                        {res.findings.length > 0 && (
                          <span className="block text-[11px] text-muted-foreground">
                            {res.findings.join("; ")}
                          </span>
                        )}
                        {(res.dom?.title || res.dom?.h1) && (
                          <span className="block text-[11px] text-muted-foreground">
                            {res.dom.title && <>title: {res.dom.title.slice(0, 60)}</>}
                            {res.dom.title && res.dom.h1 && " · "}
                            {res.dom.h1 && <>h1: {res.dom.h1.slice(0, 50)}</>}
                          </span>
                        )}
                        {res.response_headers?.content_type && (
                          <span className="block text-[11px] text-muted-foreground">
                            {res.response_headers.content_type}
                            {res.response_headers.cache_control && ` · ${res.response_headers.cache_control}`}
                          </span>
                        )}
                        {res.screenshot_url && (
                          <a
                            href={res.screenshot_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1 block"
                          >
                            <img
                              src={res.screenshot_url}
                              alt={`Screenshot of ${res.verified_url}`}
                              loading="lazy"
                              className="mt-1 max-h-40 rounded border border-border"
                            />
                          </a>
                        )}

                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
