import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useSuspenseQuery, useQuery, useMutation, useQueryClient, queryOptions } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Sparkles, Timer, Gauge, ShoppingCart, Crown, History, Search, Loader2, TrendingUp, RefreshCw, CheckCircle2, MousePointerClick, Copy, LifeBuoy, Info } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { listDroppedDomains, listDropHistory, listValuationHistory, requestValuations, getDomainRdapDiagnostics, autoRefreshExpiredAges, publicRefreshDrops, getPublicDropsRefreshStatus } from "@/lib/dropped-domains.functions";
import { getPageVisibility } from "@/lib/visibility.functions";
import { ComingSoon } from "@/components/site/ComingSoon";
import { getAvailabilityCronActive, setAvailabilityCronActive } from "@/lib/cron-health.functions";
import { listMyDropConversions, type DropConversionSummary } from "@/lib/drop-conversions.functions";
import { useSession } from "@/lib/session";
import { beginRetry } from "@/lib/retry-logger";
import { withCorrelationOverride } from "@/lib/correlation-middleware";
import { submitIssueReport } from "@/lib/issue-reports.functions";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";


import { listCategoryDefs } from "@/lib/domain-categories.functions";
import { identityForDomain, type CategoryDef, type DomainIdentity } from "@/lib/domain-category";
import { DomainLogo } from "@/components/DomainLogo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { sldLength } from "@/lib/sld";
import { traceDelay } from "@/lib/trace-delay";
import { instrumentLoader } from "@/lib/loader-logger";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { DropFavoriteButton } from "@/components/drops/DropFavoriteButton";
import { AvailabilityChip } from "@/components/site/AvailabilityChip";
import { fmtMoney } from "@/lib/valuation-format";


import { getSeoOverride, type SeoOverride } from "@/lib/seo-overrides.functions";
import { buildSeoHead } from "@/lib/seo-head";

const MAX_DROPS_LIMIT = 5000;
const DEFAULT_DROPS_LIMIT = MAX_DROPS_LIMIT;

const dropsSearchSchema = z.object({
  q: fallback(z.string(), "").default(""),
  page: fallback(z.number().int(), 1).default(1),
  limit: fallback(z.number().int().min(1).max(MAX_DROPS_LIMIT), DEFAULT_DROPS_LIMIT).default(DEFAULT_DROPS_LIMIT),
});

const dropsQuery = (limit: number) => queryOptions({
  queryKey: ["dropped-domains", limit],
  queryFn: () => listDroppedDomains({ data: { limit } }),
});
const catsQuery = queryOptions({
  queryKey: ["domain-categories", "public"],
  queryFn: () => listCategoryDefs(),
  staleTime: 5 * 60_000,
});
const dropsSeoQuery = queryOptions({
  queryKey: ["seo-override", "route", "/drops"],
  queryFn: () => getSeoOverride({ data: { scope: "route", key: "/drops" } }),
  staleTime: 60_000,
});

export const Route = createFileRoute("/drops")({
  head: ({ loaderData }) => {
    const seo = (loaderData as { seo?: SeoOverride | null } | undefined)?.seo ?? null;
    return buildSeoHead({
      url: "https://domainry.app/drops",
      override: seo,
      defaults: {
        title: "Domain drops — domains let go today | Domainry",
        description:
          "The freshest domain drops on the web. Browse domains let go by their previous owners today — short, brandable .com, .io, .ai and .co names with valuations, quality scores and daily updates.",
        ogTitle: "Domain drops & domains let go — Domainry",
        ogDescription:
          "Curated daily list of domain drops. See the best domains let go right now, with valuations and one-click registration.",
        keywords:
          "domain drops, domains let go, dropped domains, expiring domains, deleted domains, expired domain names",
      },
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "Domain drops — domains let go today",
          description:
            "Daily list of expiring and dropped domain names, curated with valuations and quality scores.",
          url: "https://domainry.app/drops",
        },
        {
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: "https://domainry.app/" },
            { "@type": "ListItem", position: 2, name: "Drops", item: "https://domainry.app/drops" },
          ],
        },
      ],
    });
  },
  validateSearch: zodValidator(dropsSearchSchema),
  loaderDeps: ({ search }) => ({ q: search.q, page: search.page, limit: search.limit }),
  loader: async ({
    context,
    deps,
  }: {
    context: { queryClient: import("@tanstack/react-query").QueryClient };
    deps: { q: string; page: number; limit: number };
  }) => {
    let sessionHash: string | null = null;
    if (typeof window === "undefined") {
      try {
        const { getLoaderSessionHash } = await import("@/lib/session-hash.functions");
        sessionHash = await getLoaderSessionHash();
      } catch {
        sessionHash = null;
      }
    }
    const result = await instrumentLoader(
      "/drops",
      () =>
        Promise.all([
          context.queryClient.ensureQueryData(dropsQuery(deps.limit)),
          context.queryClient.ensureQueryData(catsQuery),
          context.queryClient.ensureQueryData(dropsSeoQuery),
        ]),
      {
        qLength: deps.q.length,
        page: deps.page,
        limit: deps.limit,
        sessionHash,
        signedIn: sessionHash !== null,
      },
    );
    return { ...result, seo: result.data[2] as SeoOverride | null };
  },
  errorComponent: ({ error, reset }) => <DropsErrorPage error={error} reset={reset} />,
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  pendingComponent: DropsPendingSkeleton,
  pendingMs: 200,
  component: DropsGate,
});

function DropsGate() {
  const { data: vis } = useQuery({
    queryKey: ["page-visibility", "drops"],
    queryFn: () => getPageVisibility({ data: { page: "drops" } }),
    staleTime: 30_000,
  });
  if (vis && !vis.pageEnabled) {
    return (
      <div className="min-h-screen flex flex-col">
        <SiteHeader />
        <main className="flex-1">
          <ComingSoon
            title={vis.pagePlaceholder.title}
            message={vis.pagePlaceholder.message}
            graphic={vis.pagePlaceholder.graphic}
            label="Drops page coming soon"
          />
        </main>
        <SiteFooter />
      </div>
    );
  }
  return <DropsPage />;
}

function DropCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex h-full min-h-[340px] flex-col rounded-lg border border-border/60 bg-card/40 p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="h-4 w-20 animate-pulse rounded bg-muted/60" />
        <div className="h-4 w-12 animate-pulse rounded bg-muted/60" />
      </div>
      <div className="mt-6 flex flex-1 items-center justify-center">
        <div className="h-16 w-16 animate-pulse rounded-full bg-muted/50" />
      </div>
      <div className="mt-6 flex justify-center">
        <div className="h-6 w-40 animate-pulse rounded bg-muted/60" />
      </div>
      <div className="mt-3 flex justify-center gap-2">
        <div className="h-3 w-16 animate-pulse rounded bg-muted/50" />
        <div className="h-3 w-16 animate-pulse rounded bg-muted/50" />
      </div>
      <div className="mt-auto pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="h-5 w-20 animate-pulse rounded bg-muted/60" />
          <div className="h-5 w-16 animate-pulse rounded bg-muted/60" />
        </div>
        <div className="mt-3 h-9 w-full animate-pulse rounded-md bg-muted/60" />
      </div>
    </div>
  );
}

function DropsPendingSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 md:px-8">
      <div className="mb-6 h-8 w-48 animate-pulse rounded bg-muted/60" />
      <div
        className="grid gap-3 md:grid-cols-2 lg:grid-cols-3"
        role="status"
        aria-label="Loading dropped domains"
      >
        {Array.from({ length: 9 }).map((_, i) => (
          <DropCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}


function DropsErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const correlationId = (error as Error & { correlationId?: string }).correlationId;

  // Exponential backoff: 2s, 4s, 8s, 16s, 30s (cap). Prevents users from
  // hammering the loader when the upstream is genuinely down.
  const cooldownRemainingMs = Math.max(0, cooldownUntil - now);
  const disabled = retrying || cooldownRemainingMs > 0;

  useEffect(() => {
    if (cooldownRemainingMs <= 0) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [cooldownRemainingMs]);

  const handleRetry = async () => {
    if (disabled) return;
    setRetrying(true);
    const nextAttempt = attempts + 1;
    // Trace this retry end-to-end: emit structured client log, and pin the
    // attemptId as the correlation header for every server-fn call made
    // during `router.invalidate()` so server-side loader logs join up.
    const trace = beginRetry("/drops", nextAttempt, correlationId ?? null, {
      cooldownMsPlanned: Math.min(30_000, 2_000 * 2 ** (nextAttempt - 1)),
    });
    let succeeded = false;
    try {
      await withCorrelationOverride(trace.attemptId, async () => {
        await router.invalidate();
      });
      succeeded = true;
      reset();
      trace.succeeded();
    } catch (err) {
      trace.failed(err);
      throw err;
    } finally {
      if (succeeded) {
        // Loader recovered — wipe backoff so a future failure starts at 2s.
        setAttempts(0);
        setCooldownUntil(0);
        setNow(Date.now());
      } else {
        setAttempts(nextAttempt);
        const delayMs = Math.min(30_000, 2_000 * 2 ** (nextAttempt - 1));
        setCooldownUntil(Date.now() + delayMs);
        setNow(Date.now());
      }
      setRetrying(false);
    }
  };



  const label = retrying
    ? "Retrying…"
    : cooldownRemainingMs > 0
      ? `Try again in ${Math.ceil(cooldownRemainingMs / 1000)}s`
      : "Try again";

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1 flex items-center justify-center px-6 py-20">
        <div className="max-w-md w-full text-center space-y-6 rounded-2xl border border-border/60 bg-card/60 backdrop-blur p-10 shadow-sm">
          <div className="mx-auto w-14 h-14 rounded-full bg-destructive/10 flex items-center justify-center">
            <Timer className="w-7 h-7 text-destructive" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight">The drop board hit a snag</h1>
            <p className="text-sm text-muted-foreground">
              We couldn't fetch the latest dropped domains. This is usually temporary — give it another try in a moment.
            </p>
            {error?.message ? (
              <p className="text-xs text-muted-foreground/70 font-mono break-all pt-2">{error.message}</p>
            ) : null}
            {correlationId ? (
              <div className="pt-2 space-y-2">
                <p className="text-xs text-muted-foreground">
                  If this keeps happening, contact support and share the reference below so we can trace it.
                </p>
                <div className="flex items-center justify-center gap-2">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground/60">Reference</span>
                  <code className="font-mono text-xs px-2 py-1 rounded bg-muted/60 break-all">{correlationId}</code>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(correlationId);
                        toast.success("Correlation ID copied");
                      } catch {
                        toast.error("Copy failed");
                      }
                    }}
                  >
                    <Copy className="w-3.5 h-3.5 mr-1" /> Copy
                  </Button>
                </div>
              </div>
            ) : null}
            {attempts > 0 ? (
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground/50 pt-1">
                Retry {attempts} · backoff up to 30s
              </p>
            ) : null}
          </div>
          <div className="flex items-center justify-center gap-3 flex-wrap">
            <Button onClick={handleRetry} disabled={disabled}>
              {retrying ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
              {label}
            </Button>
            <ReportIssueButton correlationId={correlationId ?? null} errorMessage={error?.message ?? null} />
            <Button variant="outline" asChild>
              <Link to="/">Back home</Link>
            </Button>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function ReportIssueButton({
  correlationId,
  errorMessage,
}: {
  correlationId: string | null;
  errorMessage: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const submit = useServerFn(submitIssueReport);
  const mutation = useMutation({
    mutationFn: () =>
      submit({
        data: {
          route: "/drops",
          correlationId: correlationId ?? undefined,
          message: message.trim(),
          contactEmail: email.trim() || undefined,
          errorMessage: errorMessage ?? undefined,
          url: typeof window !== "undefined" ? window.location.href : undefined,
        },
      }),
    onSuccess: () => {
      toast.success("Thanks — we've received your report");
      setOpen(false);
      setMessage("");
      setEmail("");
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : "Failed to send report");
    },
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !mutation.isPending && setOpen(o)}>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <LifeBuoy className="w-4 h-4 mr-2" /> Report this issue
      </Button>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Report this issue</DialogTitle>
          <DialogDescription>
            Tell us what happened. We'll include the reference ID below so we can trace it.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {correlationId ? (
            <div className="text-xs text-muted-foreground">
              <span className="uppercase tracking-wider mr-2">Reference</span>
              <code className="font-mono px-1.5 py-0.5 rounded bg-muted/60 break-all">{correlationId}</code>
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="report-message">What went wrong?</Label>
            <Textarea
              id="report-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe what you were doing when this happened…"
              rows={4}
              maxLength={4000}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="report-email">Email (optional)</Label>
            <Input
              id="report-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              maxLength={320}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || message.trim().length === 0}
          >
            {mutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
            Send report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


export type Drop = Awaited<ReturnType<typeof listDroppedDomains>>["domains"][number];

function DropsPage() {
  const { limit } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: seoOverride } = useQuery(dropsSeoQuery);
  const { data } = useSuspenseQuery(dropsQuery(limit));
  const { data: catsData } = useSuspenseQuery(catsQuery);
  const cats = catsData.categories.length ? catsData.categories : null;
  const domains = data.domains;
  const [q, setQ] = useState("");
  const [tld, setTld] = useState<string>("all");
  const [category, setCategory] = useState<string>("all");
  const [availability, setAvailability] = useState<string>("all");
  const [sort, setSort] = useState<string>("score_desc");
  const [minLen, setMinLen] = useState<string>("");
  const [maxLen, setMaxLen] = useState<string>("");
  const [minAge, setMinAge] = useState<string>("");
  const [maxAge, setMaxAge] = useState<string>("");
  const [minRegYear, setMinRegYear] = useState<string>("");
  const [maxRegYear, setMaxRegYear] = useState<string>("");
  const [knownAgeOnly, setKnownAgeOnly] = useState<boolean>(false);
  const [customLimit, setCustomLimit] = useState(() => String(limit));
  const [visibleCount, setVisibleCount] = useState(100);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const [autoRefreshAges, setAutoRefreshAges] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("drops.autoRefreshAges") === "1";
  });
  const [autoRefreshedAt, setAutoRefreshedAt] = useState<string | null>(null);
  const [availabilityAnnouncement, setAvailabilityAnnouncement] = useState<string>("");
  const prevAvailableRef = useRef<Set<string> | null>(null);
  const queryClientAuto = useQueryClient();
  const autoRefreshFn = useServerFn(autoRefreshExpiredAges);
  const autoRefreshMutation = useMutation({
    mutationFn: () => autoRefreshFn({ data: { limit: 40 } }),
    onSuccess: async (res) => {
      const label = res.checked > 0
        ? `Refreshed ${res.checked} expired age${res.checked === 1 ? "" : "s"}`
        : "All ages within cache TTL — no refresh needed";
      setAutoRefreshedAt(new Date().toISOString());
      if (res.checked > 0) {
        await queryClientAuto.invalidateQueries({ queryKey: ["dropped-domains"] });
      }
      toast.success(label);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Auto-refresh failed"),
  });
  const autoRefreshRan = useRef(false);

  // "Check for new drops" — public, rate-limited scrape trigger.
  const refreshEnabledQuery = useQuery({
    queryKey: ["public-drops-refresh-status"],
    queryFn: () => getPublicDropsRefreshStatus(),
    staleTime: 60_000,
  });
  const refreshEnabled = refreshEnabledQuery.data?.enabled !== false;
  const [newDomainSet, setNewDomainSet] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      const raw = window.sessionStorage.getItem("drops.newDomains");
      if (!raw) return new Set();
      return new Set(JSON.parse(raw) as string[]);
    } catch { return new Set(); }
  });
  const [lastPublicRefreshAt, setLastPublicRefreshAt] = useState<number>(() => {
    if (typeof window === "undefined") return 0;
    return Number(window.localStorage.getItem("drops.publicRefresh.last") || "0");
  });
  const publicRefreshFn = useServerFn(publicRefreshDrops);
  const publicRefreshMutation = useMutation({
    mutationFn: () => publicRefreshFn(),
    onSuccess: async (res) => {
      window.localStorage.setItem("drops.publicRefresh.last", String(Date.now()));
      setLastPublicRefreshAt(Date.now());
      if (res.new_count > 0) {
        const merged = new Set(newDomainSet);
        for (const d of res.new_domains) merged.add(d.toLowerCase());
        setNewDomainSet(merged);
        try { window.sessionStorage.setItem("drops.newDomains", JSON.stringify([...merged])); } catch {}
        toast.success(`Found ${res.new_count} new domain${res.new_count === 1 ? "" : "s"} — look for the green NEW ribbon.`);
        await queryClientAuto.invalidateQueries({ queryKey: ["dropped-domains"] });
      } else {
        toast.info("No new drops this round — try again in a little while.");
      }
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Refresh failed."),
  });
  // Client cooldown mirrors the server's 5-min per-IP limit so the button
  // visibly locks instead of surfacing a rate-limit error.
  const PUBLIC_REFRESH_COOLDOWN_MS = 5 * 60_000;
  const [nowTick, setNowTick] = useState(0);
  useEffect(() => {
    const i = window.setInterval(() => setNowTick((n) => n + 1), 15_000);
    return () => window.clearInterval(i);
  }, []);
  const cooldownRemaining = Math.max(0, lastPublicRefreshAt + PUBLIC_REFRESH_COOLDOWN_MS - Date.now());
  void nowTick; // keep re-render dependency


  // Periodic availability refresh while the tab is open.
  // - Fires once on mount (respecting a 1-hour per-browser cooldown so a
  //   rapid reload storm can't hammer RDAP).
  // - Then every 15 minutes while the toggle stays on and the tab is visible.
  // - Also re-fires when the tab returns to the foreground after being
  //   hidden for more than 15 minutes.
  const AUTO_REFRESH_INTERVAL_MS = 15 * 60_000;
  const AUTO_REFRESH_COOLDOWN_MS = 15 * 60_000;
  useEffect(() => {
    if (!autoRefreshAges) return;
    const tryRefresh = (opts: { respectStartupCooldown?: boolean } = {}) => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const last = Number(window.localStorage.getItem("drops.autoRefreshAges.last") || "0");
      const cooldown = opts.respectStartupCooldown ? 60 * 60_000 : AUTO_REFRESH_COOLDOWN_MS;
      if (Date.now() - last < cooldown) return;
      window.localStorage.setItem("drops.autoRefreshAges.last", String(Date.now()));
      autoRefreshMutation.mutate();
    };
    if (!autoRefreshRan.current) {
      autoRefreshRan.current = true;
      tryRefresh({ respectStartupCooldown: true });
    }
    const interval = window.setInterval(() => tryRefresh(), AUTO_REFRESH_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") tryRefresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // Intentionally excluding the mutation identity to avoid retriggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefreshAges]);

  // Announce green-dot availability changes to screen readers whenever the
  // domains list refreshes (auto-refresh, cron invalidation, manual retry).
  useEffect(() => {
    const currentAvailable = new Set(
      domains.filter((d) => d.is_available === true).map((d) => d.domain),
    );
    const prev = prevAvailableRef.current;
    prevAvailableRef.current = currentAvailable;
    if (prev === null) return; // Skip initial render — nothing changed yet.

    const newlyAvailable: string[] = [];
    const noLongerAvailable: string[] = [];
    currentAvailable.forEach((d) => { if (!prev.has(d)) newlyAvailable.push(d); });
    prev.forEach((d) => { if (!currentAvailable.has(d)) noLongerAvailable.push(d); });
    if (newlyAvailable.length === 0 && noLongerAvailable.length === 0) return;

    const parts: string[] = [];
    if (newlyAvailable.length > 0) {
      const sample = newlyAvailable.slice(0, 3).join(", ");
      const extra = newlyAvailable.length > 3 ? ` and ${newlyAvailable.length - 3} more` : "";
      parts.push(
        `${newlyAvailable.length} domain${newlyAvailable.length === 1 ? "" : "s"} now available to register: ${sample}${extra}.`,
      );
    }
    if (noLongerAvailable.length > 0) {
      parts.push(
        `${noLongerAvailable.length} domain${noLongerAvailable.length === 1 ? "" : "s"} no longer available.`,
      );
    }
    // Reset first so identical repeated messages are still re-announced.
    setAvailabilityAnnouncement("");
    const id = window.setTimeout(() => setAvailabilityAnnouncement(parts.join(" ")), 50);
    return () => window.clearTimeout(id);
  }, [domains]);


  // Admin: reflect and control the pg_cron availability job state.
  // Requires an authenticated session — otherwise the protected server fn 401s.
  const { user: cronSessionUser } = useSession();
  const getCronActive = useServerFn(getAvailabilityCronActive);
  const setCronActive = useServerFn(setAvailabilityCronActive);
  const cronStateQuery = useQuery({
    queryKey: ["availability-cron-active", cronSessionUser?.id ?? null],
    queryFn: () => getCronActive(),
    retry: false,
    staleTime: 30_000,
    enabled: !!cronSessionUser,
  });
  const isAdmin = cronStateQuery.data?.isAdmin ?? false;
  const cronActive = cronStateQuery.data?.active ?? null;
  const cronMutation = useMutation({
    mutationFn: (active: boolean) => setCronActive({ data: { active } }),
    onSuccess: (res) => {
      queryClientAuto.setQueryData(["availability-cron-active"], { active: res.active, isAdmin: true });
      toast.success(`Availability cron ${res.active ? "enabled" : "disabled"}`);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to update cron"),
  });


  const sldLenOf = (d: Drop) => sldLength(d.domain, d.tld);
  const ageYearsOf = (d: Drop) => {
    const iso = (d as { registered_at?: string | null }).registered_at;
    if (!iso) return null;
    const regYear = new Date(iso).getUTCFullYear();
    if (!Number.isFinite(regYear)) return null;
    const age = new Date().getUTCFullYear() - regYear;
    return age < 0 ? null : age;
  };

  const identityMap = useMemo(() => {
    const map = new Map<string, DomainIdentity>();
    for (const d of domains) {
      map.set(d.id, identityForDomain(d.domain, d.style_override, cats));
    }
    return map;
  }, [domains, cats]);

  // Signed-in users: fetch their own click/conversion history so we can render
  // a per-card "Click tracked" / "Purchase confirmed" badge.
  const { user } = useSession();
  const conversionsFn = useServerFn(listMyDropConversions);
  const conversionsQuery = useQuery({
    queryKey: ["my-drop-conversions", user?.id ?? null],
    queryFn: () => conversionsFn(),
    enabled: !!user,
    staleTime: 30_000,
    retry: false,
  });
  const conversionMap = useMemo(() => {
    const map = new Map<string, DropConversionSummary>();
    for (const s of conversionsQuery.data?.summaries ?? []) {
      map.set(s.domain.toLowerCase(), s);
    }
    return map;
  }, [conversionsQuery.data]);

  const tldOptions = useMemo(
    () => Array.from(new Set(domains.map((d) => d.tld).filter(Boolean))).sort(),
    [domains],
  );
  const categoryOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const d of domains) {
      const id = identityMap.get(d.id);
      if (id) seen.set(id.category, id.categoryLabel);
    }
    return Array.from(seen.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [domains, identityMap]);

  const term = q.trim().toLowerCase();
  const filtered = useMemo(() => {
    const list = domains.filter((d) => {
      const id = identityMap.get(d.id)!;
      if (term && !(
        id.category.toLowerCase().includes(term) ||
        id.categoryLabel.toLowerCase().includes(term) ||
        d.domain.toLowerCase().includes(term)
      )) return false;
      if (tld !== "all" && d.tld !== tld) return false;
      if (category !== "all" && id.category !== category) return false;
      if (availability === "available" && d.is_available === false) return false;
      if (availability === "taken" && d.is_available !== false) return false;
      if (availability === "premium" && d.is_premium !== true) return false;
      const min = minLen === "" ? null : parseInt(minLen, 10);
      const max = maxLen === "" ? null : parseInt(maxLen, 10);
      if (min !== null && !Number.isNaN(min) && sldLenOf(d) < min) return false;
      if (max !== null && !Number.isNaN(max) && sldLenOf(d) > max) return false;
      const minA = minAge === "" ? null : parseFloat(minAge);
      const maxA = maxAge === "" ? null : parseFloat(maxAge);
      const age = ageYearsOf(d);
      if (knownAgeOnly && age == null) return false;
      if (minA !== null || maxA !== null) {
        if (age == null) return false; // filtering by age hides unknown-age rows
        if (minA !== null && !Number.isNaN(minA) && age < minA) return false;
        if (maxA !== null && !Number.isNaN(maxA) && age > maxA) return false;
      }
      const minY = minRegYear === "" ? null : parseInt(minRegYear, 10);
      const maxY = maxRegYear === "" ? null : parseInt(maxRegYear, 10);
      if (minY !== null || maxY !== null) {
        const iso = (d as { registered_at?: string | null }).registered_at;
        if (!iso) return false;
        const y = new Date(iso).getUTCFullYear();
        if (!Number.isFinite(y)) return false;
        if (minY !== null && !Number.isNaN(minY) && y < minY) return false;
        if (maxY !== null && !Number.isNaN(maxY) && y > maxY) return false;
      }
      return true;
    });
    const bestVal = (d: Drop) =>
      Math.max(
        d.valuation_marketplace ?? 0,
        d.valuation_auction ?? 0,
        d.valuation_brokerage ?? 0,
      );
    const cmp: Record<string, (a: Drop, b: Drop) => number> = {
      score_desc: (a, b) => b.score - a.score,
      score_asc: (a, b) => a.score - b.score,
      valuation_desc: (a, b) => bestVal(b) - bestVal(a),
      valuation_asc: (a, b) => (bestVal(a) || Infinity) - (bestVal(b) || Infinity),
      length_asc: (a, b) => sldLenOf(a) - sldLenOf(b),
      length_desc: (a, b) => sldLenOf(b) - sldLenOf(a),
      age_desc: (a, b) => (ageYearsOf(b) ?? -1) - (ageYearsOf(a) ?? -1),
      age_asc: (a, b) => (ageYearsOf(a) ?? Infinity) - (ageYearsOf(b) ?? Infinity),
      registered_desc: (a, b) => {
        const av = a.registered_at ? Date.parse(a.registered_at) : -Infinity;
        const bv = b.registered_at ? Date.parse(b.registered_at) : -Infinity;
        return bv - av;
      },
      registered_asc: (a, b) => {
        const av = a.registered_at ? Date.parse(a.registered_at) : Infinity;
        const bv = b.registered_at ? Date.parse(b.registered_at) : Infinity;
        return av - bv;
      },
      domain_asc: (a, b) => a.domain.localeCompare(b.domain),
    };
    const sorted = [...list].sort(cmp[sort] ?? cmp.score_desc);
    // Promote NEW drops to the top regardless of chosen sort.
    const ribbonHrs = (data as { ribbon_hours?: number }).ribbon_hours ?? 24;
    const isNewFn = (d: Drop) =>
      newDomainSet.has(d.domain.toLowerCase()) || isRecentlySeen(d.seen_at, ribbonHrs);
    const news: Drop[] = [];
    const rest: Drop[] = [];
    for (const d of sorted) (isNewFn(d) ? news : rest).push(d);
    return [...news, ...rest];
  }, [domains, identityMap, term, tld, category, availability, sort, minLen, maxLen, minAge, maxAge, minRegYear, maxRegYear, knownAgeOnly, newDomainSet, data]);



  useEffect(() => {
    setVisibleCount(100);
  }, [limit, q, tld, category, availability, sort, minLen, maxLen, minAge, maxAge, minRegYear, maxRegYear, knownAgeOnly]);

  const visibleDrops = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const hasMoreVisible = visibleDrops.length < filtered.length;

  useEffect(() => {
    if (!hasMoreVisible || !loadMoreRef.current || typeof IntersectionObserver === "undefined") return;
    const el = loadMoreRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((count) => Math.min(count + 100, filtered.length));
        }
      },
      { rootMargin: "900px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [filtered.length, hasMoreVisible]);

  const updateLimit = (next: number) => {
    const safe = Math.min(Math.max(Math.trunc(next) || DEFAULT_DROPS_LIMIT, 1), MAX_DROPS_LIMIT);
    setCustomLimit(String(safe));
    void navigate({ search: (prev: { q?: string; page?: number; limit?: number }) => ({ ...prev, limit: safe, page: 1 }) });
  };

  const statusText = term
    ? `Showing ${visibleDrops.length} of ${filtered.length} domain${filtered.length === 1 ? "" : "s"} matching "${q.trim()}"`
    : `Showing ${visibleDrops.length} of ${filtered.length} loaded domain${filtered.length === 1 ? "" : "s"}`;

  const pendingIds = useMemo(
    () => filtered.filter((d) => !d.valuation_updated_at).map((d) => d.id),
    [filtered],
  );
  const failedIds = useMemo(
    () =>
      filtered
        .filter(
          (d) =>
            !!d.valuation_updated_at &&
            d.valuation_marketplace == null &&
            d.valuation_auction == null &&
            d.valuation_brokerage == null,
        )
        .map((d) => d.id),
    [filtered],
  );

  const queryClient = useQueryClient();
  const getValuations = useMutation({
    mutationFn: () => requestValuations({ data: { ids: pendingIds.slice(0, 30) } }),
    onSuccess: (res) => {
      if (res.error && !res.fallback) {
        toast.error(res.error);
      } else if (res.fallback) {
        toast.warning(res.error ?? "Humbleworth is unavailable, so backup estimates were used.");
      } else {
        toast.success(
          res.updated > 0
            ? `Fetched valuations for ${res.updated} domain${res.updated === 1 ? "" : "s"}.`
            : "No new valuations returned.",
        );
      }
      queryClient.invalidateQueries({ queryKey: ["dropped-domains"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Couldn't fetch valuations."),
  });
  const retryFailed = useMutation({
    mutationFn: () => requestValuations({ data: { ids: failedIds.slice(0, 30) } }),
    onSuccess: (res) => {
      if (res.error && !res.fallback) {
        toast.error(res.error);
      } else if (res.fallback) {
        toast.warning(res.error ?? "Humbleworth is unavailable, so backup estimates were used.");
      } else {
        toast.success(
          res.updated > 0
            ? `Recovered ${res.updated} failed valuation${res.updated === 1 ? "" : "s"}.`
            : "Humbleworth still has no estimate for those domains.",
        );
      }
      queryClient.invalidateQueries({ queryKey: ["dropped-domains"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Retry failed."),
  });

  return (
    <div>
      <a
        href="#domain-grid"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:border focus:border-brass focus:bg-background focus:px-4 focus:py-2 focus:font-mono focus:text-xs focus:uppercase focus:tracking-widest focus:text-foreground focus:shadow-lg focus:outline-none"
      >
        Skip to domain grid
      </a>
      <SiteHeader />
      <main>
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {availabilityAnnouncement}
        </div>
        <section>
          <div className="mx-auto max-w-7xl px-4 pb-8 pt-16 md:px-8 md:pt-24">
            <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">
              <Timer className="mr-1.5 inline h-3 w-3" /> Fresh drops
            </p>
            <h1 className="mt-6 max-w-3xl font-serif text-5xl leading-[1.05] tracking-tight md:text-7xl">
              {seoOverride?.h1 ? (
                seoOverride.h1
              ) : (
                <>
                  Domain drops — names the internet just{" "}
                  <span className="italic text-brass">let go.</span>
                </>
              )}
            </h1>
            <p className="mt-6 max-w-2xl text-base text-muted-foreground md:text-lg">
              {seoOverride?.intro_md ??
                "The freshest domain drops on the web, updated daily. Browse domains let go by their previous owners — curated .com, .io, .ai and .co names with valuations, quality scores and availability re-checked on a schedule."}
            </p>
          </div>
        </section>

        <section>
          <div className="mx-auto max-w-7xl px-4 pb-24 md:px-8">
            <div className="mb-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full max-w-xs">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="drops-category-search"
                    placeholder="Filter by category or domain…"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    className="pl-10"
                    aria-label="Filter drops by category or domain"
                  />
                </div>
                <Select value={sort} onValueChange={setSort}>
                  <SelectTrigger className="w-[190px]" aria-label="Sort drops"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="score_desc">Quality · high → low</SelectItem>
                    <SelectItem value="score_asc">Quality · low → high</SelectItem>
                    <SelectItem value="valuation_desc">Valuation · high → low</SelectItem>
                    <SelectItem value="valuation_asc">Valuation · low → high</SelectItem>
                    <SelectItem value="length_asc">Length · short → long</SelectItem>
                    <SelectItem value="length_desc">Length · long → short</SelectItem>
                    <SelectItem value="age_desc">Age · oldest → newest</SelectItem>
                    <SelectItem value="age_asc">Age · newest → oldest</SelectItem>
                    <SelectItem value="registered_desc">Registered · newest first</SelectItem>
                    <SelectItem value="registered_asc">Registered · oldest first</SelectItem>
                    <SelectItem value="domain_asc">Domain · A → Z</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={tld} onValueChange={setTld}>
                  <SelectTrigger className="w-[120px]" aria-label="Filter by TLD"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All TLDs</SelectItem>
                    {tldOptions.map((t) => (
                      <SelectItem key={t} value={t}>.{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger className="w-[170px]" aria-label="Filter by category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    {categoryOptions.map(([slug, label]) => (
                      <SelectItem key={slug} value={slug}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={availability} onValueChange={setAvailability}>
                  <SelectTrigger className="w-[150px]" aria-label="Filter by availability"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any status</SelectItem>
                    <SelectItem value="available">Available only</SelectItem>
                    <SelectItem value="premium">Premium only</SelectItem>
                    <SelectItem value="taken">Taken</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={limit === 100 || limit === 200 || limit === MAX_DROPS_LIMIT ? String(limit) : "custom"}
                  onValueChange={(value) => {
                    if (value === "custom") return;
                    updateLimit(Number(value));
                  }}
                >
                  <SelectTrigger className="w-[150px]" aria-label="Choose how many drops to load"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="100">Load 100</SelectItem>
                    <SelectItem value="200">Load 200</SelectItem>
                    <SelectItem value={String(MAX_DROPS_LIMIT)}>Load all</SelectItem>
                    <SelectItem value="custom">Custom</SelectItem>
                  </SelectContent>
                </Select>
                <div className="flex items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1" aria-label="Custom drops load limit">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Custom</span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_DROPS_LIMIT}
                    value={customLimit}
                    onChange={(e) => setCustomLimit(e.target.value)}
                    onBlur={() => updateLimit(Number(customLimit))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") updateLimit(Number(customLimit));
                    }}
                    className="h-7 w-20 px-1.5 text-xs"
                    aria-label="Custom number of drops to load"
                  />
                </div>
                <div className="flex items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1" aria-label="Filter by SLD length">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Len</span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={63}
                    placeholder="min"
                    value={minLen}
                    onChange={(e) => setMinLen(e.target.value)}
                    className="h-7 w-14 px-1.5 text-xs"
                    aria-label="Minimum SLD length"
                  />
                  <span className="text-muted-foreground">–</span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={63}
                    placeholder="max"
                    value={maxLen}
                    onChange={(e) => setMaxLen(e.target.value)}
                    className="h-7 w-14 px-1.5 text-xs"
                    aria-label="Maximum SLD length"
                  />
                </div>
                <div className="flex items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1" aria-label="Filter by domain age in years">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Age (yrs)</span>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={60}
                    step={0.5}
                    placeholder="min"
                    value={minAge}
                    onChange={(e) => setMinAge(e.target.value)}
                    className="h-7 w-14 px-1.5 text-xs"
                    aria-label="Minimum domain age in years"
                  />
                  <span className="text-muted-foreground">–</span>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={60}
                    step={0.5}
                    placeholder="max"
                    value={maxAge}
                    onChange={(e) => setMaxAge(e.target.value)}
                    className="h-7 w-14 px-1.5 text-xs"
                    aria-label="Maximum domain age in years"
                  />
                </div>
                <div className="flex items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1" aria-label="Filter by registration year">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Reg yr</span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1985}
                    max={new Date().getUTCFullYear()}
                    placeholder="from"
                    value={minRegYear}
                    onChange={(e) => setMinRegYear(e.target.value)}
                    className="h-7 w-16 px-1.5 text-xs"
                    aria-label="Earliest registration year"
                  />
                  <span className="text-muted-foreground">–</span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1985}
                    max={new Date().getUTCFullYear()}
                    placeholder="to"
                    value={maxRegYear}
                    onChange={(e) => setMaxRegYear(e.target.value)}
                    className="h-7 w-16 px-1.5 text-xs"
                    aria-label="Latest registration year"
                   />
                 </div>
                 <div className="flex items-center gap-1 rounded-md border border-input bg-background px-2 py-1" aria-label="Registration year presets">
                   <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground mr-1">Preset</span>
                   {(() => {
                     const y = new Date().getUTCFullYear();
                     const presets: { label: string; title: string; from: string; to: string }[] = [
                       { label: "1y", title: "Registered in the last year", from: String(y - 1), to: String(y) },
                       { label: "5y", title: "Registered in the last 5 years", from: String(y - 5), to: String(y) },
                       { label: "10y", title: "Registered in the last 10 years", from: String(y - 10), to: String(y) },
                       { label: ">10y", title: "Registered more than 10 years ago", from: "1985", to: String(y - 10) },
                       { label: ">20y", title: "Registered more than 20 years ago", from: "1985", to: String(y - 20) },
                       { label: "Pre-2000", title: "Registered before 2000", from: "1985", to: "1999" },
                     ];
                     return presets.map((p) => {
                       const active = minRegYear === p.from && maxRegYear === p.to;
                       return (
                         <button
                           key={p.label}
                           type="button"
                           title={p.title}
                           onClick={() => { setMinRegYear(p.from); setMaxRegYear(p.to); }}
                           className={`h-6 rounded px-1.5 text-[10px] font-mono uppercase tracking-wider transition-colors ${active ? "bg-primary text-primary-foreground" : "bg-muted/40 text-muted-foreground hover:bg-muted"}`}
                           aria-pressed={active}
                         >
                           {p.label}
                         </button>
                       );
                     });
                   })()}
                 </div>
                <label className="flex items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1 text-xs cursor-pointer select-none" title="Hide domains where the registration date (age) is unknown">
                  <input
                    type="checkbox"
                    checked={knownAgeOnly}
                    onChange={(e) => setKnownAgeOnly(e.target.checked)}
                    className="h-3.5 w-3.5 accent-current"
                    aria-label="Only show domains with known age"
                  />
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Known age only</span>
                </label>
                <label
                  className="flex items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1 text-xs cursor-pointer select-none"
                  title={
                    isAdmin
                      ? "Enables/disables the server-side pg_cron availability job immediately"
                      : "On load, re-check ages for domains whose cache TTL has expired (rate-limited to once per hour per browser)"
                  }
                >
                  <input
                    type="checkbox"
                    checked={isAdmin ? cronActive === true : autoRefreshAges}
                    disabled={isAdmin && (cronStateQuery.isLoading || cronMutation.isPending)}
                    onChange={(e) => {
                      const next = e.target.checked;
                      if (isAdmin) {
                        cronMutation.mutate(next);
                      } else {
                        setAutoRefreshAges(next);
                        if (typeof window !== "undefined") {
                          window.localStorage.setItem("drops.autoRefreshAges", next ? "1" : "0");
                        }
                      }
                    }}
                    className="h-3.5 w-3.5 accent-current"
                    aria-label="Auto-refresh ages"
                  />
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1">
                    {(autoRefreshMutation.isPending || cronMutation.isPending) ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                    ) : (
                      <RefreshCw className="h-3 w-3" aria-hidden />
                    )}
                    Auto-refresh ages
                    {isAdmin && cronActive !== null && (
                      <Badge
                        variant="outline"
                        className={`ml-1 h-4 px-1 text-[9px] font-mono uppercase tracking-wider ${
                          cronActive
                            ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                            : "border-muted-foreground/40 text-muted-foreground"
                        }`}
                      >
                        cron {cronActive ? "on" : "off"}
                      </Badge>
                    )}
                  </span>
                </label>

                {(q || tld !== "all" || category !== "all" || availability !== "all" || sort !== "score_desc" || minLen !== "" || maxLen !== "" || minAge !== "" || maxAge !== "" || minRegYear !== "" || maxRegYear !== "" || knownAgeOnly) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { setQ(""); setTld("all"); setCategory("all"); setAvailability("all"); setSort("score_desc"); setMinLen(""); setMaxLen(""); setMinAge(""); setMaxAge(""); setMinRegYear(""); setMaxRegYear(""); setKnownAgeOnly(false); }}
                  >
                    Reset
                  </Button>
                )}
              </div>
              <p aria-live="polite" aria-atomic="true" className="text-sm text-muted-foreground">
                {statusText}
              </p>
              {isAdmin ? (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {cronStateQuery.isLoading
                    ? "Cron: loading state…"
                    : cronMutation.isPending
                      ? `Cron: ${cronActive ? "disabling" : "enabling"}…`
                      : cronActive === null
                        ? "Cron: job not found (check /admin/settings)"
                        : `Cron: check-drops-availability is ${cronActive ? "enabled" : "disabled"} (server-side pg_cron)`}
                </p>
              ) : autoRefreshAges && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {autoRefreshMutation.isPending
                    ? "Auto-refresh: checking expired ages…"
                    : autoRefreshedAt
                      ? `Auto-refresh: last run ${new Date(autoRefreshedAt).toLocaleTimeString()}`
                      : "Auto-refresh: idle (runs once per hour per browser when ages are stale)"}
                </p>
              )}

            </div>


            {/* Get valuation — public bulk fetch for domains missing Humbleworth data */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-hairline/70 bg-surface/40 px-4 py-3">
              <div className="min-w-0">
                <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-brass">
                  <TrendingUp className="mr-1 inline h-3 w-3" /> Humbleworth valuations
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {pendingIds.length > 0
                    ? `${pendingIds.length} pending${pendingIds.length > 30 ? " (30 at a time)" : ""}${failedIds.length > 0 ? ` · ${failedIds.length} failed` : ""}.`
                    : failedIds.length > 0
                      ? `${failedIds.length} domain${failedIds.length === 1 ? "" : "s"} returned no estimate — retry available.`
                      : "All visible domains have valuations."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => getValuations.mutate()}
                  disabled={getValuations.isPending || pendingIds.length === 0}
                  aria-busy={getValuations.isPending}
                  className="gap-1.5"
                >

                  {getValuations.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Gauge className="h-3.5 w-3.5" />
                  )}
                  Get valuation{pendingIds.length > 0 ? ` (${Math.min(pendingIds.length, 30)})` : ""}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => retryFailed.mutate()}
                  disabled={retryFailed.isPending || failedIds.length === 0}
                  className="gap-1.5 border-red-500/40 text-red-500/90 hover:bg-red-500/10 hover:text-red-500"
                  title="Re-fetch domains that returned no Humbleworth estimate"
                >
                  {retryFailed.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <TrendingUp className="h-3.5 w-3.5" />
                  )}
                  Retry failed{failedIds.length > 0 ? ` (${Math.min(failedIds.length, 30)})` : ""}
                </Button>
              </div>
            </div>

            {/* Public "Check for new drops" trigger — rate-limited server-side.
                Admin can hide the whole panel via /admin/drops. */}
            {refreshEnabled && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-500/30 bg-emerald-500/[0.04] px-4 py-3">
                <div className="min-w-0">
                  <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-emerald-500">
                    <Sparkles className="mr-1 inline h-3 w-3" /> Check for new drops
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Trigger a fresh scan on demand. New drops are not guaranteed each run — freshly
                    discovered names get a green NEW ribbon in the top-left corner.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void import("@/lib/analytics").then(({ trackEvent }) =>
                        trackEvent("drops_public_refresh_clicked", { source: "drops_page" }),
                      );
                      publicRefreshMutation.mutate();
                    }}
                    disabled={publicRefreshMutation.isPending || cooldownRemaining > 0}
                    className="gap-1.5 border-emerald-500/40 text-emerald-500/90 hover:bg-emerald-500/10 hover:text-emerald-500"
                    title={cooldownRemaining > 0 ? `Cooldown: ${Math.ceil(cooldownRemaining / 60_000)}m` : "Check now"}
                  >
                    {publicRefreshMutation.isPending
                      ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      : <RefreshCw className="h-3.5 w-3.5" />}
                    {cooldownRemaining > 0
                      ? `Wait ${Math.ceil(cooldownRemaining / 60_000)}m`
                      : "Check for new drops"}
                  </Button>
                </div>
              </div>
            )}



            {filtered.length === 0 ? (
              <EmptyState q={q} />
            ) : (
              <div
                id="domain-grid"
                tabIndex={-1}
                role="list"
                aria-label={`${filtered.length} dropped domain${filtered.length === 1 ? "" : "s"}. Use arrow keys to move between cards.`}
                className="grid gap-3 md:grid-cols-2 lg:grid-cols-3 focus:outline-none"
                onKeyDown={(e) => {
                  const key = e.key;
                  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
                  const grid = e.currentTarget;
                  const actions = Array.from(
                    grid.querySelectorAll<HTMLElement>("[data-drop-card-action]"),
                  );
                  if (actions.length === 0) return;
                  const active = document.activeElement as HTMLElement | null;
                  const currentIdx = active ? actions.indexOf(active.closest<HTMLElement>("[data-drop-card-action]") ?? active) : -1;
                  if (currentIdx === -1) return;
                  // Columns: infer from computed grid to keep Up/Down consistent with the visual grid.
                  const styles = window.getComputedStyle(grid);
                  const cols = styles.gridTemplateColumns.split(" ").filter(Boolean).length || 1;
                  let next = currentIdx;
                  if (key === "ArrowRight") next = Math.min(currentIdx + 1, actions.length - 1);
                  else if (key === "ArrowLeft") next = Math.max(currentIdx - 1, 0);
                  else if (key === "ArrowDown") next = Math.min(currentIdx + cols, actions.length - 1);
                  else if (key === "ArrowUp") next = Math.max(currentIdx - cols, 0);
                  else if (key === "Home") next = 0;
                  else if (key === "End") next = actions.length - 1;
                  if (next !== currentIdx) {
                    e.preventDefault();
                    actions[next]?.focus();
                  }
                }}
              >
                {visibleDrops.map((d, i) => (
                  <DropCard
                    key={d.id}
                    d={d}
                    cats={cats}
                    identity={identityMap.get(d.id)!}
                    conversion={conversionMap.get(d.domain.toLowerCase())}
                    cardIndex={i}
                    isNew={newDomainSet.has(d.domain.toLowerCase()) || isRecentlySeen(d.seen_at, (data as { ribbon_hours?: number }).ribbon_hours ?? 24)}
                  />
                ))}

              </div>
            )}
            {filtered.length > 0 && (
              <div ref={loadMoreRef} className="mt-8 flex justify-center" aria-live="polite">
                {hasMoreVisible ? (
                  <Button variant="outline" onClick={() => setVisibleCount((count) => Math.min(count + 100, filtered.length))}>
                    Load more drops
                  </Button>
                ) : (
                  <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                    All loaded drops shown
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

function isRecentlySeen(seenAt: string | null | undefined, hours = 24): boolean {
  if (!seenAt) return false;
  const t = new Date(seenAt).getTime();
  if (!Number.isFinite(t)) return false;
  return Date.now() - t < hours * 60 * 60_000;
}

// fmtMoney lives in src/lib/valuation-format.ts — see unit tests
// (src/lib/__tests__/valuation-format.test.ts) for the invariants.

function DomainDetailsDialog({
  domain,
  isAvailable,
  availabilityCheckedAt,
  registeredAt,
  premium,
  premiumPriceUsd,
  buyHref,
  onBuyClick,
  taken,
}: {
  domain: string;
  isAvailable: boolean | null | undefined;
  availabilityCheckedAt: string | null | undefined;
  registeredAt: string | null | undefined;
  premium: boolean;
  premiumPriceUsd: number | null;
  buyHref: string;
  onBuyClick: (e: React.MouseEvent) => void;
  taken: boolean;
}) {
  const [open, setOpen] = useState(false);

  const buyStatus =
    isAvailable === true
      ? { label: "Available to register", tone: "text-emerald-500", dot: "bg-emerald-500" }
      : isAvailable === false
        ? { label: "Currently registered", tone: "text-muted-foreground", dot: "bg-muted-foreground" }
        : { label: "Availability unknown", tone: "text-amber-500", dot: "bg-amber-500" };

  const buySummary =
    isAvailable === true
      ? premium && premiumPriceUsd
        ? `Available at the registrar as a premium listing from ${fmtMoney(premiumPriceUsd)}.`
        : "Available to register at the registrar at standard pricing."
      : isAvailable === false
        ? "This domain is already registered. Use “See alternatives” to find similar names at the registrar."
        : "Live availability could not be confirmed. The registrar will show final status at checkout.";

  const rentSummary =
    "Renting isn’t offered on domain drops — dropped names are buy-only via the registrar. Browse the marketplace for rent-to-own listings.";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="relative z-[2] h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
        aria-label={`View availability details for ${domain}`}
        aria-haspopup="dialog"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <Info className="h-4 w-4" aria-hidden="true" />
      </Button>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-serif text-xl">{domain}</DialogTitle>
          <DialogDescription>
            Summary of buy and rent availability for this domain.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <section aria-labelledby={`buy-heading-${domain}`}>
            <h3
              id={`buy-heading-${domain}`}
              className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground"
            >
              Buy
            </h3>
            <p className={`mt-1 inline-flex items-center gap-2 font-medium ${buyStatus.tone}`}>
              <span className={`h-2 w-2 rounded-full ${buyStatus.dot}`} aria-hidden="true" />
              {buyStatus.label}
            </p>
            <p className="mt-1 text-muted-foreground">{buySummary}</p>
            {availabilityCheckedAt && (
              <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                Checked {fmtWhen(availabilityCheckedAt)}
              </p>
            )}
            {registeredAt && (
              <p className="mt-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                Registered {new Date(registeredAt).getFullYear()}
              </p>
            )}
          </section>

          <section aria-labelledby={`rent-heading-${domain}`}>
            <h3
              id={`rent-heading-${domain}`}
              className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground"
            >
              Rent
            </h3>
            <p className="mt-1 inline-flex items-center gap-2 font-medium text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-muted-foreground" aria-hidden="true" />
              Not available on drops
            </p>
            <p className="mt-1 text-muted-foreground">{rentSummary}</p>
          </section>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" asChild>
            <Link to="/browse" onClick={() => setOpen(false)}>
              Browse marketplace
            </Link>
          </Button>
          <Button className="cta-tap" asChild>
            <a
              href={buyHref}
              onClick={(e) => {
                onBuyClick(e);
                setOpen(false);
              }}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={taken ? `See alternatives to ${domain} at registrar (opens in new tab)` : `Buy ${domain} at registrar (opens in new tab)`}
            >
              <ShoppingCart className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {taken ? "See alternatives" : "Buy at registrar"}
            </a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


// Append our tracking sid to the outbound registrar URL and fire a beacon so
// we can attribute a confirmed sale (via /api/public/hooks/affiliate-postback)
// back to this click. Fire-and-forget — never blocks the navigation.
function useTrackedBuyLink(d: Drop): { href: string; onClick: (e: React.MouseEvent) => void } {
  const sidRef = useRef<string>(
    typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const href = useMemo(() => {
    try {
      const u = new URL(d.register_url);
      if (u.hostname === "www.dynadot.com" && u.pathname === "/domain/search") return u.toString();
      if (!u.searchParams.has("sid")) u.searchParams.set("sid", sidRef.current);
      return u.toString();
    } catch {
      return d.register_url;
    }
  }, [d.register_url]);

  const onClick = useCallback(() => {
    try {
      const body = JSON.stringify({
        sid: sidRef.current,
        domain: d.domain,
        registrar: d.registrar ?? null,
        dropped_domain_id: d.id ?? null,
        target_url: href,
        referrer: typeof window !== "undefined" ? window.location.href : null,
      });
      const url = "/api/public/hooks/drop-click";
      if (typeof navigator !== "undefined" && "sendBeacon" in navigator) {
        const blob = new Blob([body], { type: "application/json" });
        navigator.sendBeacon(url, blob);
      } else {
        void fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true });
      }
    } catch {
      /* analytics only — never break the click */
    }
  }, [d.domain, d.id, d.registrar, href]);

  return { href, onClick };
}



export function DropCard({ d, cats, identity, conversion, cardIndex, isNew }: { d: Drop; cats: CategoryDef[] | null; identity?: DomainIdentity; conversion?: DropConversionSummary; cardIndex?: number; isNew?: boolean }) {
  const s = identity ?? identityForDomain(d.domain, d.style_override, cats);
  const taken = d.is_available === false;
  const premium = d.is_premium === true;
  const buy = useTrackedBuyLink(d);

  const queryClient = useQueryClient();
  const retryValuation = useMutation({
    mutationFn: () => requestValuations({ data: { ids: [d.id] } }),
    onSuccess: (res) => {
      if (res.error && !res.fallback) {
        toast.error(res.error);
      } else if (res.fallback) {
        toast.warning(res.error ?? "Humbleworth is unavailable, so a backup estimate was used.");
      } else if (res.updated > 0) {
        toast.success(`Valuation refreshed for ${d.domain}.`);
      } else {
        toast.info(`Humbleworth still has no estimate for ${d.domain}.`);
      }
      queryClient.invalidateQueries({ queryKey: ["dropped-domains"] });
      queryClient.invalidateQueries({ queryKey: ["valuation-history", d.domain] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Retry failed."),
  });

  // Humbleworth valuations — show all three when present
  const valuations: Array<{ label: string; value: number }> = [];
  if (d.valuation_marketplace != null) valuations.push({ label: "Marketplace", value: d.valuation_marketplace });
  if (d.valuation_auction != null) valuations.push({ label: "Auction", value: d.valuation_auction });
  if (d.valuation_brokerage != null) valuations.push({ label: "Brokerage", value: d.valuation_brokerage });

  const tooltipText = `${d.domain} — ${s.categoryLabel} • ${s.fontLabel}${
    d.is_dictionary_word ? " • dictionary word" : ""
  }${premium ? " • premium" : ""}${taken ? " • already registered" : ""}`;

  return (
    <div
      role="listitem"
      data-drop-card-index={cardIndex}
      aria-label={`${d.domain}${taken ? " — already registered" : d.is_available === true ? " — available to register" : ""}`}
      className={`${taken ? "" : "card-edge-glow "}group relative flex h-full flex-col overflow-hidden rounded-lg border p-4 [transition:transform_200ms_ease,box-shadow_200ms_ease,border-color_200ms_ease] will-change-transform ${taken ? "" : "hover:-translate-y-0.5 focus-within:-translate-y-0.5 hover:border-brass/70"} focus-within:ring-2 focus-within:ring-brass focus-within:ring-offset-2 focus-within:ring-offset-background motion-reduce:transform-none motion-reduce:transition-none`}
      style={{
        background: taken ? "rgba(120,120,120,0.10)" : `linear-gradient(135deg, ${s.tint}, transparent 70%)`,
        borderColor: taken ? "rgb(115 115 115 / 0.7)" : premium ? "rgb(245 158 11 / 0.6)" : s.border,
        borderWidth: taken ? 1.5 : undefined,
        boxShadow: taken ? undefined : premium ? "0 0 0 1px rgb(245 158 11 / 0.25) inset" : undefined,
        opacity: taken ? 0.88 : undefined,
        ["--trace-delay" as string]: traceDelay(d.domain, 4200, "card"),
      }}


    >
      {/* Premium label — rectangular tab centered on the top edge of the card.
          Sits between the top-LEFT NEW ribbon and the top-RIGHT favorite
          corner so nothing overlaps at any card width. */}
      {premium && !taken && (
        <div className="ribbon-tab-row">
          <div
            role="img"
            aria-label="Premium registrar tier — this domain carries premium pricing at the registrar"
            title="Premium registrar tier"
            className="ribbon-tab ribbon-tab--premium"
          >
            <Crown aria-hidden="true" className="mr-1 inline h-2.5 w-2.5" /> Premium
          </div>
        </div>
      )}
      {/* "New" diagonal corner ribbon — top-LEFT, rendered at 50% opacity so
          it feels like a subtle marker rather than an ad. */}
      {isNew && !taken && (
        <div
          role="img"
          aria-label="Newly discovered drop — added to the marketplace within the last 24 hours"
          title="Newly discovered drop (last 24h)"
          className="pointer-events-none absolute -left-14 top-4 z-[3] -rotate-45 bg-gradient-to-r from-emerald-400 via-emerald-500 to-emerald-600 px-14 py-[1px] text-center font-mono text-[9px] font-extrabold uppercase tracking-[0.22em] text-black opacity-60 shadow-[0_1px_6px_rgba(16,185,129,0.35)] ring-1 ring-inset ring-emerald-200/50"
        >
          <Sparkles aria-hidden="true" className="mr-1 inline h-2.5 w-2.5" /> New
        </div>
      )}





      {/* Full-card click target for mouse users. Removed from the tab order and
          hidden from AT because the visible "Buy now" button (below) is the
          keyboard/screen-reader affordance for the same action — this keeps
          exactly one tab stop per card and prevents duplicate announcements. */}
      <a
        href={buy.href}
        onClick={buy.onClick}
        target="_blank"
        rel="noopener noreferrer"
        tabIndex={-1}
        aria-hidden="true"
        className="absolute inset-0 z-0 rounded-lg outline-none"
      />

      <DropFavoriteButton domain={d.domain} />



      {/* Shared header row — heart sits top-LEFT and premium ribbon sits
          top-RIGHT on drop cards, so we inset both sides via the shared
          --card-corner-inset token (see src/styles.css). */}
      <div className="card-header-row-both-corners">

        <DomainLogo domain={d.domain} size="lg" override={d.style_override} categories={cats} />
        <div className="flex min-w-0 flex-1 flex-col justify-between py-0">
          <div className="flex h-8 items-start justify-between gap-2 sm:h-9">
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <p
                    className={`relative z-[2] inline-block max-w-full cursor-help truncate text-lg leading-none sm:text-xl ${s.fontClass}`}
                    style={{ color: taken ? undefined : s.ink }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {d.domain}
                  </p>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs text-center">
                  {tooltipText}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <div className="flex shrink-0 items-center gap-1.5">

              <AgeBadgePopover
                domain={d.domain}
                registeredAt={(d as { registered_at?: string | null }).registered_at ?? null}
                checkedAt={(d as { availability_checked_at?: string | null }).availability_checked_at ?? null}
                registeredAtSource={(d as { registered_at_source?: string | null }).registered_at_source ?? null}
                registeredAtFetchedAt={(d as { registered_at_fetched_at?: string | null }).registered_at_fetched_at ?? null}
                tld={d.tld}
              />
              {(() => {
                const iso = (d as { registered_at?: string | null }).registered_at;
                if (!iso) return null;
                const regY = new Date(iso).getUTCFullYear();
                const now = new Date().getUTCFullYear();
                if (!Number.isFinite(regY) || now - regY < 0) return null;
                const y = now - regY;
                return (
                  <span className="hidden font-mono text-[10px] uppercase tracking-wider text-muted-foreground sm:inline">
                    {y === 0 ? "<1 yr ago" : `${y} ${y === 1 ? "yr" : "yrs"} ago`}
                  </span>
                );
              })()}
              <TooltipProvider delayDuration={100}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className="inline-flex h-8 w-8 shrink-0 cursor-help items-center justify-center rounded-full border p-0 font-serif text-sm font-semibold leading-none tabular-nums sm:h-9 sm:w-9 sm:text-base"
                      style={{ color: s.ink, backgroundColor: s.tint, borderColor: s.border }}
                      aria-label={`Quality score ${d.score} out of 100`}
                      tabIndex={0}
                    >
                      {d.score}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="text-center">
                    Quality score: {d.score}/100
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
          </div>

          <div className="flex min-h-5 flex-wrap items-center gap-x-1 gap-y-1 sm:min-h-[22px]">
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge
                    variant="outline"
                    tabIndex={0}
                    className="relative z-[2] min-w-0 shrink truncate whitespace-nowrap px-1.5 py-0 font-mono text-[10px] uppercase leading-none outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1 focus-visible:ring-offset-background"
                    style={{ color: s.ink, backgroundColor: s.tint, borderColor: s.border }}
                    aria-label={`Category: ${s.categoryLabel}`}
                  >
                    <span className="block truncate">{s.categoryLabel}</span>
                  </Badge>
                </TooltipTrigger>
                <TooltipContent side="top">{s.categoryLabel}</TooltipContent>
              </Tooltip>
            </TooltipProvider>

            {(() => {
              // Character count reflects the SLD only (domain minus ".tld"),
              // e.g. "example.com" → 7 chars.
              const sldLen = sldLength(d.domain, d.tld);
              return (
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Badge
                        variant="secondary"
                        tabIndex={0}
                        className="shrink-0 whitespace-nowrap px-1.5 py-0 font-mono text-[10px] uppercase leading-none outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1 focus-visible:ring-offset-background"
                        aria-label={`${sldLen} characters in the SLD, excluding .${d.tld ?? "tld"}`}
                      >
                        {sldLen} chars
                      </Badge>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-[220px] text-center">
                      Counts the SLD only ({d.tld ? `"${d.domain.slice(0, sldLen)}"` : "the name before the dot"}) — the .{d.tld ?? "tld"} extension is excluded.
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              );
            })()}
            {(() => {
              const iso = (d as { registered_at?: string | null }).registered_at;
              if (!iso) return null;
              const dt = new Date(iso);
              if (!Number.isFinite(dt.getTime())) return null;
              const short = dt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
              const full = dt.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
              return (
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Badge
                        variant="outline"
                        tabIndex={0}
                        className="shrink-0 whitespace-nowrap px-1.5 py-0 font-mono text-[10px] uppercase leading-none tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1 focus-visible:ring-offset-background"
                        aria-label={`First registered on ${full}`}
                      >
                        Reg {short}
                      </Badge>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-[240px] text-center">
                      First registered on {full}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              );
            })()}
            {d.is_dictionary_word && (
              <Badge className="shrink-0 gap-1 whitespace-nowrap bg-brass/15 px-1.5 py-0 font-mono text-[10px] uppercase leading-none text-brass hover:bg-brass/20">
                <Sparkles className="h-2.5 w-2.5" /> word
              </Badge>
            )}
            {premium && (
              <Badge className="shrink-0 gap-1 whitespace-nowrap bg-amber-500/15 px-1.5 py-0 font-mono text-[10px] uppercase leading-none text-amber-500 hover:bg-amber-500/20">
                <Crown className="h-2.5 w-2.5" /> premium{d.premium_price_usd ? ` ${fmtMoney(d.premium_price_usd)}` : ""}
              </Badge>
            )}
          </div>
        </div>
      </div>

      {/* Humbleworth valuations — with per-domain status */}
      {(() => {
        const fetched = !!d.valuation_updated_at;
        const anyValue = valuations.length > 0;
        const isFallback = d.valuation_source === "domainry-fallback";
        const status: "pending" | "unavailable" | "ok" | "backup" = !fetched
          ? "pending"
          : anyValue
            ? isFallback
              ? "backup"
              : "ok"
            : "unavailable";
        const statusMeta = {
          pending: { label: "Pending", tone: "text-muted-foreground", dot: "bg-muted-foreground/60 animate-pulse" },
          unavailable: { label: "Unavailable", tone: "text-red-500/80", dot: "bg-red-500/70" },
          backup: { label: "Estimate", tone: "text-muted-foreground", dot: "bg-muted-foreground/60" },
          ok: { label: "Fetched", tone: "text-emerald-500/80", dot: "bg-emerald-500/80" },
        }[status];
        return (
          <div className="relative z-[1] mt-3 rounded-md border border-hairline/70 bg-background/40 px-3 py-2">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-muted-foreground">
                <Gauge className="mr-1 inline h-2.5 w-2.5" /> Humbleworth
              </span>
              <span
                className={`inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-widest ${statusMeta.tone}`}
                title={
                  status === "pending"
                    ? "Awaiting first valuation fetch — admin can run Update valuations."
                    : status === "unavailable"
                      ? "No estimate available for this domain."
                      : status === "backup"
                        ? "Domainry estimate based on TLD, length and keyword signals."
                      : `Last fetched ${fmtWhen(d.valuation_updated_at!)}`
                }
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
                {status === "ok" ? fmtWhen(d.valuation_updated_at!) : statusMeta.label}
                {(status === "unavailable" || status === "pending") && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      retryValuation.mutate();
                    }}
                    disabled={retryValuation.isPending}
                    aria-busy={retryValuation.isPending}
                    className="relative z-[3] ml-1 inline-flex items-center gap-1 rounded border border-hairline/70 bg-background/60 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-foreground hover:border-brass hover:text-brass disabled:opacity-50"
                    aria-label={`Retry valuation for ${d.domain}`}

                  >
                    {retryValuation.isPending ? (
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    ) : (
                      <TrendingUp className="h-2.5 w-2.5" />
                    )}
                    Retry
                  </button>
                )}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 text-center">
              {["Marketplace", "Auction", "Brokerage"].map((label) => {
                const found = valuations.find((v) => v.label === label);
                const placeholder = status === "pending" ? "…" : status === "unavailable" ? "n/a" : "—";
                return (
                  <div key={label} className="flex flex-col">
                    <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                      {label}
                    </span>
                    <span
                      className={`font-serif text-sm ${found ? "" : "text-muted-foreground/60"}`}
                      style={{ color: found ? s.ink : undefined }}
                    >
                      {found ? fmtMoney(found.value) : placeholder}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {conversion && (
        <div className="relative z-[2] mt-3 rounded-md border border-hairline/70 bg-background/40 px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
              {conversion.converted ? (
                <CheckCircle2 className="h-3 w-3 text-emerald-500" />
              ) : (
                <MousePointerClick className="h-3 w-3 text-brass" />
              )}
              {conversion.converted ? "Purchase confirmed" : "Click tracked"}
            </span>
            <span
              className="font-mono text-[10px] tabular-nums text-muted-foreground"
              title={
                conversion.converted && conversion.convertedAt
                  ? `Confirmed ${new Date(conversion.convertedAt).toLocaleString()}${conversion.registrar ? ` · ${conversion.registrar}` : ""}`
                  : conversion.lastClickedAt
                    ? `Last click ${new Date(conversion.lastClickedAt).toLocaleString()}${conversion.registrar ? ` · ${conversion.registrar}` : ""}`
                    : undefined
              }
            >
              {conversion.converted && conversion.conversionAmountCents != null
                ? new Intl.NumberFormat(undefined, {
                    style: "currency",
                    currency: conversion.conversionCurrency || "USD",
                    maximumFractionDigits: 0,
                  }).format(conversion.conversionAmountCents / 100)
                : `${conversion.clicks} click${conversion.clicks === 1 ? "" : "s"}`}
            </span>
          </div>
        </div>
      )}

      <div className="relative z-[1] mt-auto pt-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <div className="flex min-h-[24px] flex-wrap items-center gap-x-2.5 gap-y-1 sm:flex-nowrap sm:whitespace-nowrap">


            {d.is_available === true && (
              <TooltipProvider delayDuration={100}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={`${d.domain} availability: available to register`}
                      onClick={(e) => e.stopPropagation()}
                      className="relative z-[2] inline-flex h-6 cursor-help items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 font-mono text-[11px] font-medium uppercase leading-none tracking-wide text-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    >
                      <span aria-hidden="true" className="relative flex h-1.5 w-1.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      </span>
                      <span aria-hidden="true">Available</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top" role="tooltip" className="max-w-xs text-center">
                    <p className="font-semibold text-emerald-500">Green dot: available to register</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {d.domain} is currently unregistered. You can buy it now via the registrar link.
                      Renting isn&rsquo;t offered on dropped domains — only names listed by owners in the marketplace can be rented.
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
            {d.is_available == null && (
              <AvailabilityChip state="pending" />
            )}
            {d.is_available === false && (
              <AvailabilityChip state="taken" />

            )}

            {premium && !taken && d.premium_price_usd != null && (
              <TooltipProvider delayDuration={100}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Premium price starts at ${fmtMoney(d.premium_price_usd)} at the registrar`}
                      className="relative z-[2] inline-flex h-6 cursor-help items-center gap-1 rounded font-serif text-[13px] leading-none text-amber-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    >
                      <Crown className="h-3.5 w-3.5" /> from {fmtMoney(d.premium_price_usd)}

                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top" role="tooltip" className="max-w-xs text-center">
                    <p className="font-semibold text-amber-500">Premium registrar pricing</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Starting price to purchase {d.domain} outright at the registrar. This is a one-time buy — dropped domains aren&rsquo;t offered as monthly rentals. Final price, taxes, and first-year renewal are set by the registrar at checkout.
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}

          </div>
          <HistoryPopover domain={d.domain} lastChecked={d.availability_checked_at} />
        </div>


        <DomainDetailsDialog
          domain={d.domain}
          isAvailable={d.is_available}
          availabilityCheckedAt={d.availability_checked_at}
          registeredAt={d.registered_at}
          premium={premium}
          premiumPriceUsd={d.premium_price_usd ?? null}
          buyHref={buy.href}
          onBuyClick={buy.onClick}
          taken={taken}
        />

        <Button
          size="sm"
          variant={taken ? "outline" : "default"}
          className={`cta-tap relative z-[2] shrink-0 gap-1.5${taken ? " border-neutral-400/70 bg-neutral-200/40 text-foreground hover:bg-neutral-200/70 dark:border-neutral-500 dark:bg-neutral-800/60 dark:text-neutral-100 dark:hover:bg-neutral-700/70" : " btn-trace-glow"}`}
          style={taken ? undefined : ({ "--trace-delay": traceDelay(d.domain, 3600, "buy") } as React.CSSProperties)}
          asChild
        >
          <a
            href={buy.href}
            onClick={buy.onClick}
            target="_blank"
            rel="noopener noreferrer"
            data-drop-card-action
            aria-label={taken ? `${d.domain} — see alternatives at registrar (opens in new tab)` : `${premium ? "Buy premium" : "Buy"} ${d.domain} at registrar (opens in new tab)`}
          >
            <ShoppingCart className="h-3.5 w-3.5" />
            {taken ? "See alternatives" : premium ? "Buy premium" : "Buy now"}
          </a>
        </Button>
      </div>

      {/* "Missed it" corner ribbon for taken names — replaces the full-card
          overlay so Humbleworth valuations underneath stay readable. */}
      {taken && (
        <div
          className="pointer-events-none absolute -left-14 top-5 z-[3] -rotate-45 bg-gradient-to-r from-red-500 via-red-600 to-red-700 px-14 py-1 text-center font-mono text-[11px] font-black uppercase tracking-[0.22em] text-white shadow-[0_2px_12px_rgba(239,68,68,0.55)] ring-1 ring-inset ring-red-200/60"
          aria-label="Domain taken — you missed it"
        >
          Missed it
        </div>
      )}
    </div>
  );
}

function EmptyState({ q }: { q?: string }) {
  const hasFilter = (q ?? "").trim().length > 0;
  return (
    <div className="rounded-lg border border-dashed border-hairline bg-surface/40 p-16 text-center">
      <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">
        {hasFilter ? "No matches" : "Warming up"}
      </p>
      <h3 className="mt-4 font-serif text-3xl">
        {hasFilter ? `No domains match "${q!.trim()}"` : "No drops indexed yet."}
      </h3>
      <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">
        {hasFilter
          ? "Try a different category or domain name. Clear the filter to see every drop."
          : "The daily scan hasn't run yet. Trigger the first refresh, then reload this page."}
      </p>
      <Button className="mt-6" asChild>
        <Link to="/">Back to the vault</Link>
      </Button>
    </div>
  );
}

function fmtWhen(iso: string | null | undefined) {
  if (!iso) return "never";
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

function HistoryPopover({ domain, lastChecked }: { domain: string; lastChecked: string | null | undefined }) {
  const [open, setOpen] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ["drop-history", domain],
    queryFn: () => listDropHistory({ data: { domain, limit: 12 } }),
    enabled: open,
    staleTime: 60_000,
  });
  const { data: vhData, isLoading: vhLoading } = useQuery({
    queryKey: ["valuation-history", domain],
    queryFn: () => listValuationHistory({ data: { domain, limit: 12 } }),
    enabled: open,
    staleTime: 60_000,
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          className="relative z-[2] mt-1 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground hover:text-brass"
        >
          <History className="h-2.5 w-2.5" /> checked {fmtWhen(lastChecked)}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="z-50 w-72 p-0"
        onClick={(e) => e.stopPropagation()}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="border-b border-hairline px-3 py-2">
          <p className="font-mono text-[10px] uppercase tracking-widest text-brass">History</p>
          <p className="mt-0.5 truncate font-serif text-sm">{domain}</p>
        </div>
        <div className="max-h-72 overflow-y-auto">
          {isLoading && (
            <div className="p-3 text-center font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Loading…
            </div>
          )}
          {!isLoading && (!data?.history || data.history.length === 0) && (
            <div className="p-3 text-center font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              No checks recorded yet
            </div>
          )}
          {data?.history?.map((h, i) => (
            <div
              key={i}
              className="flex items-center justify-between border-b border-hairline/60 px-3 py-2 text-xs last:border-b-0"
            >
              <div className="flex flex-col">
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  {new Date(h.checked_at).toLocaleString()}
                </span>
                <span className="mt-0.5">
                  {h.is_available === false ? (
                    <span className="text-red-500">Taken</span>
                  ) : h.is_premium ? (
                    <span className="text-amber-500">Available · premium</span>
                  ) : h.is_available ? (
                    <span className="text-emerald-500">Available</span>
                  ) : (
                    <span className="text-muted-foreground">Unknown</span>
                  )}
                </span>
              </div>
              <span className="font-serif text-sm">
                {h.premium_price_usd != null ? fmtMoney(h.premium_price_usd) : "—"}
              </span>
            </div>
          ))}
        </div>



        {/* Valuation history */}
        <div className="border-t border-hairline px-3 py-2">
          <p className="font-mono text-[10px] uppercase tracking-widest text-brass">
            <TrendingUp className="mr-1 inline h-2.5 w-2.5" /> Valuation history
          </p>
        </div>
        <div className="max-h-56 overflow-y-auto">
          {vhLoading && (
            <div className="p-3 text-center font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Loading…
            </div>
          )}
          {!vhLoading && (!vhData?.history || vhData.history.length === 0) && (
            <div className="p-3 text-center font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              No valuations recorded yet
            </div>
          )}
          {vhData?.history?.map((h, i) => {
            const any =
              h.valuation_marketplace != null ||
              h.valuation_auction != null ||
              h.valuation_brokerage != null;
            return (
              <div
                key={i}
                className="flex items-center justify-between border-b border-hairline/60 px-3 py-2 text-xs last:border-b-0"
              >
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  {new Date(h.recorded_at).toLocaleString()}
                  {h.source === "domainry-fallback" ? " · backup" : ""}
                </span>
                <span className="flex items-center gap-2 font-serif text-sm">
                  {any ? (
                    <>
                      <span title="Marketplace">{h.valuation_marketplace != null ? fmtMoney(h.valuation_marketplace) : "—"}</span>
                      <span className="text-muted-foreground/60">·</span>
                      <span title="Auction">{h.valuation_auction != null ? fmtMoney(h.valuation_auction) : "—"}</span>
                      <span className="text-muted-foreground/60">·</span>
                      <span title="Brokerage">{h.valuation_brokerage != null ? fmtMoney(h.valuation_brokerage) : "—"}</span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">n/a</span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const RDAP_SUPPORTED_TLDS = new Set([
  "com", "net", "org", "io", "ai", "co", "app", "dev", "xyz", "info", "biz", "me",
]);

function AgeBadgePopover({
  domain,
  registeredAt,
  checkedAt,
  registeredAtSource,
  registeredAtFetchedAt,
  tld,
}: {
  domain: string;
  registeredAt: string | null;
  checkedAt: string | null;
  registeredAtSource: string | null;
  registeredAtFetchedAt: string | null;
  tld: string;
}) {
  const [open, setOpen] = useState(false);
  const tldLower = (tld || "").toLowerCase();
  const regYear = registeredAt ? new Date(registeredAt).getUTCFullYear() : null;
  const nowYear = new Date().getUTCFullYear();
  const years =
    regYear != null && Number.isFinite(regYear) && nowYear - regYear >= 0
      ? nowYear - regYear
      : null;
  const sourceKind: "rdap" | "cache" | null =
    registeredAt && registeredAtSource === "rdap"
      ? "rdap"
      : registeredAt && registeredAtSource === "cache"
        ? "cache"
        : null;

  let label = "?";
  let summary: string;
  if (years != null && regYear != null) {
    label = years === 0 ? "<1y" : `${years}y`;
    summary =
      years === 0
        ? `Domain age: less than 1 year · first registered in ${regYear}`
        : `Domain age: ${years} year${years === 1 ? "" : "s"} · first registered in ${regYear}`;
  } else if (!RDAP_SUPPORTED_TLDS.has(tldLower)) {
    summary = `Age unavailable — .${tldLower} isn't covered by RDAP.`;
  } else if (!checkedAt) {
    summary = "Age not fetched yet — this domain hasn't been checked.";
  } else {
    summary = `Age unknown — RDAP was queried on ${new Date(checkedAt).toLocaleString()} but didn't return a registration date.`;
  }
  const sourceSummary =
    sourceKind === "rdap"
      ? `Source: fresh RDAP lookup${registeredAtFetchedAt ? ` on ${new Date(registeredAtFetchedAt).toLocaleString()}` : ""}.`
      : sourceKind === "cache"
        ? `Source: cached${registeredAtFetchedAt ? ` (originally fetched ${new Date(registeredAtFetchedAt).toLocaleString()})` : ""}.`
        : null;

  const { data: diag, isLoading: diagLoading } = useQuery({
    queryKey: ["rdap-diag", domain],
    queryFn: () => getDomainRdapDiagnostics({ data: { domain } }),
    enabled: open,
    staleTime: 30_000,
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          aria-label={`RDAP details for ${domain}: ${summary}${sourceSummary ? " " + sourceSummary : ""}. Age is the current year minus the first registration year.`}
          title={`${summary}${sourceSummary ? " · " + sourceSummary : ""} · Calculated as current year (${nowYear}) − first registration year${regYear != null ? ` (${regYear})` : ""} · Click for RDAP details`}
          className="relative z-[2] inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-hairline/70 bg-muted/60 p-0 font-mono text-[10px] font-semibold leading-none tabular-nums text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1 focus-visible:ring-offset-background sm:h-9 sm:w-9 sm:text-xs"
        >
          {label}
          {sourceKind && (
            <span
              aria-hidden
              className={`absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full ring-1 ring-background ${
                sourceKind === "rdap" ? "bg-emerald-500" : "bg-amber-500"
              }`}
            />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="z-50 w-80 p-0"
        onClick={(e) => e.stopPropagation()}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="border-b border-hairline px-3 py-2">
          <p className="font-mono text-[10px] uppercase tracking-widest text-brass">RDAP details</p>
          <p className="mt-0.5 truncate font-serif text-sm">{domain}</p>
          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{summary}</p>
          <p className="mt-1 text-[10px] leading-snug text-muted-foreground/80">
            Age = current year ({nowYear}) − first registration year{regYear != null ? ` (${regYear})` : ""}.
          </p>
        </div>

        <div className="space-y-2 px-3 py-3 text-xs">
          {diagLoading && (
            <div className="text-center font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Loading…
            </div>
          )}
          {!diagLoading && diag && diag.found === false && (
            <div className="text-center font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              No record found
            </div>
          )}
          {!diagLoading && diag && diag.found && (
            <>
              <DiagRow label="Last RDAP request">
                {diag.rdap_last_attempt_at
                  ? new Date(diag.rdap_last_attempt_at).toLocaleString()
                  : diag.availability_checked_at
                    ? new Date(diag.availability_checked_at).toLocaleString()
                    : "Never"}
              </DiagRow>
              <DiagRow label="Status">
                {diag.rdap_last_status ? (
                  <StatusBadge status={diag.rdap_last_status} />
                ) : diag.availability_checked_at ? (
                  <span className="text-muted-foreground">Legacy — no status recorded</span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </DiagRow>
              <DiagRow label="Availability">
                {diag.is_available === true ? (
                  <span className="text-emerald-500">Available</span>
                ) : diag.is_available === false ? (
                  <span className="text-red-500">Taken</span>
                ) : (
                  <span className="text-muted-foreground">Unknown</span>
                )}
              </DiagRow>
              <DiagRow label="Registered">
                {diag.registered_at
                  ? new Date(diag.registered_at).toLocaleDateString(undefined, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })
                  : !RDAP_SUPPORTED_TLDS.has(tldLower)
                    ? `Unsupported (.${tldLower})`
                    : "Unknown"}
              </DiagRow>
              <DiagRow label="Age source">
                {diag.registered_at_source === "rdap" ? (
                  <span className="inline-flex items-center gap-1 text-emerald-500">
                    <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Fresh RDAP
                  </span>
                ) : diag.registered_at_source === "cache" ? (
                  <span className="inline-flex items-center gap-1 text-amber-500">
                    <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    Cache hit
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </DiagRow>
              {diag.registered_at_fetched_at && (
                <DiagRow label="Fetched from RDAP">
                  {new Date(diag.registered_at_fetched_at).toLocaleString()}
                </DiagRow>
              )}
              {diag.rdap_last_error && (
                <div className="rounded border border-red-500/30 bg-red-500/5 p-2">
                  <p className="font-mono text-[10px] uppercase tracking-widest text-red-500">Error</p>
                  <p className="mt-1 break-words text-[11px] leading-snug text-red-500/90">
                    {diag.rdap_last_error}
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function DiagRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">{label}</span>
      <span className="text-right text-[11px] leading-snug">{children}</span>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const ok = status === "200" || status === "404";
  const cls =
    status === "cache"
      ? "text-amber-500"
      : ok
        ? "text-emerald-500"
        : status === "timeout"
          ? "text-amber-500"
          : "text-red-500";
  const label = status === "cache" ? "cache hit" : status;
  return <span className={`font-mono ${cls}`}>{label}</span>;
}


