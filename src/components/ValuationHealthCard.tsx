import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Activity, CheckCircle2, AlertTriangle, PauseCircle, Bell, Send, Trash2, Database } from "lucide-react";
import {
  clearValuationCacheFn,
  getValuationHealth,
  setValuationAlertWebhook,
  testValuationAlertWebhook,
} from "@/lib/valuation-health.functions";
import { ValuationCharts } from "@/components/ValuationCharts";
import { toast } from "sonner";


function timeAgo(iso: string | null | number | undefined): string {
  if (!iso) return "never";
  const t = typeof iso === "number" ? iso : new Date(iso).getTime();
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

export function ValuationHealthCard() {
  const fn = useServerFn(getValuationHealth);
  const setHook = useServerFn(setValuationAlertWebhook);
  const testHook = useServerFn(testValuationAlertWebhook);
  const clearCache = useServerFn(clearValuationCacheFn);
  const qc = useQueryClient();
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["valuation-health"],
    queryFn: () => fn(),
    refetchInterval: 30_000,
    retry: false,
  });
  const [webhookDraft, setWebhookDraft] = useState<string | null>(null);
  const [savingHook, setSavingHook] = useState(false);
  const [testingHook, setTestingHook] = useState(false);
  const [clearing, setClearing] = useState(false);

  const doClearCache = async () => {
    if (!confirm("Clear the Humbleworth valuation cache? Next fetches will hit upstream.")) return;
    setClearing(true);
    try {
      const res = await clearCache();
      await qc.invalidateQueries({ queryKey: ["valuation-health"] });
      toast.success(`Cache cleared (${res.cleared} entries)`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setClearing(false);
    }
  };


  if (isLoading) {
    return (
      <div className="mt-8 rounded-lg border border-hairline bg-surface p-6 text-sm text-muted-foreground">
        Loading valuation health…
      </div>
    );
  }
  if (error || !data) return null;

  const inCooldown = !data.healthy && data.unhealthyUntil && data.unhealthyUntil > Date.now();
  const state = data.healthy ? "healthy" : inCooldown ? "cooldown" : "degraded";
  const stateMeta = {
    healthy: { label: "Healthy", tone: "text-emerald-500", Icon: CheckCircle2 },
    cooldown: { label: "Circuit open (cooldown)", tone: "text-amber-500", Icon: PauseCircle },
    degraded: { label: "Degraded", tone: "text-amber-500", Icon: AlertTriangle },
  }[state];

  const currentWebhook = webhookDraft ?? data.alertWebhookUrl ?? "";

  const saveWebhook = async () => {
    setSavingHook(true);
    try {
      await setHook({ data: { url: currentWebhook.trim() } });
      await qc.invalidateQueries({ queryKey: ["valuation-health"] });
      setWebhookDraft(null);
      toast.success("Alert webhook saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSavingHook(false);
    }
  };
  const sendTest = async () => {
    setTestingHook(true);
    try {
      const res = await testHook();
      if (res.ok) toast.success(`Test alert delivered (HTTP ${res.status})`);
      else toast.error(res.error ?? "Webhook test failed");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setTestingHook(false);
    }
  };

  return (
    <div className="mt-8 rounded-lg border border-hairline bg-surface p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <Activity className="mt-1 h-4 w-4 text-brass" aria-hidden />
          <div>
            <h2 className="font-serif text-2xl">Humbleworth upstream</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Live valuation provider status, circuit breaker state, transitions, and alerts.
            </p>
          </div>
        </div>
        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="rounded-md border border-hairline px-3 py-1.5 text-xs font-mono uppercase tracking-widest text-brass hover:bg-surface-2 disabled:opacity-50"
        >
          {isFetching ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Status">
          <span className={`inline-flex items-center gap-1.5 ${stateMeta.tone}`}>
            <stateMeta.Icon className="h-4 w-4" aria-hidden />
            {stateMeta.label}
          </span>
        </Field>
        <Field label="Last live success">{timeAgo(data.lastSuccessAt)}</Field>
        <Field label="Successes (24h)">{data.successCount24h}</Field>
        <Field label="Consecutive failures">{data.consecutiveFailures}</Field>
        <Field label="Last probe">{timeAgo(data.lastProbeAt)}</Field>
        <Field label="Cooldown ends">
          {inCooldown && data.unhealthyUntil
            ? `in ${Math.max(0, Math.round((data.unhealthyUntil - Date.now()) / 1000))}s`
            : "—"}
        </Field>
        <Field label="Cached domains">{data.cacheSize}</Field>
        <Field label="In-flight batches">{data.inFlightBatches}</Field>
        <Field label="Last fallback used">{timeAgo(data.lastFailureAt)}</Field>
      </div>

      {data.lastError && (
        <div className="mt-4 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs font-mono text-amber-600 dark:text-amber-400">
          {data.lastError}
        </div>
      )}

      {/* Cache */}
      <div className="mt-6 rounded-md border border-hairline p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="flex items-center gap-2 text-sm font-mono uppercase tracking-[0.2em] text-muted-foreground">
            <Database className="h-3.5 w-3.5" aria-hidden /> Valuation cache
          </h3>
          <button
            onClick={doClearCache}
            disabled={clearing}
            className="inline-flex items-center gap-1.5 rounded-md border border-hairline px-3 py-1.5 text-xs font-mono uppercase tracking-widest text-brass hover:bg-surface-2 disabled:opacity-50"
          >
            <Trash2 className="h-3 w-3" /> {clearing ? "Clearing…" : "Clear cache"}
          </button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Hit rate">
            {data.cacheStats.hitRate === null
              ? "—"
              : `${(data.cacheStats.hitRate * 100).toFixed(1)}%`}
          </Field>
          <Field label="Hits">{data.cacheStats.hits}</Field>
          <Field label="Misses">{data.cacheStats.misses}</Field>
          <Field label="Size">
            {data.cacheStats.size}
            <span className="ml-1 text-xs text-muted-foreground">/ {data.cacheStats.max}</span>
          </Field>
          <Field label="Evictions (LRU)">{data.cacheStats.evictions}</Field>
          <Field label="Expired">{data.cacheStats.expired}</Field>
          <Field label="Last cleared">{timeAgo(data.cacheStats.clearedAt)}</Field>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Counters reset on clear. Clearing forces the next request to hit Humbleworth — use during incidents to invalidate stale or bad data.
        </p>
      </div>

      <ValuationCharts cacheStats={data.cacheStats} />




      {/* Recent transitions */}
      <div className="mt-6">
        <h3 className="flex items-center gap-2 text-sm font-mono uppercase tracking-[0.2em] text-muted-foreground">
          <Bell className="h-3.5 w-3.5" aria-hidden /> Recent transitions
        </h3>
        {data.recentEvents.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No state changes recorded yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-hairline rounded-md border border-hairline">
            {data.recentEvents.map((ev) => {
              const isRecovery = ev.to_state === "healthy";
              return (
                <li key={ev.id} className="flex items-start gap-3 px-3 py-2 text-sm">
                  <span
                    className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                      isRecovery ? "bg-emerald-500/10 text-emerald-500" : "bg-amber-500/10 text-amber-500"
                    }`}
                  >
                    {isRecovery ? <CheckCircle2 className="h-3.5 w-3.5" /> : <PauseCircle className="h-3.5 w-3.5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-serif">
                      {ev.from_state ?? "?"} → <span className="font-medium">{ev.to_state}</span>
                      {ev.cooldown_ms ? (
                        <span className="ml-2 text-xs text-muted-foreground">
                          cooldown {Math.round(ev.cooldown_ms / 1000)}s
                        </span>
                      ) : null}
                    </p>
                    {ev.reason && <p className="mt-0.5 truncate text-xs text-muted-foreground">{ev.reason}</p>}
                    {ev.webhook_status && (
                      <p className="mt-0.5 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
                        webhook {ev.webhook_status}
                        {ev.webhook_error ? ` · ${ev.webhook_error}` : ""}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(ev.created_at)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Webhook config */}
      <div className="mt-6 rounded-md border border-hairline p-4">
        <h3 className="text-sm font-mono uppercase tracking-[0.2em] text-muted-foreground">Alert webhook</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Optional. POSTs a JSON payload on every healthy ↔ cooldown transition. Works with Slack incoming webhooks, Discord, n8n, Zapier, etc.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="url"
            placeholder="https://hooks.slack.com/services/…"
            value={currentWebhook}
            onChange={(e) => setWebhookDraft(e.target.value)}
            className="flex-1 rounded-md border border-hairline bg-background px-3 py-1.5 text-sm"
          />
          <button
            onClick={saveWebhook}
            disabled={savingHook || webhookDraft === null}
            className="rounded-md border border-hairline px-3 py-1.5 text-xs font-mono uppercase tracking-widest text-brass hover:bg-surface-2 disabled:opacity-50"
          >
            {savingHook ? "Saving…" : "Save"}
          </button>
          <button
            onClick={sendTest}
            disabled={testingHook || !data.alertWebhookUrl}
            className="inline-flex items-center gap-1.5 rounded-md border border-hairline px-3 py-1.5 text-xs font-mono uppercase tracking-widest text-brass hover:bg-surface-2 disabled:opacity-50"
          >
            <Send className="h-3 w-3" /> {testingHook ? "Sending…" : "Send test"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-hairline px-3 py-2">
      <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">{label}</p>
      <p className="mt-1 font-serif text-lg">{children}</p>
    </div>
  );
}
