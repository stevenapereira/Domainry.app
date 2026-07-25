import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireAdmin } from "@/lib/require-admin";

export type SmokeCheckResponseHeaders = {
  content_type: string | null;
  cache_control: string | null;
  content_length: string | null;
  server: string | null;
  x_powered_by: string | null;
};

export type SmokeCheckDom = {
  title: string | null;
  meta_description: string | null;
  canonical: string | null;
  og_title: string | null;
  og_image: string | null;
  h1: string | null;
  html_lang: string | null;
  root_present: boolean;
  main_present: boolean;
  nav_present: boolean;
  footer_present: boolean;
  form_count: number;
  button_count: number;
  img_count: number;
  script_count: number;
  link_count: number;
};

export type SmokeCheckResult = {
  path: string;
  label: string;
  critical: boolean;
  status: number | null;
  ok: boolean;
  ms: number;
  bytes: number;
  findings: string[]; // human-readable warnings/errors
  expects_coming_soon?: boolean;
  saw_coming_soon: boolean;
  /** True if the preview auth-bridge redirect was detected on the initial fetch. */
  preview_wall_detected: boolean;
  /** Redirect Location header captured when the preview wall fired (null otherwise). */
  preview_wall_location: string | null;
  /** Final absolute URL whose HTML was used for content validation. */
  verified_url: string;
  /** Key response headers captured from the verified fetch. */
  response_headers: SmokeCheckResponseHeaders;
  /** DOM selectors extracted from the response body. */
  dom: SmokeCheckDom;
  /** Trimmed HTML excerpt captured on failure (first ~1.5KB) for diagnosis. */
  html_excerpt: string | null;
  /** External screenshot URL (thum.io) for the verified URL; populated on failure only. */
  screenshot_url: string | null;
};



export type SmokeCheckReport = {
  generated_at: string;
  origin: string;
  totals: { total: number; passed: number; failed: number; warned: number };
  results: SmokeCheckResult[];
};

type Target = {
  path: string;
  label: string;
  critical: boolean;
  /** Substrings that MUST appear in the HTML for the check to pass. */
  expect?: string[];
  /** Substrings that must NOT appear (case-insensitive). */
  forbid?: string[];
};

// Public routes we care about before publishing. Kept short & manual so a
// route rename fails loudly rather than being auto-discovered wrongly.
const TARGETS: Target[] = [
  { path: "/", label: "Home", critical: true, expect: ["Domainry"] },
  { path: "/drops", label: "Drops", critical: true },
  { path: "/browse", label: "Browse", critical: true },
  { path: "/auctions", label: "Auctions", critical: false },
  { path: "/pricing", label: "Pricing", critical: false },
  { path: "/how-it-works", label: "How it works", critical: false },
  { path: "/blog", label: "Blog", critical: false },
  { path: "/faq", label: "FAQ", critical: false },
  { path: "/search", label: "Search", critical: false },
  { path: "/advertise", label: "Advertise", critical: false },
  { path: "/auth", label: "Auth", critical: true, expect: ["Sign in", "sign in"] },
  { path: "/terms", label: "Terms", critical: false },
  { path: "/privacy", label: "Privacy", critical: false },
];

// Markers that indicate a broken SSR response (see tanstack-ssr-error-handling).
const H3_ERROR_MARKERS = [
  '"unhandled":true',
  '"message":"HTTPError"',
  "500: Internal Server Error",
];

const COMING_SOON_MARKERS = ["coming soon", "we're testing", "were testing"];

async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, {
      signal: ctl.signal,
      // Don't follow redirects — the Lovable preview auth-wall redirects to
      // lovable.dev/auth-bridge, and the wall page contains none of our
      // expected substrings, so following it would false-fail every check.
      redirect: "manual",
      headers: {
        "user-agent": "Domainry-SmokeCheck/1.0",
        // Avoid recording these visits in analytics dashboards.
        "x-smoke-check": "1",
      },
    });
  } finally {
    clearTimeout(t);
  }
}

function isPreviewAuthWallRedirect(status: number | null, location: string | null): boolean {
  if (status === null || status < 300 || status >= 400) return false;
  if (!location) return false;
  // Broadened: match the classic auth-bridge path, but also any redirect whose
  // target host is lovable.dev/lovable.app auth surfaces (e.g. /auth, /login,
  // /projects/*/auth) since the preview wall has shipped variants over time.
  if (/lovable\.(dev|app)\/auth-bridge/i.test(location)) return true;
  if (/lovable\.(dev|app)\/(auth|login|sign-in|projects\/[^/]+\/auth)/i.test(location)) return true;
  return false;
}

function isPreviewOrigin(origin: string): boolean {
  return /id-preview--|--dev\.lovable\.app|preview.*\.lovable\.app/i.test(origin);
}

/**
 * Best-effort resolution of the *published* public origin so content checks
 * (expect: ["Domainry"], ["Sign in"], …) can run against the real live HTML
 * rather than the preview auth wall.
 * Order: PUBLIC_SITE_ORIGIN env → SITE_URL env → hard-coded production domain.
 */
function resolvePublicOrigin(currentOrigin: string): string | null {
  const env = (process.env.PUBLIC_SITE_ORIGIN || process.env.SITE_URL || "").trim();
  if (env) {
    try {
      const u = new URL(env);
      const candidate = `${u.protocol}//${u.host}`;
      if (candidate !== currentOrigin) return candidate;
    } catch {
      /* fall through */
    }
  }
  const fallback = "https://domainry.app";
  if (fallback !== currentOrigin) return fallback;
  return null;
}

const EMPTY_HEADERS: SmokeCheckResponseHeaders = {
  content_type: null,
  cache_control: null,
  content_length: null,
  server: null,
  x_powered_by: null,
};

const EMPTY_DOM: SmokeCheckDom = {
  title: null,
  meta_description: null,
  canonical: null,
  og_title: null,
  og_image: null,
  h1: null,
  html_lang: null,
  root_present: false,
  main_present: false,
  nav_present: false,
  footer_present: false,
  form_count: 0,
  button_count: 0,
  img_count: 0,
  script_count: 0,
  link_count: 0,
};

function captureHeaders(res: Response | null): SmokeCheckResponseHeaders {
  if (!res) return { ...EMPTY_HEADERS };
  const g = (k: string) => res.headers.get(k);
  return {
    content_type: g("content-type"),
    cache_control: g("cache-control"),
    content_length: g("content-length"),
    server: g("server"),
    x_powered_by: g("x-powered-by"),
  };
}

function firstMatch(re: RegExp, s: string): string | null {
  const m = re.exec(s);
  return m ? (m[1] ?? "").trim().slice(0, 300) || null : null;
}

function countMatches(re: RegExp, s: string): number {
  const m = s.match(re);
  return m ? m.length : 0;
}

function extractDom(body: string): SmokeCheckDom {
  if (!body) return { ...EMPTY_DOM };
  const lower = body.toLowerCase();
  const stripTags = (s: string | null) => (s ? s.replace(/<[^>]+>/g, "").trim() || null : null);
  return {
    title: stripTags(firstMatch(/<title[^>]*>([\s\S]*?)<\/title>/i, body)),
    meta_description: firstMatch(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i,
      body,
    ),
    canonical: firstMatch(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i, body),
    og_title: firstMatch(
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i,
      body,
    ),
    og_image: firstMatch(
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']*)["']/i,
      body,
    ),
    h1: stripTags(firstMatch(/<h1[^>]*>([\s\S]*?)<\/h1>/i, body)),
    html_lang: firstMatch(/<html[^>]+lang=["']([^"']+)["']/i, body),
    root_present: /id=["']root["']/i.test(body),
    main_present: /<main[\s>]/i.test(lower),
    nav_present: /<nav[\s>]/i.test(lower),
    footer_present: /<footer[\s>]/i.test(lower),
    form_count: countMatches(/<form[\s>]/gi, body),
    button_count: countMatches(/<button[\s>]/gi, body),
    img_count: countMatches(/<img[\s>]/gi, body),
    script_count: countMatches(/<script[\s>]/gi, body),
    link_count: countMatches(/<a[\s>]/gi, body),
  };
}

/**
 * External screenshot service (thum.io) — free, no auth. Only used to show
 * admins what a failing public URL looked like at check time. We never send
 * credentials or preview URLs (behind the auth wall) — only the same public
 * URL we already validated.
 */
function buildScreenshotUrl(verifiedUrl: string): string | null {
  try {
    const u = new URL(verifiedUrl);
    if (u.hostname === "localhost" || /id-preview--/i.test(u.hostname)) return null;
    return `https://image.thum.io/get/width/1024/png/${u.toString()}`;
  } catch {
    return null;
  }
}

function buildHtmlExcerpt(body: string, expects: string[] | undefined): string | null {
  if (!body) return null;
  // If an expected substring is missing, show the <head> which usually reveals
  // wrong title/description; otherwise show the start of the body.
  const headMatch = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(body);
  const source = expects && expects.length ? (headMatch?.[1] ?? body) : body;
  return source.replace(/\s+/g, " ").trim().slice(0, 1500);
}

async function checkOne(
  origin: string,
  t: Target,
  expectComingSoon: boolean,
  publicOrigin: string | null,
): Promise<SmokeCheckResult> {
  const findings: string[] = [];
  const started = Date.now();
  let status: number | null = null;
  let bytes = 0;
  let body = "";
  let location: string | null = null;
  let effectiveOrigin = origin;
  let responseHeaders: SmokeCheckResponseHeaders = { ...EMPTY_HEADERS };

  try {
    const res = await fetchWithTimeout(`${origin}${t.path}`, 8_000);
    status = res.status;
    location = res.headers.get("location");
    responseHeaders = captureHeaders(res);
    if (status >= 200 && status < 300) {
      body = await res.text();
      bytes = body.length;
    }
  } catch (e) {
    findings.push(`fetch failed: ${(e as Error).message}`);
  }
  let ms = Date.now() - started;


  // If the preview auth wall blocked us, fall back to the published origin so
  // we can still validate real content (expect substrings, Coming Soon state).
  const previewWalled = isPreviewAuthWallRedirect(status, location);
  const previewWallLocation = previewWalled ? location : null;
  let verifiedUrl = `${origin}${t.path}`;
  const needsContentValidation = Boolean(t.expect && t.expect.length);
  if (previewWalled) {
    findings.push(
      `preview auth-bridge redirect detected: HTTP ${status} → ${location ?? "(no Location header)"}`,
    );
  }
  if (previewWalled && publicOrigin && needsContentValidation) {
    findings.push(`re-verifying content against published origin ${publicOrigin}${t.path}`);
    const startedRetry = Date.now();
    try {
      const res2 = await fetchWithTimeout(`${publicOrigin}${t.path}`, 8_000);
      status = res2.status;
      location = res2.headers.get("location");
      responseHeaders = captureHeaders(res2);

      effectiveOrigin = publicOrigin;
      verifiedUrl = `${publicOrigin}${t.path}`;
      if (status >= 200 && status < 300) {
        body = await res2.text();
        bytes = body.length;
      } else {
        body = "";
        bytes = 0;
      }
    } catch (e) {
      findings.push(`published-origin fetch failed: ${(e as Error).message}`);
    }
    ms += Date.now() - startedRetry;
  } else if (previewWalled) {
    // No public origin to verify against (or nothing to verify) — mark skipped.
    findings.push("skipped: preview auth wall (re-run against the published origin to validate content)");
    return {
      path: t.path,
      label: t.label,
      critical: t.critical,
      status,
      ok: true,
      ms,
      bytes,
      findings,
      expects_coming_soon: expectComingSoon,
      saw_coming_soon: false,
      preview_wall_detected: true,
      preview_wall_location: previewWallLocation,
      verified_url: verifiedUrl,
      response_headers: responseHeaders,
      dom: { ...EMPTY_DOM },
      html_excerpt: null,
      screenshot_url: null,
    };
  }


  const lower = body.toLowerCase();

  if (status !== null && status >= 500) {
    findings.push(`HTTP ${status} on ${effectiveOrigin}`);
  } else if (status !== null && status >= 400 && status !== 401 && status !== 404) {
    findings.push(`HTTP ${status} on ${effectiveOrigin}`);
  }
  for (const m of H3_ERROR_MARKERS) {
    if (body.includes(m)) findings.push(`h3-swallowed SSR error marker: ${m}`);
  }
  if (body.length > 0 && !body.includes("</html>") && !body.includes("</HTML>")) {
    findings.push("response body did not close <html> tag");
  }
  if (t.expect) {
    for (const e of t.expect) {
      if (!body.includes(e)) findings.push(`missing expected text: "${e}" (checked ${verifiedUrl})`);
    }
  }
  if (t.forbid) {
    for (const f of t.forbid) {
      if (lower.includes(f.toLowerCase())) findings.push(`forbidden text present: "${f}"`);
    }
  }

  const saw_coming_soon = COMING_SOON_MARKERS.some((m) => lower.includes(m));
  if (expectComingSoon && !saw_coming_soon) {
    findings.push("expected Coming Soon overlay but none was rendered");
  }
  if (!expectComingSoon && saw_coming_soon && t.path !== "/pricing") {
    findings.push("unexpected Coming Soon overlay on a page marked ON");
  }

  const hardFail =
    status === null ||
    status >= 500 ||
    findings.some((f) => f.startsWith("h3-swallowed") || f.startsWith("missing expected"));

  const dom = extractDom(body);
  const html_excerpt = hardFail ? buildHtmlExcerpt(body, t.expect) : null;
  const screenshot_url = hardFail ? buildScreenshotUrl(verifiedUrl) : null;

  return {
    path: t.path,
    label: t.label,
    critical: t.critical,
    status,
    ok: !hardFail,
    ms,
    bytes,
    findings,
    expects_coming_soon: expectComingSoon,
    saw_coming_soon,
    preview_wall_detected: previewWalled,
    preview_wall_location: previewWallLocation,
    verified_url: verifiedUrl,
    response_headers: responseHeaders,
    dom,
    html_excerpt,
    screenshot_url,
  };
}



async function persistRun(
  supabase: { from: (t: string) => any },
  kind: "pre_publish" | "post_publish",
  report: SmokeCheckReport,
  userId: string | null,
): Promise<void> {
  const criticalFailed = report.results.filter((r) => r.critical && !r.ok).length;
  const ok = report.totals.failed === 0 && criticalFailed === 0;
  try {
    await supabase.from("smoke_check_runs").insert({
      kind,
      origin: report.origin,
      total: report.totals.total,
      passed: report.totals.passed,
      failed: report.totals.failed,
      warned: report.totals.warned,
      critical_failed: criticalFailed,
      ok,
      results: report.results,
      triggered_by: userId,
    });
  } catch {
    /* history persistence is best-effort; never break the gate on log write */
  }
}


export const runSmokeChecks = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<SmokeCheckReport> => {
    const req = getRequest();
    const url = new URL(req.url);
    const origin = `${url.protocol}//${url.host}`;
    // Only fall back to the published origin when we're running from a preview
    // build; on the published site the same-origin fetch already sees real HTML.
    const publicOrigin = isPreviewOrigin(origin) ? resolvePublicOrigin(origin) : null;

    const { data: visRows } = await context.supabase
      .from("page_visibility")
      .select("page_slug, section_key, enabled");
    const offSlugs = new Set(
      ((visRows ?? []) as Array<{ page_slug: string; section_key: string | null; enabled: boolean }>)
        .filter((r) => !r.section_key && !r.enabled)
        .map((r) => r.page_slug),
    );
    const pageSlugForPath = (p: string) => (p === "/" ? "home" : p.slice(1));

    const results = await Promise.all(
      TARGETS.map((t) => checkOne(origin, t, offSlugs.has(pageSlugForPath(t.path)), publicOrigin)),
    );

    const failed = results.filter((r) => !r.ok && r.critical).length;
    const warned = results.filter((r) => !r.ok && !r.critical).length;
    const report: SmokeCheckReport = {
      generated_at: new Date().toISOString(),
      origin: publicOrigin ? `${origin} (content verified via ${publicOrigin})` : origin,
      totals: { total: results.length, passed: results.filter((r) => r.ok).length, failed, warned },
      results,
    };
    await persistRun(context.supabase, "pre_publish", report, context.userId ?? null);
    return report;
  });

/**
 * Re-run a single smoke-check target by path. Used from the report UI to
 * retry an individual failed critical check without re-probing every route.
 * Does not persist a new history row — it's an interactive diagnostic.
 */
export const runSingleSmokeCheck = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: { path: string; origin?: string | null } | undefined) => {
    const path = (data?.path ?? "").trim();
    if (!path.startsWith("/")) throw new Error(`Invalid path: ${path}`);
    const rawOrigin = (data?.origin ?? "").trim();
    let origin: string | null = null;
    if (rawOrigin) {
      try {
        const u = new URL(rawOrigin);
        origin = `${u.protocol}//${u.host}`;
      } catch {
        throw new Error(`Invalid origin: ${rawOrigin}`);
      }
    }
    return { path, origin };
  })
  .handler(async ({ data, context }): Promise<SmokeCheckResult> => {
    const target = TARGETS.find((t) => t.path === data.path);
    if (!target) throw new Error(`Unknown smoke check target: ${data.path}`);

    const req = getRequest();
    const current = new URL(req.url);
    const currentOrigin = `${current.protocol}//${current.host}`;
    const origin = data.origin ?? currentOrigin;
    const publicOrigin =
      !data.origin && isPreviewOrigin(currentOrigin) ? resolvePublicOrigin(currentOrigin) : null;

    const { data: visRows } = await context.supabase
      .from("page_visibility")
      .select("page_slug, section_key, enabled");
    const offSlugs = new Set(
      ((visRows ?? []) as Array<{ page_slug: string; section_key: string | null; enabled: boolean }>)
        .filter((r) => !r.section_key && !r.enabled)
        .map((r) => r.page_slug),
    );
    const pageSlug = target.path === "/" ? "home" : target.path.slice(1);
    return checkOne(origin, target, offSlugs.has(pageSlug), publicOrigin);
  });



/**
 * Post-publish smoke check: probes the *published* origin directly (no preview
 * auth wall handling needed) and validates the critical Home + Auth content.
 * Intended to run automatically after `preview_ui--publish` succeeds so the
 * gate's verdict is confirmed against the real live HTML, not the preview build.
 */
export const runPublishedSmokeChecks = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: { origin?: string | null } | undefined) => {
    const raw = (data?.origin ?? "").trim();
    if (!raw) return { origin: null as string | null };
    try {
      const u = new URL(raw);
      return { origin: `${u.protocol}//${u.host}` };
    } catch {
      throw new Error(`Invalid origin: ${raw}`);
    }
  })
  .handler(async ({ data, context }): Promise<SmokeCheckReport> => {
    const req = getRequest();
    const current = new URL(req.url);
    const currentOrigin = `${current.protocol}//${current.host}`;
    const origin =
      data.origin ??
      resolvePublicOrigin(currentOrigin) ??
      (isPreviewOrigin(currentOrigin) ? "https://domainry.app" : currentOrigin);

    const { data: visRows } = await context.supabase
      .from("page_visibility")
      .select("page_slug, section_key, enabled");
    const offSlugs = new Set(
      ((visRows ?? []) as Array<{ page_slug: string; section_key: string | null; enabled: boolean }>)
        .filter((r) => !r.section_key && !r.enabled)
        .map((r) => r.page_slug),
    );
    const pageSlugForPath = (p: string) => (p === "/" ? "home" : p.slice(1));

    // Only probe critical routes on the live origin — this is a post-publish
    // confirmation, not a full audit. `publicOrigin=null` disables the preview
    // auth-wall fallback path since we're already on the published origin.
    const criticalTargets = TARGETS.filter((t) => t.critical);

    // Retry with exponential backoff to absorb CDN/edge propagation delays
    // after a fresh publish. We re-run only the still-failing critical checks
    // on each attempt so passing routes aren't hammered.
    const BACKOFF_MS = [0, 2000, 5000, 10000, 20000];
    const MAX_ATTEMPTS = BACKOFF_MS.length;
    const resultsByPath = new Map<string, SmokeCheckResult>();
    const attemptsByPath = new Map<string, number>();
    let attemptsUsed = 0;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (BACKOFF_MS[attempt] > 0) {
        await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt]));
      }
      const pending = criticalTargets.filter((t) => {
        const prev = resultsByPath.get(t.path);
        return !prev || !prev.ok;
      });
      if (pending.length === 0) break;
      attemptsUsed = attempt + 1;
      const batch = await Promise.all(
        pending.map((t) => checkOne(origin, t, offSlugs.has(pageSlugForPath(t.path)), null)),
      );
      for (let i = 0; i < batch.length; i++) {
        const t = pending[i];
        const r = batch[i];
        resultsByPath.set(t.path, r);
        attemptsByPath.set(t.path, (attemptsByPath.get(t.path) ?? 0) + 1);
      }
      const stillFailing = criticalTargets.some((t) => {
        const r = resultsByPath.get(t.path);
        return !r || !r.ok;
      });
      if (!stillFailing) break;
    }

    const results = criticalTargets.map((t) => {
      const r = resultsByPath.get(t.path)!;
      const tries = attemptsByPath.get(t.path) ?? 1;
      if (tries > 1) {
        return {
          ...r,
          findings: [...r.findings, `retried ${tries - 1}x after propagation delay`],
        };
      }
      return r;
    });

    const failed = results.filter((r) => !r.ok && r.critical).length;
    const warned = results.filter((r) => !r.ok && !r.critical).length;
    const report: SmokeCheckReport = {
      generated_at: new Date().toISOString(),
      origin: `${origin} (post-publish verification, ${attemptsUsed} attempt${attemptsUsed === 1 ? "" : "s"})`,
      totals: { total: results.length, passed: results.filter((r) => r.ok).length, failed, warned },
      results,
    };
    await persistRun(context.supabase, "post_publish", report, context.userId ?? null);
    return report;
  });


export type SmokeCheckHistoryRow = {
  id: string;
  kind: "pre_publish" | "post_publish";
  origin: string;
  total: number;
  passed: number;
  failed: number;
  warned: number;
  critical_failed: number;
  ok: boolean;
  created_at: string;
  triggered_by: string | null;
};

export const listSmokeCheckHistory = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((data: { limit?: number; kind?: "pre_publish" | "post_publish" | "all" } | undefined) => ({
    limit: Math.min(Math.max(data?.limit ?? 50, 1), 200),
    kind: data?.kind ?? "all",
  }))
  .handler(async ({ data, context }): Promise<SmokeCheckHistoryRow[]> => {
    let q = context.supabase
      .from("smoke_check_runs")
      .select("id, kind, origin, total, passed, failed, warned, critical_failed, ok, created_at, triggered_by")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.kind !== "all") q = q.eq("kind", data.kind);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return (rows ?? []) as SmokeCheckHistoryRow[];
  });

export type SmokeCheckHistoryDetail = SmokeCheckHistoryRow & { results: SmokeCheckResult[] };

export const getSmokeCheckRun = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((data: { id: string }) => {
    if (!data?.id) throw new Error("id is required");
    return { id: data.id };
  })
  .handler(async ({ data, context }): Promise<SmokeCheckHistoryDetail | null> => {
    const { data: row, error } = await context.supabase
      .from("smoke_check_runs")
      .select("id, kind, origin, total, passed, failed, warned, critical_failed, ok, created_at, triggered_by, results")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (row as SmokeCheckHistoryDetail | null) ?? null;
  });


