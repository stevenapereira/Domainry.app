import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2, Save, PlayCircle, Newspaper, Sparkles } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import {
  getBlogNewsSettings,
  updateBlogNewsSettings,
  runBlogNewsNow,
  runAutoRegenerateNow,
  getBlogNewsRuns,
} from "@/lib/blog-news.functions";
import { adminListPosts } from "@/lib/cms.functions";
import { JournalDraftsPanel } from "@/components/admin/JournalDraftsPanel";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ChevronDown } from "lucide-react";
import { PageHelp } from "@/components/admin/HelpTip";

const settingsQuery = queryOptions({
  queryKey: ["blog-news-settings"],
  queryFn: () => getBlogNewsSettings(),
});

const runsQuery = queryOptions({
  queryKey: ["blog-news-runs"],
  queryFn: () => getBlogNewsRuns(),
});

const draftsQuery = queryOptions({
  queryKey: ["admin", "blog", "list"],
  queryFn: () => adminListPosts(),
});


export const Route = createFileRoute("/_authenticated/admin/blog-news")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Blog news automation — Domainry" }] }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(settingsQuery),
      context.queryClient.ensureQueryData(runsQuery),
      context.queryClient.ensureQueryData(draftsQuery),
    ]),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: BlogNewsPage,
});

const PRESETS: Array<{ label: string; cron: string; help: string }> = [
  { label: "Hourly", cron: "0 * * * *", help: "Top of every hour" },
  { label: "Every 6 hours", cron: "0 */6 * * *", help: "4× per day" },
  { label: "Daily 09:00 UTC", cron: "0 9 * * *", help: "Once per day" },
  { label: "Weekdays 09:00 UTC", cron: "0 9 * * 1-5", help: "Mon–Fri" },
  { label: "Weekly (Mon 09:00 UTC)", cron: "0 9 * * 1", help: "Once per week" },
];

function BlogNewsPage() {
  const { data } = useSuspenseQuery(settingsQuery);
  const { data: runs } = useSuspenseQuery(runsQuery);
  const qc = useQueryClient();
  const save = useServerFn(updateBlogNewsSettings);
  const runNow = useServerFn(runBlogNewsNow);
  const runRegenAll = useServerFn(runAutoRegenerateNow);

  const [schedule, setSchedule] = useState(data.cron_schedule ?? data.schedule);
  const [queries, setQueries] = useState<string[]>(
    data.queries.length > 0 ? data.queries : [""],
  );
  const [autoPublish, setAutoPublish] = useState(data.auto_publish);
  const [autoRegenerate, setAutoRegenerate] = useState(data.auto_regenerate);
  const [regenPrompt, setRegenPrompt] = useState(data.regenerate_prompt);
  const [enabled, setEnabled] = useState(data.scheduled);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [regenAllRunning, setRegenAllRunning] = useState(false);

  const updateQuery = (i: number, v: string) =>
    setQueries((prev) => prev.map((q, idx) => (idx === i ? v : q)));
  const addQuery = () => setQueries((prev) => [...prev, ""]);
  const removeQuery = (i: number) =>
    setQueries((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== i)));

  const onSave = async () => {
    const cleaned = queries.map((q) => q.trim()).filter((q) => q.length >= 3);
    if (cleaned.length === 0) {
      toast.error("Add at least one search query (3+ chars).");
      return;
    }
    setSaving(true);
    try {
      await save({
        data: {
          schedule,
          queries: cleaned,
          auto_publish: autoPublish,
          auto_regenerate: autoRegenerate,
          regenerate_prompt: regenPrompt,
          enabled,
        },
      });
      await qc.invalidateQueries({ queryKey: ["blog-news-settings"] });
      toast.success(enabled ? "Schedule updated" : "Automation paused");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const onRunNow = async () => {
    setRunning(true);
    try {
      const res = await runNow();
      toast.success(`Generated ${res.inserted} post${res.inserted === 1 ? "" : "s"} from ${res.sourceCount} sources`);
      await qc.invalidateQueries({ queryKey: ["blog-news-settings"] });
      await qc.invalidateQueries({ queryKey: ["blog-news-runs"] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRunning(false);
    }
  };
  const onRegenAll = async () => {
    if (!confirm("Regenerate and auto-publish every non-paused draft now?")) return;
    setRegenAllRunning(true);
    try {
      const res = await runRegenAll();
      toast.success(
        `Regenerated ${res.regenerated}, published ${res.published}${res.failures.length ? `, ${res.failures.length} failed` : ""}`,
      );
      await qc.invalidateQueries({ queryKey: ["blog-news-runs"] });
      await qc.invalidateQueries({ queryKey: ["admin", "blog"] });
      await qc.invalidateQueries({ queryKey: ["blog"] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRegenAllRunning(false);
    }
  };


  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-3xl py-10">
        <div className="flex items-start gap-3 mb-2">
          <Newspaper className="h-7 w-7 mt-1 text-muted-foreground" />
          <div>
            <div className="flex items-center gap-1"><h1 className="text-3xl font-semibold tracking-tight">Domain news automation</h1><PageHelp>Automated domain-industry news ingestion — control sources, schedule, drafts queue, and failure alerts.</PageHelp></div>
            <p className="text-muted-foreground">
              Pulls recent industry headlines, TLD trends, and future-of-domains stories and drafts blog posts for the Journal.
            </p>
          </div>
        </div>

        <div className="mt-8 space-y-6 rounded-lg border p-6">
          <div className="flex items-center justify-between">
            <div>
              <Label className="text-base">Automation enabled</Label>
              <p className="text-xs text-muted-foreground">
                {data.scheduled
                  ? `Currently scheduled: ${data.cron_schedule}`
                  : "Currently not scheduled."}
              </p>
            </div>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>

          <div className="space-y-2">
            <Label>Presets</Label>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.cron}
                  type="button"
                  onClick={() => setSchedule(p.cron)}
                  className={`text-xs rounded-md border px-3 py-1.5 hover:bg-muted transition ${schedule === p.cron ? "bg-muted font-medium" : ""}`}
                  title={p.help}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="cron">Cron schedule (5-field, UTC)</Label>
            <Input
              id="cron"
              value={schedule}
              onChange={(e) => setSchedule(e.target.value)}
              placeholder="0 9 * * *"
              className="font-mono"
            />
            <p className="text-xs text-muted-foreground">
              Minute · Hour · Day-of-month · Month · Day-of-week. Example: <code>0 * * * *</code> = hourly.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Search queries</Label>
              <button
                type="button"
                onClick={addQuery}
                className="text-xs rounded-md border px-2 py-1 hover:bg-muted"
              >
                + Add query
              </button>
            </div>
            <div className="space-y-2">
              {queries.map((q, i) => (
                <div key={i} className="flex gap-2">
                  <Input
                    value={q}
                    onChange={(e) => updateQuery(i, e.target.value)}
                    placeholder={i === 0 ? "domain names news industry trends" : "e.g. .ai TLD trends 2026"}
                  />
                  <button
                    type="button"
                    onClick={() => removeQuery(i)}
                    disabled={queries.length <= 1}
                    className="text-xs rounded-md border px-2 hover:bg-muted disabled:opacity-40"
                    aria-label="Remove query"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Each query runs separately on the same cron schedule. Firecrawl fetches past-week results and the AI drafts posts per query.
            </p>
          </div>


          <div className="flex items-center justify-between">
            <div>
              <Label className="text-base">Auto-publish generated posts</Label>
              <p className="text-xs text-muted-foreground">
                Off = posts land as drafts in <Link to="/admin/blog" className="underline">Admin → Blog</Link> for review.
              </p>
            </div>
            <Switch checked={autoPublish} onCheckedChange={setAutoPublish} />
          </div>

          <div className="rounded-md border border-dashed p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label className="text-base flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-brass" /> Auto-regenerate & publish drafts
                </Label>
                <p className="text-xs text-muted-foreground mt-1">
                  On each scheduled run, rewrites every non-paused draft with the prompt below and publishes it. Pause individual drafts from the list below to skip them.
                </p>
              </div>
              <Switch checked={autoRegenerate} onCheckedChange={setAutoRegenerate} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs uppercase tracking-[0.15em] text-muted-foreground">Regenerate prompt</Label>
              <Textarea
                rows={3}
                value={regenPrompt}
                onChange={(e) => setRegenPrompt(e.target.value)}
                placeholder="Instructions for the AI rewrite…"
              />
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRegenAll}
                disabled={regenAllRunning}
              >
                {regenAllRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-2" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 mr-2" />
                )}
                Regenerate all now
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={onRunNow} disabled={running}>
              {running ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <PlayCircle className="h-4 w-4 mr-2" />}
              Run now
            </Button>
            <Button onClick={onSave} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
              Save schedule
            </Button>
          </div>
        </div>

        <div className="mt-6 rounded-lg border p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-medium">Run history</h2>
            <span className="text-xs text-muted-foreground">
              Last {runs.length} run{runs.length === 1 ? "" : "s"}
            </span>
          </div>
          {runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No runs yet. Try "Run now" to test.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead className="text-right">Posts</TableHead>
                  <TableHead className="text-right">Sources</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap text-xs">
                      {new Date(r.created_at).toLocaleString()}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={r.status === "success" ? "secondary" : "destructive"}
                      >
                        {r.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs capitalize">{r.triggered_by}</TableCell>
                    <TableCell className="text-right text-xs">
                      {r.inserted_count}
                      {r.skipped_count > 0 ? (
                        <span className="text-muted-foreground"> +{r.skipped_count} skipped</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right text-xs">{r.source_count}</TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">
                      {r.duration_ms != null ? `${(r.duration_ms / 1000).toFixed(1)}s` : "—"}
                    </TableCell>
                    <TableCell className="max-w-[280px]">
                      {r.error_message ? (
                        <span className="text-xs text-destructive break-words">
                          {r.error_message}
                        </span>
                      ) : r.details ? (
                        <Collapsible>
                          <CollapsibleTrigger className="text-xs text-muted-foreground inline-flex items-center gap-1 hover:text-foreground">
                            <ChevronDown className="h-3 w-3" /> view
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <pre className="mt-1 bg-muted/40 rounded p-2 text-[10px] overflow-auto max-h-40">
                              {(() => {
                                try {
                                  return JSON.stringify(JSON.parse(r.details), null, 2);
                                } catch {
                                  return r.details;
                                }
                              })()}
                            </pre>
                          </CollapsibleContent>
                        </Collapsible>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>

        <JournalDraftsPanel />
      </main>
      <SiteFooter />
    </div>
  );
}
