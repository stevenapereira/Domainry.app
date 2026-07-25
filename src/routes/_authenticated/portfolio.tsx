import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Upload, KeyRound, Globe, ShieldCheck, ShieldAlert, RefreshCw, Trash2, Plus, ExternalLink, Copy } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { StevieHeading } from "@/components/site/StevieHeading";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  listMyDomains, listMyImportBatches, previewCsvImport, commitCsvImport,
  addManualDomain, deleteMyDomains, verifyDomainOwnership, createListingsFromDomains,
  listMyRegistrarConnections, saveRegistrarConnection, deleteRegistrarConnection,
  syncRegistrarConnection, listRegistrarProviders,
} from "@/lib/user-domains.functions";

export const Route = createFileRoute("/_authenticated/portfolio")({
  head: () => ({ meta: [{ title: "My Domains — Domainry" }, { name: "description", content: "Import and manage your domain portfolio." }] }),
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: MyDomainsPage,
});

type PortfolioRow = {
  id: string; domain: string; source: string; verification_status: string;
  verification_method: string | null; verification_token: string | null;
  suggested_price: number | null; suggested_currency: string | null;
  expiry_date: string | null; registrar: string | null; linked_listing_id: string | null;
  imported_at: string;
};

function MyDomainsPage() {
  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-7xl px-4 py-14 md:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Your portfolio</p>
            <StevieHeading as="h1" title="My Domains" className="mt-3 text-5xl md:text-6xl" />
            <p className="mt-3 max-w-xl text-sm text-muted-foreground">
              Bring in domains from registrar accounts or upload a list. Verified domains can be published as listings.
            </p>
          </div>
          <Button asChild variant="ghost"><Link to="/dashboard">← Back to dashboard</Link></Button>
        </div>

        <Tabs defaultValue="portfolio" className="mt-10">
          <TabsList className="grid w-full max-w-2xl grid-cols-4">
            <TabsTrigger value="portfolio"><Globe className="mr-2 h-4 w-4" />Portfolio</TabsTrigger>
            <TabsTrigger value="import"><Upload className="mr-2 h-4 w-4" />CSV / List</TabsTrigger>
            <TabsTrigger value="connections"><KeyRound className="mr-2 h-4 w-4" />Registrars</TabsTrigger>
            <TabsTrigger value="discover">Discover</TabsTrigger>
          </TabsList>

          <TabsContent value="portfolio" className="mt-6"><PortfolioTable /></TabsContent>
          <TabsContent value="import" className="mt-6"><CsvImportPanel /></TabsContent>
          <TabsContent value="connections" className="mt-6"><ConnectionsPanel /></TabsContent>
          <TabsContent value="discover" className="mt-6"><DiscoverPanel /></TabsContent>
        </Tabs>
      </div>
      <SiteFooter />
    </div>
  );
}

// ============ PORTFOLIO TABLE ============

function PortfolioTable() {
  const qc = useQueryClient();
  const listFn = useServerFn(listMyDomains);
  const delFn = useServerFn(deleteMyDomains);
  const q = useQuery({ queryKey: ["my-domains"], queryFn: () => listFn() });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [verifyDomain, setVerifyDomain] = useState<PortfolioRow | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);

  const rows = (q.data?.domains ?? []) as PortfolioRow[];
  const allChecked = rows.length > 0 && selected.size === rows.length;

  const delMut = useMutation({
    mutationFn: (ids: string[]) => delFn({ data: { ids } }),
    onSuccess: (r) => { toast.success(`Removed ${r.deleted} domain(s)`); setSelected(new Set()); qc.invalidateQueries({ queryKey: ["my-domains"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (q.isLoading) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>;
  if (rows.length === 0) return (
    <div className="rounded-lg border border-hairline bg-surface p-10 text-center">
      <p className="font-serif text-2xl">No domains yet</p>
      <p className="mt-2 text-sm text-muted-foreground">Import from a registrar, upload a CSV, or add one manually.</p>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">{rows.length} domain(s) · {selected.size} selected</span>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={selected.size === 0} onClick={() => setPublishOpen(true)}>
            Create listings…
          </Button>
          <Button size="sm" variant="outline" disabled={selected.size === 0 || delMut.isPending}
            onClick={() => { if (confirm(`Remove ${selected.size} domain(s) from portfolio?`)) delMut.mutate(Array.from(selected)); }}>
            <Trash2 className="mr-1 h-4 w-4" /> Remove
          </Button>
        </div>
      </div>
      <div className="rounded-lg border border-hairline overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10"><input type="checkbox" checked={allChecked}
                onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></TableHead>
              <TableHead>Domain</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Verification</TableHead>
              <TableHead>Suggested price</TableHead>
              <TableHead>Expiry</TableHead>
              <TableHead>Listing</TableHead>
              <TableHead></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell><input type="checkbox" checked={selected.has(r.id)}
                  onChange={(e) => { const s = new Set(selected); e.target.checked ? s.add(r.id) : s.delete(r.id); setSelected(s); }} /></TableCell>
                <TableCell className="font-mono">{r.domain}</TableCell>
                <TableCell><Badge variant="outline" className="text-[10px] uppercase">{r.source}</Badge></TableCell>
                <TableCell>
                  {r.verification_status === "verified" ? (
                    <span className="inline-flex items-center gap-1 text-emerald-600"><ShieldCheck className="h-4 w-4" /> verified</span>
                  ) : (
                    <button onClick={() => setVerifyDomain(r)} className="inline-flex items-center gap-1 text-amber-600 hover:underline">
                      <ShieldAlert className="h-4 w-4" /> {r.verification_status}
                    </button>
                  )}
                </TableCell>
                <TableCell className="tabular-nums">{r.suggested_price ? `${r.suggested_currency ?? "USD"} ${r.suggested_price}` : "—"}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{r.expiry_date ?? "—"}</TableCell>
                <TableCell>{r.linked_listing_id ? (
                  <Link to="/listings/$id/edit" params={{ id: r.linked_listing_id }} className="text-brass hover:underline inline-flex items-center gap-1">
                    open <ExternalLink className="h-3 w-3" />
                  </Link>
                ) : <span className="text-xs text-muted-foreground">—</span>}</TableCell>
                <TableCell></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {verifyDomain && <VerifyDialog row={verifyDomain} onClose={() => setVerifyDomain(null)} />}
      {publishOpen && <PublishDialog ids={Array.from(selected)} onClose={() => { setPublishOpen(false); setSelected(new Set()); }} />}
    </div>
  );
}

function VerifyDialog({ row, onClose }: { row: PortfolioRow; onClose: () => void }) {
  const qc = useQueryClient();
  const verifyFn = useServerFn(verifyDomainOwnership);
  const host = `_domainry-verify.${row.domain}`;
  const value = `domainry-verify=${row.verification_token ?? "…"}`;
  const mut = useMutation({
    mutationFn: () => verifyFn({ data: { id: row.id } }),
    onSuccess: (r) => {
      if (r.verified) { toast.success(r.message); qc.invalidateQueries({ queryKey: ["my-domains"] }); onClose(); }
      else toast.error(r.message);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const copy = (t: string) => { navigator.clipboard.writeText(t); toast.success("Copied"); };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Verify ownership of {row.domain}</DialogTitle>
          <DialogDescription>Add this DNS TXT record at your registrar or DNS host, then click Verify.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="rounded-md border border-hairline p-3">
            <p className="text-xs uppercase text-muted-foreground">TXT record host</p>
            <div className="mt-1 flex items-center justify-between gap-2 font-mono text-sm break-all">
              <span>{host}</span>
              <Button size="sm" variant="ghost" onClick={() => copy(host)}><Copy className="h-3 w-3" /></Button>
            </div>
          </div>
          <div className="rounded-md border border-hairline p-3">
            <p className="text-xs uppercase text-muted-foreground">TXT value</p>
            <div className="mt-1 flex items-center justify-between gap-2 font-mono text-sm break-all">
              <span>{value}</span>
              <Button size="sm" variant="ghost" onClick={() => copy(value)}><Copy className="h-3 w-3" /></Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">DNS changes usually propagate within a few minutes.</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button disabled={mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Check now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PublishDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const fn = useServerFn(createListingsFromDomains);
  const [mode, setMode] = useState<"draft" | "active">("draft");
  const mut = useMutation({
    mutationFn: () => fn({ data: { ids, mode } }),
    onSuccess: (r) => {
      toast.success(`Created ${r.created} listing(s)${r.skipped ? `, skipped ${r.skipped}` : ""}`);
      qc.invalidateQueries({ queryKey: ["my-domains"] });
      qc.invalidateQueries({ queryKey: ["my-listings"] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create listings for {ids.length} domain(s)</DialogTitle>
          <DialogDescription>Pick how these should land in your listings.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="flex items-start gap-3 rounded-md border border-hairline p-3 cursor-pointer">
            <input type="radio" checked={mode === "draft"} onChange={() => setMode("draft")} />
            <div><p className="font-medium">Create as Draft</p>
              <p className="text-xs text-muted-foreground">Review price and details before going live.</p></div>
          </label>
          <label className="flex items-start gap-3 rounded-md border border-hairline p-3 cursor-pointer">
            <input type="radio" checked={mode === "active"} onChange={() => setMode("active")} />
            <div><p className="font-medium">Publish as Active</p>
              <p className="text-xs text-muted-foreground">Only allowed for verified domains — you'll get an error otherwise.</p></div>
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============ CSV IMPORT ============

function CsvImportPanel() {
  const qc = useQueryClient();
  const previewFn = useServerFn(previewCsvImport);
  const commitFn = useServerFn(commitCsvImport);
  const addFn = useServerFn(addManualDomain);
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewFn>> | null>(null);

  const rows = useMemo(() => parseCsv(text), [text]);

  const previewMut = useMutation({
    mutationFn: () => previewFn({ data: { rows } }),
    onSuccess: (r) => setPreview(r),
    onError: (e: Error) => toast.error(e.message),
  });
  const commitMut = useMutation({
    mutationFn: () => commitFn({ data: { rows } }),
    onSuccess: (r) => {
      toast.success(`Imported ${r.inserted} domain(s)`);
      setText(""); setPreview(null);
      qc.invalidateQueries({ queryKey: ["my-domains"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const addMut = useMutation({
    mutationFn: (domain: string) => addFn({ data: { domain } }),
    onSuccess: () => { toast.success("Added"); qc.invalidateQueries({ queryKey: ["my-domains"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const [singleDomain, setSingleDomain] = useState("");

  const onFile = async (f: File) => {
    const t = await f.text();
    setText(t);
    setPreview(null);
  };

  return (
    <div className="grid gap-6 md:grid-cols-3">
      <div className="md:col-span-2 space-y-4">
        <div className="rounded-lg border border-hairline bg-surface p-5">
          <h3 className="font-serif text-xl">Paste or upload a list</h3>
          <p className="text-xs text-muted-foreground mt-1">
            One domain per line, or CSV with columns: <span className="font-mono">domain, price, currency, min_offer, category, tags, description</span>. Max 5,000 rows.
          </p>
          <label className="mt-3 inline-flex items-center gap-2">
            <input type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden"
              onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} id="csvfile" />
            <Button size="sm" variant="outline" asChild><label htmlFor="csvfile" className="cursor-pointer"><Upload className="mr-2 h-3 w-3" /> Choose file</label></Button>
          </label>
          <Textarea rows={12} value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }}
            placeholder="example.com&#10;another.io,1200,USD,500,brandable,tech;short,Premium brandable" className="mt-3 font-mono text-xs" />
          <div className="mt-3 flex gap-2">
            <Button size="sm" disabled={rows.length === 0 || previewMut.isPending} onClick={() => previewMut.mutate()}>
              {previewMut.isPending ? <Loader2 className="mr-2 h-3 w-3 animate-spin" /> : null}
              Preview ({rows.length})
            </Button>
            {preview && preview.would_insert > 0 && (
              <Button size="sm" variant="default" disabled={commitMut.isPending} onClick={() => commitMut.mutate()}>
                {commitMut.isPending ? <Loader2 className="mr-2 h-3 w-3 animate-spin" /> : null}
                Import {preview.would_insert}
              </Button>
            )}
          </div>
        </div>

        {preview && (
          <div className="rounded-lg border border-hairline p-4 space-y-2 text-sm">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat label="Total rows" v={preview.total} />
              <Stat label="Would import" v={preview.would_insert} tone="ok" />
              <Stat label="Already in account" v={preview.duplicate_in_account} />
              <Stat label="Invalid" v={preview.invalid_count} tone={preview.invalid_count > 0 ? "warn" : undefined} />
            </div>
            {preview.invalid_sample.length > 0 && (
              <details className="mt-2"><summary className="cursor-pointer text-xs text-amber-600">{preview.invalid_sample.length} problem row(s)</summary>
                <ul className="mt-2 text-xs font-mono space-y-1">
                  {preview.invalid_sample.map((x, i) => (<li key={i}>row {x.index + 1}: {x.domain} — {x.reason}</li>))}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>

      <div className="space-y-4">
        <div className="rounded-lg border border-hairline p-4">
          <h4 className="font-serif text-lg">Add one domain</h4>
          <div className="mt-3 flex gap-2">
            <Input placeholder="example.com" value={singleDomain} onChange={(e) => setSingleDomain(e.target.value)} />
            <Button size="sm" disabled={!singleDomain || addMut.isPending}
              onClick={() => { addMut.mutate(singleDomain); setSingleDomain(""); }}>
              <Plus className="h-3 w-3" />
            </Button>
          </div>
        </div>
        <Alert>
          <ShieldAlert className="h-4 w-4" />
          <AlertTitle>Verification required</AlertTitle>
          <AlertDescription className="text-xs">
            CSV / manual domains must pass DNS TXT verification before they can be listed for sale.
          </AlertDescription>
        </Alert>
      </div>
    </div>
  );
}

function Stat({ label, v, tone }: { label: string; v: number; tone?: "ok" | "warn" }) {
  return (
    <div className={`rounded-md border p-3 ${tone === "warn" ? "border-amber-500/60" : tone === "ok" ? "border-emerald-500/60" : "border-hairline"}`}>
      <p className="text-[10px] uppercase text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-serif tabular-nums">{v}</p>
    </div>
  );
}

function parseCsv(text: string): Array<{ domain: string; price?: number; currency?: string; min_offer?: number; category?: string; tags?: string[]; description?: string }> {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  // Detect header
  const first = lines[0].toLowerCase();
  const hasHeader = first.includes("domain") && first.includes(",");
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const headers = hasHeader ? lines[0].split(",").map((h) => h.trim().toLowerCase()) : ["domain"];
  const idx = (name: string) => headers.indexOf(name);
  const iDomain = Math.max(0, idx("domain"));
  const iPrice = idx("price");
  const iCur = idx("currency");
  const iMin = idx("min_offer");
  const iCat = idx("category");
  const iTags = idx("tags");
  const iDesc = idx("description");
  const out: Array<{ domain: string; price?: number; currency?: string; min_offer?: number; category?: string; tags?: string[]; description?: string }> = [];
  for (const line of dataLines) {
    const parts = line.split(",").map((p) => p.trim());
    const domain = parts[iDomain];
    if (!domain) continue;
    const price = iPrice >= 0 && parts[iPrice] ? Number(parts[iPrice]) : undefined;
    const min = iMin >= 0 && parts[iMin] ? Number(parts[iMin]) : undefined;
    out.push({
      domain,
      price: Number.isFinite(price) ? price : undefined,
      currency: iCur >= 0 ? parts[iCur] || undefined : undefined,
      min_offer: Number.isFinite(min) ? min : undefined,
      category: iCat >= 0 ? parts[iCat] || undefined : undefined,
      tags: iTags >= 0 && parts[iTags] ? parts[iTags].split(/[;|]/).map((t) => t.trim()).filter(Boolean) : undefined,
      description: iDesc >= 0 ? parts[iDesc] || undefined : undefined,
    });
    if (out.length >= 5000) break;
  }
  return out;
}

// ============ REGISTRAR CONNECTIONS ============

function ConnectionsPanel() {
  const qc = useQueryClient();
  const listFn = useServerFn(listMyRegistrarConnections);
  const providersFn = useServerFn(listRegistrarProviders);
  const syncFn = useServerFn(syncRegistrarConnection);
  const delFn = useServerFn(deleteRegistrarConnection);
  const batchesFn = useServerFn(listMyImportBatches);

  const conns = useQuery({ queryKey: ["my-registrar-conns"], queryFn: () => listFn(), refetchInterval: 5000 });
  const providers = useQuery({ queryKey: ["registrar-providers"], queryFn: () => providersFn() });
  const batches = useQuery({ queryKey: ["my-import-batches"], queryFn: () => batchesFn(), refetchInterval: 5000 });
  const [addOpen, setAddOpen] = useState<string | null>(null);

  const syncMut = useMutation({
    mutationFn: (id: string) => syncFn({ data: { id } }),
    onSuccess: (r) => { toast.success(`Synced ${r.fetched} domain(s)`); qc.invalidateQueries({ queryKey: ["my-domains"] }); qc.invalidateQueries({ queryKey: ["my-registrar-conns"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const delMut = useMutation({
    mutationFn: (id: string) => delFn({ data: { id } }),
    onSuccess: () => { toast.success("Removed"); qc.invalidateQueries({ queryKey: ["my-registrar-conns"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {(providers.data?.providers ?? []).map((p) => {
          const linked = (conns.data?.connections ?? []).filter((c) => c.registrar === p.id);
          return (
            <div key={p.id} className="rounded-lg border border-hairline bg-surface p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-serif text-xl">{p.label}</h4>
                  <p className="text-xs text-muted-foreground">API key</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => setAddOpen(p.id)}><Plus className="h-3 w-3 mr-1" /> Connect</Button>
              </div>
              {linked.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {linked.map((c) => (
                    <li key={c.id} className="rounded-md border border-hairline p-3 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="font-medium">{c.label ?? p.label}</p>
                          <p className="text-[10px] uppercase text-muted-foreground">
                            {c.domains_count} domain(s) · {c.last_sync_at ? `synced ${new Date(c.last_sync_at).toLocaleString()}` : "never synced"}
                          </p>
                          {c.last_sync_error && <p className="text-xs text-red-600 mt-1">{c.last_sync_error}</p>}
                        </div>
                        <div className="flex gap-1">
                          <Button size="sm" variant="ghost" disabled={syncMut.isPending} onClick={() => syncMut.mutate(c.id)}>
                            <RefreshCw className={`h-3 w-3 ${syncMut.isPending ? "animate-spin" : ""}`} />
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => { if (confirm("Disconnect and remove this API key?")) delMut.mutate(c.id); }}>
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {batches.data && batches.data.batches.length > 0 && (
        <div className="rounded-lg border border-hairline p-4">
          <h4 className="font-serif text-lg">Recent import runs</h4>
          <div className="mt-2 divide-y divide-hairline text-sm">
            {batches.data.batches.slice(0, 10).map((b) => (
              <div key={b.id} className="py-2 flex flex-wrap items-center gap-3">
                <Badge variant="outline" className="text-[10px] uppercase">{b.source}</Badge>
                <span className="text-xs text-muted-foreground">{new Date(b.created_at).toLocaleString()}</span>
                <span className={`text-xs uppercase ${b.stage === "completed" ? "text-emerald-600" : b.stage === "failed" ? "text-red-600" : "text-amber-600"}`}>{b.stage}</span>
                <span className="text-xs">fetched {b.total_rows} · new {b.new_count} · dup {b.duplicate_count}</span>
                {b.stage_detail && <span className="text-xs text-muted-foreground">— {b.stage_detail}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {addOpen && (
        <AddConnectionDialog
          registrar={addOpen}
          fields={(providers.data?.providers ?? []).find((p) => p.id === addOpen)?.fields ?? []}
          label={(providers.data?.providers ?? []).find((p) => p.id === addOpen)?.label ?? addOpen}
          onClose={() => setAddOpen(null)}
        />
      )}
    </div>
  );
}

function AddConnectionDialog({ registrar, fields, label, onClose }: {
  registrar: string; label: string;
  fields: Array<{ key: string; label: string; required: boolean; hint?: string }>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const saveFn = useServerFn(saveRegistrarConnection);
  const [values, setValues] = useState<Record<string, string>>({});
  const [connLabel, setConnLabel] = useState("");
  const mut = useMutation({
    mutationFn: () => saveFn({ data: {
      registrar: registrar as "godaddy" | "namecheap" | "dynadot" | "sav" | "namecom",
      label: connLabel || undefined,
      api_key: values.api_key ?? "",
      api_secret: values.api_secret || null,
      account_ref: values.account_ref || null,
    } }),
    onSuccess: () => { toast.success(`${label} connected`); qc.invalidateQueries({ queryKey: ["my-registrar-conns"] }); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const canSubmit = fields.filter((f) => f.required).every((f) => (values[f.key] ?? "").trim().length > 0);

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect {label}</DialogTitle>
          <DialogDescription>Your credentials are encrypted at rest and never sent to the browser again.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <label className="text-xs uppercase text-muted-foreground">Label (optional)</label>
            <Input value={connLabel} onChange={(e) => setConnLabel(e.target.value)} placeholder="e.g. Personal account" />
          </div>
          {fields.map((f) => (
            <div key={f.key}>
              <label className="text-xs uppercase text-muted-foreground">{f.label}{f.required ? " *" : ""}</label>
              <Input type={f.key === "api_key" || f.key === "api_secret" ? "password" : "text"}
                value={values[f.key] ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              {f.hint && <p className="text-[10px] text-muted-foreground mt-1">{f.hint}</p>}
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!canSubmit || mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Verify & save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============ DISCOVER ============

import {
  getViewDnsKeyStatus, saveViewDnsKey, deleteViewDnsKey,
  runViewDnsLookup, importViewDnsResults,
} from "@/lib/viewdns.functions";

function DiscoverPanel() {
  const qc = useQueryClient();
  const statusFn = useServerFn(getViewDnsKeyStatus);
  const saveFn = useServerFn(saveViewDnsKey);
  const delFn = useServerFn(deleteViewDnsKey);
  const lookupFn = useServerFn(runViewDnsLookup);
  const importFn = useServerFn(importViewDnsResults);

  const status = useQuery({ queryKey: ["viewdns-key"], queryFn: () => statusFn() });
  const [apiKey, setApiKey] = useState("");
  const [label, setLabel] = useState("");
  const [type, setType] = useState<"email" | "ns">("email");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Array<{ domain: string; created_date?: string | null; registrar?: string | null }>>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const saveMut = useMutation({
    mutationFn: (v: { api_key: string; label: string | null }) => saveFn({ data: v }),
    onSuccess: () => { toast.success("ViewDNS key saved"); setApiKey(""); qc.invalidateQueries({ queryKey: ["viewdns-key"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const delMut = useMutation({
    mutationFn: () => delFn(),
    onSuccess: () => { toast.success("Key removed"); qc.invalidateQueries({ queryKey: ["viewdns-key"] }); setResults([]); setSelected(new Set()); },
    onError: (e: Error) => toast.error(e.message),
  });
  const lookupMut = useMutation({
    mutationFn: () => lookupFn({ data: { type, query: query.trim() } as never }),
    onSuccess: (r) => {
      setResults(r.matches);
      setSelected(new Set(r.matches.map((m) => m.domain)));
      toast.success(`${r.matches.length} match${r.matches.length === 1 ? "" : "es"}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const importMut = useMutation({
    mutationFn: () => importFn({ data: {
      source: type === "email" ? "whois_lookup" : "nameserver_lookup",
      domains: Array.from(selected),
    } }),
    onSuccess: (r) => { toast.success(`Imported ${r.inserted}, skipped ${r.skipped}`); qc.invalidateQueries({ queryKey: ["my-domains"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const hasKey = Boolean(status.data?.hasKey);

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-hairline bg-surface p-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <StevieHeading as="h3" title="Discover by WHOIS or nameserver" className="text-2xl" />
            <p className="mt-2 text-sm text-muted-foreground max-w-xl">
              Bring your own <a className="underline" href="https://viewdns.info/api/" target="_blank" rel="noopener noreferrer">ViewDNS API key</a> to
              find every domain registered to your email, or every domain on a nameserver you control.
            </p>
          </div>
          {hasKey && (
            <Badge variant="secondary" className="gap-1"><ShieldCheck className="h-3.5 w-3.5" /> Key configured</Badge>
          )}
        </div>

        {!hasKey ? (
          <div className="mt-5 grid gap-3 sm:grid-cols-[2fr_1fr_auto]">
            <Input
              type="password" autoComplete="off" placeholder="ViewDNS API key"
              value={apiKey} onChange={(e) => setApiKey(e.target.value)}
            />
            <Input
              placeholder="Label (optional)" value={label}
              onChange={(e) => setLabel(e.target.value)} maxLength={64}
            />
            <Button
              onClick={() => saveMut.mutate({ api_key: apiKey.trim(), label: label.trim() || null })}
              disabled={saveMut.isPending || apiKey.trim().length < 8}
            >
              {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              <span className="ml-2">Save key</span>
            </Button>
          </div>
        ) : (
          <div className="mt-5 flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <div>
              {status.data?.meta?.label && <span className="mr-3">Label: <span className="text-foreground">{status.data.meta.label}</span></span>}
              {status.data?.meta?.last_used_at && <span>Last used: {new Date(status.data.meta.last_used_at).toLocaleString()}</span>}
              {status.data?.meta?.last_error && (
                <span className="ml-3 text-destructive">Last error: {status.data.meta.last_error}</span>
              )}
            </div>
            <Button variant="ghost" size="sm" onClick={() => delMut.mutate()} disabled={delMut.isPending}>
              <Trash2 className="h-4 w-4" /> <span className="ml-2">Remove key</span>
            </Button>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-hairline bg-surface p-6 space-y-4">
        <div className="grid gap-3 sm:grid-cols-[200px_1fr_auto]">
          <Select value={type} onValueChange={(v) => { setType(v as "email" | "ns"); setResults([]); setSelected(new Set()); }}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="email">By registrant email</SelectItem>
              <SelectItem value="ns">By nameserver</SelectItem>
            </SelectContent>
          </Select>
          <Input
            placeholder={type === "email" ? "owner@example.com" : "ns1.example.com"}
            value={query} onChange={(e) => setQuery(e.target.value)}
            disabled={!hasKey}
          />
          <Button
            onClick={() => lookupMut.mutate()}
            disabled={!hasKey || lookupMut.isPending || query.trim().length < 3}
          >
            {lookupMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Globe className="h-4 w-4" />}
            <span className="ml-2">Lookup</span>
          </Button>
        </div>
        {!hasKey && (
          <Alert>
            <ShieldAlert className="h-4 w-4" />
            <AlertTitle>Add a ViewDNS API key</AlertTitle>
            <AlertDescription>Save your key above to enable WHOIS and nameserver discovery.</AlertDescription>
          </Alert>
        )}

        {results.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                {selected.size} of {results.length} selected
              </p>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setSelected(new Set(results.map((r) => r.domain)))}>Select all</Button>
                <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Clear</Button>
                <Button size="sm" onClick={() => importMut.mutate()} disabled={selected.size === 0 || importMut.isPending}>
                  {importMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  <span className="ml-2">Import {selected.size} to portfolio</span>
                </Button>
              </div>
            </div>
            <div className="max-h-96 overflow-auto rounded border border-hairline">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10"></TableHead>
                    <TableHead>Domain</TableHead>
                    {type === "email" && <TableHead>Created</TableHead>}
                    {type === "email" && <TableHead>Registrar</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {results.map((r) => (
                    <TableRow key={r.domain}>
                      <TableCell>
                        <input
                          type="checkbox" checked={selected.has(r.domain)}
                          onChange={(e) => {
                            const next = new Set(selected);
                            if (e.target.checked) next.add(r.domain); else next.delete(r.domain);
                            setSelected(next);
                          }}
                        />
                      </TableCell>
                      <TableCell className="font-mono text-sm">{r.domain}</TableCell>
                      {type === "email" && <TableCell className="text-xs text-muted-foreground">{r.created_date ?? "—"}</TableCell>}
                      {type === "email" && <TableCell className="text-xs text-muted-foreground">{r.registrar ?? "—"}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

