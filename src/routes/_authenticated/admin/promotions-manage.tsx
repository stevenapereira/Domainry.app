import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Pause, Play, Plus, Save, Trash2, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StevieHeading } from "@/components/site/StevieHeading";
import {
  adminListPromotions,
  adminUpsertPromotion,
  adminDeletePromotion,
  adminPausePromotion,
  adminResumePromotion,
  adminListPromotionLogs,
  type AdminPromotionRow,
  type PromotionLogEntry,
} from "@/lib/promotions.functions";
import { PageHelp } from "@/components/admin/HelpTip";

export const Route = createFileRoute("/_authenticated/admin/promotions-manage")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({
    meta: [
      { title: "Active promotions — Domainry admin" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PromotionsManageAdmin,
});

type StatusFilter = "all" | "active" | "scheduled" | "paused" | "ended";

const statusBadge: Record<AdminPromotionRow["status"], { label: string; className: string }> = {
  active: { label: "Active", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  scheduled: { label: "Scheduled", className: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  paused: { label: "Paused", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  ended: { label: "Ended", className: "bg-muted text-muted-foreground" },
};

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v: string): string {
  return new Date(v).toISOString();
}

type Draft = {
  id?: string;
  listing_id: string;
  addon_slug: string;
  starts_at: string; // local input
  ends_at: string; // local input
  environment: "sandbox" | "live";
};

function PromotionsManageAdmin() {
  const qc = useQueryClient();
  const list = useServerFn(adminListPromotions);
  const upsert = useServerFn(adminUpsertPromotion);
  const del = useServerFn(adminDeletePromotion);
  const pause = useServerFn(adminPausePromotion);
  const resume = useServerFn(adminResumePromotion);
  const listLogs = useServerFn(adminListPromotionLogs);

  const [status, setStatus] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");

  const { data: rows = [], isLoading, refetch } = useQuery({
    queryKey: ["admin", "promotions", "list", status, q],
    queryFn: () => list({ data: { status, q: q || undefined, limit: 300 } }),
  });

  const [editing, setEditing] = useState<Draft | null>(null);
  const [logsFor, setLogsFor] = useState<AdminPromotionRow | null>(null);

  const { data: logs = [], isLoading: logsLoading } = useQuery<PromotionLogEntry[]>({
    queryKey: ["admin", "promotions", "logs", logsFor?.id ?? "global"],
    queryFn: () => listLogs({ data: { target_id: logsFor?.id, limit: 100 } }),
    enabled: !!logsFor,
  });

  const upsertMut = useMutation({
    mutationFn: async (d: Draft) =>
      upsert({
        data: {
          id: d.id,
          listing_id: d.listing_id,
          addon_slug: d.addon_slug,
          starts_at: fromLocalInput(d.starts_at),
          ends_at: fromLocalInput(d.ends_at),
          environment: d.environment,
        },
      }),
    onSuccess: async () => {
      toast.success("Promotion saved");
      setEditing(null);
      await qc.invalidateQueries({ queryKey: ["admin", "promotions"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Save failed"),
  });

  const pauseMut = useMutation({
    mutationFn: (id: string) => pause({ data: { id } }),
    onSuccess: async () => {
      toast.success("Paused");
      await qc.invalidateQueries({ queryKey: ["admin", "promotions"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Failed"),
  });
  const resumeMut = useMutation({
    mutationFn: (id: string) => resume({ data: { id } }),
    onSuccess: async () => {
      toast.success("Resumed");
      await qc.invalidateQueries({ queryKey: ["admin", "promotions"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Failed"),
  });
  const delMut = useMutation({
    mutationFn: (id: string) => del({ data: { id } }),
    onSuccess: async () => {
      toast.success("Deleted");
      await qc.invalidateQueries({ queryKey: ["admin", "promotions"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const counts = useMemo(() => {
    const c = { all: rows.length, active: 0, scheduled: 0, paused: 0, ended: 0 };
    for (const r of rows) c[r.status] += 1;
    return c;
  }, [rows]);

  return (
    <div className="container max-w-6xl py-10">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Admin</p>
          <div className="flex items-center gap-1"><StevieHeading as="h1" title="Active promotions" className="mt-2 text-3xl" /><PageHelp>Currently active paid promotions — extend, end early, or refund a boost that a member has purchased.</PageHelp></div>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage active and scheduled listing boosts — create, edit, pause, resume, or view usage logs.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setLogsFor({ id: "", listing_domain: null } as unknown as AdminPromotionRow)}>
            <ScrollText className="mr-2 h-4 w-4" /> All logs
          </Button>
          <Button
            onClick={() => {
              const now = new Date();
              const inWeek = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
              setEditing({
                listing_id: "",
                addon_slug: "",
                starts_at: toLocalInput(now.toISOString()),
                ends_at: toLocalInput(inWeek.toISOString()),
                environment: "sandbox",
              });
            }}
          >
            <Plus className="mr-2 h-4 w-4" /> New promotion
          </Button>
        </div>
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All ({counts.all})</SelectItem>
            <SelectItem value="active">Active ({counts.active})</SelectItem>
            <SelectItem value="scheduled">Scheduled ({counts.scheduled})</SelectItem>
            <SelectItem value="paused">Paused ({counts.paused})</SelectItem>
            <SelectItem value="ended">Ended ({counts.ended})</SelectItem>
          </SelectContent>
        </Select>
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search domain, email, add-on…"
          className="w-72"
        />
        <Button variant="outline" onClick={() => refetch()} disabled={isLoading}>
          {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Refresh"}
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="p-3">Status</th>
              <th className="p-3">Domain</th>
              <th className="p-3">Owner</th>
              <th className="p-3">Add-on</th>
              <th className="p-3">Starts</th>
              <th className="p-3">Ends</th>
              <th className="p-3">Env</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-muted-foreground">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-muted-foreground">
                  No promotions match this filter.
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const s = statusBadge[r.status];
                return (
                  <tr key={r.id} className="border-t">
                    <td className="p-3">
                      <Badge variant="secondary" className={s.className}>{s.label}</Badge>
                    </td>
                    <td className="p-3 font-medium">
                      {r.listing_domain ?? <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">{r.user_email ?? r.user_id.slice(0, 8)}</td>
                    <td className="p-3">
                      <div>{r.addon_name ?? r.addon_slug}</div>
                      <div className="text-xs text-muted-foreground">{r.addon_slug}</div>
                    </td>
                    <td className="p-3 text-xs">{new Date(r.starts_at).toLocaleString()}</td>
                    <td className="p-3 text-xs">{new Date(r.ends_at).toLocaleString()}</td>
                    <td className="p-3 text-xs">{r.environment}</td>
                    <td className="p-3 text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          title="View logs"
                          onClick={() => setLogsFor(r)}
                        >
                          <ScrollText className="h-4 w-4" />
                        </Button>
                        {r.status === "paused" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            title="Resume"
                            onClick={() => resumeMut.mutate(r.id)}
                            disabled={resumeMut.isPending}
                          >
                            <Play className="h-4 w-4" />
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            title="Pause"
                            onClick={() => pauseMut.mutate(r.id)}
                            disabled={pauseMut.isPending || r.status === "ended"}
                          >
                            <Pause className="h-4 w-4" />
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Edit"
                          onClick={() =>
                            setEditing({
                              id: r.id,
                              listing_id: r.listing_id,
                              addon_slug: r.addon_slug,
                              starts_at: toLocalInput(r.starts_at),
                              ends_at: toLocalInput(r.ends_at),
                              environment: (r.environment === "live" ? "live" : "sandbox"),
                            })
                          }
                        >
                          <Save className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Delete"
                          onClick={() => {
                            if (confirm(`Delete promotion on ${r.listing_domain ?? r.listing_id}?`))
                              delMut.mutate(r.id);
                          }}
                          disabled={delMut.isPending}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Editor dialog */}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing?.id ? "Edit promotion" : "Create promotion"}</DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="grid gap-4">
              <div>
                <Label>Listing ID</Label>
                <Input
                  value={editing.listing_id}
                  onChange={(e) => setEditing({ ...editing, listing_id: e.target.value })}
                  placeholder="uuid of the listing"
                />
              </div>
              <div>
                <Label>Add-on slug</Label>
                <Input
                  value={editing.addon_slug}
                  onChange={(e) => setEditing({ ...editing, addon_slug: e.target.value })}
                  placeholder="e.g. browse-bump-7d"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Starts</Label>
                  <Input
                    type="datetime-local"
                    value={editing.starts_at}
                    onChange={(e) => setEditing({ ...editing, starts_at: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Ends</Label>
                  <Input
                    type="datetime-local"
                    value={editing.ends_at}
                    onChange={(e) => setEditing({ ...editing, ends_at: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <Label>Environment</Label>
                <Select
                  value={editing.environment}
                  onValueChange={(v) => setEditing({ ...editing, environment: v as "sandbox" | "live" })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sandbox">Sandbox</SelectItem>
                    <SelectItem value="live">Live</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button
              onClick={() => editing && upsertMut.mutate(editing)}
              disabled={upsertMut.isPending || !editing?.listing_id || !editing?.addon_slug}
            >
              {upsertMut.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Logs dialog */}
      <Dialog open={!!logsFor} onOpenChange={(o) => !o && setLogsFor(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Usage logs {logsFor?.listing_domain ? `— ${logsFor.listing_domain}` : "(all promotions)"}
            </DialogTitle>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto">
            {logsLoading ? (
              <div className="flex justify-center p-6">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : logs.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">No log entries yet.</p>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-muted/40 text-left uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="p-2">When</th>
                    <th className="p-2">Action</th>
                    <th className="p-2">Actor</th>
                    <th className="p-2">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} className="border-t align-top">
                      <td className="p-2 whitespace-nowrap">{new Date(l.created_at).toLocaleString()}</td>
                      <td className="p-2 font-mono">{l.action}</td>
                      <td className="p-2">{l.actor_email ?? l.actor_id?.slice(0, 8) ?? "system"}</td>
                      <td className="p-2 font-mono text-[10px] break-all">{l.details ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLogsFor(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
