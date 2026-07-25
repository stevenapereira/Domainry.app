import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, PauseCircle, AlertTriangle, RefreshCw, Play, Pause, History, ChevronDown, ChevronRight, ArrowUp, ArrowDown, ArrowUpDown } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

type HealthResponse = {
  status: "healthy" | "cooldown";
  upstream: {
    healthy: boolean;
    consecutiveFailures: number;
    cooldownRemainingMs: number;
    lastProbeAt: number | null;
  };
  cache: {
    size: number;
    max: number;
    hitRate: number | null;
    hits: number;
    misses: number;
    evictions: number;
    expired: number;
  };
  checkedAt: string;
};

function timeAgo(ts: number | string | null | undefined): string {
  if (!ts) return "never";
  const t = typeof ts === "number" ? ts : new Date(ts).getTime();
  const diff = Date.now() - t;
  if (diff < 0) return `in ${Math.round(-diff / 1000)}s`;
  const s = Math.round(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/public/health/humbleworth", {
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  // 200 = healthy, 503 = cooldown — both return the same shape. Anything
  // else (network error, 5xx from the edge, malformed JSON) throws so the
  // dashboard shows a clear "endpoint unreachable" warning.
  if (!res.ok && res.status !== 503) {
    throw new Error(`HTTP ${res.status}`);
  }
  const json = (await res.json()) as HealthResponse;
  if (!json || typeof json.status !== "string") throw new Error("Malformed response");
  return json;
}

const INTERVAL_OPTIONS = [
  { label: "5s", ms: 5_000 },
  { label: "10s", ms: 10_000 },
  { label: "30s", ms: 30_000 },
  { label: "1m", ms: 60_000 },
  { label: "5m", ms: 300_000 },
] as const;
const SETTINGS_STORAGE_KEY = "humbleworth-live-health:settings";
const DEFAULT_INTERVAL_MS = 10_000;

type Settings = { intervalMs: number; paused: boolean };

function loadSettings(): Settings {
  if (typeof window === "undefined") return { intervalMs: DEFAULT_INTERVAL_MS, paused: false };
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { intervalMs: DEFAULT_INTERVAL_MS, paused: false };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const intervalMs = INTERVAL_OPTIONS.some((o) => o.ms === parsed.intervalMs)
      ? (parsed.intervalMs as number)
      : DEFAULT_INTERVAL_MS;
    return { intervalMs, paused: Boolean(parsed.paused) };
  } catch {
    return { intervalMs: DEFAULT_INTERVAL_MS, paused: false };
  }
}

export function HumbleworthLiveBadge() {
  // Lazy-init from localStorage so hydration + first render use the saved
  // preference immediately (no flicker to the 10s default).
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // storage may be unavailable (private mode) — settings still apply this session
    }
  }, [settings]);

  const { data, dataUpdatedAt, isError, error, errorUpdatedAt, refetch, isFetching } = useQuery({
    queryKey: ["humbleworth-live-health"],
    queryFn: fetchHealth,
    refetchInterval: settings.paused ? false : settings.intervalMs,
    refetchIntervalInBackground: false,
    staleTime: 0,
    retry: false,
    enabled: true,
  });

  const store = getStore();
  let storeDirty = false;
  if (data?.status && store.lastState !== data.status) {
    if (store.lastState !== null) store.lastTransitionAt = Date.now();
    store.lastState = data.status;
    storeDirty = true;
  }
  // Remember the last time the endpoint answered successfully so the
  // warning can tell the operator how stale their view has become.
  if (data && dataUpdatedAt && dataUpdatedAt !== store.lastSuccessAt) {
    store.lastSuccessAt = dataUpdatedAt;
    storeDirty = true;
  }
  if (storeDirty) persistStore(store);

  const handleManualRefresh = async () => {
    const toastId = toast.loading("Refreshing Humbleworth health…");
    try {
      const res = await refetch({ throwOnError: true });
      const status = res.data?.status;
      const label = status === "healthy" ? "healthy" : status === "cooldown" ? "in cooldown" : "updated";
      toast.success(`Humbleworth ${label}`, {
        id: toastId,
        description: `Checked ${new Date().toLocaleTimeString()}`,
      });
    } catch (e) {
      toast.error("Humbleworth refresh failed", {
        id: toastId,
        description: e instanceof Error ? e.message : "Unknown error",
      });
    }
  };

  const [detailsOpen, setDetailsOpen] = useState(false);



  const state = data?.status ?? (isError ? "unreachable" : "loading");

  const meta =
    state === "healthy"
      ? { label: "Healthy", tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30", Icon: CheckCircle2 }
      : state === "cooldown"
      ? { label: "Cooldown", tone: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30", Icon: PauseCircle }
      : state === "unreachable"
      ? { label: "Endpoint unreachable", tone: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/40", Icon: AlertTriangle }
      : { label: "Checking…", tone: "bg-muted text-muted-foreground border-hairline", Icon: AlertTriangle };

  const cooldownSecs = data?.upstream?.cooldownRemainingMs
    ? Math.max(0, Math.round(data.upstream.cooldownRemainingMs / 1000))
    : 0;

  return (
    <div className="space-y-2" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-hairline bg-surface px-3 py-2 text-xs">
        <span className="font-mono uppercase tracking-[0.2em] text-muted-foreground">Humbleworth</span>
        <button
          type="button"
          onClick={() => setDetailsOpen(true)}
          title="View latest health response"
          aria-label="View latest Humbleworth health response"
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono uppercase tracking-widest transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${meta.tone}`}
        >
          <meta.Icon className="h-3 w-3" aria-hidden />
          {meta.label}
        </button>
        {state === "cooldown" && cooldownSecs > 0 && (
          <span className="text-muted-foreground">resumes in {cooldownSecs}s</span>
        )}
        {state !== "unreachable" && (
          <span className="text-muted-foreground">
            · last transition {store.lastTransitionAt ? timeAgo(store.lastTransitionAt) : "—"}
          </span>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
          <span>
            {settings.paused
              ? "polling paused"
              : `polled ${timeAgo(dataUpdatedAt || null)} · every ${INTERVAL_OPTIONS.find((o) => o.ms === settings.intervalMs)?.label ?? "10s"}`}
          </span>
          <label className="inline-flex items-center gap-1">
            <span className="sr-only">Polling interval</span>
            <select
              value={settings.intervalMs}
              onChange={(e) => setSettings((s) => ({ ...s, intervalMs: Number(e.target.value) }))}
              disabled={settings.paused}
              title="Polling interval"
              aria-label="Polling interval"
              className="rounded border border-hairline bg-background px-1 py-0.5 font-mono uppercase tracking-widest disabled:opacity-50"
            >
              {INTERVAL_OPTIONS.map((o) => (
                <option key={o.ms} value={o.ms}>{o.label}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => setSettings((s) => ({ ...s, paused: !s.paused }))}
            title={settings.paused ? "Resume polling" : "Pause polling"}
            aria-label={settings.paused ? "Resume Humbleworth health polling" : "Pause Humbleworth health polling"}
            aria-pressed={settings.paused}
            className="inline-flex items-center gap-1 rounded border border-hairline px-1.5 py-0.5 font-mono uppercase tracking-widest hover:bg-muted"
          >
            {settings.paused ? (
              <><Play className="h-3 w-3" aria-hidden />Resume</>
            ) : (
              <><Pause className="h-3 w-3" aria-hidden />Pause</>
            )}
          </button>
          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={isFetching}
            title="Refresh now"
            aria-label="Refresh Humbleworth health now"
            className="inline-flex items-center gap-1 rounded border border-hairline px-1.5 py-0.5 font-mono uppercase tracking-widest hover:bg-muted disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} aria-hidden />
            {isFetching ? "…" : "Refresh"}
          </button>
        </span>
      </div>
      {state === "unreachable" && (
        <div
          role="alert"
          className="flex flex-wrap items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-none" aria-hidden />
          <div className="flex-1 space-y-0.5">
            <div className="font-semibold">Health endpoint not responding</div>
            <div className="opacity-90">
              /api/public/health/humbleworth failed
              {error instanceof Error ? ` — ${error.message}` : ""}
              {errorUpdatedAt ? ` (${timeAgo(errorUpdatedAt)})` : ""}.
            </div>
            <div className="opacity-90">
              Valuation history:{" "}
              <span className="font-mono">
                {store.lastSuccessAt ? timeAgo(store.lastSuccessAt) : "never this session"}
              </span>
              {store.lastSuccessAt ? (
                <span className="opacity-70"> · {new Date(store.lastSuccessAt).toLocaleString()}</span>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={isFetching}
            className="rounded border border-red-500/40 px-2 py-0.5 font-mono uppercase tracking-widest hover:bg-red-500/10 disabled:opacity-60"
          >
            {isFetching ? "Retrying…" : "Retry"}
          </button>
        </div>
      )}
      <TransitionsTimeline intervalMs={settings.paused ? 0 : Math.max(settings.intervalMs, 15_000)} />

      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <meta.Icon className="h-4 w-4" aria-hidden />
              Humbleworth health · {meta.label}
            </DialogTitle>
            <DialogDescription>
              Latest response from <code className="font-mono">/api/public/health/humbleworth</code>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <dl className="grid grid-cols-[max-content,1fr] gap-x-4 gap-y-1 font-mono">
              <dt className="text-muted-foreground uppercase tracking-widest">Status</dt>
              <dd>{data?.status ?? (isError ? "unreachable" : "loading")}</dd>
              <dt className="text-muted-foreground uppercase tracking-widest">Upstream healthy</dt>
              <dd>{data?.upstream ? String(data.upstream.healthy) : "—"}</dd>
              <dt className="text-muted-foreground uppercase tracking-widest">Consecutive failures</dt>
              <dd>{data?.upstream?.consecutiveFailures ?? "—"}</dd>
              <dt className="text-muted-foreground uppercase tracking-widest">Cooldown remaining</dt>
              <dd>{data?.upstream?.cooldownRemainingMs ? `${Math.round(data.upstream.cooldownRemainingMs / 1000)}s` : "—"}</dd>
              <dt className="text-muted-foreground uppercase tracking-widest">Last polled</dt>
              <dd>{dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleString() : "—"}</dd>
              <dt className="text-muted-foreground uppercase tracking-widest">Last success</dt>
              <dd>{store.lastSuccessAt ? new Date(store.lastSuccessAt).toLocaleString() : "never this session"}</dd>
              <dt className="text-muted-foreground uppercase tracking-widest">Last transition</dt>
              <dd>{store.lastTransitionAt ? new Date(store.lastTransitionAt).toLocaleString() : "—"}</dd>
            </dl>

            {isError && (
              <div className="rounded border border-red-500/40 bg-red-500/10 p-2 text-red-600 dark:text-red-400">
                <div className="font-mono uppercase tracking-widest text-[10px]">Error</div>
                <div className="mt-1">{error instanceof Error ? error.message : "Endpoint unreachable"}</div>
                {errorUpdatedAt ? (
                  <div className="mt-1 opacity-70">at {new Date(errorUpdatedAt).toLocaleString()}</div>
                ) : null}
              </div>
            )}

            <details className="rounded border border-hairline bg-muted/40 p-2">
              <summary className="cursor-pointer font-mono uppercase tracking-widest text-[10px] text-muted-foreground">
                Raw JSON
              </summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-[11px]">
{JSON.stringify(data ?? { error: error instanceof Error ? error.message : null }, null, 2)}
              </pre>
            </details>

            <ValuationHistoryTable />

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleManualRefresh()}
                disabled={isFetching}
                className="inline-flex items-center gap-1 rounded border border-hairline px-2 py-1 font-mono uppercase tracking-widest hover:bg-muted disabled:opacity-60"
              >
                <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} aria-hidden />
                Refresh
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type TransitionRow = {
  id: string;
  from_state: string | null;
  to_state: "healthy" | "cooldown";
  consecutive_failures: number;
  cooldown_ms: number | null;
  reason: string | null;
  created_at: string;
};

function TransitionsTimeline({ intervalMs }: { intervalMs: number }) {
  const [open, setOpen] = useState(true);
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["humbleworth-transitions"],
    queryFn: async (): Promise<TransitionRow[]> => {
      const { data, error } = await supabase
        .from("humbleworth_upstream_events")
        .select("id, from_state, to_state, consecutive_failures, cooldown_ms, reason, created_at")
        .order("created_at", { ascending: false })
        .limit(10);
      if (error) throw error;
      return (data ?? []) as TransitionRow[];
    },
    refetchInterval: intervalMs > 0 ? intervalMs : false,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    retry: false,
  });

  // Non-admins see [] via RLS — hide entirely rather than showing an empty panel.
  if (!isLoading && !isError && (!data || data.length === 0)) return null;

  return (
    <div className="rounded-md border border-hairline bg-surface text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left font-mono uppercase tracking-[0.2em] text-muted-foreground hover:bg-muted/40"
        aria-expanded={open}
      >
        {open ? <ChevronDown className="h-3 w-3" aria-hidden /> : <ChevronRight className="h-3 w-3" aria-hidden />}
        <History className="h-3 w-3" aria-hidden />
        <span>Recent transitions</span>
        {data && <span className="text-[10px] opacity-70">({data.length})</span>}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); void refetch(); }}
          disabled={isFetching}
          className="ml-auto inline-flex items-center gap-1 rounded border border-hairline px-1.5 py-0.5 text-[10px] hover:bg-muted disabled:opacity-60"
          title="Refresh transitions"
          aria-label="Refresh transitions"
        >
          <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} aria-hidden />
        </button>
      </button>
      {open && (
        <ol className="divide-y divide-hairline border-t border-hairline">
          {isLoading && (
            <li className="px-3 py-2 text-muted-foreground">Loading transitions…</li>
          )}
          {isError && (
            <li className="px-3 py-2 text-red-600 dark:text-red-400">Failed to load transitions.</li>
          )}
          {data?.map((row) => {
            const recovered = row.to_state === "healthy";
            const dotTone = recovered
              ? "bg-emerald-500"
              : "bg-amber-500";
            const label = recovered ? "Recovered" : "Entered cooldown";
            const cooldownSecs = row.cooldown_ms ? Math.round(row.cooldown_ms / 1000) : 0;
            return (
              <li key={row.id} className="flex items-start gap-2 px-3 py-2">
                <span className={`mt-1 h-2 w-2 flex-none rounded-full ${dotTone}`} aria-hidden />
                <div className="flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono uppercase tracking-widest">{label}</span>
                    {row.from_state && (
                      <span className="text-[10px] text-muted-foreground">
                        {row.from_state} → {row.to_state}
                      </span>
                    )}
                    {!recovered && cooldownSecs > 0 && (
                      <span className="text-[10px] text-muted-foreground">· cooldown {cooldownSecs}s</span>
                    )}
                    {!recovered && row.consecutive_failures > 0 && (
                      <span className="text-[10px] text-muted-foreground">· {row.consecutive_failures} failures</span>
                    )}
                  </div>
                  {row.reason && (
                    <div className="text-muted-foreground opacity-90">{row.reason}</div>
                  )}
                  <div className="text-[10px] text-muted-foreground">
                    {timeAgo(row.created_at)}
                    <span className="opacity-70"> · {new Date(row.created_at).toLocaleString()}</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

type Store = {
  lastState: "healthy" | "cooldown" | null;
  lastTransitionAt: number | null;
  lastSuccessAt: number | null;
};
const STORE_STORAGE_KEY = "humbleworth-live-health:store";
let _store: Store | null = null;
function loadPersistedStore(): Store {
  const base: Store = { lastState: null, lastTransitionAt: null, lastSuccessAt: null };
  if (typeof window === "undefined") return base;
  try {
    const raw = window.localStorage.getItem(STORE_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Store>;
    return {
      lastState: parsed.lastState === "healthy" || parsed.lastState === "cooldown" ? parsed.lastState : null,
      lastTransitionAt: typeof parsed.lastTransitionAt === "number" ? parsed.lastTransitionAt : null,
      lastSuccessAt: typeof parsed.lastSuccessAt === "number" ? parsed.lastSuccessAt : null,
    };
  } catch {
    return base;
  }
}
function persistStore(s: Store) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_STORAGE_KEY, JSON.stringify(s));
  } catch {
    // storage may be unavailable (private mode)
  }
}
function getStore(): Store {
  if (!_store) _store = loadPersistedStore();
  return _store;
}

type ValuationRow = {
  id: string;
  domain: string;
  source: string;
  recorded_at: string;
  valuation_auction: number | null;
  valuation_marketplace: number | null;
  valuation_brokerage: number | null;
};

type SortKey = "recorded_at" | "domain" | "source" | "status";
type SortDir = "asc" | "desc";

function statusFor(source: string): "success" | "failure" {
  return source === "humbleworth" ? "success" : "failure";
}

const HISTORY_STORAGE_KEY = "humbleworth-valuation-history:v1";
const HISTORY_MAX_ROWS = 200;

function loadHistoryCache(): { rows: ValuationRow[]; savedAt: number | null } {
  if (typeof window === "undefined") return { rows: [], savedAt: null };
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return { rows: [], savedAt: null };
    const parsed = JSON.parse(raw) as { rows?: ValuationRow[]; savedAt?: number };
    const rows = Array.isArray(parsed.rows)
      ? parsed.rows.filter((r) => r && typeof r.id === "string" && typeof r.domain === "string")
      : [];
    return { rows, savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : null };
  } catch {
    return { rows: [], savedAt: null };
  }
}

function saveHistoryCache(rows: ValuationRow[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      HISTORY_STORAGE_KEY,
      JSON.stringify({ rows: rows.slice(0, HISTORY_MAX_ROWS), savedAt: Date.now() }),
    );
  } catch {
    // storage may be unavailable (private mode / quota)
  }
}

function mergeHistory(prev: ValuationRow[], incoming: ValuationRow[]): ValuationRow[] {
  // Dedup strategy — fresh rows win over cached rows:
  //   1. Same primary key `id` (canonical identity).
  //   2. Same domain + recorded_at truncated to the second (guards against
  //      re-ingested rows that got a new id but describe the same snapshot).
  //   3. Same domain + source + identical valuation triple (guards against
  //      timestamp drift when a batch is re-recorded).
  const byId = new Set<string>();
  const byTime = new Set<string>();
  const byPayload = new Set<string>();
  const merged: ValuationRow[] = [];

  const timeKey = (r: ValuationRow) => {
    const t = Date.parse(r.recorded_at);
    const bucket = Number.isFinite(t) ? Math.floor(t / 1000) : r.recorded_at;
    return `${r.domain.toLowerCase()}|${bucket}`;
  };
  const payloadKey = (r: ValuationRow) =>
    `${r.domain.toLowerCase()}|${r.source}|${r.valuation_auction ?? ""}|${r.valuation_marketplace ?? ""}|${r.valuation_brokerage ?? ""}`;

  // Iterate incoming (fresh) first so it wins collisions against cached rows.
  for (const row of [...incoming, ...prev]) {
    if (!row || typeof row.id !== "string" || typeof row.domain !== "string") continue;
    const tk = timeKey(row);
    const pk = payloadKey(row);
    if (byId.has(row.id) || byTime.has(tk) || byPayload.has(pk)) continue;
    byId.add(row.id);
    byTime.add(tk);
    byPayload.add(pk);
    merged.push(row);
  }
  merged.sort((a, b) => (a.recorded_at < b.recorded_at ? 1 : a.recorded_at > b.recorded_at ? -1 : 0));
  return merged.slice(0, HISTORY_MAX_ROWS);
}

const AUTO_REFRESH_STORAGE_KEY = "humbleworth-valuation-history:auto:v1";
const AUTO_REFRESH_INTERVALS: Array<{ label: string; ms: number }> = [
  { label: "10s", ms: 10_000 },
  { label: "30s", ms: 30_000 },
  { label: "1m", ms: 60_000 },
  { label: "5m", ms: 5 * 60_000 },
];

function loadAutoRefresh(): { enabled: boolean; intervalMs: number } {
  if (typeof window === "undefined") return { enabled: false, intervalMs: 30_000 };
  try {
    const raw = window.localStorage.getItem(AUTO_REFRESH_STORAGE_KEY);
    if (!raw) return { enabled: false, intervalMs: 30_000 };
    const parsed = JSON.parse(raw) as { enabled?: boolean; intervalMs?: number };
    const intervalMs = AUTO_REFRESH_INTERVALS.some((o) => o.ms === parsed.intervalMs)
      ? (parsed.intervalMs as number)
      : 30_000;
    return { enabled: Boolean(parsed.enabled), intervalMs };
  } catch {
    return { enabled: false, intervalMs: 30_000 };
  }
}

function saveAutoRefresh(state: { enabled: boolean; intervalMs: number }) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(AUTO_REFRESH_STORAGE_KEY, JSON.stringify(state)); } catch { /* noop */ }
}

function ValuationHistoryTable() {
  const [sortKey, setSortKey] = useState<SortKey>("recorded_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  // Restore cached rows on mount so the modal has data immediately, even
  // before the network round-trip (or if the endpoint is unavailable).
  const [cache, setCache] = useState<{ rows: ValuationRow[]; savedAt: number | null }>(
    () => loadHistoryCache(),
  );

  const [auto, setAuto] = useState<{ enabled: boolean; intervalMs: number }>(() => loadAutoRefresh());
  useEffect(() => { saveAutoRefresh(auto); }, [auto]);

  const { data, isLoading, isError, error, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ["humbleworth-valuation-history"],
    queryFn: async (): Promise<ValuationRow[]> => {
      const { data, error } = await supabase
        .from("domain_valuation_history")
        .select("id, domain, source, recorded_at, valuation_auction, valuation_marketplace, valuation_brokerage")
        .order("recorded_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as ValuationRow[];
    },
    initialData: cache.rows.length > 0 ? cache.rows : undefined,
    initialDataUpdatedAt: cache.savedAt ?? undefined,
    staleTime: 30_000,
    retry: false,
    // Poll only while enabled. The component only mounts while the dialog is
    // open, so auto-refresh naturally pauses when the modal closes.
    refetchInterval: auto.enabled ? auto.intervalMs : false,
    refetchIntervalInBackground: false,
  });


  // Persist merged history (previous cache + latest fetch) whenever a
  // fresh network response arrives. Merging keeps older rows visible even
  // if they fall off the 50-row server window.
  useEffect(() => {
    if (!data || data.length === 0) return;
    const merged = mergeHistory(cache.rows, data);
    // Skip write if the merged snapshot is identical (avoids storage churn).
    if (merged.length === cache.rows.length && merged.every((r, i) => r.id === cache.rows[i]?.id)) return;
    saveHistoryCache(merged);
    setCache({ rows: merged, savedAt: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataUpdatedAt]);

  const merged = data ? mergeHistory(cache.rows, data) : cache.rows;


  const rows = merged.slice().sort((a, b) => {
    const dir = sortDir === "asc" ? 1 : -1;
    let av: string | number = "";
    let bv: string | number = "";
    if (sortKey === "recorded_at") { av = a.recorded_at; bv = b.recorded_at; }
    else if (sortKey === "domain") { av = a.domain; bv = b.domain; }
    else if (sortKey === "source") { av = a.source; bv = b.source; }
    else if (sortKey === "status") { av = statusFor(a.source); bv = statusFor(b.source); }
    if (av < bv) return -1 * dir;
    if (av > bv) return 1 * dir;
    return 0;
  });

  const showingCached = !data && cache.rows.length > 0;
  const clearCache = () => {
    try { window.localStorage.removeItem(HISTORY_STORAGE_KEY); } catch { /* noop */ }
    setCache({ rows: [], savedAt: null });
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(key); setSortDir(key === "recorded_at" ? "desc" : "asc"); }
  };

  const SortIcon = ({ k }: { k: SortKey }) => {
    if (sortKey !== k) return <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden />;
    return sortDir === "asc"
      ? <ArrowUp className="h-3 w-3" aria-hidden />
      : <ArrowDown className="h-3 w-3" aria-hidden />;
  };

  const columns: Array<{ k: SortKey; label: string }> = [
    { k: "recorded_at", label: "When" },
    { k: "domain", label: "Domain" },
    { k: "source", label: "Source" },
    { k: "status", label: "Status" },
  ];

  return (
    <div className="rounded border border-hairline">
      <div className="flex items-center gap-2 border-b border-hairline px-3 py-2">
        <History className="h-3 w-3 text-muted-foreground" aria-hidden />
        <span className="font-mono uppercase tracking-widest text-[10px] text-muted-foreground">
          Valuation history
        </span>
        {data && (
          <span className="text-[10px] text-muted-foreground opacity-70">
            · showing {rows.length}{cache.rows.length > data.length ? ` (${cache.rows.length - data.length} cached)` : ""}
          </span>
        )}
        {showingCached && (
          <span className="text-[10px] text-amber-600 dark:text-amber-400" title={cache.savedAt ? new Date(cache.savedAt).toLocaleString() : undefined}>
            · offline · cached {cache.savedAt ? new Date(cache.savedAt).toLocaleTimeString() : ""}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <label className="flex items-center gap-1 font-mono uppercase tracking-widest text-[10px] text-muted-foreground">
            <input
              type="checkbox"
              className="h-3 w-3 accent-current"
              checked={auto.enabled}
              onChange={(e) => setAuto((s) => ({ ...s, enabled: e.target.checked }))}
              aria-label="Auto-refresh valuation history"
            />
            Auto
          </label>
          <select
            value={auto.intervalMs}
            onChange={(e) => setAuto((s) => ({ ...s, intervalMs: Number(e.target.value) }))}
            disabled={!auto.enabled}
            className="rounded border border-hairline bg-transparent px-1 py-0.5 font-mono uppercase tracking-widest text-[10px] text-muted-foreground disabled:opacity-50"
            aria-label="Auto-refresh interval"
          >
            {AUTO_REFRESH_INTERVALS.map((o) => (
              <option key={o.ms} value={o.ms}>{o.label}</option>
            ))}
          </select>
          {cache.rows.length > 0 && (
            <button
              type="button"
              onClick={clearCache}
              className="font-mono uppercase tracking-widest text-[10px] text-muted-foreground hover:text-foreground"
            >
              Clear cache
            </button>
          )}
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-1 rounded border border-hairline px-1.5 py-0.5 text-[10px] hover:bg-muted disabled:opacity-60"
            title="Refresh history"
            aria-label="Refresh valuation history"
          >
            <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} aria-hidden />
          </button>
        </div>

      </div>

      <div className="max-h-64 overflow-auto">
        {isLoading ? (
          <div className="px-3 py-3 text-xs text-muted-foreground">Loading history…</div>
        ) : isError ? (
          <div className="px-3 py-3 text-xs text-red-600 dark:text-red-400">
            Failed to load history{error instanceof Error ? ` — ${error.message}` : ""}.
          </div>
        ) : rows.length === 0 ? (
          <div className="px-3 py-3 text-xs text-muted-foreground">No valuation history visible.</div>
        ) : (
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 bg-surface font-mono uppercase tracking-widest text-[10px] text-muted-foreground">
              <tr>
                {columns.map(({ k, label }) => (
                  <th key={k} scope="col" className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => toggleSort(k)}
                      className="inline-flex items-center gap-1 hover:text-foreground"
                      aria-sort={sortKey === k ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    >
                      <span>{label}</span>
                      <SortIcon k={k} />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {rows.map((row) => {
                const status = statusFor(row.source);
                const tone = status === "success"
                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                  : "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30";
                return (
                  <tr key={row.id}>
                    <td
                      className="whitespace-nowrap px-3 py-1.5 font-mono text-muted-foreground"
                      title={new Date(row.recorded_at).toLocaleString()}
                    >
                      {timeAgo(row.recorded_at)}
                    </td>
                    <td className="px-3 py-1.5 font-mono">{row.domain}</td>
                    <td className="px-3 py-1.5 font-mono text-muted-foreground">{row.source}</td>
                    <td className="px-3 py-1.5">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono uppercase tracking-widest text-[10px] ${tone}`}>
                        {status === "success" ? (
                          <CheckCircle2 className="h-2.5 w-2.5" aria-hidden />
                        ) : (
                          <AlertTriangle className="h-2.5 w-2.5" aria-hidden />
                        )}
                        {status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}


