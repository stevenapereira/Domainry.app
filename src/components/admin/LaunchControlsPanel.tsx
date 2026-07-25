import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Power } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import {
  adminListFeatureFlags,
  adminSetAllFeatureFlags,
  adminSetFeatureFlag,
  type FeatureFlag,
} from "@/lib/feature-flags.functions";

export function LaunchControlsPanel() {
  const qc = useQueryClient();
  const { data: flags, isLoading } = useQuery({
    queryKey: ["admin", "feature-flags"],
    queryFn: () => adminListFeatureFlags(),
  });
  const setFlag = useMutation({
    mutationFn: (vars: { key: string; enabled: boolean }) =>
      adminSetFeatureFlag({ data: vars }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ["admin", "feature-flags"] });
      const prev = qc.getQueryData<FeatureFlag[]>(["admin", "feature-flags"]);
      qc.setQueryData<FeatureFlag[]>(["admin", "feature-flags"], (rows) =>
        (rows ?? []).map((r) => (r.key === vars.key ? { ...r, enabled: vars.enabled } : r)),
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["admin", "feature-flags"], ctx.prev);
      toast.error("Could not update — please retry.");
    },
    onSuccess: (_r, v) => {
      toast.success(`${v.enabled ? "Enabled" : "Disabled"} ${v.key.replace(/_/g, " ")}`);
      qc.invalidateQueries({ queryKey: ["feature-flags"] });
    },
  });

  const setAll = useMutation({
    mutationFn: (enabled: boolean) => adminSetAllFeatureFlags({ data: { enabled } }),
    onMutate: async (enabled) => {
      await qc.cancelQueries({ queryKey: ["admin", "feature-flags"] });
      const prev = qc.getQueryData<FeatureFlag[]>(["admin", "feature-flags"]);
      qc.setQueryData<FeatureFlag[]>(["admin", "feature-flags"], (rows) =>
        (rows ?? []).map((r) => ({ ...r, enabled })),
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["admin", "feature-flags"], ctx.prev);
      toast.error("Could not update — please retry.");
    },
    onSuccess: (r, enabled) => {
      toast.success(
        `${enabled ? "Enabled" : "Disabled"} all features (${r?.updated ?? 0}).`,
      );
      qc.invalidateQueries({ queryKey: ["feature-flags"] });
    },
  });

  const busy = setFlag.isPending || setAll.isPending;

  return (
    <section className="mb-8 rounded-lg border bg-card p-4 sm:p-5">
      <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 sm:flex sm:flex-wrap sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="shrink-0 rounded-md border bg-background p-2 text-brass">
            <Power className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-serif text-lg sm:text-xl">Launch controls</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Kill-switches for public features. Turn everything off except Drops to launch in staged mode.
              Disabled features are blocked server-side and their entry points are hidden.
            </p>
          </div>
        </div>
        <div className="col-span-2 flex flex-wrap gap-2 sm:col-auto sm:shrink-0">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => setAll.mutate(true)}
          >
            Turn all on
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  "Disable every public feature? Only admins will retain access until you turn them back on.",
                )
              ) {
                setAll.mutate(false);
              }
            }}
          >
            Turn all off
          </Button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {(flags ?? []).map((f) => (
            <li
              key={f.key}
              className="flex items-start justify-between gap-3 rounded-md border bg-background/60 p-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">{f.label}</p>
                {f.description && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{f.description}</p>
                )}
                <p className="mt-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/70">
                  {f.key}
                </p>
              </div>
              <Switch
                checked={f.enabled}
                disabled={busy}
                onCheckedChange={(v) => setFlag.mutate({ key: f.key, enabled: v })}
                aria-label={`Toggle ${f.label}`}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
