import { createFileRoute, redirect } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2, Save } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { getPlatformSettings, updatePlatformSettings } from "@/lib/settings.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { CronHealthPanel } from "@/components/admin/CronHealthPanel";
import { PageHelp } from "@/components/admin/HelpTip";


const settingsQuery = queryOptions({
  queryKey: ["platform-settings"],
  queryFn: () => getPlatformSettings(),
});

export const Route = createFileRoute("/_authenticated/admin/settings")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Platform settings — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(settingsQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: SettingsPage,
});

function SettingsPage() {
  const { data } = useSuspenseQuery(settingsQuery);
  const qc = useQueryClient();
  const update = useServerFn(updatePlatformSettings);

  const [feePct, setFeePct] = useState((data.platform_fee_rate * 100).toFixed(2));
  const [graceDays, setGraceDays] = useState(String(data.grace_days));
  const [maxAttempts, setMaxAttempts] = useState(String(data.humbleworth_max_attempts));
  const [backoffBase, setBackoffBase] = useState(String(data.humbleworth_backoff_base_ms));
  const [backoffMax, setBackoffMax] = useState(String(data.humbleworth_backoff_max_ms));
  const [cooldownMin, setCooldownMin] = useState(String(data.humbleworth_cooldown_min_ms));
  const [cooldownMax, setCooldownMax] = useState(String(data.humbleworth_cooldown_max_ms));
  const [rdapStaleMin, setRdapStaleMin] = useState(String(data.rdap_stale_minutes));
  const [rdapRegTtlHrs, setRdapRegTtlHrs] = useState(String(data.rdap_registered_at_ttl_hours));
  const [rdapFailureCooldownMin, setRdapFailureCooldownMin] = useState(String(data.rdap_failure_cooldown_minutes));
  const [saving, setSaving] = useState(false);

  const onSave = async () => {
    const rate = Number(feePct) / 100;
    const days = Number(graceDays);
    const ma = Number(maxAttempts);
    const bb = Number(backoffBase);
    const bm = Number(backoffMax);
    const cn = Number(cooldownMin);
    const cx = Number(cooldownMax);
    if (!Number.isFinite(rate) || rate < 0 || rate > 0.5) {
      toast.error("Fee must be between 0% and 50%");
      return;
    }
    if (!Number.isInteger(days) || days < 0 || days > 90) {
      toast.error("Grace days must be an integer between 0 and 90");
      return;
    }
    if (!Number.isInteger(ma) || ma < 1 || ma > 30) return toast.error("Max attempts must be 1–30");
    if (!Number.isInteger(bb) || bb < 50 || bb > 60_000) return toast.error("Backoff base must be 50–60000 ms");
    if (!Number.isInteger(bm) || bm < 100 || bm > 120_000) return toast.error("Backoff max must be 100–120000 ms");
    if (bm < bb) return toast.error("Backoff max must be ≥ base");
    if (!Number.isInteger(cn) || cn < 1_000 || cn > 60 * 60_000) return toast.error("Cooldown min must be 1000 ms – 1h");
    if (!Number.isInteger(cx) || cx < 1_000 || cx > 24 * 60 * 60_000) return toast.error("Cooldown max must be 1000 ms – 24h");
    if (cx < cn) return toast.error("Cooldown max must be ≥ min");
    const rsm = Number(rdapStaleMin);
    const rth = Number(rdapRegTtlHrs);
    const rfc = Number(rdapFailureCooldownMin);
    if (!Number.isInteger(rsm) || rsm < 0 || rsm > 60 * 24 * 30) return toast.error("RDAP stale minutes must be 0 – 43200 (30 days)");
    if (!Number.isInteger(rth) || rth < 0 || rth > 24 * 365 * 5) return toast.error("RDAP registered-at TTL must be 0 – 43800 hours (5 years)");
    if (!Number.isInteger(rfc) || rfc < 0 || rfc > 60 * 24) return toast.error("RDAP failure cooldown must be 0 – 1440 minutes");

    setSaving(true);
    try {
      await update({
        data: {
          platform_fee_rate: rate,
          grace_days: days,
          humbleworth_max_attempts: ma,
          humbleworth_backoff_base_ms: bb,
          humbleworth_backoff_max_ms: bm,
          humbleworth_cooldown_min_ms: cn,
          humbleworth_cooldown_max_ms: cx,
          rdap_stale_minutes: rsm,
          rdap_registered_at_ttl_hours: rth,
          rdap_failure_cooldown_minutes: rfc,
        },
      });
      await qc.invalidateQueries({ queryKey: ["platform-settings"] });
      toast.success("Settings saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-2xl py-10">
        <div className="flex items-center gap-1"><h1 className="text-3xl font-semibold tracking-tight mb-2">Platform settings</h1><PageHelp>Global platform toggles and defaults (Stripe test mode, contact addresses, notification preferences, etc.).</PageHelp></div>
        <p className="text-muted-foreground mb-8">
          Adjustable marketplace configuration. Changes apply to new checkouts, subscription events, and valuation
          fetches within ~60 seconds (in-memory cache TTL).
        </p>

        <div className="space-y-6 rounded-lg border p-6">
          <div className="space-y-2">
            <Label htmlFor="fee">Marketplace fee (%)</Label>
            <Input id="fee" type="number" step="0.01" min="0" max="50" value={feePct} onChange={(e) => setFeePct(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              Applied to every completed purchase and monthly rental payment. Seller net = amount − fee.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="grace">Rental grace period (days)</Label>
            <Input id="grace" type="number" step="1" min="0" max="90" value={graceDays} onChange={(e) => setGraceDays(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              How long a past-due or canceled rental keeps the listing marked rented before it's automatically relisted.
            </p>
          </div>
        </div>

        <h2 className="mt-10 mb-2 text-xl font-semibold">Humbleworth valuation tuning</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Controls the retry loop and circuit breaker around the upstream valuation provider. Increase attempts /
          cooldown during known upstream outages; lower them for faster failure to the heuristic backup.
        </p>
        <div className="space-y-6 rounded-lg border p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ma">Max attempts</Label>
              <Input id="ma" type="number" step="1" min="1" max="30" value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} />
              <p className="text-xs text-muted-foreground">Total fetch attempts across the 3 endpoint variants.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="bb">Backoff base (ms)</Label>
              <Input id="bb" type="number" step="10" min="50" max="60000" value={backoffBase} onChange={(e) => setBackoffBase(e.target.value)} />
              <p className="text-xs text-muted-foreground">Initial delay; doubles per attempt with ±25% jitter.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="bm">Backoff max (ms)</Label>
              <Input id="bm" type="number" step="100" min="100" max="120000" value={backoffMax} onChange={(e) => setBackoffMax(e.target.value)} />
              <p className="text-xs text-muted-foreground">Cap on any single backoff sleep.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="cn">Cooldown min (ms)</Label>
              <Input id="cn" type="number" step="1000" min="1000" max="3600000" value={cooldownMin} onChange={(e) => setCooldownMin(e.target.value)} />
              <p className="text-xs text-muted-foreground">Circuit-breaker window after the first failure.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="cx">Cooldown max (ms)</Label>
              <Input id="cx" type="number" step="1000" min="1000" max="86400000" value={cooldownMax} onChange={(e) => setCooldownMax(e.target.value)} />
              <p className="text-xs text-muted-foreground">Ceiling as consecutive failures compound the cooldown.</p>
            </div>
          </div>
        </div>



        <h2 className="mt-10 mb-2 text-xl font-semibold">RDAP cache</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          How long RDAP availability lookups and registration dates are reused before we re-fetch registry endpoints.
          Longer TTLs reduce upstream 429s and speed up the /drops page; shorter TTLs pick up new drops sooner.
        </p>
        <div className="space-y-6 rounded-lg border p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="rsm">Availability re-check window (minutes)</Label>
              <Input id="rsm" type="number" step="1" min="0" max="43200" value={rdapStaleMin} onChange={(e) => setRdapStaleMin(e.target.value)} />
              <p className="text-xs text-muted-foreground">
                Domains checked more recently than this are skipped by the batch. 0 disables the skip.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rth">Registration date TTL (hours)</Label>
              <Input id="rth" type="number" step="1" min="0" max="43800" value={rdapRegTtlHrs} onChange={(e) => setRdapRegTtlHrs(e.target.value)} />
              <p className="text-xs text-muted-foreground">
                Rows with a cached <code>registered_at</code> newer than this reuse it without hitting RDAP.
                Default 720h (30 days).
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rfc">Failure cooldown (minutes)</Label>
              <Input id="rfc" type="number" step="1" min="0" max="1440" value={rdapFailureCooldownMin} onChange={(e) => setRdapFailureCooldownMin(e.target.value)} />
              <p className="text-xs text-muted-foreground">
                Rows that recently hit 429, timeout, network, or 5xx responses are deferred for this long. Retry buttons bypass this.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <Button onClick={onSave} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
            Save settings
          </Button>
        </div>

        <CronHealthPanel />
      </main>
      <SiteFooter />

    </div>
  );
}
