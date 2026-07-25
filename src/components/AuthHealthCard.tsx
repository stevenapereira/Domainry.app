import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RefreshCw, ShieldCheck, ShieldAlert, Activity, ExternalLink, Zap, History, Trash2 } from "lucide-react";
import { checkIsAdmin } from "@/lib/admin.functions";
import {
  runAuthHealthCheck,
  getAuthHealthLinks,
  logAuthHealthOpen,
  logAuthHealthProbes,
  logAuthHealthDenied,
  serverProbeAuthHealth,
  type HealthResult,
  type HealthLink,
} from "@/lib/health.functions";



import { deepScrub, safeText } from "@/lib/auth-health-scrub";
import { useRenderScrubGuard } from "@/lib/auth-health-render-guard";


type ProbeResult = { ok: boolean; status?: number; latencyMs: number; error?: string };


async function probeOne(link: HealthLink): Promise<ProbeResult> {
  // Only probe app-local hrefs from the browser. Backend service probes
  // run server-side (serverProbeAuthHealth) and their results are merged
  // in — the client never fetches raw backend URLs.
  if (!link.href || link.href.startsWith("http")) {
    return { ok: true, latencyMs: 0 };
  }
  const url = (typeof window !== "undefined" ? window.location.origin : "") + link.href;
  const started = performance.now();
  try {
    const res = await fetch(url, { cache: "no-store", redirect: "manual" });
    const latencyMs = Math.round(performance.now() - started);
    const status = res.status;
    const ok = status === 0 || (status >= 200 && status < 500);
    return { ok, status: status || undefined, latencyMs };
  } catch {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      error: "unreachable",
    };
  }
}


type ProbeHistoryEntry = { ts: number; results: Record<string, ProbeResult> };
const HISTORY_KEY = "auth-health:probe-history";
const HISTORY_WINDOW_MS = 24 * 60 * 60 * 1000;
const HISTORY_MAX = 100;

function loadHistory(): ProbeHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ProbeHistoryEntry[];
    const cutoff = Date.now() - HISTORY_WINDOW_MS;
    return parsed.filter((e) => e.ts >= cutoff);
  } catch {
    return [];
  }
}

function saveHistory(entries: ProbeHistoryEntry[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(-HISTORY_MAX)));
  } catch {
    // ignore
  }
}

// Feature flag: the Auth health card is opt-in even for admins. Enable by
// setting VITE_ENABLE_AUTH_HEALTH="true" in the environment. Any other
// value (including unset) keeps the card fully inert — no render, no
// admin lookup, no network.
function isAuthHealthEnabled(): boolean {
  try {
    return String(import.meta.env?.VITE_ENABLE_AUTH_HEALTH ?? "").toLowerCase() === "true";
  } catch {
    return false;
  }
}

export function AuthHealthCard() {
  const enabled = isAuthHealthEnabled();
  const checkIsAdminFn = useServerFn(checkIsAdmin);
  const adminQuery = useQuery({
    queryKey: ["auth-health", "is-admin"],
    queryFn: () => checkIsAdminFn(),
    staleTime: 60_000,
    enabled,
  });
  const isAdmin = enabled && adminQuery.data?.isAdmin === true;

  const [result, setResult] = useState<HealthResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [links, setLinks] = useState<HealthLink[]>([]);
  const [probes, setProbes] = useState<Record<string, ProbeResult> | null>(null);
  const [probing, setProbing] = useState(false);
  const [history, setHistory] = useState<ProbeHistoryEntry[]>([]);


  const runHealth = useServerFn(runAuthHealthCheck);
  const loadLinks = useServerFn(getAuthHealthLinks);
  const logOpen = useServerFn(logAuthHealthOpen);
  const logProbes = useServerFn(logAuthHealthProbes);
  const logDenied = useServerFn(logAuthHealthDenied);
  const serverProbe = useServerFn(serverProbeAuthHealth);

  useEffect(() => {
    if (!isAdmin) return;
    setHistory(deepScrub(loadHistory()));
    loadLinks().then((l) => setLinks(deepScrub(l))).catch(() => setLinks([]));
    logOpen().catch(() => {});
  }, [isAdmin, loadLinks, logOpen]);


  // Audit any non-admin access attempt to the Auth health UI. Only fires
  // when the flag is on AND the admin lookup resolved false (signed-in
  // non-admin). Deduped per route+session to avoid audit spam.
  useEffect(() => {
    if (!enabled) return;
    if (adminQuery.data === undefined) return;
    if (adminQuery.data?.isAdmin === true) return;
    if (typeof window === "undefined") return;
    const route = window.location.pathname || "/";
    const key = `auth-health:denied-logged:${route}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      // if storage unavailable, still log once per mount
    }
    logDenied({ data: { route } }).catch(() => {});
  }, [enabled, adminQuery.data, logDenied]);

  if (!enabled || !isAdmin) return null;





  const run = async () => {
    setLoading(true);
    try {
      const json = await runHealth();
      setResult(deepScrub(json));
    } catch (err) {
      setResult(deepScrub({
        ok: false,
        checkedAt: new Date().toISOString(),
        checks: [],
        error: err instanceof Error ? err.message : "Request failed",
      }));
    } finally {
      setLoading(false);
    }
  };

  const probeAll = async () => {
    setProbing(true);
    // Server-side probes (audited, fetch backend labels). Browser-side
    // probes cover app-local routes only (no raw backend URLs in client).
    const [serverAckRaw, entries] = await Promise.all([
      serverProbe().catch(() => null),
      Promise.all(links.map(async (l) => [l.name, await probeOne(l)] as const)),
    ]);
    const serverAck = serverAckRaw ? deepScrub(serverAckRaw) : null;
    const results: Record<string, ProbeResult> = deepScrub(Object.fromEntries(entries));
    if (serverAck && Array.isArray(serverAck.results)) {
      for (const r of serverAck.results) {
        results[r.name] = { ok: r.ok, status: r.status, latencyMs: r.latencyMs, error: r.error };
      }
    }
    setProbes(results);
    const next = [...loadHistory(), { ts: Date.now(), results }];
    saveHistory(next);
    setHistory(deepScrub(next.filter((e) => e.ts >= Date.now() - HISTORY_WINDOW_MS)));
    setProbing(false);

    const summary = Object.entries(results).map(([name, r]) => ({
      name,
      ok: r.ok,
      status: r.status,
      latencyMs: r.latencyMs,
      error: r.error,
    }));
    logProbes({ data: { results: summary } }).catch(() => {});
  };



  const clearHistory = () => {
    if (typeof window !== "undefined") window.localStorage.removeItem(HISTORY_KEY);
    setHistory([]);
  };

  const timeline = useMemo(() => {
    if (history.length === 0) return null;
    const names = Array.from(new Set(history.flatMap((e) => Object.keys(e.results))));
    const latencies = history.flatMap((e) => Object.values(e.results).map((r) => r.latencyMs));
    const maxLat = Math.max(1, ...latencies);
    const summary = names.map((name) => {
      const rs = history.map((e) => e.results[name]).filter(Boolean) as ProbeResult[];
      const passes = rs.filter((r) => r.ok).length;
      const lats = rs.map((r) => r.latencyMs).sort((a, b) => a - b);
      const avg = lats.length ? Math.round(lats.reduce((s, n) => s + n, 0) / lats.length) : 0;
      const p95 = lats.length ? lats[Math.min(lats.length - 1, Math.floor(lats.length * 0.95))] : 0;
      return { name, total: rs.length, passRate: rs.length ? passes / rs.length : 0, avg, p95 };
    });
    return { names, maxLat, summary };
  }, [history]);

  const scrubRef = useRenderScrubGuard<HTMLDivElement>();
  return (
    <div ref={scrubRef} className="rounded-lg border border-hairline bg-surface p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-brass" />
          <h2 className="font-serif text-2xl">Auth health</h2>
          {result && (
            result.ok ? (
              <Badge variant="secondary" className="ml-2 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-3 w-3 mr-1" /> Healthy
              </Badge>
            ) : (
              <Badge variant="destructive" className="ml-2">
                <ShieldAlert className="h-3 w-3 mr-1" /> {result.upstreamBlocked ? "Upstream blocked" : "Degraded"}
              </Badge>
            )
          )}
        </div>
        <Button size="sm" variant="outline" onClick={run} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-2 ${loading ? "animate-spin" : ""}`} />
          {result ? "Re-check" : "Run check"}
        </Button>
      </div>

      {!result && !loading && (
        <p className="text-sm text-muted-foreground">
          Verify the sign-in path end-to-end.
        </p>
      )}

      {result && (
        <div className="space-y-3">
          {result.hint && (
            <p className={`text-sm ${result.ok ? "text-muted-foreground" : "text-destructive"}`}>
              {result.hint}
            </p>
          )}
          {result.error && <p className="text-sm text-destructive">{safeText(result.error)}</p>}
          <ul className="divide-y divide-hairline rounded-md border border-hairline">
            {result.checks.map((c) => (
              <li key={c.name} className="flex items-center justify-between px-3 py-2 text-sm">
                <span className="font-mono">{safeText(c.name)}</span>
                <span className="flex items-center gap-3">
                  <span className="text-xs text-muted-foreground">{c.latencyMs}ms</span>
                  {c.status && (
                    <span className={`text-xs font-mono ${c.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}>
                      {c.status}
                    </span>
                  )}
                  {c.error && <span className="text-xs text-destructive truncate max-w-[220px]">{safeText(c.error)}</span>}
                  <Badge variant={c.ok ? "secondary" : "destructive"} className="text-[10px]">
                    {c.ok ? "OK" : "FAIL"}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground font-mono">
            checked {new Date(result.checkedAt).toLocaleString()}
          </p>
        </div>
      )}

      {links.length > 0 && (
        <div className="mt-6 border-t border-hairline pt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-mono uppercase tracking-widest text-muted-foreground">
              Quick links
            </p>
            <Button size="sm" variant="outline" onClick={probeAll} disabled={probing}>
              <Zap className={`h-3.5 w-3.5 mr-2 ${probing ? "animate-pulse" : ""}`} />
              {probes ? "Re-probe all" : "Probe all"}
            </Button>
          </div>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {links.map((l) => {
              const p = probes?.[l.name];
              const isAppLocal = l.href && !l.href.startsWith("http");
              const href = isAppLocal
                ? (typeof window !== "undefined" ? window.location.origin : "") + l.href
                : null;
              const body = (
                <>
                  <span className="block truncate font-mono text-xs">{safeText(l.name)}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{safeText(l.description)}</span>

                  {p && (
                    <span className="mt-1 flex items-center gap-2 text-[11px]">
                      <Badge
                        variant={p.ok ? "secondary" : "destructive"}
                        className={`text-[10px] ${p.ok ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : ""}`}
                      >
                        {p.ok ? "PASS" : "FAIL"}
                      </Badge>
                      {p.status !== undefined && (
                        <span className={`font-mono ${p.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}>
                          {p.status}
                        </span>
                      )}
                      <span className="text-muted-foreground font-mono">{p.latencyMs}ms</span>
                      {p.error && (
                        <span className="truncate text-destructive" title={safeText(p.error)}>
                          {safeText(p.error)}
                        </span>
                      )}

                    </span>
                  )}
                </>
              );
              return (
                <li key={l.name}>
                  <div className="group flex items-start justify-between gap-2 rounded-md border border-hairline px-3 py-2 text-sm hover:border-brass hover:bg-brass/5">
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1">
                        {body}
                      </a>
                    ) : (
                      <div className="min-w-0 flex-1">{body}</div>
                    )}
                    {href && <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-brass" />}
                  </div>
                </li>
              );
            })}
          </ul>
          {probes && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              Backend probes run server-side; app routes probe from your browser.
            </p>
          )}
        </div>
      )}


      {timeline && (
        <div className="mt-6 border-t border-hairline pt-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-3.5 w-3.5 text-brass" />
              <p className="text-xs font-mono uppercase tracking-widest text-muted-foreground">
                Probe history · last 24h · {history.length} run{history.length === 1 ? "" : "s"}
              </p>
            </div>
            <Button size="sm" variant="ghost" onClick={clearHistory} className="h-7 px-2 text-[11px]">
              <Trash2 className="h-3 w-3 mr-1" /> Clear
            </Button>
          </div>
          <div className="space-y-2">
            {timeline.names.map((name) => (
              <div key={name} className="grid grid-cols-[minmax(0,180px)_1fr] items-center gap-3">
                <span className="truncate font-mono text-[11px] text-muted-foreground" title={name}>
                  {name}
                </span>
                <div className="flex h-6 items-end gap-[2px]">
                  {history.map((entry) => {
                    const r = entry.results[name];
                    if (!r) {
                      return <div key={entry.ts} className="h-full w-1.5 rounded-sm bg-muted/30" title="no data" />;
                    }
                    const h = Math.max(10, Math.round((r.latencyMs / timeline.maxLat) * 100));
                    return (
                      <div
                        key={entry.ts}
                        className={`w-1.5 rounded-sm ${r.ok ? "bg-emerald-500/70 hover:bg-emerald-500" : "bg-destructive/70 hover:bg-destructive"}`}
                        style={{ height: `${h}%` }}
                        title={`${new Date(entry.ts).toLocaleTimeString()} · ${r.ok ? "PASS" : "FAIL"}${r.status ? ` ${r.status}` : ""} · ${r.latencyMs}ms${r.error ? ` · ${r.error}` : ""}`}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between text-[10px] text-muted-foreground font-mono">
            <span>{new Date(history[0].ts).toLocaleTimeString()}</span>
            <span className="flex items-center gap-3">
              <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-emerald-500/70" /> PASS</span>
              <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-destructive/70" /> FAIL</span>
              <span>bar height = latency (max {timeline.maxLat}ms)</span>
            </span>
            <span>{new Date(history[history.length - 1].ts).toLocaleTimeString()}</span>
          </div>

          <div className="mt-4 overflow-hidden rounded-md border border-hairline">
            <table className="w-full text-[11px]">
              <thead className="bg-muted/30 text-muted-foreground">
                <tr>
                  <th className="px-2 py-1.5 text-left font-mono uppercase tracking-widest">Endpoint</th>
                  <th className="px-2 py-1.5 text-right font-mono uppercase tracking-widest">Runs</th>
                  <th className="px-2 py-1.5 text-right font-mono uppercase tracking-widest">Pass</th>
                  <th className="px-2 py-1.5 text-right font-mono uppercase tracking-widest">Avg</th>
                  <th className="px-2 py-1.5 text-right font-mono uppercase tracking-widest">p95</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {timeline.summary.map((s) => {
                  const pct = Math.round(s.passRate * 100);
                  const good = pct >= 99;
                  const warn = pct >= 90 && pct < 99;
                  return (
                    <tr key={s.name}>
                      <td className="max-w-0 truncate px-2 py-1.5 font-mono" title={s.name}>{s.name}</td>
                      <td className="px-2 py-1.5 text-right font-mono text-muted-foreground">{s.total}</td>
                      <td className={`px-2 py-1.5 text-right font-mono ${good ? "text-emerald-600 dark:text-emerald-400" : warn ? "text-amber-600 dark:text-amber-400" : "text-destructive"}`}>
                        {pct}%
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono">{s.avg}ms</td>
                      <td className="px-2 py-1.5 text-right font-mono">{s.p95}ms</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
