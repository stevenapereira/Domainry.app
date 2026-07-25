import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { RefreshCw, PlayCircle, Download, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  listAffiliateValidationRuns,
  runAffiliateValidation,
  ISSUE_TYPES,
  type AffiliateIssueType,
  type AffiliateValidationRow,
} from "@/lib/affiliate-audit.functions";
import { REGISTRARS, type Registrar } from "@/lib/dropped-domains.functions";
import { PageHelp } from "@/components/admin/HelpTip";

type FilterState = { registrar: Registrar | "all"; issueType: AffiliateIssueType | "all" };

const auditQuery = queryOptions({
  queryKey: ["affiliate-audit"],
  queryFn: () => listAffiliateValidationRuns({ data: { limit: 300 } }),
});

export const Route = createFileRoute("/_authenticated/admin/affiliate-audit")({
  head: () => ({ meta: [{ title: "Affiliate audit history — Domainry" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(auditQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: AffiliateAuditPage,
});

const ISSUE_LABEL: Record<AffiliateIssueType, string> = {
  ok: "OK",
  missing_id: "Missing ID",
  marker_missing: "Marker missing",
  error: "Error",
};

function issueVariant(t: AffiliateIssueType): "default" | "secondary" | "destructive" | "outline" {
  if (t === "ok") return "secondary";
  if (t === "missing_id") return "outline";
  return "destructive";
}

function AffiliateAuditPage() {
  const { data } = useSuspenseQuery(auditQuery);
  const qc = useQueryClient();
  const runFn = useServerFn(runAffiliateValidation);
  const [filter, setFilter] = useState<FilterState>({ registrar: "all", issueType: "all" });
  const [domain, setDomain] = useState("example.com");
  const [running, setRunning] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const rows: AffiliateValidationRow[] = data.rows.filter((r) => {
    if (filter.registrar !== "all" && r.registrar !== filter.registrar) return false;
    if (filter.issueType !== "all" && r.issue_type !== filter.issueType) return false;
    return true;
  });

  const totals = rows.reduce<Record<AffiliateIssueType, number>>(
    (acc, r) => {
      acc[r.issue_type] += 1;
      return acc;
    },
    { ok: 0, missing_id: 0, marker_missing: 0, error: 0 },
  );

  const invalidate = () => qc.invalidateQueries({ queryKey: ["affiliate-audit"] });

  const onRun = async () => {
    setRunning(true);
    try {
      const res = await runFn({ data: { domain } });
      await invalidate();
      toast.success(
        `Validation recorded — ${res.summary.ok} ok, ${res.summary.missing_id} missing, ${res.summary.marker_missing} marker missing, ${res.summary.error} errored`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Validation failed");
    } finally {
      setRunning(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await invalidate();
    } finally {
      setRefreshing(false);
    }
  };

  const download = (filename: string, mime: string, content: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => {
    const cols: (keyof AffiliateValidationRow)[] = [
      "created_at",
      "run_id",
      "registrar",
      "issue_type",
      "effective_source",
      "effective_id_masked",
      "detected",
      "marker",
      "sample_domain",
      "sample_url",
      "message",
      "actor_id",
    ];
    const escape = (v: unknown) => {
      if (v == null) return "";
      const s = typeof v === "string" ? v : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    download(
      `affiliate-audit-${stamp}.csv`,
      "text/csv;charset=utf-8",
      [cols.join(","), ...rows.map((r) => cols.map((c) => escape(r[c])).join(","))].join("\n"),
    );
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-6xl py-10">
        <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
          <div>
            <div className="flex items-center gap-1"><h1 className="text-3xl font-semibold tracking-tight">Affiliate audit history</h1><PageHelp>Historical audit trail of every registrar affiliate ID change — who edited what, when, and the before/after value.</PageHelp></div>
            <p className="text-muted-foreground text-sm mt-1">
              Every affiliate ID validation run, recorded per registrar with issue type.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="example.com"
              className="w-44 h-9"
            />
            <Button size="sm" onClick={onRun} disabled={running}>
              <PlayCircle className={`h-4 w-4 mr-2 ${running ? "animate-pulse" : ""}`} />
              {running ? "Running…" : "Run validation"}
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={rows.length === 0}>
              <Download className="h-4 w-4 mr-2" />
              CSV
            </Button>
            <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 mb-4">
          <div className="flex items-center gap-2">
            <span className="text-xs uppercase tracking-wide text-muted-foreground">Registrar</span>
            <Select
              value={filter.registrar}
              onValueChange={(v) => setFilter((f) => ({ ...f, registrar: v as FilterState["registrar"] }))}
            >
              <SelectTrigger className="w-40 h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All registrars</SelectItem>
                {REGISTRARS.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs uppercase tracking-wide text-muted-foreground">Issue</span>
            <Select
              value={filter.issueType}
              onValueChange={(v) => setFilter((f) => ({ ...f, issueType: v as FilterState["issueType"] }))}
            >
              <SelectTrigger className="w-44 h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All issue types</SelectItem>
                {ISSUE_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {ISSUE_LABEL[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="ml-auto flex flex-wrap gap-2 text-xs">
            {ISSUE_TYPES.map((t) => (
              <Badge key={t} variant={issueVariant(t)}>
                {ISSUE_LABEL[t]}: {totals[t]}
              </Badge>
            ))}
          </div>
        </div>

        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No matching validation entries. Click <strong>Run validation</strong> to record one now.
          </p>
        ) : (
          <div className="rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="text-left p-3">When</th>
                  <th className="text-left p-3">Registrar</th>
                  <th className="text-left p-3">Issue</th>
                  <th className="text-left p-3">Source</th>
                  <th className="text-left p-3">ID</th>
                  <th className="text-left p-3">Marker / message</th>
                  <th className="text-left p-3">Sample</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t align-top">
                    <td className="p-3 whitespace-nowrap text-xs text-muted-foreground">
                      {new Date(r.created_at).toLocaleString()}
                    </td>
                    <td className="p-3 font-medium capitalize">{r.registrar}</td>
                    <td className="p-3">
                      <Badge variant={issueVariant(r.issue_type)}>{ISSUE_LABEL[r.issue_type]}</Badge>
                    </td>
                    <td className="p-3 text-xs">{r.effective_source}</td>
                    <td className="p-3 font-mono text-xs">{r.effective_id_masked ?? "—"}</td>
                    <td className="p-3 text-xs max-w-[24rem] break-words">
                      {r.message ? (
                        <span className={r.issue_type === "ok" ? "text-muted-foreground" : ""}>
                          {r.message}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">{r.marker}</span>
                      )}
                    </td>
                    <td className="p-3 text-xs">
                      {r.sample_url ? (
                        <a
                          href={r.sample_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 underline underline-offset-2"
                        >
                          {r.sample_domain}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        r.sample_domain
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
