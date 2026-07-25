import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  Rocket,
  ExternalLink,
  RefreshCw,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { getPrepublishChecklist } from "@/lib/prepublish.functions";
import {
  listSmokeCheckHistory,
  runSmokeChecks,
} from "@/lib/smoke-checks.functions";
import {
  listReleases,
  recordRelease,
} from "@/lib/releases.functions";

export const Route = createFileRoute("/_authenticated/admin/publish-gate")({
  component: PublishGatePage,
});

const SMOKE_FRESH_MINUTES = 60;

function PublishGatePage() {
  const qc = useQueryClient();

  const checklistQ = useQuery({
    queryKey: ["prepublish-checklist"],
    queryFn: () => getPrepublishChecklist(),
  });
  const smokeQ = useQuery({
    queryKey: ["smoke-history", "gate"],
    queryFn: () => listSmokeCheckHistory({ data: { limit: 1, kind: "all" } }),
  });
  const releasesQ = useQuery({
    queryKey: ["admin-releases", "gate"],
    queryFn: () => listReleases(),
  });

  const runSmoke = useServerFn(runSmokeChecks);
  const runSmokeMut = useMutation({
    mutationFn: () => runSmoke(),
    onSuccess: () => {
      toast.success("Smoke checks complete");
      qc.invalidateQueries({ queryKey: ["smoke-history", "gate"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Smoke checks failed"),
  });

  const latestSmoke = smokeQ.data?.[0] ?? null;
  const smokeAgeMin = latestSmoke
    ? (Date.now() - new Date(latestSmoke.created_at).getTime()) / 60000
    : Infinity;
  const smokeFresh = smokeAgeMin <= SMOKE_FRESH_MINUTES;

  const critical = checklistQ.data?.counts.critical ?? 0;
  const warnings = checklistQ.data?.counts.warning ?? 0;

  const gate = useMemo(() => {
    const gates = [
      {
        id: "critical",
        label: "No critical checklist items",
        ok: critical === 0,
        detail:
          critical === 0
            ? "Pre-publish checklist has zero critical items."
            : `${critical} critical item(s) must be resolved.`,
      },
      {
        id: "smoke_ran",
        label: "Smoke checks have been run",
        ok: latestSmoke !== null,
        detail: latestSmoke
          ? `Last run ${new Date(latestSmoke.created_at).toLocaleString()}.`
          : "No smoke check runs found. Run them now.",
      },
      {
        id: "smoke_fresh",
        label: `Smoke checks are fresh (<${SMOKE_FRESH_MINUTES}m)`,
        ok: smokeFresh,
        detail: latestSmoke
          ? smokeFresh
            ? `Ran ${Math.round(smokeAgeMin)}m ago.`
            : `Stale — ran ${Math.round(smokeAgeMin)}m ago. Re-run before publishing.`
          : "No run yet.",
      },
      {
        id: "smoke_ok",
        label: "Smoke checks passed",
        ok: latestSmoke?.ok === true,
        detail: latestSmoke
          ? latestSmoke.ok
            ? `Passed ${latestSmoke.passed}/${latestSmoke.total}.`
            : `Failed: ${latestSmoke.critical_failed} critical, ${latestSmoke.failed} total.`
          : "—",
      },
    ];
    const allGreen = gates.every((g) => g.ok);
    return { gates, allGreen };
  }, [critical, latestSmoke, smokeFresh, smokeAgeMin]);

  const [tag, setTag] = useState(defaultTag());
  const [notes, setNotes] = useState("");
  const [override, setOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const record = useMutation({
    mutationFn: () =>
      recordRelease({
        data: {
          version_tag: tag,
          environment: "production",
          notes: notes.trim() || null,
          mark_known_good: true,
          override_gate: override,
          override_reason: override ? overrideReason.trim() : null,
        },
      }),
    onSuccess: () => {
      toast.success(
        override ? "Release recorded (gate overridden)" : "Release recorded and marked known-good",
      );
      setNotes("");
      setTag(defaultTag());
      setOverride(false);
      setOverrideReason("");
      qc.invalidateQueries({ queryKey: ["admin-releases", "gate"] });
      qc.invalidateQueries({ queryKey: ["admin-releases"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Record failed"),
  });

  const knownGood = releasesQ.data?.find((r) => r.marked_known_good) ?? null;
  const anyLoading = checklistQ.isLoading || smokeQ.isLoading;

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-4 md:p-8">
      <header>
        <h1 className="font-serif text-3xl">Publish rollout gate</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          A single dashboard that must go green before you hit Publish. Ties together the
          pre-publish checklist, smoke checks, and the release log.
        </p>
      </header>

      {/* GO / NO-GO banner */}
      <section
        className={`rounded-lg border p-5 ${
          anyLoading
            ? "border-hairline bg-surface/40"
            : gate.allGreen
            ? "border-emerald-500/40 bg-emerald-500/10"
            : "border-destructive/40 bg-destructive/10"
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {anyLoading ? (
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            ) : gate.allGreen ? (
              <CheckCircle2 className="h-7 w-7 text-emerald-500" />
            ) : (
              <XCircle className="h-7 w-7 text-destructive" />
            )}
            <div>
              <div className="text-lg font-semibold">
                {anyLoading
                  ? "Checking…"
                  : gate.allGreen
                  ? "GO — safe to publish"
                  : "HOLD — resolve items below before publishing"}
              </div>
              <div className="text-xs text-muted-foreground">
                Publish from the header button in the top-right of the editor.
              </div>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              checklistQ.refetch();
              smokeQ.refetch();
              releasesQ.refetch();
            }}
          >
            <RefreshCw className="mr-1 h-4 w-4" /> Refresh
          </Button>
        </div>
      </section>

      {/* Gate rows */}
      <section className="grid gap-2">
        {gate.gates.map((g) => (
          <div
            key={g.id}
            className="flex items-start gap-3 rounded border border-hairline bg-surface/40 p-3"
          >
            {g.ok ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
            ) : (
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
            )}
            <div className="flex-1">
              <div className="text-sm font-medium">{g.label}</div>
              <div className="text-xs text-muted-foreground">{g.detail}</div>
            </div>
          </div>
        ))}
      </section>

      {/* Actions row */}
      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-hairline bg-surface/40 p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold">Smoke checks</div>
              <div className="text-xs text-muted-foreground">
                Runs the pre-publish smoke suite.
              </div>
            </div>
            <Button
              size="sm"
              onClick={() => runSmokeMut.mutate()}
              disabled={runSmokeMut.isPending}
            >
              {runSmokeMut.isPending ? (
                <><Loader2 className="mr-1 h-4 w-4 animate-spin" /> Running…</>
              ) : (
                "Run now"
              )}
            </Button>
          </div>
          <div className="mt-3 text-xs">
            <a href="/admin/smoke-checks" className="underline">
              Open full smoke checks
            </a>
          </div>
        </div>

        <div className="rounded-lg border border-hairline bg-surface/40 p-4">
          <div className="text-sm font-semibold">Checklist summary</div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={critical ? "destructive" : "secondary"}>
              {critical} critical
            </Badge>
            <Badge variant="secondary">{warnings} warning</Badge>
            <span className="text-muted-foreground">
              {checklistQ.data
                ? `Generated ${new Date(checklistQ.data.generated_at).toLocaleTimeString()}`
                : ""}
            </span>
          </div>
          <div className="mt-3 text-xs">
            <a href="/admin/prepublish" className="underline">
              Open full checklist
            </a>
          </div>
        </div>
      </section>

      {/* Post-publish record */}
      <section className="space-y-3 rounded-lg border border-brass/40 bg-brass/5 p-4">
        <div className="flex items-center gap-2">
          <Rocket className="h-4 w-4 text-brass" />
          <h2 className="font-semibold">After you publish</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Once the published site loads and you've spot-checked it, log the release here
          and mark it as the new known-good — that's the version rollback restores to.
        </p>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <Label>Version tag</Label>
            <Input
              className="mt-1 font-mono"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              maxLength={120}
            />
          </div>
          <div className="flex items-end">
            <Button
              onClick={() => record.mutate()}
              disabled={
                record.isPending ||
                !tag.trim() ||
                (!gate.allGreen && !override) ||
                (override && overrideReason.trim().length < 3)
              }
              title={
                !gate.allGreen && !override
                  ? "Gate must be GREEN, or enable Override with a reason"
                  : ""
              }
            >
              <ShieldCheck className="mr-1 h-4 w-4" />
              {record.isPending
                ? "Recording…"
                : override
                ? "Record (override gate)"
                : "Record & mark known-good"}
            </Button>
          </div>
        </div>
        <div>
          <Label>Release notes (optional)</Label>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={2000}
            className="mt-1 min-h-[70px]"
            placeholder="What changed in this release"
          />
        </div>
        {/* Emergency override — server also enforces gate + reason */}
        <div className="rounded border border-destructive/30 bg-destructive/5 p-3">
          <label className="flex cursor-pointer items-start gap-2 text-xs">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={override}
              onChange={(e) => setOverride(e.target.checked)}
            />
            <span>
              <span className="font-semibold text-destructive">Override the gate</span>
              <span className="ml-1 text-muted-foreground">
                — only for emergencies. The reason is stamped into the release notes.
              </span>
            </span>
          </label>
          {override && (
            <Input
              className="mt-2"
              placeholder="Why is the gate being bypassed? (required, min 3 chars)"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              maxLength={500}
            />
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <a href="/admin/releases" className="inline-flex items-center gap-1 underline">
            View release log <ExternalLink className="h-3 w-3" />
          </a>
          {knownGood && (
            <span>
              · Current known-good:{" "}
              <span className="font-mono">{knownGood.version_tag}</span>
            </span>
          )}
        </div>
      </section>

      {/* Rollback nudge */}
      {!gate.allGreen && (
        <section className="flex items-start gap-3 rounded-lg border border-hairline bg-surface/40 p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 text-brass" />
          <div>
            If something broke on the last publish, follow the{" "}
            <a href="/admin/releases" className="underline">rollback playbook</a>{" "}
            instead of pushing forward.
          </div>
        </section>
      )}
    </div>
  );
}

function defaultTag(): string {
  const d = new Date();
  const p = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
