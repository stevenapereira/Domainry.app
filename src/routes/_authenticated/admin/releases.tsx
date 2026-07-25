import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, ShieldCheck, Trash2, History, Rocket, AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  listReleases,
  recordRelease,
  markKnownGood,
  clearKnownGood,
  deleteRelease,
  type ReleaseEntry,
} from "@/lib/releases.functions";

export const Route = createFileRoute("/_authenticated/admin/releases")({
  component: ReleasesPage,
});

function ReleasesPage() {
  const qc = useQueryClient();
  const { data: releases = [], isLoading } = useQuery({
    queryKey: ["admin-releases"],
    queryFn: () => listReleases(),
  });

  const knownGood = releases.find((r) => r.marked_known_good) ?? null;
  const latest = releases[0] ?? null;

  const [tag, setTag] = useState(defaultTag());
  const [env, setEnv] = useState<"production" | "preview">("production");
  const [notes, setNotes] = useState("");
  const [markGood, setMarkGood] = useState(false);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["admin-releases"] });

  const record = useMutation({
    mutationFn: () =>
      recordRelease({
        data: {
          version_tag: tag,
          environment: env,
          notes: notes.trim() || null,
          mark_known_good: markGood,
        },
      }),
    onSuccess: () => {
      toast.success("Release recorded");
      setNotes("");
      setMarkGood(false);
      setTag(defaultTag());
      invalidate();
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Failed to record"),
  });

  const mark = useMutation({
    mutationFn: (id: string) => markKnownGood({ data: { id } }),
    onSuccess: () => {
      toast.success("Marked as last known good");
      invalidate();
    },
  });

  const clear = useMutation({
    mutationFn: () => clearKnownGood({}),
    onSuccess: () => {
      toast.success("Cleared known-good marker");
      invalidate();
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteRelease({ data: { id } }),
    onSuccess: () => {
      toast.success("Release entry deleted");
      invalidate();
    },
  });

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-4 md:p-8">
      <header>
        <h1 className="font-serif text-3xl">Releases &amp; rollback</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Log every publish, mark the last known-good version, and follow the rollback
          playbook if a release causes issues.
        </p>
      </header>

      {/* Status */}
      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-hairline bg-surface/40 p-4">
          <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground">
            <Rocket className="h-3.5 w-3.5" /> Latest release
          </div>
          {latest ? (
            <>
              <div className="mt-2 font-mono text-lg">{latest.version_tag}</div>
              <div className="text-xs text-muted-foreground">
                {new Date(latest.created_at).toLocaleString()} · {latest.environment}
                {latest.recorded_by_email ? ` · ${latest.recorded_by_email}` : ""}
              </div>
            </>
          ) : (
            <div className="mt-2 text-sm text-muted-foreground">
              No releases recorded yet.
            </div>
          )}
        </div>
        <div className="rounded-lg border border-hairline bg-surface/40 p-4">
          <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5" /> Last known good
          </div>
          {knownGood ? (
            <>
              <div className="mt-2 flex items-center gap-2 font-mono text-lg">
                {knownGood.version_tag}
                <Badge variant="secondary" className="text-[10px]">SAFE</Badge>
              </div>
              <div className="text-xs text-muted-foreground">
                {new Date(knownGood.created_at).toLocaleString()} · {knownGood.environment}
              </div>
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => clear.mutate()}
                disabled={clear.isPending}
              >
                Clear marker
              </Button>
            </>
          ) : (
            <div className="mt-2 text-sm text-muted-foreground">
              Nothing marked. Set a marker after you verify a release works.
            </div>
          )}
        </div>
      </section>

      {/* Record form */}
      <section className="space-y-4 rounded-lg border border-hairline bg-surface/40 p-4">
        <h2 className="font-semibold">Record a release</h2>
        <p className="text-xs text-muted-foreground">
          Do this immediately after clicking Publish so the log matches what's live.
        </p>
        <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
          <div>
            <Label>Version tag</Label>
            <Input
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="e.g. 2026-07-20-01"
              maxLength={120}
              className="mt-1 font-mono"
            />
          </div>
          <div>
            <Label>Environment</Label>
            <Select value={env} onValueChange={(v) => setEnv(v as typeof env)}>
              <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="production">Production</SelectItem>
                <SelectItem value="preview">Preview</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div>
          <Label>Notes</Label>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="What changed, any migrations, feature flags flipped, anything to watch"
            maxLength={2000}
            className="mt-1 min-h-[80px]"
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={markGood}
            onChange={(e) => setMarkGood(e.target.checked)}
            className="h-4 w-4 accent-primary"
          />
          Mark as last known good (only after smoke checks pass)
        </label>
        <div className="flex justify-end">
          <Button onClick={() => record.mutate()} disabled={record.isPending || !tag.trim()}>
            {record.isPending ? "Recording…" : "Record release"}
          </Button>
        </div>
      </section>

      {/* Rollback playbook */}
      <section className="space-y-3 rounded-lg border border-brass/40 bg-brass/5 p-4">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-brass" />
          <h2 className="font-semibold">Rollback playbook</h2>
        </div>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            <strong>Turn off risky surfaces first.</strong> Open{" "}
            <a href="/admin" className="underline">Control room</a> and disable the failing
            feature/page (launch controls or visibility). This buys you time without a full
            rollback.
          </li>
          <li>
            <strong>Revert the app code</strong> from the Lovable chat History tab or by
            clicking Revert on the last-known-good message in chat. This restores the exact
            code state that was working.
          </li>
          <li>
            <strong>Re-publish</strong> once the preview looks correct. Record the rollback
            here with a note like <code>rollback → &lt;good tag&gt;</code>.
          </li>
          <li>
            <strong>Restore data if needed.</strong> If a bad migration or write corrupted
            data, use{" "}
            <a href="/admin/backup" className="underline">Backup &amp; restore</a>{" "}
            to roll the database back to the last snapshot.
          </li>
          <li>
            <strong>Verify.</strong> Run{" "}
            <a href="/admin/smoke-checks" className="underline">Smoke checks</a> and the{" "}
            <a href="/admin/prepublish" className="underline">Pre-publish checklist</a>{" "}
            before marking a new known-good.
          </li>
        </ol>
      </section>

      {/* History */}
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-muted-foreground" />
          <h2 className="font-semibold">Release history</h2>
        </div>
        {isLoading ? (
          <div className="text-sm text-muted-foreground">Loading…</div>
        ) : releases.length === 0 ? (
          <div className="rounded border border-dashed border-hairline p-6 text-center text-sm text-muted-foreground">
            No releases logged yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded border border-hairline">
            <table className="w-full text-sm">
              <thead className="bg-surface/60 text-left text-xs uppercase tracking-widest text-muted-foreground">
                <tr>
                  <th className="p-2">When</th>
                  <th className="p-2">Tag</th>
                  <th className="p-2">Env</th>
                  <th className="p-2">Notes</th>
                  <th className="p-2">By</th>
                  <th className="p-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {releases.map((r) => (
                  <ReleaseRow
                    key={r.id}
                    r={r}
                    onMark={() => mark.mutate(r.id)}
                    onDelete={() => remove.mutate(r.id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function ReleaseRow({
  r,
  onMark,
  onDelete,
}: {
  r: ReleaseEntry;
  onMark: () => void;
  onDelete: () => void;
}) {
  return (
    <tr className="border-t border-hairline">
      <td className="p-2 whitespace-nowrap text-muted-foreground">
        {new Date(r.created_at).toLocaleString()}
      </td>
      <td className="p-2 font-mono">
        <div className="flex items-center gap-2">
          {r.version_tag}
          {r.marked_known_good && (
            <Badge variant="secondary" className="text-[10px]">
              <CheckCircle2 className="mr-1 h-3 w-3" /> KNOWN GOOD
            </Badge>
          )}
        </div>
      </td>
      <td className="p-2 text-xs uppercase">{r.environment}</td>
      <td className="p-2 max-w-md truncate" title={r.notes ?? ""}>{r.notes ?? "—"}</td>
      <td className="p-2 text-xs text-muted-foreground">{r.recorded_by_email ?? "—"}</td>
      <td className="p-2 text-right">
        <div className="flex justify-end gap-1">
          {!r.marked_known_good && (
            <Button size="sm" variant="outline" onClick={onMark}>
              Mark good
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={onDelete}
            aria-label="Delete entry"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </td>
    </tr>
  );
}

function defaultTag(): string {
  const d = new Date();
  const p = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
