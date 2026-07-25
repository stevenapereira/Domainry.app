import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState, useRef } from "react";
import { Check, X, Loader2, RefreshCw, ExternalLink, Pencil, Gauge, Download, Palette, TrendingUp, Link2, AlertTriangle, Trash2, MousePointerClick, ShieldCheck, List, CircleDashed, CircleAlert, XCircle, DownloadCloud } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import {
  listDroppedDomainsAdmin,
  getDropsPostbackSummary,
  setDroppedDomainStatus,
  setDroppedDomainRegistrar,
  setDroppedDomainStyleOverride,
  bulkSetDroppedDomainStyleOverride,
  bulkSetDroppedDomainAffiliate,
  refreshValuations,
  refreshDroppedDomainsAvailability,
  retryFailedRegisteredAt,
  retryRdapForIds,
  deleteDroppedDomains,
  listDropClicksForDomain,
  runDropsImportNow,
  getAffiliateIds,
  REGISTRARS,
  type Registrar,
  type StyleOverridePayload,
} from "@/lib/dropped-domains.functions";
import { listCategoryDefs } from "@/lib/domain-categories.functions";
import { IdentityPreviewPanel } from "@/components/admin/IdentityPreviewPanel";
import { AvailabilityFailuresPanel } from "@/components/admin/AvailabilityFailuresPanel";
import { RdapCircuitBreakerPanel } from "@/components/admin/RdapCircuitBreakerPanel";
import { DropsSourceInfo } from "@/components/admin/DropsSourceInfo";
import { DiscoverMoreDrops } from "@/components/admin/DiscoverMoreDrops";
import { RdapLookupCachePanel } from "@/components/admin/RdapLookupCachePanel";
import { DropsSchedulePanel } from "@/components/admin/DropsSchedulePanel";
import { DropsVisibilityRulesPanel } from "@/components/admin/DropsVisibilityRulesPanel";
import { DropsAutoApprovePanel } from "@/components/admin/DropsAutoApprovePanel";
import { DropsRenormalizePanel } from "@/components/admin/DropsRenormalizePanel";
import { DropsFeedScannerPanel } from "@/components/admin/DropsFeedScannerPanel";
import { DropSourcesPanel } from "@/components/admin/DropSourcesPanel";
import { DropSourceCredentialsPanel } from "@/components/admin/DropSourceCredentialsPanel";
import { CzdsOnboardingWizard } from "@/components/admin/CzdsOnboardingWizard";

import { DefaultRegistrarPanel } from "@/components/admin/DefaultRegistrarPanel";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useQuery } from "@tanstack/react-query";
import { DomainStyleEditor, type DomainStyleEditorState } from "@/components/admin/DomainStyleEditor";
import { BulkDomainStyleEditor, type BulkStyleSubmit } from "@/components/admin/BulkDomainStyleEditor";
import { BulkStyleReportDialog, type BulkStyleReport } from "@/components/admin/BulkStyleReportDialog";
import { toast } from "sonner";


import { StevieHeading } from "@/components/site/StevieHeading";
import { PageHelp } from "@/components/admin/HelpTip";
type StatusFilter = "pending" | "approved" | "rejected" | "all";
type SortKey =
  | "imported_desc"
  | "imported_asc"
  | "approved_desc"
  | "approved_asc"
  | "score_desc"
  | "score_asc"
  | "domain_asc"
  | "domain_desc"
  | "stale_clicks_no_sale";

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "imported_desc", label: "Imported · newest" },
  { value: "imported_asc", label: "Imported · oldest" },
  { value: "approved_desc", label: "Approved · newest" },
  { value: "approved_asc", label: "Approved · oldest" },
  { value: "score_desc", label: "Score · high → low" },
  { value: "score_asc", label: "Score · low → high" },
  { value: "domain_asc", label: "Domain · A → Z" },
  { value: "domain_desc", label: "Domain · Z → A" },
  { value: "stale_clicks_no_sale", label: "Stale clicks · no sale (missing postback?)" },
];


const fmtDate = (v: string | null | undefined) => {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "2-digit" });
};

const makeQuery = (status: StatusFilter) =>
  queryOptions({
    queryKey: ["dropped-domains-admin", status],
    queryFn: () => listDroppedDomainsAdmin({ data: { status, limit: 300 } }),
  });

const catsQuery = queryOptions({
  queryKey: ["domain-category-defs", "public"],
  queryFn: () => listCategoryDefs(),
});

export const Route = createFileRoute("/_authenticated/admin/drops")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Moderate drops — Domainry" }] }),
  loader: ({ context }) => Promise.all([
    context.queryClient.ensureQueryData(makeQuery("pending")),
    context.queryClient.ensureQueryData(catsQuery),
  ]),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden"
        ? "Admins only. Ask an existing admin to grant you the admin role."
        : `Failed to load: ${error.message}`}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: AdminDropsPage,
});

import { fmtMoneyOrNull as fmtMoney } from "@/lib/valuation-format";

function AdminDropsPage() {
  const [status, setStatus] = useState<StatusFilter>("pending");
  const [sortBy, setSortBy] = useState<SortKey>("imported_desc");
  const [conversionFilter, setConversionFilter] = useState<"any" | "affiliate" | "clicks_no_conv">("any");
  const [flaggedDay, setFlaggedDay] = useState<string | null>(null);
  type PostbackStatusKey = "postback_received" | "no_postback_yet" | "click_recorded";
  const [postbackStatus, setPostbackStatus] = useState<PostbackStatusKey | null>(null);
  const filterRowRef = useRef<HTMLDivElement | null>(null);
  const scrollToFilters = () => {
    requestAnimationFrame(() => {
      filterRowRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };
  const selectFlaggedDay = (date: string) => {
    setFlaggedDay(date);
    setConversionFilter("clicks_no_conv");
    setSortBy("stale_clicks_no_sale");
    setStatus("all");
    setPostbackStatus(null);
    setSelected(new Set());
    scrollToFilters();
  };
  const selectPostbackStatus = (key: PostbackStatusKey) => {
    setPostbackStatus(key);
    setStatus("all");
    setFlaggedDay(null);
    setConversionFilter("any");
    setSelected(new Set());
    scrollToFilters();
  };
  const { data } = useSuspenseQuery(makeQuery(status));
  const { data: catsData } = useSuspenseQuery(catsQuery);
  const cats = catsData.categories.length ? catsData.categories : null;
  const qc = useQueryClient();
  const setStatusFn = useServerFn(setDroppedDomainStatus);
  const setRegistrarFn = useServerFn(setDroppedDomainRegistrar);
  const setStyleFn = useServerFn(setDroppedDomainStyleOverride);
  const bulkStyleFn = useServerFn(bulkSetDroppedDomainStyleOverride);
  const refreshValuationsFn = useServerFn(refreshValuations);
  const refreshAvailabilityFn = useServerFn(refreshDroppedDomainsAvailability);
  const retryFailedAgesFn = useServerFn(retryFailedRegisteredAt);
  const retryRdapFn = useServerFn(retryRdapForIds);
  const bulkAffiliateFn = useServerFn(bulkSetDroppedDomainAffiliate);
  const deleteFn = useServerFn(deleteDroppedDomains);
  const getAffFn = useServerFn(getAffiliateIds);
  const { data: affData } = useQuery({ queryKey: ["drops-affiliate-ids"], queryFn: () => getAffFn() });
  const configuredRegistrars = useMemo(() => {
    const s = new Set<Registrar>();
    for (const e of affData?.entries ?? []) if (e.effective) s.add(e.registrar);
    return s;
  }, [affData]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<null | { id: string; domain: string; url: string }>(null);
  const [styleEditing, setStyleEditing] = useState<DomainStyleEditorState | null>(null);
  const [bulkStyleOpen, setBulkStyleOpen] = useState(false);
  const [bulkAffOpen, setBulkAffOpen] = useState(false);
  const [bulkAff, setBulkAff] = useState<{ mode: "template" | "clear" | "none"; template: string; registrar: Registrar | "none" }>({ mode: "none", template: "", registrar: "none" });
  const [busy, setBusy] = useState(false);
  const [clicksDrawer, setClicksDrawer] = useState<{ domain: string } | null>(null);
  const [bulkReport, setBulkReport] = useState<BulkStyleReport | null>(null);
  const [ageBusy, setAgeBusy] = useState(false);
  const [ageLast, setAgeLast] = useState<
    | null
    | { at: number; ok: true; checked: number; taken: number; skipped: number; cached?: number; deferred?: number }
    | { at: number; ok: false; error: string }
  >(null);
  const [retryAgesLast, setRetryAgesLast] = useState<
    | null
    | {
        at: number;
        attempted: number;
        updated: number;
        stillMissing: number;
        deferred: number;
        topErrors: Array<{ reason: string; count: number }>;
        tldBreakdown: Array<{
          tld: string;
          attempts: number;
          ok: number;
          fail: number;
          redirects: number;
          statuses: Record<string, number>;
          endpoints: Record<string, number>;
          sampleErrors: string[];
        }>;
        domains: Array<{
          id: string;
          domain: string;
          outcome: "updated" | "still_missing";
          registered_at: string | null;
          status: string | null;
          error: string | null;
          attempted_at: string | null;
        }>;
      }
  >(null);
  const [rdapRefreshingId, setRdapRefreshingId] = useState<string | null>(null);

  const refreshRdapForDomain = async (id: string, domain: string) => {
    setRdapRefreshingId(id);
    try {
      const res = await retryRdapFn({ data: { ids: [id] } });
      await qc.invalidateQueries();
      const deferred = res.deferred ?? 0;
      if (deferred > 0) {
        toast.info(`${domain}: deferred (RDAP cooldown active for this TLD)`);
      } else {
        toast.success(`${domain}: RDAP refreshed`);
      }
    } catch (e) {
      toast.error(`${domain}: ${e instanceof Error ? e.message : "RDAP refresh failed"}`);
    } finally {
      setRdapRefreshingId(null);
    }
  };



  const rawDomains = data.domains;
  const domains = useMemo(() => {
    let arr = [...rawDomains];
    if (conversionFilter === "affiliate") {
      arr = arr.filter((d) => d.affiliate_confirmed);
    } else if (conversionFilter === "clicks_no_conv") {
      arr = arr.filter((d) => (d.click_count ?? 0) > 0 && (d.conversion_count ?? 0) === 0);
    }
    if (flaggedDay) {
      arr = arr.filter((d) => {
        if (!d.last_clicked_at) return false;
        if ((d.click_count ?? 0) === 0 || (d.conversion_count ?? 0) > 0) return false;
        const iso = new Date(d.last_clicked_at).toISOString().slice(0, 10);
        return iso === flaggedDay;
      });
    }
    if (postbackStatus === "postback_received") {
      arr = arr.filter((d) => d.affiliate_confirmed);
    } else if (postbackStatus === "no_postback_yet") {
      arr = arr.filter((d) => (d.conversion_count ?? 0) > 0 && !d.affiliate_confirmed);
    } else if (postbackStatus === "click_recorded") {
      arr = arr.filter((d) => (d.click_count ?? 0) > 0 && (d.conversion_count ?? 0) === 0);
    }
    const t = (v: string | null | undefined) => (v ? new Date(v).getTime() : 0);
    switch (sortBy) {
      case "imported_asc": arr.sort((a, b) => t(a.seen_at) - t(b.seen_at)); break;
      case "imported_desc": arr.sort((a, b) => t(b.seen_at) - t(a.seen_at)); break;
      case "approved_asc": arr.sort((a, b) => t(a.reviewed_at) - t(b.reviewed_at)); break;
      case "approved_desc": arr.sort((a, b) => t(b.reviewed_at) - t(a.reviewed_at)); break;
      case "score_asc": arr.sort((a, b) => (a.score ?? 0) - (b.score ?? 0)); break;
      case "score_desc": arr.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)); break;
      case "domain_asc": arr.sort((a, b) => a.domain.localeCompare(b.domain)); break;
      case "domain_desc": arr.sort((a, b) => b.domain.localeCompare(a.domain)); break;
      case "stale_clicks_no_sale": {
        // Highlight drops with clicks but no conversion, ordered by longest time since last click.
        arr = arr
          .filter((d) => (d.click_count ?? 0) > 0 && (d.conversion_count ?? 0) === 0 && d.last_clicked_at)
          .sort((a, b) => t(a.last_clicked_at) - t(b.last_clicked_at));
        break;
      }
    }
    return arr;
  }, [rawDomains, sortBy, conversionFilter, flaggedDay, postbackStatus]);
  const allSelected = domains.length > 0 && selected.size === domains.length;

  const toggle = (id: string) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  };

  const [refreshing, setRefreshing] = useState(false);
  const [importingNow, setImportingNow] = useState(false);
  const runImportNow = useServerFn(runDropsImportNow);
  const handleImportNow = async () => {
    setImportingNow(true);
    try {
      const res = await runImportNow();
      await invalidateAll();
      toast.success(
        `Imported ${res.new_count} new · ${res.updated_count} refreshed`,
        { description: `Scanned ${res.scanned} candidates, considered top ${res.considered}.` },
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Import failed");
    } finally {
      setImportingNow(false);
    }
  };

  // Force a refetch (not just mark stale) so admins see fresh rows immediately
  // after cron runs, moderation edits, or upstream Humbleworth updates. We use
  // refetchQueries with type:'active' rather than invalidateQueries because the
  // latter can no-op silently when a query is considered fresh under the
  // current staleTime, which is what "the drops aren't refreshing anymore"
  // looked like from the admin's side.
  const invalidateAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        qc.refetchQueries({ queryKey: ["dropped-domains-admin"], type: "active" }),
        qc.invalidateQueries({ queryKey: ["dropped-domains"] }),
      ]);
    } finally {
      setRefreshing(false);
    }
  };


  const act = async (ids: string[], next: "approved" | "rejected" | "pending") => {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await setStatusFn({ data: { ids, status: next } });
      toast.success(`${ids.length} ${next}`);
      setSelected(new Set());
      await invalidateAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const del = async (ids: string[], label?: string) => {
    if (ids.length === 0) return;
    const target = label ?? (ids.length === 1 ? "this domain" : `${ids.length} domains`);
    if (!window.confirm(`Permanently delete ${target}? This cannot be undone.`)) return;
    setBusy(true);
    try {
      const res = await deleteFn({ data: { ids } });
      toast.success(`Deleted ${res.deleted} domain${res.deleted === 1 ? "" : "s"}`);
      setSelected((s) => {
        const n = new Set(s);
        for (const id of ids) n.delete(id);
        return n;
      });
      await invalidateAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  };

  const selectedIds = useMemo(() => [...selected], [selected]);

  const changeRegistrar = async (id: string, next: Registrar) => {
    setBusy(true);
    try {
      await setRegistrarFn({ data: { id, registrar: next } });
      toast.success(`Registrar → ${next}`);
      await invalidateAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const saveOverride = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      await setRegistrarFn({
        data: {
          id: editing.id,
          registrar: (domains.find((x) => x.id === editing.id)?.registrar ?? "namecheap") as Registrar,
          affiliate_override_url: editing.url.trim() ? editing.url.trim() : null,
        },
      });
      toast.success("Override saved");
      setEditing(null);
      await invalidateAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const saveStyleOverride = async (id: string, override: StyleOverridePayload | null) => {
    setBusy(true);
    try {
      await setStyleFn({ data: { id, style_override: override } });
      toast.success(override ? "Style saved" : "Style cleared");
      setStyleEditing(null);
      await invalidateAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const submitBulkStyle = async ({ mode, patch }: BulkStyleSubmit) => {
    if (selected.size === 0) return;
    setBusy(true);
    try {
      const res = await bulkStyleFn({ data: { ids: [...selected], mode, patch } });
      const failed = res.counts.failed;
      const changed = res.updated;
      if (failed > 0) {
        toast.error(`${changed} updated, ${failed} failed — see report`);
      } else {
        toast.success(
          mode === "clear"
            ? `Cleared style on ${changed} domain${changed === 1 ? "" : "s"}`
            : `Applied style to ${changed} domain${changed === 1 ? "" : "s"}`,
        );
      }
      setBulkReport({ mode, counts: res.counts, results: res.results });
      setBulkStyleOpen(false);
      setSelected(new Set());
      await invalidateAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const submitBulkAffiliate = async () => {
    if (selected.size === 0) return;
    const payload: {
      ids: string[];
      registrar?: Registrar;
      affiliate_mode?: "template" | "clear";
      template?: string;
    } = { ids: [...selected] };
    if (bulkAff.registrar !== "none") payload.registrar = bulkAff.registrar;
    if (bulkAff.mode === "clear") payload.affiliate_mode = "clear";
    if (bulkAff.mode === "template") {
      if (!bulkAff.template.trim()) {
        toast.error("Enter an affiliate URL template");
        return;
      }
      payload.affiliate_mode = "template";
      payload.template = bulkAff.template.trim();
    }
    if (!payload.registrar && !payload.affiliate_mode) {
      toast.error("Nothing to change");
      return;
    }
    setBusy(true);
    try {
      const res = await bulkAffiliateFn({ data: payload });
      if (res.failed > 0) {
        toast.error(`${res.updated} updated, ${res.failed} failed`);
        console.warn("Bulk affiliate errors:", res.errors);
      } else {
        toast.success(`Updated ${res.updated} domain${res.updated === 1 ? "" : "s"}`);
      }
      setBulkAffOpen(false);
      setSelected(new Set());
      setBulkAff({ mode: "none", template: "", registrar: "none" });
      await invalidateAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };


  const refreshValues = async () => {
    const ids = selected.size > 0 ? [...selected] : domains.map((d) => d.id);
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const res = await refreshValuationsFn({ data: { ids } });
      if (res.fallback) {
        toast.warning(res.warning ?? `Humbleworth is unavailable, so backup estimates were used for ${res.updated} domain${res.updated === 1 ? "" : "s"}.`);
      } else {
        toast.success(`Valuations updated for ${res.updated} domain${res.updated === 1 ? "" : "s"}`);
      }
      await invalidateAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const refreshAges = async () => {
    setAgeBusy(true);
    try {
      const res = await refreshAvailabilityFn({ data: { limit: 200 } });
      setAgeLast({ at: Date.now(), ok: true, checked: res.checked, taken: res.taken, skipped: res.skipped, cached: res.cached, deferred: res.deferred });
      const deferred = res.deferred ? ` · ${res.deferred} deferred` : "";
      toast.success(`Checked ${res.checked} domain${res.checked === 1 ? "" : "s"} · ${res.taken} taken, ${res.skipped} skipped${deferred}`);
      await invalidateAll();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed";
      setAgeLast({ at: Date.now(), ok: false, error: msg });
      toast.error(msg);
    } finally {
      setAgeBusy(false);
    }
  };

  const retryFailedAges = async () => {
    setAgeBusy(true);
    try {
      const res = await retryFailedAgesFn({ data: { limit: 200 } });
      setAgeLast({ at: Date.now(), ok: true, checked: res.checked, taken: res.taken, skipped: res.skipped, cached: res.cached, deferred: res.deferred });
      setRetryAgesLast({
        at: Date.now(),
        attempted: res.attempted,
        updated: res.updated,
        stillMissing: res.stillMissing,
        deferred: res.deferred,
        topErrors: res.topErrors,
        tldBreakdown: res.tldBreakdown ?? [],
        domains: res.domains ?? [],
      });
      if (res.attempted === 0) {
        toast.success("No domains missing a registration date — nothing to retry.");
      } else {
        toast.success(
          `Retry complete · ${res.updated} updated · ${res.stillMissing} still missing`,
        );
      }
      await invalidateAll();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed";
      setAgeLast({ at: Date.now(), ok: false, error: msg });
      toast.error(msg);
    } finally {
      setAgeBusy(false);
    }
  };



  const failedIds = useMemo(
    () =>
      domains
        .filter(
          (d) =>
            !!d.valuation_updated_at &&
            d.valuation_marketplace == null &&
            d.valuation_auction == null &&
            d.valuation_brokerage == null,
        )
        .map((d) => d.id),
    [domains],
  );

  const missingAgeCount = useMemo(
    () => domains.filter((d) => !(d as { registered_at?: string | null }).registered_at).length,
    [domains],
  );

  const retryFailed = async () => {
    if (failedIds.length === 0) return;
    setBusy(true);
    try {
      const res = await refreshValuationsFn({ data: { ids: failedIds } });
      if (res.fallback) {
        toast.warning(res.warning ?? "Humbleworth is unavailable, so backup estimates were used.");
      } else {
        toast.success(
          res.updated > 0
            ? `Recovered ${res.updated} of ${failedIds.length} failed valuation${failedIds.length === 1 ? "" : "s"}`
            : "Humbleworth still returned no estimates.",
        );
      }
      await invalidateAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Retry failed");
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    setBusy(true);
    try {
      const res = await listDroppedDomainsAdmin({ data: { status: "approved", limit: 500 } });
      const rows = res.domains;
      const header = [
        "domain","tld","length","score","is_dictionary_word","status",
        "registrar","affiliate_override_url","register_url",
        "valuation_marketplace","valuation_auction","valuation_brokerage","valuation_updated_at",
        "seen_at","reviewed_at",
        "click_count","last_clicked_at",
        "conversion_count","conversion_revenue_usd",
        "affiliate_confirmed","latest_affiliate_ref","latest_affiliate_ref_at",
      ];
      const esc = (v: unknown) => {
        const s = v == null ? "" : String(v);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = [header.join(",")];
      for (const r of rows) {
        lines.push([
          r.domain, r.tld, r.length, r.score, r.is_dictionary_word, r.status,
          r.registrar, r.affiliate_override_url ?? "", r.register_url,
          r.valuation_marketplace ?? "", r.valuation_auction ?? "", r.valuation_brokerage ?? "",
          r.valuation_updated_at ?? "", r.seen_at, r.reviewed_at ?? "",
          r.click_count ?? 0, r.last_clicked_at ?? "",
          r.conversion_count ?? 0,
          r.conversion_revenue_cents != null ? (r.conversion_revenue_cents / 100).toFixed(2) : "0.00",
          r.affiliate_confirmed ? "true" : "false",
          r.latest_affiliate_ref ?? "",
          r.latest_affiliate_ref_at ?? "",
        ].map(esc).join(","));
      }
      const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `approved-drops-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${rows.length} approved domains`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <SiteHeader />
      <section>
        <div className="mx-auto max-w-7xl px-4 pb-8 pt-16 md:px-8 md:pt-24">
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">
            Moderation
          </p>
          <div className="flex items-center gap-1"><StevieHeading as="h1" title="Approve dropped domains" className="mt-4 text-3xl md:text-5xl" /><PageHelp>Review, approve, delete and schedule imports of dropped domains. Sorting, bulk actions, RDAP tools, and per-domain click/conversion analytics live here.</PageHelp></div>
          <p className="mt-3 max-w-xl text-sm text-muted-foreground">
            Scraped names default to pending. Approve the good ones to publish them on{" "}
            <span className="font-mono">/drops</span>.
          </p>
        </div>
      </section>

      <section>
        <div className="mx-auto max-w-7xl px-4 pb-24 md:px-8">
          <DefaultRegistrarPanel />

          <IdentityPreviewPanel categories={cats} />

          <DropsSchedulePanel />

          <DropsVisibilityRulesPanel />

          <DropsAutoApprovePanel />

          <DropSourcesPanel />
          <CzdsOnboardingWizard />
          <div className="flex justify-end">
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/czds-status">View CZDS status →</Link>
            </Button>
          </div>
          <DropSourceCredentialsPanel />


          <DropsFeedScannerPanel />

          <DropsRenormalizePanel />

















          {flaggedDay && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              <span>
                Filtered to drops flagged for <span className="font-medium">missing postbacks</span> on{" "}
                <span className="font-mono">{flaggedDay}</span>
              </span>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setFlaggedDay(null)}>
                <XCircle className="mr-1 h-3 w-3" /> Clear day filter
              </Button>
            </div>
          )}

          {postbackStatus && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-sky-500/40 bg-sky-500/10 p-2 text-xs">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-500" />
              <span>
                Filtered by postback status:{" "}
                <span className="font-medium">
                  {postbackStatus === "postback_received"
                    ? "Postback received"
                    : postbackStatus === "no_postback_yet"
                      ? "No postback yet"
                      : "Click recorded"}
                </span>
              </span>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setPostbackStatus(null)}>
                <XCircle className="mr-1 h-3 w-3" /> Clear status filter
              </Button>
            </div>
          )}

          <div ref={filterRowRef} className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Tabs value={status} onValueChange={(v) => { setStatus(v as StatusFilter); setSelected(new Set()); }}>
                <TabsList>
                  <TabsTrigger value="pending">Pending</TabsTrigger>
                  <TabsTrigger value="approved">Approved</TabsTrigger>
                  <TabsTrigger value="rejected">Rejected</TabsTrigger>
                  <TabsTrigger value="all">All</TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="flex items-center gap-1.5">
                <Label htmlFor="drops-sort" className="text-[10px] uppercase tracking-widest text-muted-foreground">Sort</Label>
                <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortKey)}>
                  <SelectTrigger id="drops-sort" className="h-8 w-[210px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SORT_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-1.5">
                <Label htmlFor="drops-conv" className="text-[10px] uppercase tracking-widest text-muted-foreground">Conversions</Label>
                <Select value={conversionFilter} onValueChange={(v) => { setConversionFilter(v as typeof conversionFilter); setSelected(new Set()); }}>
                  <SelectTrigger id="drops-conv" className="h-8 w-[220px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">Any conversion state</SelectItem>
                    <SelectItem value="affiliate">Affiliate-attributed sales only</SelectItem>
                    <SelectItem value="clicks_no_conv">Clicks, no conversion yet</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="w-full text-xs text-muted-foreground sm:w-auto">
                {selected.size} selected · {domains.length} shown
              </span>
              {/* Primary actions — full-width on mobile for easy tapping */}
              <Button
                size="default"
                variant="default"
                disabled={importingNow}
                onClick={() => { void handleImportNow(); }}
                title="Run the automated scrape + store job now and report how many new domains were added"
                className="flex-1 min-h-11 sm:flex-none sm:h-8 sm:min-h-0 sm:text-xs"
              >
                {importingNow ? <Loader2 className="mr-1 h-4 w-4 animate-spin sm:h-3 sm:w-3" /> : <DownloadCloud className="mr-1 h-4 w-4 sm:h-3 sm:w-3" />}
                {importingNow ? "Importing…" : "Import drops now"}
              </Button>
              <Button
                size="default"
                variant="outline"
                disabled={refreshing}
                onClick={() => { void invalidateAll().then(() => toast.success("Drops refreshed")); }}
                className="flex-1 min-h-11 sm:flex-none sm:h-8 sm:min-h-0 sm:text-xs"
              >
                {refreshing ? <Loader2 className="mr-1 h-4 w-4 animate-spin sm:h-3 sm:w-3" /> : <RefreshCw className="mr-1 h-4 w-4 sm:h-3 sm:w-3" />}
                {refreshing ? "Refreshing…" : "Refresh"}
              </Button>
              <DropsSourceInfo />
              <DiscoverMoreDrops onImported={() => { void invalidateAll(); }} />




              <Button size="sm" variant="outline" disabled={busy || domains.length === 0} onClick={refreshValues} title={selected.size > 0 ? `Re-fetch Humbleworth valuations for ${selected.size} selected domain${selected.size === 1 ? "" : "s"}` : `Re-fetch Humbleworth valuations for all ${domains.length} visible domain${domains.length === 1 ? "" : "s"}`}>
                <Gauge className="mr-1 h-3 w-3" />
                {busy ? "Updating…" : selected.size > 0 ? `Update valuations (${selected.size})` : `Update valuations (${domains.length})`}
              </Button>
              <div className="flex flex-col items-start gap-0.5">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={ageBusy || busy || domains.length === 0}
                  onClick={refreshAges}
                  title="Run RDAP check to populate registration dates (ages)"
                >
                  {ageBusy ? (
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1 h-3 w-3" />
                  )}
                  {ageBusy ? "Checking ages…" : "Refresh ages"}
                </Button>
                {ageLast && (
                  <span
                    className={`text-[10px] leading-tight ${ageLast.ok ? "text-muted-foreground" : "text-red-500"}`}
                    title={new Date(ageLast.at).toLocaleString()}
                  >
                    {ageLast.ok
                      ? `Last: ${new Date(ageLast.at).toLocaleTimeString()} · ${ageLast.checked} checked${ageLast.deferred ? ` · ${ageLast.deferred} deferred` : ""}`
                      : `Failed ${new Date(ageLast.at).toLocaleTimeString()}: ${ageLast.error}`}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={ageBusy || busy || missingAgeCount === 0}
                  onClick={retryFailedAges}
                  className="border-amber-500/40 text-amber-600/90 hover:bg-amber-500/10 hover:text-amber-600 dark:text-amber-400/90 dark:hover:text-amber-400"
                  title={
                    missingAgeCount === 0
                      ? "No visible domains are missing a registration date"
                      : `Re-run RDAP for ${missingAgeCount} domain${missingAgeCount === 1 ? "" : "s"} whose registration date is still unknown`
                  }
                >
                  {ageBusy ? (
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1 h-3 w-3" />
                  )}
                  Retry failed ages ({missingAgeCount})
                </Button>
                {ageBusy ? (
                  <Badge variant="outline" className="h-5 border-amber-500/40 text-[10px] text-amber-600 dark:text-amber-400">
                    Running…
                  </Badge>
                ) : retryAgesLast ? (
                  <>
                    <Badge
                      variant="outline"
                      className="h-5 border-emerald-500/40 text-[10px] text-emerald-600 dark:text-emerald-400"
                      title="Domains that now have a registration date after this run"
                    >
                      +{retryAgesLast.updated} updated
                    </Badge>
                    {retryAgesLast.stillMissing > 0 && (
                      <Badge
                        variant="outline"
                        className="h-5 border-red-500/40 text-[10px] text-red-500"
                        title="Domains still missing a registration date"
                      >
                        {retryAgesLast.stillMissing} still missing
                      </Badge>
                    )}
                  </>
                ) : null}
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || failedIds.length === 0}
                onClick={retryFailed}
                className="border-red-500/40 text-red-500/90 hover:bg-red-500/10 hover:text-red-500"
                title={`Re-fetch ${failedIds.length} domain${failedIds.length === 1 ? "" : "s"} that returned no Humbleworth estimate`}
              >
                <TrendingUp className="mr-1 h-3 w-3" />
                Retry failed ({failedIds.length})
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={exportCsv}>
                <Download className="mr-1 h-3 w-3" /> CSV
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || selected.size === 0}
                onClick={() => setBulkStyleOpen(true)}
              >
                <Palette className="mr-1 h-3 w-3" /> Bulk style
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || selected.size === 0}
                onClick={() => setBulkAffOpen(true)}
              >
                <Link2 className="mr-1 h-3 w-3" /> Bulk affiliate
              </Button>



              <Button size="sm" disabled={busy || selected.size === 0} onClick={() => act(selectedIds, "approved")}>
                <Check className="mr-1 h-3 w-3" /> Approve
              </Button>
              <Button size="sm" variant="destructive" disabled={busy || selected.size === 0} onClick={() => act(selectedIds, "rejected")}>
                <X className="mr-1 h-3 w-3" /> Reject
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy || selected.size === 0}
                onClick={() => del(selectedIds)}
                title="Permanently delete selected domains"
              >
                <Trash2 className="mr-1 h-3 w-3" /> Delete ({selected.size})
              </Button>
            </div>
          </div>

          {retryAgesLast && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <RefreshCw className="h-3.5 w-3.5 text-amber-500" />
                  <span className="font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    Last retry results
                  </span>
                  <span className="text-muted-foreground">
                    {new Date(retryAgesLast.at).toLocaleTimeString()}
                  </span>
                </div>
                <button
                  type="button"
                  className="text-[10px] uppercase tracking-wider text-muted-foreground hover:text-foreground"
                  onClick={() => setRetryAgesLast(null)}
                >
                  Dismiss
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline" className="border-hairline text-[11px]">
                  {retryAgesLast.attempted} attempted
                </Badge>
                <Badge variant="outline" className="border-emerald-500/40 text-[11px] text-emerald-600 dark:text-emerald-400">
                  {retryAgesLast.updated} updated
                </Badge>
                <Badge variant="outline" className="border-red-500/40 text-[11px] text-red-500">
                  {retryAgesLast.stillMissing} still missing
                </Badge>
                {retryAgesLast.deferred > 0 && (
                  <Badge variant="outline" className="border-hairline text-[11px] text-muted-foreground">
                    {retryAgesLast.deferred} deferred (cooldown)
                  </Badge>
                )}
              </div>
              {retryAgesLast.topErrors.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                    Top reasons still missing
                  </div>
                  <ul className="space-y-1">
                    {retryAgesLast.topErrors.map((e) => (
                      <li key={e.reason} className="flex items-center justify-between gap-3 rounded border border-hairline/60 bg-background/40 px-2 py-1">
                        <span className="truncate text-foreground/90">{e.reason}</span>
                        <span className="shrink-0 font-mono text-muted-foreground">×{e.count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {retryAgesLast.tldBreakdown.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                    Per-TLD RDAP breakdown
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px] text-[11px]">
                      <thead className="text-muted-foreground">
                        <tr className="border-b border-hairline/60">
                          <th className="py-1 pr-2 text-left font-medium">TLD</th>
                          <th className="py-1 px-2 text-right font-medium">Attempts</th>
                          <th className="py-1 px-2 text-right font-medium">OK</th>
                          <th className="py-1 px-2 text-right font-medium">Fail</th>
                          <th className="py-1 px-2 text-right font-medium">Redir</th>
                          <th className="py-1 px-2 text-left font-medium">Statuses</th>
                          <th className="py-1 px-2 text-left font-medium">Endpoints</th>
                          <th className="py-1 pl-2 text-left font-medium">Sample error</th>
                        </tr>
                      </thead>
                      <tbody>
                        {retryAgesLast.tldBreakdown.map((t) => (
                          <tr key={t.tld} className="border-b border-hairline/30 align-top">
                            <td className="py-1 pr-2 font-mono">.{t.tld}</td>
                            <td className="py-1 px-2 text-right font-mono">{t.attempts}</td>
                            <td className="py-1 px-2 text-right font-mono text-emerald-600 dark:text-emerald-400">{t.ok}</td>
                            <td className="py-1 px-2 text-right font-mono text-red-500">{t.fail}</td>
                            <td className="py-1 px-2 text-right font-mono text-muted-foreground">{t.redirects}</td>
                            <td className="py-1 px-2 font-mono text-muted-foreground">
                              {Object.entries(t.statuses).map(([k, v]) => `${k}:${v}`).join(" ")}
                            </td>
                            <td className="py-1 px-2 font-mono text-muted-foreground">
                              {Object.entries(t.endpoints).map(([k, v]) => `${k}:${v}`).join(" ")}
                            </td>
                            <td className="py-1 pl-2 text-muted-foreground">
                              {t.sampleErrors[0] ? (
                                <span title={t.sampleErrors.join("\n")}>{t.sampleErrors[0]}</span>
                              ) : (
                                <span className="opacity-50">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              {retryAgesLast.domains.length > 0 && (
                <details className="mt-3 rounded-md border border-hairline/60 bg-background/40">
                  <summary className="cursor-pointer select-none px-3 py-2 text-[11px] uppercase tracking-wider text-muted-foreground hover:bg-muted/40">
                    Per-domain outcomes ({retryAgesLast.domains.length})
                    <span className="ml-2 normal-case tracking-normal text-foreground/70">
                      · {retryAgesLast.updated} updated · {retryAgesLast.stillMissing} still missing
                    </span>
                  </summary>
                  <div className="max-h-96 overflow-auto border-t border-hairline/60">
                    <table className="w-full min-w-[560px] text-[11px]">
                      <thead className="sticky top-0 bg-background/95 text-muted-foreground backdrop-blur">
                        <tr className="border-b border-hairline/60">
                          <th className="py-1 pl-3 pr-2 text-left font-medium">Domain</th>
                          <th className="py-1 px-2 text-left font-medium">Outcome</th>
                          <th className="py-1 px-2 text-left font-medium">Registered</th>
                          <th className="py-1 px-2 text-left font-medium">Status</th>
                          <th className="py-1 px-2 text-left font-medium">Error</th>
                          <th className="py-1 pl-2 pr-3 text-left font-medium">Attempted</th>
                        </tr>
                      </thead>
                      <tbody>
                        {retryAgesLast.domains.map((d) => (
                          <tr key={d.id} className="border-b border-hairline/30 align-top">
                            <td className="py-1 pl-3 pr-2 font-mono text-foreground/90">{d.domain}</td>
                            <td className="py-1 px-2">
                              {d.outcome === "updated" ? (
                                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-600 dark:text-emerald-400">updated</span>
                              ) : (
                                <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-red-500">still missing</span>
                              )}
                            </td>
                            <td className="py-1 px-2 font-mono text-muted-foreground">
                              {d.registered_at ? new Date(d.registered_at).toISOString().slice(0, 10) : "—"}
                            </td>
                            <td className="py-1 px-2 font-mono text-muted-foreground">{d.status ?? "—"}</td>
                            <td className="py-1 px-2 text-muted-foreground">
                              {d.error ? <span title={d.error}>{d.error}</span> : <span className="opacity-50">—</span>}
                            </td>
                            <td className="py-1 pl-2 pr-3 font-mono text-muted-foreground">
                              {d.attempted_at ? new Date(d.attempted_at).toLocaleTimeString() : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </div>
          )}


          {domains.length === 0 ? (
            <div className="rounded-lg border border-dashed border-hairline p-16 text-center text-muted-foreground">
              Nothing here.
            </div>
          ) : (
            <>
              {/* Select-all row (all breakpoints) — bigger tap target on mobile */}
              <label className="mb-2 flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-xs uppercase tracking-wider text-muted-foreground hover:bg-muted/40 md:py-1">
                <Checkbox
                  checked={allSelected}
                  onCheckedChange={(c) =>
                    setSelected(c ? new Set(domains.map((d) => d.id)) : new Set())
                  }
                  className="h-5 w-5 md:h-4 md:w-4"
                />
                <span>Select all ({domains.length})</span>
              </label>


              <div className="space-y-2 md:space-y-0 md:overflow-hidden md:rounded-lg md:border md:border-hairline">
                {domains.map((d) => {
                  const est = d.valuation_marketplace ?? d.valuation_auction ?? d.valuation_brokerage;
                  return (
                    <div
                      key={d.id}
                      className="flex flex-col gap-3 rounded-lg border border-hairline bg-surface/40 p-4 md:flex-row md:items-center md:gap-3 md:rounded-none md:border-0 md:border-b md:border-hairline/60 md:bg-transparent md:px-4 md:py-3 md:last:border-b-0"
                    >
                      {/* Row 1 on mobile: checkbox + full domain (wraps if needed) */}
                      <div className="flex items-start gap-3 md:flex-1 md:min-w-0 md:items-center">
                        <Checkbox
                          checked={selected.has(d.id)}
                          onCheckedChange={() => toggle(d.id)}
                          className="mt-1 h-5 w-5 md:mt-0 md:h-4 md:w-4"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="break-all font-mono text-base md:truncate md:text-sm">{d.domain}</p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            <Badge variant="outline" className="text-[10px]">.{d.tld}</Badge>
                            <Badge variant="secondary" className="text-[10px]">{d.length} chars</Badge>
                            {d.is_dictionary_word && (
                              <Badge className="bg-brass/15 text-[10px] text-brass hover:bg-brass/20">word</Badge>
                            )}
                            {d.affiliate_override_url && (
                              <Badge variant="outline" className="text-[10px] text-brass">custom link</Badge>
                            )}
                            {d.style_override && (
                              <Badge variant="outline" className="text-[10px] text-brass">custom style</Badge>
                            )}
                            {(d as { rdap_last_status?: string | null }).rdap_last_status && (
                              <Badge
                                variant="outline"
                                className="text-[10px]"
                                title={(d as { rdap_last_error?: string | null }).rdap_last_error ?? "Latest RDAP status"}
                              >
                                RDAP {(d as { rdap_last_status?: string | null }).rdap_last_status}
                              </Badge>
                            )}
                            {d.affiliate_check && !d.affiliate_check.ok && (
                              <Badge
                                variant="destructive"
                                className="gap-1 text-[10px]"
                                title={`Missing on outbound link: ${d.affiliate_check.missing.join(", ")}`}
                              >
                                <AlertTriangle className="h-2.5 w-2.5" />
                                {d.affiliate_check.affiliateConfigured && !d.affiliate_check.affiliateDetected
                                  ? "no affiliate"
                                  : `missing ${d.affiliate_check.missing.length}`}
                              </Badge>
                            )}
                            {est != null && (
                              <Badge className="gap-1 bg-brass/15 text-[10px] text-brass hover:bg-brass/20">
                                <Gauge className="h-2.5 w-2.5" /> {fmtMoney(est)}{d.valuation_source === "domainry-fallback" ? " backup" : ""}
                              </Badge>
                            )}
                            {(d.click_count ?? 0) > 0 && (
                              <Badge
                                variant="outline"
                                className="gap-1 text-[10px]"
                                title={`${d.click_count} click${d.click_count === 1 ? "" : "s"}${d.last_clicked_at ? ` · last ${new Date(d.last_clicked_at).toLocaleString()}` : ""}`}
                              >
                                <MousePointerClick className="h-2.5 w-2.5" /> {d.click_count}
                              </Badge>
                            )}
                            {(d.conversion_count ?? 0) > 0 && (
                              <Badge
                                className="gap-1 bg-emerald-500/15 text-[10px] text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                                title={
                                  d.affiliate_confirmed
                                    ? `Affiliate-confirmed purchase${d.conversion_count === 1 ? "" : "s"}${d.conversion_revenue_cents ? ` · $${(d.conversion_revenue_cents / 100).toFixed(2)}` : ""}`
                                    : `${d.conversion_count} conversion${d.conversion_count === 1 ? "" : "s"}${d.conversion_revenue_cents ? ` · $${(d.conversion_revenue_cents / 100).toFixed(2)}` : ""}`
                                }
                              >
                                <ShieldCheck className="h-2.5 w-2.5" />
                                {d.conversion_count} sold{d.affiliate_confirmed ? " · aff" : ""}
                              </Badge>
                            )}
                            <PostbackStatusBadge
                              clickCount={d.click_count ?? 0}
                              conversionCount={d.conversion_count ?? 0}
                              affiliateConfirmed={!!d.affiliate_confirmed}
                              lastClickedAt={d.last_clicked_at ?? null}
                              latestAffiliateRef={d.latest_affiliate_ref ?? null}
                              latestAffiliateRefAt={d.latest_affiliate_ref_at ?? null}
                            />

                          </div>
                          <p className="mt-1 font-mono text-[10px] text-muted-foreground md:hidden">
                            Imported {fmtDate(d.seen_at)} · Approved {fmtDate(d.reviewed_at)}
                          </p>
                        </div>
                        <span className="font-serif text-lg text-brass md:hidden">{d.score}</span>
                      </div>

                      {/* Desktop-only cells */}
                      <span className="hidden w-16 text-right font-serif text-lg text-brass md:inline">{d.score}</span>
                      <span className="hidden w-20 text-right md:inline">
                        <Badge
                          variant={d.status === "approved" ? "default" : d.status === "rejected" ? "destructive" : "outline"}
                          className="text-[10px] uppercase"
                        >
                          {d.status}
                        </Badge>
                      </span>
                      <div
                        className="hidden w-28 flex-col text-right font-mono text-[10px] leading-tight text-muted-foreground md:flex"
                        title={d.seen_at ? new Date(d.seen_at).toLocaleString() : undefined}
                      >
                        <span className="uppercase tracking-widest text-[9px] text-muted-foreground/70">Imported</span>
                        <span>{fmtDate(d.seen_at)}</span>
                      </div>
                      <div
                        className="hidden w-28 flex-col text-right font-mono text-[10px] leading-tight text-muted-foreground md:flex"
                        title={d.reviewed_at ? new Date(d.reviewed_at).toLocaleString() : undefined}
                      >
                        <span className="uppercase tracking-widest text-[9px] text-muted-foreground/70">Approved</span>
                        <span>{fmtDate(d.reviewed_at)}</span>
                      </div>

                      {/* Row 2 on mobile: status + registrar + actions */}
                      <div className="flex flex-wrap items-center gap-2 md:contents">
                        <Badge
                          variant={d.status === "approved" ? "default" : d.status === "rejected" ? "destructive" : "outline"}
                          className="text-[10px] uppercase md:hidden"
                        >
                          {d.status}
                        </Badge>

                        <div className="w-36">
                          <Select
                            value={d.registrar}
                            onValueChange={(v) => changeRegistrar(d.id, v as Registrar)}
                            disabled={busy}
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {REGISTRARS.map((r) => {
                                const has = configuredRegistrars.has(r.id);
                                return (
                                  <SelectItem key={r.id} value={r.id} disabled={!has && r.id !== d.registrar}>
                                    {r.label}{!has && <span className="ml-2 text-[10px] text-muted-foreground">(no code)</span>}
                                  </SelectItem>
                                );
                              })}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="ml-auto flex items-center gap-1 md:ml-0 md:w-36 md:justify-end">
                          <Button
                            size="icon"
                            variant="ghost"
                            title={`View clicks (${d.click_count ?? 0})`}
                            onClick={() => setClicksDrawer({ domain: d.domain })}
                          >
                            <List className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            title="Custom style (icon, font, colour)"
                            onClick={() => setStyleEditing({ id: d.id, domain: d.domain, override: d.style_override ?? null })}
                          >
                            <Palette className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            title="Custom affiliate URL"
                            onClick={() => setEditing({ id: d.id, domain: d.domain, url: d.affiliate_override_url ?? "" })}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button size="icon" variant="ghost" asChild title="Preview outbound link">
                            <a href={d.register_url} target="_blank" rel="noopener noreferrer">
                              <ExternalLink className="h-4 w-4" />
                            </a>
                          </Button>
                          {d.status !== "approved" && (
                            <Button size="icon" variant="ghost" disabled={busy} onClick={() => act([d.id], "approved")}>
                              <Check className="h-4 w-4 text-emerald-500" />
                            </Button>
                          )}
                          {d.status !== "rejected" && (
                            <Button size="icon" variant="ghost" disabled={busy} onClick={() => act([d.id], "rejected")}>
                              <X className="h-4 w-4 text-red-500" />
                            </Button>
                          )}
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={busy || rdapRefreshingId === d.id}
                            title={`Refresh registration date for ${d.domain}`}
                            onClick={() => refreshRdapForDomain(d.id, d.domain)}
                          >
                            {rdapRefreshingId === d.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <RefreshCw className="h-4 w-4 text-sky-500" />
                            )}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={busy}
                            title={`Delete ${d.domain}`}
                            onClick={() => del([d.id], d.domain)}
                          >
                            <Trash2 className="h-4 w-4 text-red-500" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {busy && (
            <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> Working…
            </div>
          )}

          <div className="mt-10 space-y-6">
            <AvailabilityFailuresPanel />
            <PostbackSummaryPanel
              onSelectDay={selectFlaggedDay}
              selectedDay={flaggedDay}
              onSelectStatus={selectPostbackStatus}
              selectedStatus={postbackStatus}
            />
            <RdapCircuitBreakerPanel />
            <RdapLookupCachePanel />
          </div>


        </div>
      </section>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Custom affiliate URL</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Overrides the registrar-based link for <span className="font-mono">{editing?.domain}</span>. Tracking
              params (utm_source, utm_medium, utm_campaign) are appended automatically.
            </p>
            <div className="space-y-2">
              <Label htmlFor="override-url">Full URL</Label>
              <Input
                id="override-url"
                placeholder="https://…"
                value={editing?.url ?? ""}
                onChange={(e) => setEditing((s) => (s ? { ...s, url: e.target.value } : s))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
            <Button
              variant="outline"
              onClick={() => setEditing((s) => (s ? { ...s, url: "" } : s))}
            >
              Clear
            </Button>
            <Button disabled={busy} onClick={saveOverride}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ClicksDrawer
        domain={clicksDrawer?.domain ?? null}
        onClose={() => setClicksDrawer(null)}
      />


      <DomainStyleEditor
        state={styleEditing}
        busy={busy}
        onClose={() => setStyleEditing(null)}
        onSave={saveStyleOverride}
      />

      <BulkDomainStyleEditor
        open={bulkStyleOpen}
        count={selected.size}
        sampleDomains={domains.filter((d) => selected.has(d.id)).map((d) => d.domain)}
        busy={busy}
        onClose={() => setBulkStyleOpen(false)}
        onSubmit={submitBulkStyle}
      />

      <BulkStyleReportDialog
        report={bulkReport}
        onClose={() => setBulkReport(null)}
        onCopy={() => toast.success("Report copied to clipboard")}
        onOpenEditor={(row) => {
          const match = domains.find((d) => d.id === row.id);
          if (!match) {
            toast.error(`${row.domain} is no longer in the current view`);
            return;
          }
          setBulkReport(null);
          setStyleEditing({ id: match.id, domain: match.domain, override: match.style_override ?? null });
        }}
      />

      <Dialog open={bulkAffOpen} onOpenChange={(o) => !o && setBulkAffOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bulk affiliate settings</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Apply to <span className="font-mono">{selected.size}</span> selected domain{selected.size === 1 ? "" : "s"}.
              Leave a field on "No change" to keep it as-is.
            </p>

            <div className="space-y-2">
              <Label>Registrar</Label>
              <Select
                value={bulkAff.registrar}
                onValueChange={(v) => setBulkAff((s) => ({ ...s, registrar: v as Registrar | "none" }))}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No change</SelectItem>
                  {REGISTRARS.map((r) => {
                    const has = configuredRegistrars.has(r.id);
                    return (
                      <SelectItem key={r.id} value={r.id} disabled={!has}>
                        {r.label}{!has && <span className="ml-2 text-[10px] text-muted-foreground">(no affiliate code)</span>}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Custom affiliate URL</Label>
              <Select
                value={bulkAff.mode}
                onValueChange={(v) => setBulkAff((s) => ({ ...s, mode: v as "template" | "clear" | "none" }))}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No change</SelectItem>
                  <SelectItem value="template">Set from template…</SelectItem>
                  <SelectItem value="clear">Clear override (use registrar default)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {bulkAff.mode === "template" && (
              <div className="space-y-2">
                <Label htmlFor="bulk-aff-template">URL template</Label>
                <Input
                  id="bulk-aff-template"
                  placeholder="https://partner.example.com/buy?d={domain}&aff=123"
                  value={bulkAff.template}
                  onChange={(e) => setBulkAff((s) => ({ ...s, template: e.target.value }))}
                />
                <p className="text-xs text-muted-foreground">
                  Use <span className="font-mono">{"{domain}"}</span> as a placeholder. If omitted, the domain is appended as <span className="font-mono">?domain=…</span>.
                  Tracking params (utm_*) are appended automatically at click time.
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setBulkAffOpen(false)}>Cancel</Button>
            <Button disabled={busy || selected.size === 0} onClick={submitBulkAffiliate}>
              Apply to {selected.size}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SiteFooter />
    </div>
  );
}

function ClicksDrawer({ domain, onClose }: { domain: string | null; onClose: () => void }) {
  const open = !!domain;
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["drop-clicks", domain],
    queryFn: () => listDropClicksForDomain({ data: { domain: domain!, limit: 50 } }),
    enabled: open,
    staleTime: 30_000,
  });
  const clicks = data?.clicks ?? [];
  const conversions = clicks.filter((c) => c.converted);
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full sm:max-w-xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="font-mono text-base">{domain}</SheetTitle>
          <SheetDescription>
            Last 50 click events{clicks.length > 0 ? ` · ${clicks.length} shown · ${conversions.length} converted` : ""}
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground">Click log</span>
            <Button size="sm" variant="ghost" disabled={isFetching} onClick={() => void refetch()}>
              {isFetching ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
              Refresh
            </Button>
          </div>
          {isLoading && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> Loading clicks…
            </div>
          )}
          {isError && (
            <div className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
              {error instanceof Error ? error.message : "Failed to load clicks"}
            </div>
          )}
          {!isLoading && !isError && clicks.length === 0 && (
            <p className="text-xs text-muted-foreground">No clicks recorded yet.</p>
          )}
          <ul className="space-y-2">
            {clicks.map((c) => {
              let meta: unknown = null;
              if (c.conversion_meta_json) {
                try { meta = JSON.parse(c.conversion_meta_json); } catch { meta = c.conversion_meta_json; }
              }
              return (
                <li key={c.id} className="rounded border border-border/60 bg-muted/20 p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px]">{new Date(c.created_at).toLocaleString()}</span>
                    {c.registrar && (
                      <Badge variant="outline" className="text-[10px]">{c.registrar}</Badge>
                    )}
                    {c.converted ? (
                      <Badge className="gap-1 bg-emerald-500/15 text-[10px] text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">
                        <ShieldCheck className="h-2.5 w-2.5" />
                        {c.conversion_external_ref ? "sold · aff" : "sold"}
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-[10px]">click</Badge>
                    )}
                  </div>
                  <dl className="mt-2 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-[11px]">
                    <dt className="text-muted-foreground">Target</dt>
                    <dd className="break-all">
                      <a href={c.target_url} target="_blank" rel="noopener noreferrer" className="text-brass hover:underline">
                        {c.target_url}
                      </a>
                    </dd>
                    <dt className="text-muted-foreground">Referrer</dt>
                    <dd className="break-all">{c.referrer ?? <span className="text-muted-foreground">—</span>}</dd>
                    <dt className="text-muted-foreground">User agent</dt>
                    <dd className="break-all font-mono text-[10px]">{c.user_agent ?? <span className="text-muted-foreground">—</span>}</dd>
                    <dt className="text-muted-foreground">IP hash</dt>
                    <dd className="break-all font-mono text-[10px]">{c.ip_hash ?? <span className="text-muted-foreground">—</span>}</dd>
                    {c.converted && (
                      <>
                        <dt className="text-muted-foreground">Converted at</dt>
                        <dd>{c.converted_at ? new Date(c.converted_at).toLocaleString() : "—"}</dd>
                        <dt className="text-muted-foreground">Amount</dt>
                        <dd>
                          {c.conversion_amount_cents != null
                            ? `${(c.conversion_amount_cents / 100).toFixed(2)} ${c.conversion_currency ?? "USD"}`
                            : "—"}
                        </dd>
                        <dt className="text-muted-foreground">External ref</dt>
                        <dd className="break-all font-mono text-[10px]">
                          {c.conversion_external_ref ?? <span className="text-muted-foreground">—</span>}
                        </dd>
                        {meta != null && (
                          <>
                            <dt className="text-muted-foreground">Meta</dt>
                            <dd>
                              <pre className="max-h-40 overflow-auto rounded bg-background/60 p-2 font-mono text-[10px]">
                                {typeof meta === "string" ? meta : JSON.stringify(meta, null, 2)}
                              </pre>
                            </dd>
                          </>
                        )}
                      </>
                    )}
                  </dl>
                </li>
              );
            })}
          </ul>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function PostbackStatusBadge({
  clickCount,
  conversionCount,
  affiliateConfirmed,
  lastClickedAt,
  latestAffiliateRef,
  latestAffiliateRefAt,
}: {
  clickCount: number;
  conversionCount: number;
  affiliateConfirmed: boolean;
  lastClickedAt: string | null;
  latestAffiliateRef: string | null;
  latestAffiliateRefAt: string | null;
}) {
  // Determine one of three states. Sold rows split into "postback received"
  // (affiliate-confirmed) vs "no postback yet" (conversion recorded internally
  // but no matching registrar postback). Rows with clicks but no conversion
  // are "click recorded".
  let state:
    | { key: "postback_received"; label: string; title: string; body: string; className: string; Icon: typeof ShieldCheck }
    | { key: "no_postback_yet"; label: string; title: string; body: string; className: string; Icon: typeof ShieldCheck }
    | { key: "click_recorded"; label: string; title: string; body: string; className: string; Icon: typeof ShieldCheck }
    | null = null;

  if (conversionCount > 0 && affiliateConfirmed) {
    state = {
      key: "postback_received",
      label: "Postback received",
      title: "Postback received",
      body: `Registrar affiliate postback matched this drop${
        latestAffiliateRef ? ` (ref ${latestAffiliateRef})` : ""
      }${latestAffiliateRefAt ? ` on ${new Date(latestAffiliateRefAt).toLocaleString()}` : ""}.`,
      className:
        "bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300 border-emerald-500/30",
      Icon: ShieldCheck,
    };
  } else if (conversionCount > 0 && !affiliateConfirmed) {
    state = {
      key: "no_postback_yet",
      label: "No postback yet",
      title: "No postback yet",
      body: "Conversion recorded internally, but no matching registrar affiliate postback has been received. Check that the outbound link carries the affiliate ID and that the registrar postback is configured.",
      className:
        "bg-amber-500/15 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300 border-amber-500/30",
      Icon: CircleAlert,
    };
  } else if (clickCount > 0 && conversionCount === 0) {
    state = {
      key: "click_recorded",
      label: "Click recorded",
      title: "Click recorded",
      body: `Outbound click${clickCount === 1 ? "" : "s"} tracked${
        lastClickedAt ? ` (last ${new Date(lastClickedAt).toLocaleString()})` : ""
      }. No conversion or postback has arrived yet.`,
      className:
        "bg-sky-500/15 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300 border-sky-500/30",
      Icon: CircleDashed,
    };
  }

  if (!state) return null;
  const { label, title, body, className, Icon } = state;
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge className={`gap-1 border text-[10px] ${className}`}>
            <Icon className="h-2.5 w-2.5" /> {label}
          </Badge>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs">
          <p className="text-xs font-semibold">{title}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{body}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

type PostbackStatusRowKey = "postback_received" | "no_postback_yet" | "click_recorded";
function PostbackSummaryPanel({
  onSelectDay,
  selectedDay,
  onSelectStatus,
  selectedStatus,
}: {
  onSelectDay: (date: string) => void;
  selectedDay: string | null;
  onSelectStatus: (key: PostbackStatusRowKey) => void;
  selectedStatus: PostbackStatusRowKey | null;
}) {
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["drops-postback-summary", 14],
    queryFn: () => getDropsPostbackSummary({ data: { days: 14 } }),
    staleTime: 60_000,
  });

  const maxMissing = Math.max(1, ...(data?.per_day.map((d) => d.missing) ?? [0]));

  return (
    <div className="mb-6 rounded-lg border border-border/60 bg-muted/20 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-serif text-lg">Postback health</h3>
          <p className="text-xs text-muted-foreground">
            Drops flagged for missing affiliate postbacks over the last {data?.window_days ?? 14} days,
            with lifetime totals for recovered vs outstanding conversions.
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={() => void refetch()} disabled={isFetching}>
          {isFetching ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
          Refresh
        </Button>
      </div>

      {isLoading && (
        <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> Loading summary…
        </div>
      )}
      {isError && (
        <div className="mt-3 rounded border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
          {error instanceof Error ? error.message : "Failed to load"}
        </div>
      )}

      {data && (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-md border border-border/60 bg-background/40 p-3">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                Flagged (last {data.window_days}d)
              </p>
              <p className="mt-1 font-serif text-2xl text-amber-500">{data.total_missing_in_window}</p>
              <p className="text-[10px] text-muted-foreground">
                distinct domains × days missing a postback
              </p>
            </div>
            <div className="rounded-md border border-border/60 bg-background/40 p-3">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                Recovered (all time)
              </p>
              <p className="mt-1 font-serif text-2xl text-emerald-500">{data.total_recovered_all_time}</p>
              <p className="text-[10px] text-muted-foreground">
                conversions with matched affiliate ref
              </p>
            </div>
            <div className="rounded-md border border-border/60 bg-background/40 p-3">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                Outstanding (all time)
              </p>
              <p className="mt-1 font-serif text-2xl text-muted-foreground">{data.total_outstanding_all_time}</p>
              <p className="text-[10px] text-muted-foreground">
                still awaiting a registrar postback
              </p>
            </div>
          </div>

          <div className="mt-4">
            <p className="mb-1 text-[10px] uppercase tracking-widest text-muted-foreground">
              Missing postbacks per day
            </p>
            <div className="flex items-end gap-1 h-20">
              {data.per_day.map((d) => {
                const h = (d.missing / maxMissing) * 100;
                const isSelected = selectedDay === d.date;
                const disabled = d.missing === 0;
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => !disabled && onSelectDay(d.date)}
                    disabled={disabled}
                    aria-label={`Filter drops table to ${d.missing} flagged missing postback${d.missing === 1 ? "" : "s"} on ${d.date}`}
                    className={`group relative flex-1 rounded-sm transition-colors ${
                      disabled
                        ? "bg-muted/40 cursor-not-allowed"
                        : isSelected
                          ? "bg-amber-500 ring-2 ring-amber-400 ring-offset-1 ring-offset-background cursor-pointer"
                          : "bg-amber-500/70 hover:bg-amber-500 cursor-pointer"
                    }`}
                    style={{ height: `${Math.max(h, d.missing > 0 ? 6 : 2)}%`, minHeight: 2 }}
                    title={disabled ? `${d.date}: none flagged` : `${d.date}: ${d.missing} flagged — click to filter`}
                  >
                    <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-background px-1 py-0.5 text-[9px] opacity-0 shadow group-hover:opacity-100">
                      {d.date} · {d.missing}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mt-1 flex justify-between text-[9px] text-muted-foreground">
              <span>{data.per_day[0]?.date}</span>
              <span>{data.per_day[data.per_day.length - 1]?.date}</span>
            </div>
          </div>

          <div className="mt-4">
            <p className="mb-2 text-[10px] uppercase tracking-widest text-muted-foreground">
              By postback status (all time)
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              {([
                {
                  key: "postback_received",
                  label: "Postback received",
                  dot: "bg-emerald-500",
                  s: data.status_breakdown.postback_received,
                  hint: "Affiliate-confirmed conversions",
                },
                {
                  key: "no_postback_yet",
                  label: "No postback yet",
                  dot: "bg-amber-500",
                  s: data.status_breakdown.no_postback_yet,
                  hint: "Converted internally, awaiting registrar postback",
                },
                {
                  key: "click_recorded",
                  label: "Click recorded",
                  dot: "bg-sky-500",
                  s: data.status_breakdown.click_recorded,
                  hint: "Clicked out, no conversion yet",
                },
              ] as const).map((row) => {
                const isSelected = selectedStatus === row.key;
                const disabled = row.s.count === 0;
                return (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => !disabled && onSelectStatus(row.key)}
                    disabled={disabled}
                    aria-pressed={isSelected}
                    title={disabled ? "No rows in this status" : `Filter drops table to ${row.label}`}
                    className={`text-left rounded-md border p-3 transition-colors ${
                      disabled
                        ? "border-border/60 bg-background/40 cursor-not-allowed opacity-60"
                        : isSelected
                          ? "border-primary bg-primary/5 ring-2 ring-primary/40 cursor-pointer"
                          : "border-border/60 bg-background/40 hover:border-primary/60 hover:bg-primary/5 cursor-pointer"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className={`inline-block h-2 w-2 rounded-full ${row.dot}`} />
                      <span className="text-xs">{row.label}</span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between">
                      <span className="font-serif text-xl">{row.s.count.toLocaleString()}</span>
                      {"revenue_cents" in row.s && row.key !== "click_recorded" && (
                        <span className="text-xs text-muted-foreground">
                          ${(row.s.revenue_cents / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">{row.hint}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

