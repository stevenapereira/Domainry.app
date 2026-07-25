import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, CheckCircle2, XCircle, AlertTriangle, Loader2, RefreshCw, ExternalLink } from "lucide-react";
import { checkIsAdmin } from "@/lib/admin.functions";
import { getCzdsStatus, type CzdsStatusResult } from "@/lib/czds-status.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { CzdsImportPanel } from "@/components/admin/CzdsImportPanel";
import { CzdsExpiryPanel } from "@/components/admin/CzdsExpiryPanel";
import { CzdsReadinessPanel } from "@/components/admin/CzdsReadinessPanel";

export const Route = createFileRoute("/_authenticated/admin/czds-status")({
  beforeLoad: async () => {
    const access = await checkIsAdmin();
    if (!access.isAdmin) throw redirect({ to: "/admin" });
    return { access };
  },
  head: () => ({
    meta: [
      { title: "CZDS status · Admin" },
      { name: "description", content: "ICANN CZDS TLD approval and zone-download health." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">{error.message}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: CzdsStatusPage,
});

function healthTone(h: CzdsStatusResult["overallHealth"]) {
  if (h === "ok") return { icon: CheckCircle2, color: "text-emerald-600", label: "Healthy" };
  if (h === "warning") return { icon: AlertTriangle, color: "text-amber-600", label: "Attention" };
  if (h === "error") return { icon: XCircle, color: "text-destructive", label: "Error" };
  return { icon: AlertTriangle, color: "text-muted-foreground", label: "Not configured" };
}

function statusBadge(status: string, listedButUnknown: boolean) {
  const s = status.toLowerCase();
  if (s === "approved") return <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Approved</Badge>;
  if (s === "pending") return <Badge className="bg-amber-500 text-white hover:bg-amber-500">Pending</Badge>;
  if (s === "denied") return <Badge variant="destructive">Denied</Badge>;
  if (s === "revoked") return <Badge variant="destructive">Revoked</Badge>;
  if (s === "expired") return <Badge variant="outline" className="text-muted-foreground">Expired</Badge>;
  if (s === "not_requested")
    return (
      <Badge variant="outline" className="text-muted-foreground">
        {listedButUnknown ? "Listed / not requested" : "Not requested"}
      </Badge>
    );
  return <Badge variant="outline">{status}</Badge>;
}

function CzdsStatusPage() {
  const fn = useServerFn(getCzdsStatus);
  const q = useQuery<CzdsStatusResult>({
    queryKey: ["czds-status"],
    queryFn: () => fn(),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const data = q.data;

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 container max-w-5xl py-10 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
              <Link to="/admin/drops">
                <ArrowLeft className="mr-1 h-4 w-4" /> Back to drops admin
              </Link>
            </Button>
            <h1 className="text-3xl font-semibold tracking-tight">CZDS status</h1>
            <p className="text-muted-foreground text-sm mt-1">
              Which TLDs you're approved for at ICANN CZDS, and whether zone-file downloads are succeeding.
            </p>
          </div>
          <Button
            onClick={() => q.refetch()}
            disabled={q.isFetching}
            variant="outline"
            size="sm"
          >
            {q.isFetching ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}
            Refresh
          </Button>
        </div>

        {q.isLoading && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Contacting CZDS…
          </div>
        )}

        {q.isError && (
          <Alert variant="destructive">
            <AlertTitle>Failed to load status</AlertTitle>
            <AlertDescription>{(q.error as Error).message}</AlertDescription>
          </Alert>
        )}

        {data && <StatusBody data={data} />}

        <CzdsReadinessPanel />

        <CzdsExpiryPanel />

        <CzdsImportPanel />
      </main>
      <SiteFooter />
    </div>
  );
}

function StatusBody({ data }: { data: CzdsStatusResult }) {
  const tone = healthTone(data.overallHealth);
  const Icon = tone.icon;

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Icon className={`h-5 w-5 ${tone.color}`} />
            <CardTitle>{tone.label}</CardTitle>
          </div>
          <CardDescription>
            {data.auth.ok
              ? `Authenticated with CZDS at ${new Date(data.auth.checkedAt).toLocaleString()}`
              : data.auth.error}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Stat label="Approved" value={data.approvedCount} tone="emerald" />
            <Stat label="Pending" value={data.pendingCount} tone="amber" />
            <Stat label="Denied/Revoked" value={data.deniedCount} tone="destructive" />
            <Stat label="Downloadable" value={data.downloadCount} tone="emerald" />
          </div>
          {!data.enabled && (
            <Alert className="mt-4">
              <AlertTitle>CZDS source is disabled</AlertTitle>
              <AlertDescription>
                Approvals look fine, but the source toggle is off. Enable it in{" "}
                <Link to="/admin/drops" className="underline">drops admin</Link> to start ingesting.
              </AlertDescription>
            </Alert>
          )}
          {data.missing.length > 0 && (
            <Alert variant="destructive" className="mt-4">
              <AlertTitle>Missing credentials</AlertTitle>
              <AlertDescription>
                Add {data.missing.join(", ")} in the credentials panel on{" "}
                <Link to="/admin/drops" className="underline">drops admin</Link>.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>TLD approvals</CardTitle>
          <CardDescription>
            Sourced live from CZDS. "Downloadable" means a zone file link was returned for that TLD just now.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.tlds.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No TLD requests found. Submit zone-file requests at{" "}
              <a
                href="https://czds.icann.org/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline"
              >
                czds.icann.org <ExternalLink className="h-3 w-3" />
              </a>
              .
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>TLD</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Download</TableHead>
                  <TableHead>Last updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.tlds.map((t) => (
                  <TableRow key={t.tld}>
                    <TableCell className="font-mono">.{t.tld}</TableCell>
                    <TableCell>{statusBadge(t.status, t.listedButUnknown)}</TableCell>
                    <TableCell>
                      {t.downloadAvailable ? (
                        <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Available</Badge>
                      ) : (
                        <Badge variant="outline" className="text-muted-foreground">Unavailable</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      {t.lastUpdated ? new Date(t.lastUpdated).toLocaleString() : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent ingestion runs</CardTitle>
          <CardDescription>
            Last 10 CZDS scan runs from <code className="text-xs">drop_source_runs</code>.
            {data.lastSuccessAt && (
              <> Last success: {new Date(data.lastSuccessAt).toLocaleString()}.</>
            )}
            {data.lastFailureAt && (
              <> Last failure: {new Date(data.lastFailureAt).toLocaleString()}.</>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.recentRuns.length === 0 ? (
            <p className="text-sm text-muted-foreground">No CZDS runs recorded yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Started</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Fetched</TableHead>
                  <TableHead className="text-right">New</TableHead>
                  <TableHead className="text-right">Dupes</TableHead>
                  <TableHead className="text-right">Errors</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.recentRuns.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-sm">
                      {new Date(r.startedAt).toLocaleString()}
                    </TableCell>
                    <TableCell>
                      {r.status === "ok" || r.status === "partial" ? (
                        <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">{r.status}</Badge>
                      ) : r.status === "failed" || r.status === "error" ? (
                        <Badge variant="destructive">{r.status}</Badge>
                      ) : (
                        <Badge variant="outline">{r.status}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.fetched}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.newInserted}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.duplicatesSkipped}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.errorCount > 0 ? (
                        <span className="text-destructive">{r.errorCount}</span>
                      ) : (
                        r.errorCount
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground text-right">
        Snapshot at {new Date(data.fetchedAt).toLocaleString()}.
      </p>
    </>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "emerald" | "amber" | "destructive";
}) {
  const color =
    tone === "emerald" ? "text-emerald-600" : tone === "amber" ? "text-amber-600" : "text-destructive";
  return (
    <div className="rounded-lg border p-4">
      <div className={`text-3xl font-semibold tabular-nums ${color}`}>{value}</div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  );
}
