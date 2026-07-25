import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { useState } from "react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getMyProfile, updateMyProfile, listMyListings } from "@/lib/marketplace.functions";
import { getMyListingMetrics, getMyListingMetricsRange } from "@/lib/listing-metrics.functions";
import { Eye, MousePointerClick } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { StevieHeading } from "@/components/site/StevieHeading";

const RANGE_OPTIONS = [
  { value: 7, label: "7d" },
  { value: 30, label: "30d" },
  { value: 90, label: "90d" },
  { value: 0, label: "Lifetime" },
] as const;

const searchSchema = z.object({
  range: fallback(z.number().int(), 30).default(30),
});

export const Route = createFileRoute("/_authenticated/settings")({
  validateSearch: zodValidator(searchSchema),
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: Settings,
});

function Settings() {
  const { range } = Route.useSearch();
  const navigate = Route.useNavigate();
  const isLifetime = range === 0;

  const getFn = useServerFn(getMyProfile);
  const updateFn = useServerFn(updateMyProfile);
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery({ queryKey: ["profile"], queryFn: () => getFn() });

  const listMyListingsFn = useServerFn(listMyListings);
  const getMetricsFn = useServerFn(getMyListingMetrics);
  const getMetricsRangeFn = useServerFn(getMyListingMetricsRange);
  const myListings = useSuspenseQuery({ queryKey: ["settings", "my-listings"], queryFn: () => listMyListingsFn() });
  const listingIds = myListings.data.listings.map((l) => l.id);
  const metricsQ = useSuspenseQuery({
    queryKey: ["settings", "metrics", isLifetime ? "lifetime" : `d${range}`, listingIds.join(",")],
    queryFn: () =>
      isLifetime
        ? getMetricsFn({ data: { listingIds } })
        : getMetricsRangeFn({ data: { listingIds, days: range } }),
    refetchInterval: 60_000,
  });
  const rows = myListings.data.listings
    .map((l) => ({ id: l.id, domain: l.domain, ...(metricsQ.data.metrics[l.id] ?? { impressions: 0, clicks: 0 }) }))
    .sort((a, b) => b.impressions - a.impressions);
  const totalImpressions = rows.reduce((n, r) => n + r.impressions, 0);
  const totalClicks = rows.reduce((n, r) => n + r.clicks, 0);
  const ctr = totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0;



  const [displayName, setDisplayName] = useState(data.profile?.display_name ?? "");
  const [bio, setBio] = useState(data.profile?.bio ?? "");
  const [avatarUrl, setAvatarUrl] = useState(data.profile?.avatar_url ?? "");
  const [newPassword, setNewPassword] = useState("");

  const save = useMutation({
    mutationFn: async () =>
      updateFn({ data: { display_name: displayName, bio, avatar_url: avatarUrl || null } }),
    onSuccess: () => {
      toast.success("Profile updated");
      queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const changePassword = useMutation({
    mutationFn: async () => {
      if (newPassword.length < 8) throw new Error("Password must be at least 8 characters");
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Password updated"); setNewPassword(""); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-2xl px-4 py-14 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Account</p>
        <StevieHeading as="h1" title="Settings" className="mt-3 text-5xl" />

        <section className="mt-10 rounded-lg border border-hairline bg-surface p-8">
          <StevieHeading as="h2" title="Profile" className="text-2xl" />
          <form
            onSubmit={(e) => { e.preventDefault(); save.mutate(); }}
            className="mt-6 space-y-4"
          >
            <div>
              <Label>Display name</Label>
              <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={80} className="mt-1.5" />
            </div>
            <div>
              <Label>Avatar URL</Label>
              <Input value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} className="mt-1.5" placeholder="https://…" />
            </div>
            <div>
              <Label>Bio</Label>
              <Textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={500} rows={4} className="mt-1.5" />
            </div>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save profile"}</Button>
          </form>
        </section>

        <section className="mt-6 rounded-lg border border-hairline bg-surface p-8">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <StevieHeading as="h2" title="Domain performance" className="text-2xl" />
            <p className="text-xs uppercase tracking-widest text-muted-foreground">Live · refreshes every 60s</p>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            How often your domains have been shown and clicked · {isLifetime ? "All-time totals" : `Last ${range} days`}.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => navigate({ search: (prev: { range: number }) => ({ ...prev, range: opt.value }) })}
                className={`rounded-md border px-3 py-1.5 text-xs uppercase tracking-widest transition ${
                  range === opt.value
                    ? "border-brass bg-brass/10 text-foreground"
                    : "border-hairline text-muted-foreground hover:bg-background"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className="rounded-md border border-hairline bg-background p-4">
              <p className="flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground"><Eye className="h-3.5 w-3.5 text-brass" /> Total views</p>
              <p className="mt-1 font-serif text-3xl tabular-nums">{totalImpressions.toLocaleString()}</p>
            </div>
            <div className="rounded-md border border-hairline bg-background p-4">
              <p className="flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground"><MousePointerClick className="h-3.5 w-3.5 text-brass" /> Total clicks</p>
              <p className="mt-1 font-serif text-3xl tabular-nums">{totalClicks.toLocaleString()}</p>
            </div>
            <div className="rounded-md border border-hairline bg-background p-4">
              <p className="text-xs uppercase tracking-widest text-muted-foreground">Click-through</p>
              <p className="mt-1 font-serif text-3xl tabular-nums">{ctr.toFixed(1)}%</p>
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="mt-6 text-sm text-muted-foreground">You haven't listed any domains yet.</p>
          ) : (
            <div className="mt-6 overflow-hidden rounded-md border border-hairline">
              <table className="w-full text-sm">
                <thead className="bg-background/60 text-xs uppercase tracking-widest text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-normal">Domain</th>
                    <th className="px-3 py-2 text-right font-normal">Views</th>
                    <th className="px-3 py-2 text-right font-normal">Clicks</th>
                    <th className="px-3 py-2 text-right font-normal">CTR</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const rowCtr = r.impressions > 0 ? (r.clicks / r.impressions) * 100 : 0;
                    return (
                      <tr key={r.id} className="border-t border-hairline">
                        <td className="px-3 py-2 font-mono">{r.domain}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.impressions.toLocaleString()}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.clicks.toLocaleString()}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{rowCtr.toFixed(1)}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="mt-6 rounded-lg border border-hairline bg-surface p-8">
          <StevieHeading as="h2" title="Change password" className="text-2xl" />
          <form
            onSubmit={(e) => { e.preventDefault(); changePassword.mutate(); }}
            className="mt-6 space-y-4"
          >
            <div>
              <Label>New password</Label>
              <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={8} className="mt-1.5" />
            </div>
            <Button type="submit" disabled={changePassword.isPending}>Update password</Button>
          </form>
        </section>

        <section className="mt-6 rounded-lg border border-hairline bg-surface p-8">
          <StevieHeading as="h2" title="Two-factor authentication" className="text-2xl" />
          <p className="mt-2 text-sm text-muted-foreground">
            TOTP-based 2FA (Google Authenticator, 1Password, Authy) is available. Enrollment lives in your account provider; enable it via Sign in → Manage 2FA. Email OTP is used as a fallback when signing in from a new device.
          </p>
        </section>
      </div>
      <SiteFooter />
    </div>
  );
}
