import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { queryOptions } from "@tanstack/react-query";
import { listSbomSnapshots, getSbomSnapshot, type SbomSnapshotRow } from "@/lib/sbom.functions";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useState, Suspense } from "react";
import { AlertTriangle, ExternalLink, GitCommit, ShieldCheck, ShieldAlert, ShieldOff, Copy, Check } from "lucide-react";
import { toast } from "sonner";
import { PageHelp } from "@/components/admin/HelpTip";


const listOpts = queryOptions({
  queryKey: ["admin", "sbom", "list"],
  queryFn: () => listSbomSnapshots(),
});

export const Route = createFileRoute("/_authenticated/admin/sbom")({
  loader: ({ context }) => context.queryClient.ensureQueryData(listOpts),
  head: () => ({ meta: [{ title: "SBOM history · Admin" }] }),
  component: SbomPage,
  errorComponent: ({ error }) => (
    <div className="p-8 text-sm text-destructive">Failed to load: {error.message}</div>
  ),
  notFoundComponent: () => <div className="p-8 text-sm">Not found</div>,
});

function shortSha(sha: string) {
  return sha.slice(0, 7);
}

function severityBadge(sev: string) {
  const s = sev.toLowerCase();
  const cls =
    s === "critical"
      ? "bg-red-600 text-white"
      : s === "high"
        ? "bg-orange-500 text-white"
        : s === "moderate"
          ? "bg-amber-400 text-black"
          : "bg-muted text-foreground";
  return (
    <span key={s} className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${cls}`}>
      {s}
    </span>
  );
}

function SignatureBadge({
  verified,
  status,
  compact,
}: {
  verified: boolean | null;
  status: string | null;
  compact?: boolean;
}) {
  const label = verified === true ? "Signed" : verified === false ? "Unverified" : status === "unsigned" ? "Unsigned" : "Unknown";
  const Icon = verified === true ? ShieldCheck : verified === false ? ShieldAlert : ShieldOff;
  const cls =
    verified === true
      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
      : verified === false
        ? "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/40"
        : "bg-muted text-muted-foreground border-border";
  return (
    <span
      title={`cosign signature: ${label}`}
      className={`inline-flex items-center gap-1 border rounded px-1.5 ${compact ? "py-0 text-[10px]" : "py-0.5 text-xs"} font-medium ${cls}`}
    >
      <Icon className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
      {label}
    </span>
  );
}

function SnapshotRow({
  snap,
  selected,
  onSelect,
}: {
  snap: SbomSnapshotRow;
  selected: boolean;
  onSelect: () => void;
}) {
  const hasViolations = snap.violation_count > 0 || snap.new_cve_count > 0;
  return (
    <button
      onClick={onSelect}
      className={`w-full text-left border-l-2 px-3 py-2 text-sm hover:bg-muted/50 transition-colors ${
        selected ? "bg-muted border-primary" : "border-transparent"
      }`}
    >
      <div className="flex items-center gap-2">
        <GitCommit className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <code className="font-mono text-xs">{shortSha(snap.commit_sha)}</code>
        {snap.ref && <span className="text-xs text-muted-foreground truncate">{snap.ref}</span>}
        {hasViolations && <AlertTriangle className="h-3.5 w-3.5 text-red-500 ml-auto shrink-0" />}
      </div>
      <div className="mt-1 flex flex-wrap gap-1 text-[10px] text-muted-foreground items-center">
        <SignatureBadge verified={snap.signature_verified} status={snap.signature_status} compact />
        <span>{snap.component_count} pkgs</span>
        {snap.added_count > 0 && <span className="text-emerald-600">+{snap.added_count}</span>}
        {snap.removed_count > 0 && <span className="text-red-600">-{snap.removed_count}</span>}
        {snap.changed_count > 0 && <span className="text-amber-600">~{snap.changed_count}</span>}
        {snap.new_cve_count > 0 && (
          <span className="text-red-600 font-semibold">{snap.new_cve_count} new CVE{snap.new_cve_count === 1 ? "" : "s"}</span>
        )}
      </div>
      <div className="text-[10px] text-muted-foreground mt-0.5">
        {new Date(snap.created_at).toLocaleString()}
      </div>
    </button>
  );
}

function buildVerifyCommand(snap: {
  commit_sha: string;
  github_repository: string | null;
  cosign_certificate_identity: string | null;
  cosign_certificate_issuer: string | null;
}) {
  const repo = snap.github_repository ?? "<owner>/<repo>";
  const identity =
    snap.cosign_certificate_identity ??
    `https://github.com/${repo}/.github/workflows/audit.yml@refs/heads/main`;
  const issuer = snap.cosign_certificate_issuer ?? "https://token.actions.githubusercontent.com";
  const artifact = `sbom-cyclonedx-${snap.commit_sha}`;
  return [
    `# 1. Download the signed SBOM artifact from the CI run`,
    `gh run download --name ${artifact} --dir ${artifact}`,
    ``,
    `# 2. Verify checksum + cosign keyless signature`,
    `cd ${artifact} && sha256sum -c bom.json.sha256 && \\`,
    `cosign verify-blob \\`,
    `  --certificate bom.json.crt \\`,
    `  --signature bom.json.sig \\`,
    `  --certificate-identity-regexp '^${identity.replace(/@.*$/, "@.*")}$' \\`,
    `  --certificate-oidc-issuer ${issuer} \\`,
    `  bom.json`,
  ].join("\n");
}

function SignatureCard({
  snap,
}: {
  snap: {
    signature_verified: boolean | null;
    signature_status: string | null;
    signature_error: string | null;
    signature_verified_at: string | null;
    sbom_sha256: string | null;
    cosign_certificate_identity: string | null;
    cosign_certificate_issuer: string | null;
    github_repository: string | null;
    commit_sha: string;
    workflow_run_url: string | null;
  };
}) {
  const [copied, setCopied] = useState(false);
  const verified = snap.signature_verified;
  const command = buildVerifyCommand(snap);
  const borderCls =
    verified === true
      ? "border-emerald-500/40 bg-emerald-500/5"
      : verified === false
        ? "border-red-500/50 bg-red-500/5"
        : "border-border";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      toast.success("Verification command copied");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Copy failed");
    }
  };
  return (
    <Card className={`p-4 ${borderCls}`}>
      <div className="flex items-center gap-3 flex-wrap">
        <SignatureBadge verified={verified} status={snap.signature_status} />
        <div className="text-xs text-muted-foreground">
          {verified === true && snap.signature_verified_at && (
            <>Verified at {new Date(snap.signature_verified_at).toLocaleString()}</>
          )}
          {verified === false && (snap.signature_error ?? "Signature verification failed.")}
          {verified === null && "No signature metadata reported for this snapshot."}
        </div>
        {snap.workflow_run_url && (
          <a
            href={snap.workflow_run_url}
            target="_blank"
            rel="noreferrer"
            className="text-xs underline ml-auto inline-flex items-center gap-1"
          >
            View CI run <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      <dl className="mt-3 grid sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Certificate identity</dt>
        <dd className="font-mono break-all">{snap.cosign_certificate_identity ?? "—"}</dd>
        <dt className="text-muted-foreground">OIDC issuer</dt>
        <dd className="font-mono break-all">{snap.cosign_certificate_issuer ?? "—"}</dd>
        <dt className="text-muted-foreground">SBOM SHA-256</dt>
        <dd className="font-mono break-all">{snap.sbom_sha256 ?? "—"}</dd>
      </dl>

      <div className="mt-3">
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs font-medium">Verify locally</span>
          <Button size="sm" variant="ghost" onClick={copy} className="h-7 px-2 text-xs">
            {copied ? <Check className="h-3 w-3 mr-1" /> : <Copy className="h-3 w-3 mr-1" />}
            {copied ? "Copied" : "Copy command"}
          </Button>
        </div>
        <pre className="text-[11px] bg-muted/50 border rounded p-2 overflow-x-auto whitespace-pre">
{command}
        </pre>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Requires{" "}
          <a href="https://docs.sigstore.dev/cosign/system_config/installation/" target="_blank" rel="noreferrer" className="underline">
            cosign
          </a>{" "}
          and{" "}
          <a href="https://cli.github.com/" target="_blank" rel="noreferrer" className="underline">
            gh
          </a>
          . Re-runs the same check CI runs against Sigstore Fulcio + Rekor.
        </p>
      </div>
    </Card>
  );
}

function DetailPanel({ commitSha }: { commitSha: string }) {
  const { data } = useSuspenseQuery(
    queryOptions({
      queryKey: ["admin", "sbom", commitSha],
      queryFn: () => getSbomSnapshot({ data: { commitSha } }),
    }),
  );
  if (!data) return <div className="text-sm text-muted-foreground p-4">Snapshot not found.</div>;

  const severityFor = (name: string): string[] => {
    const raw = data.advisories?.[name] ?? [];
    return [...new Set(raw.map((r) => r.severity))];
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <code className="font-mono text-sm">{shortSha(data.commit_sha)}</code>
            {data.ref && <Badge variant="secondary">{data.ref}</Badge>}
            {data.event_name && <Badge variant="outline">{data.event_name}</Badge>}
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            {data.actor && <>by {data.actor} · </>}
            {new Date(data.created_at).toLocaleString()}
          </div>
        </div>
        {data.workflow_run_url && (
          <Button asChild variant="outline" size="sm">
            <a href={data.workflow_run_url} target="_blank" rel="noreferrer">
              CI run <ExternalLink className="ml-1 h-3 w-3" />
            </a>
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-center">
        <Card className="p-3">
          <div className="text-2xl font-semibold">{data.component_count}</div>
          <div className="text-xs text-muted-foreground">Components</div>
        </Card>
        <Card className="p-3">
          <div className="text-2xl font-semibold text-emerald-600">+{data.added_count}</div>
          <div className="text-xs text-muted-foreground">Added</div>
        </Card>
        <Card className="p-3">
          <div className="text-2xl font-semibold text-red-600">-{data.removed_count}</div>
          <div className="text-xs text-muted-foreground">Removed</div>
        </Card>
        <Card className="p-3">
          <div className="text-2xl font-semibold text-amber-600">~{data.changed_count}</div>
          <div className="text-xs text-muted-foreground">Changed</div>
        </Card>
        <Card className={`p-3 ${data.new_cve_count > 0 ? "border-red-500" : ""}`}>
          <div className={`text-2xl font-semibold ${data.new_cve_count > 0 ? "text-red-600" : ""}`}>
            {data.new_cve_count}
          </div>
          <div className="text-xs text-muted-foreground">New CVEs</div>
        </Card>
      </div>

      <SignatureCard snap={data} />


      {data.new_cves.length > 0 && (
        <Card className="p-4 border-red-500/50 bg-red-500/5">
          <h3 className="font-semibold text-sm mb-2 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-red-600" />
            Packages introducing new advisories
          </h3>
          <ul className="text-sm space-y-1">
            {data.new_cves.map((cve) => (
              <li key={cve.name} className="flex items-center gap-2">
                <code className="font-mono text-xs">{cve.name}</code>
                <div className="flex gap-1">{cve.severities.map(severityBadge)}</div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid md:grid-cols-3 gap-3">
        <DiffList
          title="Added"
          color="emerald"
          items={(data.diff.added ?? []).map((c) => ({
            key: c.name,
            label: c.name,
            detail: c.version,
            severities: severityFor(c.name),
          }))}
        />
        <DiffList
          title="Version changed"
          color="amber"
          items={(data.diff.changed ?? []).map((c) => ({
            key: c.name,
            label: c.name,
            detail: `${c.from} → ${c.to}`,
            severities: severityFor(c.name),
          }))}
        />
        <DiffList
          title="Removed"
          color="red"
          items={(data.diff.removed ?? []).map((c) => ({
            key: c.name,
            label: c.name,
            detail: c.version,
            severities: [],
          }))}
        />
      </div>
    </div>
  );
}

function DiffList({
  title,
  color,
  items,
}: {
  title: string;
  color: "emerald" | "amber" | "red";
  items: Array<{ key: string; label: string; detail: string; severities: string[] }>;
}) {
  const dot =
    color === "emerald" ? "bg-emerald-500" : color === "amber" ? "bg-amber-500" : "bg-red-500";
  return (
    <Card className="p-3">
      <h4 className="text-sm font-semibold flex items-center gap-2 mb-2">
        <span className={`inline-block h-2 w-2 rounded-full ${dot}`} />
        {title} <span className="text-xs text-muted-foreground">({items.length})</span>
      </h4>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">None.</p>
      ) : (
        <ul className="text-xs space-y-1 max-h-96 overflow-auto">
          {items.map((it) => (
            <li key={it.key} className="flex items-center gap-2 flex-wrap">
              <code className="font-mono">{it.label}</code>
              <span className="text-muted-foreground">{it.detail}</span>
              {it.severities.length > 0 && (
                <span className="flex gap-1 ml-auto">{it.severities.map(severityBadge)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function SbomPage() {
  const { data: snapshots } = useSuspenseQuery(listOpts);
  const [selected, setSelected] = useState<string | null>(snapshots[0]?.commit_sha ?? null);

  return (
    <div className="container max-w-7xl py-6">
      <div className="mb-4">
        <div className="flex items-center gap-1"><h1 className="text-2xl font-semibold">SBOM history</h1><PageHelp>Uploaded Software Bill of Materials history with signature verification status and offline verification instructions.</PageHelp></div>
        <p className="text-sm text-muted-foreground">
          One snapshot per commit. CI posts to <code>/api/public/sbom-ingest</code> after each run.
          {snapshots.length === 0 && " No snapshots ingested yet — trigger the CI workflow to populate this dashboard."}
        </p>
      </div>

      {snapshots.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">
          Waiting for the first ingest. Configure the <code>SBOM_INGEST_SECRET</code> in your
          GitHub Actions secrets and re-run the <code>Dependency Audit</code> workflow.
        </Card>
      ) : (
        <div className="grid md:grid-cols-[280px_1fr] gap-4">
          <Card className="p-0 overflow-hidden max-h-[80vh] overflow-y-auto">
            {snapshots.map((s) => (
              <SnapshotRow
                key={s.id}
                snap={s}
                selected={selected === s.commit_sha}
                onSelect={() => setSelected(s.commit_sha)}
              />
            ))}
          </Card>
          <div>
            {selected ? (
              <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Loading snapshot…</div>}>
                <DetailPanel commitSha={selected} />
              </Suspense>
            ) : (
              <Card className="p-6 text-sm text-muted-foreground">Select a commit.</Card>
            )}
          </div>
        </div>
      )}

      <div className="mt-6 text-xs text-muted-foreground">
        <Link to="/admin/security" className="underline">← Back to Security</Link>
      </div>
    </div>
  );
}
