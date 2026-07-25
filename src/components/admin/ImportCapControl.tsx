import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Gauge, Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  getDropsSchedule,
  updateDropsSchedule,
} from "@/lib/dropped-domains.functions";

const MIN_CAP = 1;
const MAX_CAP = 500;
const DEFAULT_CAP = 500;

/**
 * Inline admin control for `drops_import_cap`. Reuses the existing
 * schedule server fn so the cap is written to the same settings row
 * that `runDropSourceScan` (Dynadot, GoDaddy, Sav, CZDS) reads fresh
 * on every run — the next scan picks up the new value immediately.
 */
export function ImportCapControl() {
  const qc = useQueryClient();
  const load = useServerFn(getDropsSchedule);
  const save = useServerFn(updateDropsSchedule);

  const q = useQuery({
    queryKey: ["drops-schedule"],
    queryFn: () => load({}),
  });

  const current = (q.data?.import_cap as number | undefined) ?? DEFAULT_CAP;
  const schedule = (q.data?.schedule as string | undefined) ?? "0 6 * * *";
  const [cap, setCap] = useState<number>(current);

  useEffect(() => {
    setCap(current);
  }, [current]);

  const mutation = useMutation({
    mutationFn: (nextCap: number) =>
      save({ data: { schedule, import_cap: nextCap } }),
    onSuccess: (res) => {
      const applied = (res as { import_cap?: number }).import_cap ?? cap;
      toast.success(
        `Import cap set to ${applied}. Effective on the next source run.`,
      );
      void qc.invalidateQueries({ queryKey: ["drops-schedule"] });
    },
    onError: (err) => toast.error((err as Error).message || "Could not save cap"),
  });

  const clamped = Math.min(Math.max(cap, MIN_CAP), MAX_CAP);
  const dirty = clamped !== current;
  const risky = clamped >= 400;
  const tiny = clamped <= 25;

  return (
    <div className="rounded-xl border border-white/10 bg-black/40 p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Gauge className="w-4 h-4 text-sky-400" />
        <h3 className="text-sm font-semibold text-neutral-100">Per-run import cap</h3>
        <span className="ml-auto text-xs text-neutral-500">
          current: <span className="text-neutral-200 font-mono">{current}</span>
        </span>
      </div>

      <p className="text-xs text-neutral-400">
        Maximum number of <em>new</em> domains any single source scan (Dynadot,
        GoDaddy, Sav, CZDS, or the scheduled scraper) may insert. Duplicates and
        rejected candidates don&rsquo;t count. Applies to the very next run —
        no restart or redeploy required.
      </p>

      <div className="flex items-end gap-3 flex-wrap">
        <div className="flex-1 min-w-[220px] space-y-1">
          <Label className="text-xs text-neutral-400">Cap ({MIN_CAP}–{MAX_CAP})</Label>
          <Slider
            value={[clamped]}
            min={MIN_CAP}
            max={MAX_CAP}
            step={1}
            onValueChange={(v) => setCap(v[0] ?? MIN_CAP)}
            aria-label="Import cap slider"
          />
        </div>
        <div className="w-24 space-y-1">
          <Label className="text-xs text-neutral-400">Exact</Label>
          <Input
            type="number"
            min={MIN_CAP}
            max={MAX_CAP}
            value={cap}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) setCap(Math.round(n));
            }}
            className="h-9"
          />
        </div>
        <Button
          size="sm"
          disabled={!dirty || mutation.isPending || q.isLoading}
          onClick={() => mutation.mutate(clamped)}
        >
          {mutation.isPending ? (
            <Loader2 className="w-4 h-4 animate-spin mr-1" />
          ) : (
            <Save className="w-4 h-4 mr-1" />
          )}
          Save cap
        </Button>
      </div>

      {risky && (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            High cap: a single run may insert up to <b>{clamped}</b> domains.
            Expect longer scrape/RDAP fan-out, more valuation credit usage, and
            a large moderation queue if auto-approve is off.
          </span>
        </div>
      )}

      {tiny && (
        <div className="flex items-start gap-2 rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            Low cap: only <b>{clamped}</b> new domains per run — useful for a
            dry test, but the feed will lag reality within a few runs.
          </span>
        </div>
      )}

      {dirty && (
        <p className="text-[11px] text-neutral-500">
          Pending change: <span className="text-neutral-300 font-mono">{current}</span>{" "}
          → <span className="text-emerald-400 font-mono">{clamped}</span>. Click
          Save to apply.
        </p>
      )}
    </div>
  );
}
