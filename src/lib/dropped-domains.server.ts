// Server-only helpers: scrape a public daily drop list with Firecrawl,
// filter to "good" candidates, and upsert into the dropped_domains table.
import Firecrawl from "@mendable/firecrawl-js";

const ALLOWED_TLDS = new Set(["com", "io", "ai", "co"]);
const MAX_LEN_INCLUDING_TLD = 20; // sld <= ~16 chars

// Known registrars, marketplaces, and mega-brands that appear as
// navigation/footer/link noise on drop-list pages. These are NOT drops.
const BRAND_BLOCKLIST = new Set([
  "godaddy","namecheap","name","dynadot","porkbun","enom","networksolutions",
  "domain","domains","domaintools","expireddomains","dropcatch","snapnames",
  "namejet","sedo","afternic","dan","huggingdomains","escrow","whois",
  "google","gmail","youtube","facebook","instagram","twitter","x","meta",
  "microsoft","apple","amazon","aws","cloudflare","github","gitlab","linkedin",
  "reddit","wikipedia","yahoo","bing","tiktok","netflix","paypal","stripe",
  "shopify","wordpress","wix","squarespace","medium","substack","notion",
  "openai","chatgpt","anthropic","claude","gemini","icann","verisign",
  "namesilo","hover","gandi","register","1and1","ionos","hostgator","bluehost",
  "siteground","godaddyauctions","expireddomain","freshdrop","namebio",
]);

// Tiny common-word list (keeps bundle small). "Dictionary" filter uses this
// as a heuristic; you can grow it later or swap for a real wordlist.
const COMMON_WORDS = new Set([
  "app","ace","air","art","arc","auto","bank","base","bay","bear","bee","best","big","bit","blue","boat","body","bold","book","boss","box","brand","bright","buy","cafe","calm","camp","car","cash","cast","cat","chef","chip","city","clay","clean","clear","cloud","club","code","coin","cold","cool","core","craft","cream","crew","crown","cube","cup","dark","dash","data","dawn","deal","deep","desk","dev","digital","dine","dish","dive","dog","door","dot","draft","dream","drive","drop","dust","east","easy","eco","edge","elite","echo","enjoy","epic","era","face","fair","farm","fast","fine","fire","first","fish","fit","five","fix","flame","flash","flex","flow","fly","food","form","forge","forum","fox","free","fresh","friend","from","front","fuel","fun","future","gain","game","gate","gem","gen","gift","give","glass","global","glow","gold","good","grand","green","grid","grip","group","grove","grow","hall","hand","happy","harbor","hat","haven","head","heart","help","hero","high","hill","hint","home","hope","host","hot","house","hub","hunt","idea","index","inn","iron","island","java","jet","join","joy","jump","key","kind","king","kite","lab","lake","land","lane","large","last","launch","lava","lead","learn","legend","less","level","life","light","line","link","list","live","local","lock","loft","logic","long","look","loop","loud","love","luck","lush","mad","main","make","man","map","mark","market","master","match","max","may","meet","memo","meta","mind","mint","mix","mob","mode","modern","mojo","moment","moon","more","most","move","muse","name","nano","native","nature","near","neat","need","nest","net","new","news","next","nice","night","node","noble","north","nova","oak","ocean","odd","office","onyx","open","orbit","order","origin","oven","over","owl","pace","page","paint","palm","panda","paper","park","part","pass","past","path","peak","pearl","peer","perfect","pet","phase","pilot","pine","pipe","pixel","place","plan","plant","play","plaza","plot","plum","plus","point","poll","pond","port","post","power","press","prime","print","private","prize","pro","process","proof","proper","proto","proud","proxy","pulse","punk","pure","push","quest","quick","quiet","race","rain","rank","rapid","rare","rate","reach","real","red","reef","relay","rely","remix","render","reserve","rest","retro","rider","rise","risk","river","road","rock","rocket","root","rose","route","royal","run","safe","sage","sail","salt","sand","save","scale","school","score","scout","seal","seed","send","sense","serve","set","shade","shape","share","sharp","shed","shell","shield","shift","shine","ship","shop","shore","short","show","side","sign","silk","silver","site","sky","slate","sleek","slice","slide","slim","slot","small","smart","smash","smile","smith","snap","snow","soft","solar","solid","son","song","sonic","soul","sound","source","south","space","span","spark","spec","spell","spend","spin","spire","spirit","spot","spring","sprint","square","stack","stage","stamp","star","start","state","stay","steel","stem","step","still","stock","stone","store","storm","story","stream","strike","strong","study","style","sub","summit","sun","super","surf","swap","sweet","swim","swing","sync","table","tag","take","tap","target","task","team","tech","tempo","tent","test","text","the","theme","think","this","thread","three","throne","tick","tide","tiger","tile","time","tiny","tip","title","today","tone","tool","top","torch","touch","tour","tower","town","track","trade","trail","train","trek","trend","tribe","trip","true","trust","try","tube","tune","turbo","turn","twin","type","ultra","under","unit","up","urban","use","valley","value","vault","vector","venture","verse","very","view","villa","vine","vip","virtual","vision","vital","vivid","voice","volt","vote","voyage","wade","wake","walk","wall","warm","warp","wash","watch","water","wave","way","wealth","web","week","weld","well","west","when","white","wide","wild","win","wind","wine","wing","wire","wise","wish","wolf","won","wood","word","work","world","wrap","yard","year","yes","yield","yoga","young","your","zen","zero","zone","zoom"
]);

export type Candidate = {
  domain: string;
  tld: string;
  length: number;
  score: number;
  is_dictionary_word: boolean;
};

const DOMAIN_RE = /\b([a-z0-9][a-z0-9-]{0,30}[a-z0-9])\.(com|io|ai|co)\b/gi;

export function extractCandidates(text: string): Candidate[] {
  const out = new Map<string, Candidate>();
  let m: RegExpExecArray | null;
  while ((m = DOMAIN_RE.exec(text)) !== null) {
    const sld = m[1].toLowerCase();
    const tld = m[2].toLowerCase();
    if (!ALLOWED_TLDS.has(tld)) continue;
    // Short + clean: no digits, no hyphens
    if (/[0-9-]/.test(sld)) continue;
    if (sld.length < 3 || sld.length > 16) continue;
    // Skip well-known brands/registrars that show up as page chrome
    if (BRAND_BLOCKLIST.has(sld)) continue;
    // Skip anything containing a brand as a substring (godaddyauctions, etc.)
    let brandHit = false;
    for (const b of BRAND_BLOCKLIST) {
      if (b.length >= 5 && sld.includes(b)) { brandHit = true; break; }
    }
    if (brandHit) continue;
    const domain = `${sld}.${tld}`;
    if (out.has(domain)) continue;
    const length = domain.length;
    if (length > MAX_LEN_INCLUDING_TLD) continue;
    const isWord = COMMON_WORDS.has(sld);
    // Score: shorter = better; dictionary word = +30; premium TLD bump
    let score = 100 - sld.length * 4;
    if (isWord) score += 30;
    if (tld === "com") score += 15;
    else if (tld === "ai") score += 10;
    else if (tld === "io") score += 8;
    out.set(domain, { domain, tld, length, score, is_dictionary_word: isWord });
  }
  return [...out.values()].sort((a, b) => b.score - a.score);
}

// Free public daily drop feed. If it changes, the scrape simply returns 0 and
// we log — no crash. Users can swap in a paid API later without touching UI.
const DROP_SOURCES = [
  "https://www.expireddomains.net/deleted-com-domains/",
  "https://member.expireddomains.net/domains/combinedexpired/",
];

// Curated list of public expiring-drop feeds admins can scan on demand.
export const KNOWN_DROP_FEEDS: { id: string; label: string; url: string }[] = [
  { id: "expireddomains-com",      label: "ExpiredDomains — Deleted .com",      url: "https://www.expireddomains.net/deleted-com-domains/" },
  { id: "expireddomains-net",      label: "ExpiredDomains — Deleted .net",      url: "https://www.expireddomains.net/deleted-net-domains/" },
  { id: "expireddomains-org",      label: "ExpiredDomains — Deleted .org",      url: "https://www.expireddomains.net/deleted-org-domains/" },
  { id: "expireddomains-combined", label: "ExpiredDomains — Combined expiring", url: "https://member.expireddomains.net/domains/combinedexpired/" },
  { id: "dropcatch-today",         label: "DropCatch — Today's list",           url: "https://www.dropcatch.com/domain/todaysList" },
  { id: "namejet-featured",        label: "NameJet — Featured drops",           url: "https://www.namejet.com/featured-auctions" },
  { id: "snapnames-upcoming",      label: "SnapNames — Upcoming",               url: "https://www.snapnames.com/UpcomingAuctions.action" },
];

// Scrape an arbitrary list of feed URLs (used by the on-demand feed scanner).
export async function scrapeCandidatesFromUrls(urls: string[]): Promise<{
  candidates: Candidate[];
  scanned: number;
  sources: { url: string; ok: boolean; error?: string }[];
}> {
  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) throw new Error("FIRECRAWL_API_KEY not configured");
  const firecrawl = new Firecrawl({ apiKey });

  const all: Candidate[] = [];
  const sources: { url: string; ok: boolean; error?: string }[] = [];
  for (const url of urls) {
    try {
      const res = await firecrawl.scrape(url, {
        formats: ["markdown"],
        onlyMainContent: true,
      });
      const md =
        (res && "markdown" in res && (res as { markdown?: string }).markdown) ||
        (res as { data?: { markdown?: string } })?.data?.markdown ||
        "";
      if (md) all.push(...extractCandidates(md));
      sources.push({ url, ok: true });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      console.error("feed scrape failed", url, error);
      sources.push({ url, ok: false, error });
    }
  }
  const dedup = new Map<string, Candidate>();
  for (const c of all) {
    const prev = dedup.get(c.domain);
    if (!prev || c.score > prev.score) dedup.set(c.domain, c);
  }
  const candidates = [...dedup.values()].sort((a, b) => b.score - a.score);
  return { candidates, scanned: all.length, sources };
}

// Scrape only — returns candidates (before dedup cap) without any DB writes.
// Used by the admin "Discover more drops" flow to preview extras that the
// automated import cap would otherwise skip.
export async function scrapeCandidates(): Promise<{
  candidates: Candidate[];
  scanned: number;
  sources: { url: string; ok: boolean; error?: string }[];
}> {
  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) throw new Error("FIRECRAWL_API_KEY not configured");
  const firecrawl = new Firecrawl({ apiKey });

  const all: Candidate[] = [];
  const sources: { url: string; ok: boolean; error?: string }[] = [];
  for (const url of DROP_SOURCES) {
    try {
      const res = await firecrawl.scrape(url, {
        formats: ["markdown"],
        onlyMainContent: true,
      });
      const md =
        (res && "markdown" in res && (res as { markdown?: string }).markdown) ||
        (res as { data?: { markdown?: string } })?.data?.markdown ||
        "";
      if (md) all.push(...extractCandidates(md));
      sources.push({ url, ok: true });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      console.error("scrape failed", url, error);
      sources.push({ url, ok: false, error });
    }
  }

  // Deduplicate across sources, keep highest score.
  const dedup = new Map<string, Candidate>();
  for (const c of all) {
    const prev = dedup.get(c.domain);
    if (!prev || c.score > prev.score) dedup.set(c.domain, c);
  }
  const candidates = [...dedup.values()].sort((a, b) => b.score - a.score);
  return { candidates, scanned: all.length, sources };
}

export async function readDropsImportCap(): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const cap = await readNumericSetting(supabaseAdmin, "drops_import_cap", 500);
  return Math.max(1, Math.min(500, Math.round(cap)));
}

const VALID_REGISTRARS = ["namecheap", "godaddy", "dynadot", "porkbun", "sav"] as const;
type DefaultRegistrar = (typeof VALID_REGISTRARS)[number];

export async function readDefaultRegistrar(): Promise<DefaultRegistrar> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  try {
    const client = supabaseAdmin as unknown as SettingsReader;
    const { data } = await client
      .from("platform_settings")
      .select("value")
      .eq("key", "default_registrar")
      .maybeSingle();
    const raw = (data as { value?: unknown } | null)?.value;
    const v = typeof raw === "string" ? raw : (raw as { registrar?: string } | null)?.registrar;
    if (v && (VALID_REGISTRARS as readonly string[]).includes(v)) return v as DefaultRegistrar;
  } catch {
    // fall through to default
  }
  return "namecheap";
}


export async function scrapeAndStore() {
  const { candidates, scanned } = await scrapeCandidates();
  const cap = await readDropsImportCap();
  const rows = candidates.slice(0, cap);
  if (rows.length === 0) return { inserted: 0, scanned };

  const defaultRegistrar = await readDefaultRegistrar();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin
    .from("dropped_domains")
    .upsert(
      rows.map((r) => ({
        domain: r.domain,
        tld: r.tld,
        length: r.length,
        score: r.score,
        is_dictionary_word: r.is_dictionary_word,
        source: "firecrawl:expireddomains",
        seen_at: new Date().toISOString(),
        registrar: defaultRegistrar,
      })),
      { onConflict: "domain", ignoreDuplicates: false },
    );
  if (error) throw new Error(error.message);
  return { inserted: rows.length, scanned };
}



// ---- Availability checker ----
// Uses RDAP to determine if a name is currently registered.
// 404 => available, 200 => registered. We prefer IANA-published registry
// RDAP endpoints and keep rdap.org only as a fallback, which avoids a single
// overloaded proxy becoming the failure point for admin refreshes.
//
// Performance & reliability:
//  - TTL cache via `staleMinutes`: rows checked more recently than the TTL are
//    skipped entirely so cron re-runs are cheap.
//  - Bulk rate limit: RDAP requests run in fixed-size concurrent batches with
//    a short pause between batches, and each request has a hard timeout so
//    one slow registry can't stall the whole run.
//  - 429/5xx are treated as "unknown" (no DB write for status) so the row
//    stays queued and retries on the next run — no history noise, no false
//    "taken" flip.
//  - DB writes are batched: one upsert for domain patches, one insert for
//    the history rows, instead of one round-trip per domain.
const RDAP_TIMEOUT_MS = 10_000;
const RDAP_CONCURRENCY = 2;
const RDAP_BATCH_PAUSE_MS = 1_250;
const RDAP_MAX_RETRIES = 2;
const RDAP_USER_AGENT = "DomainryBot/1.0 (+https://domainry.app; rdap-availability-check)";
const DEFAULT_STALE_MINUTES = 20;
const DEFAULT_FAILURE_COOLDOWN_MINUTES = 10;
const DEFAULT_LOOKUP_CACHE_TTL_SECONDS = 600; // 10 minutes — dedupes repeated admin refreshes
const RDAP_BOOTSTRAP_TTL_MS = 24 * 60 * 60_000;
const RDAP_BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";

// In-memory per-domain RDAP result cache. Prevents repeated admin refreshes
// (targeted retries, bypassed DB TTLs, etc.) from hammering RDAP for the same
// domain within the configured TTL window. Only definitive results are cached;
// unknown/retryable failures are never memoized so the next call can recover.
type CachedRdap = { result: RdapResult; expiresAt: number };
const rdapResultCache = new Map<string, CachedRdap>();
let rdapCacheHits = 0;
let rdapCacheMisses = 0;

function getCachedRdap(domain: string): RdapResult | null {
  const key = domain.toLowerCase();
  const hit = rdapResultCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    rdapResultCache.delete(key);
    return null;
  }
  return hit.result;
}

function setCachedRdap(domain: string, result: RdapResult, ttlSeconds: number) {
  if (ttlSeconds <= 0) return;
  if (result.registered === null) return; // never cache unknown/retryable outcomes
  rdapResultCache.set(domain.toLowerCase(), {
    result,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

export function clearRdapLookupCache(domain?: string): number {
  if (domain) {
    const existed = rdapResultCache.delete(domain.toLowerCase());
    return existed ? 1 : 0;
  }
  const size = rdapResultCache.size;
  rdapResultCache.clear();
  return size;
}

export function getRdapLookupCacheStats() {
  const now = Date.now();
  let live = 0;
  const entries: Array<{
    domain: string;
    expiresAt: string;
    ttlRemainingSeconds: number;
    expired: boolean;
  }> = [];
  for (const [domain, entry] of rdapResultCache.entries()) {
    const remainingMs = entry.expiresAt - now;
    const expired = remainingMs <= 0;
    if (!expired) live += 1;
    entries.push({
      domain,
      expiresAt: new Date(entry.expiresAt).toISOString(),
      ttlRemainingSeconds: Math.max(0, Math.round(remainingMs / 1000)),
      expired,
    });
  }
  entries.sort((a, b) => a.ttlRemainingSeconds - b.ttlRemainingSeconds);
  const total = rdapCacheHits + rdapCacheMisses;
  return {
    size: rdapResultCache.size,
    live,
    hits: rdapCacheHits,
    misses: rdapCacheMisses,
    hitRate: total > 0 ? rdapCacheHits / total : null,
    defaultTtlSeconds: DEFAULT_LOOKUP_CACHE_TTL_SECONDS,
    entries,
  };
}


// Circuit breaker tuning for per-endpoint RDAP health.
// Backoff is exponential with jitter, capped, and the breaker only trips OPEN
// after CB_FAILURE_THRESHOLD consecutive failures. A single HALF_OPEN probe
// after the cooldown decides whether to close (success) or re-open with a
// longer backoff (failure).
const CB_FAILURE_THRESHOLD = 3;
const CB_BASE_COOLDOWN_MS = 30_000; // first trip: 30s
const CB_MAX_COOLDOWN_MS = 30 * 60_000; // hard cap: 30m
const CB_JITTER_RATIO = 0.25; // ±25%

type CircuitState = "closed" | "open" | "half-open";
type TripReason =
  | "http_5xx"
  | "http_429"
  | "http_4xx"
  | "timeout"
  | "network"
  | "parse_error"
  | "probe_failed"
  | "unknown";
type EndpointHealth = {
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  unhealthyUntil: number; // 0 when closed
  lastError: string | null;
  lastStatus: string | null;
  lastAttemptAt: number | null;
  lastSuccessAt: number | null;
  totalFailures: number;
  totalSuccesses: number;
  // Diagnostics: why the breaker last tripped, when, and the cooldown applied.
  lastTripReason: TripReason | null;
  lastTripAt: number | null;
  retryAfterAppliedMs: number | null;
  tripCount: number;
};


const rdapEndpointHealth = new Map<string, EndpointHealth>();

type RdapEndpoint = {
  key: string;
  url: string;
  source: "iana" | "fallback";
};

type RdapBootstrap = {
  services?: Array<[string[], string[]]>;
};

let rdapBootstrapCache: { expiresAt: number; map: Map<string, string[]> } | null = null;


export type RdapResult = {
  registered: boolean | null;
  registeredAt: string | null;
  status: string;
  error: string | null;
};

// ---------------- Per-TLD RDAP stats ----------------
// In-memory counters bucketed by TLD. Populated by fetchRdapEndpoint and read
// by admin tooling (retryFailedRegisteredAt returns a delta snapshot per run).
export type RdapTldStat = {
  tld: string;
  attempts: number;
  ok: number;
  fail: number;
  redirects: number;
  statuses: Record<string, number>;
  endpoints: Record<string, number>;
  sampleErrors: string[];
  lastAt: number | null;
};

const rdapTldStats = new Map<string, RdapTldStat>();

function getOrInitTldStat(tld: string): RdapTldStat {
  const existing = rdapTldStats.get(tld);
  if (existing) return existing;
  const fresh: RdapTldStat = {
    tld,
    attempts: 0,
    ok: 0,
    fail: 0,
    redirects: 0,
    statuses: {},
    endpoints: {},
    sampleErrors: [],
    lastAt: null,
  };
  rdapTldStats.set(tld, fresh);
  return fresh;
}

function recordRdapTldEvent(
  domain: string,
  endpointUrl: string,
  outcome: {
    status: string;
    ok: boolean;
    redirected: boolean;
    finalUrl: string | null;
    error: string | null;
  },
) {
  const tld = (domain.split(".").pop() ?? "").toLowerCase() || "?";
  const stat = getOrInitTldStat(tld);
  stat.attempts += 1;
  stat.lastAt = Date.now();
  if (outcome.ok) stat.ok += 1;
  else stat.fail += 1;
  if (outcome.redirected) stat.redirects += 1;
  stat.statuses[outcome.status] = (stat.statuses[outcome.status] ?? 0) + 1;
  const host = rdapHostLabel(endpointUrl);
  stat.endpoints[host] = (stat.endpoints[host] ?? 0) + 1;
  if (outcome.error) {
    let msg = outcome.error.trim();
    if (outcome.redirected && outcome.finalUrl) {
      msg = `${msg} [→ ${rdapHostLabel(outcome.finalUrl)}]`;
    }
    if (msg.length > 180) msg = msg.slice(0, 177) + "…";
    if (!stat.sampleErrors.includes(msg)) {
      stat.sampleErrors.unshift(msg);
      if (stat.sampleErrors.length > 3) stat.sampleErrors.length = 3;
    }
  }
}

export function snapshotRdapTldStats(): RdapTldStat[] {
  return Array.from(rdapTldStats.values()).map((s) => ({
    ...s,
    statuses: { ...s.statuses },
    endpoints: { ...s.endpoints },
    sampleErrors: [...s.sampleErrors],
  }));
}

export function resetRdapTldStats(tld?: string) {
  if (tld) rdapTldStats.delete(tld.toLowerCase());
  else rdapTldStats.clear();
}

/**
 * Compute delta between two snapshots. Used to report what a single admin
 * action (e.g. Retry failed ages) did per-TLD without conflating with
 * background traffic.
 */
export function diffRdapTldStats(
  before: RdapTldStat[],
  after: RdapTldStat[],
): RdapTldStat[] {
  const beforeMap = new Map(before.map((s) => [s.tld, s]));
  const out: RdapTldStat[] = [];
  for (const a of after) {
    const b = beforeMap.get(a.tld);
    if (!b) {
      if (a.attempts > 0) out.push({ ...a });
      continue;
    }
    const attempts = a.attempts - b.attempts;
    if (attempts <= 0) continue;
    const statuses: Record<string, number> = {};
    for (const [k, v] of Object.entries(a.statuses)) {
      const diff = v - (b.statuses[k] ?? 0);
      if (diff > 0) statuses[k] = diff;
    }
    const endpoints: Record<string, number> = {};
    for (const [k, v] of Object.entries(a.endpoints)) {
      const diff = v - (b.endpoints[k] ?? 0);
      if (diff > 0) endpoints[k] = diff;
    }
    out.push({
      tld: a.tld,
      attempts,
      ok: a.ok - b.ok,
      fail: a.fail - b.fail,
      redirects: a.redirects - b.redirects,
      statuses,
      endpoints,
      // sampleErrors is a rolling window; if any errors happened during the
      // delta window (fail>0), show whatever's currently latest.
      sampleErrors: a.fail - b.fail > 0 ? [...a.sampleErrors] : [],
      lastAt: a.lastAt,
    });
  }
  return out.sort((x, y) => y.attempts - x.attempts);
}


function rdapHostLabel(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return "rdap";
  }
}

function hashString(input: string) {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function rotate<T>(items: T[], seed: number) {
  if (items.length <= 1) return items;
  const offset = seed % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

function buildRdapDomainUrl(baseUrl: string, domain: string) {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/domain/${encodeURIComponent(domain)}`;
}

async function loadRdapBootstrapMap(): Promise<Map<string, string[]>> {
  const now = Date.now();
  if (rdapBootstrapCache && rdapBootstrapCache.expiresAt > now) return rdapBootstrapCache.map;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5_000);
    const res = await fetch(RDAP_BOOTSTRAP_URL, {
      headers: { accept: "application/json", "user-agent": RDAP_USER_AGENT },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`IANA RDAP bootstrap ${res.status}`);

    const body = (await res.json()) as RdapBootstrap;
    const map = new Map<string, string[]>();
    for (const service of body.services ?? []) {
      const [tlds, urls] = service;
      for (const tld of tlds ?? []) {
        const key = String(tld).toLowerCase();
        const existing = map.get(key) ?? [];
        map.set(key, [...existing, ...(urls ?? [])]);
      }
    }
    rdapBootstrapCache = { map, expiresAt: now + RDAP_BOOTSTRAP_TTL_MS };
    return map;
  } catch (e) {
    console.error("rdap bootstrap failed", e);
    return rdapBootstrapCache?.map ?? new Map<string, string[]>();
  }
}

async function resolveRdapEndpoints(domain: string): Promise<RdapEndpoint[]> {
  const tld = domain.toLowerCase().split(".").pop() ?? "";
  const bootstrap = await loadRdapBootstrapMap();
  const bases = bootstrap.get(tld) ?? [];
  const endpoints: RdapEndpoint[] = bases.map((base) => ({
    key: `iana:${rdapHostLabel(base)}`,
    source: "iana",
    url: buildRdapDomainUrl(base, domain),
  }));

  endpoints.push({
    key: "fallback:rdap.org",
    source: "fallback",
    url: `https://rdap.org/domain/${encodeURIComponent(domain)}`,
  });

  const unique = new Map<string, RdapEndpoint>();
  for (const endpoint of endpoints) unique.set(endpoint.url, endpoint);
  return rotate([...unique.values()], hashString(`${domain}:${Math.floor(Date.now() / 60_000)}`));
}

function getOrInitHealth(key: string): EndpointHealth {
  const existing = rdapEndpointHealth.get(key);
  if (existing) return existing;
  const fresh: EndpointHealth = {
    state: "closed",
    consecutiveFailures: 0,
    openedAt: null,
    unhealthyUntil: 0,
    lastError: null,
    lastStatus: null,
    lastAttemptAt: null,
    lastSuccessAt: null,
    totalFailures: 0,
    totalSuccesses: 0,
    lastTripReason: null,
    lastTripAt: null,
    retryAfterAppliedMs: null,
    tripCount: 0,
  };

  rdapEndpointHealth.set(key, fresh);
  return fresh;
}

// A breaker is only "cooling down" when OPEN. In HALF_OPEN we allow one probe;
// CLOSED endpoints always pass through.
function endpointIsCoolingDown(endpoint: RdapEndpoint) {
  const state = rdapEndpointHealth.get(endpoint.key);
  if (!state) return false;
  if (state.state === "open" && state.unhealthyUntil > Date.now()) return true;
  return false;
}

// Transition to HALF_OPEN if the OPEN cooldown has elapsed so the next call
// tries the endpoint once as a probe.
function tickBreakerState(endpoint: RdapEndpoint) {
  const state = getOrInitHealth(endpoint.key);
  if (state.state === "open" && state.unhealthyUntil <= Date.now()) {
    const prev = state.state;
    state.state = "half-open";
    console.info(
      JSON.stringify({
        event: "rdap.breaker.transition",
        endpoint: endpoint.key,
        from: prev,
        to: "half-open",
        at: new Date().toISOString(),
        totalFailures: state.totalFailures,
        totalSuccesses: state.totalSuccesses,
      }),
    );
  }
  return state;
}

function computeBackoffMs(consecutiveFailures: number, retryAfterMs?: number) {
  if (retryAfterMs && retryAfterMs > 0) {
    return Math.min(Math.max(retryAfterMs, CB_BASE_COOLDOWN_MS), CB_MAX_COOLDOWN_MS);
  }
  const exp = CB_BASE_COOLDOWN_MS * 2 ** Math.max(0, consecutiveFailures - CB_FAILURE_THRESHOLD);
  const capped = Math.min(exp, CB_MAX_COOLDOWN_MS);
  const jitter = capped * CB_JITTER_RATIO * (Math.random() * 2 - 1); // ±25%
  return Math.max(CB_BASE_COOLDOWN_MS, Math.round(capped + jitter));
}

// Classify the failure so operators can filter incidents (upstream 5xx vs.
// rate-limit vs. transport error) without eyeballing the free-form error text.
function classifyTripReason(
  error: string | null,
  status: string | null,
  wasHalfOpen: boolean,
): TripReason {
  if (wasHalfOpen) return "probe_failed";
  if (status) {
    const code = Number(status);
    if (Number.isFinite(code)) {
      if (code === 429) return "http_429";
      if (code >= 500) return "http_5xx";
      if (code >= 400) return "http_4xx";
    }
  }
  const err = (error ?? "").toLowerCase();
  if (!err) return "unknown";
  if (err.includes("abort") || err.includes("timeout") || err.includes("timed out")) return "timeout";
  if (err.includes("parse") || err.includes("json") || err.includes("invalid response")) return "parse_error";
  if (
    err.includes("fetch") ||
    err.includes("network") ||
    err.includes("econn") ||
    err.includes("dns") ||
    err.includes("socket") ||
    err.includes("tls")
  ) return "network";
  return "unknown";
}

function markEndpointUnhealthy(
  endpoint: RdapEndpoint,
  error: string | null,
  status: string | null,
  retryAfterMs?: number,
) {
  const state = getOrInitHealth(endpoint.key);
  const wasHalfOpen = state.state === "half-open";
  const prevState = state.state;
  state.consecutiveFailures += 1;
  state.totalFailures += 1;
  state.lastError = error;
  state.lastStatus = status;
  state.lastAttemptAt = Date.now();

  const trip = state.consecutiveFailures >= CB_FAILURE_THRESHOLD || wasHalfOpen;
  if (trip) {
    const cooldown = computeBackoffMs(state.consecutiveFailures, retryAfterMs);
    const reason = classifyTripReason(error, status, wasHalfOpen);
    state.state = "open";
    state.openedAt = Date.now();
    state.unhealthyUntil = Date.now() + cooldown;
    state.lastTripReason = reason;
    state.lastTripAt = Date.now();
    state.retryAfterAppliedMs = cooldown;
    state.tripCount += 1;
    console.warn(
      JSON.stringify({
        event: "rdap.breaker.trip",
        endpoint: endpoint.key,
        from: prevState,
        to: "open",
        reason,
        status,
        error,
        consecutiveFailures: state.consecutiveFailures,
        cooldownMs: cooldown,
        nextRetryAt: new Date(state.unhealthyUntil).toISOString(),
        retryAfterHintMs: retryAfterMs ?? null,
        tripCount: state.tripCount,
        totalFailures: state.totalFailures,
        at: new Date(state.lastTripAt).toISOString(),
      }),
    );
  } else {
    console.warn(
      JSON.stringify({
        event: "rdap.endpoint.failure",
        endpoint: endpoint.key,
        state: state.state,
        status,
        error,
        consecutiveFailures: state.consecutiveFailures,
        totalFailures: state.totalFailures,
        at: new Date(state.lastAttemptAt).toISOString(),
      }),
    );
  }
}

function markEndpointHealthy(endpoint: RdapEndpoint) {
  const state = getOrInitHealth(endpoint.key);
  const wasOpen = state.state === "open" || state.state === "half-open";
  const prevState = state.state;
  state.state = "closed";
  state.consecutiveFailures = 0;
  state.openedAt = null;
  state.unhealthyUntil = 0;
  state.lastError = null;
  state.lastStatus = "200";
  state.lastAttemptAt = Date.now();
  state.lastSuccessAt = Date.now();
  state.totalSuccesses += 1;
  if (wasOpen) {
    console.info(
      JSON.stringify({
        event: "rdap.breaker.recover",
        endpoint: endpoint.key,
        from: prevState,
        to: "closed",
        at: new Date(state.lastSuccessAt).toISOString(),
        totalSuccesses: state.totalSuccesses,
      }),
    );
  }
}

// Admin-facing snapshot of the in-memory circuit breaker state.
export type RdapEndpointHealthSnapshot = {
  key: string;
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: string | null;
  unhealthyUntil: string | null;
  retryInMs: number;
  nextRetryAt: string | null;
  lastError: string | null;
  lastStatus: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  totalFailures: number;
  totalSuccesses: number;
  lastTripReason: TripReason | null;
  lastTripAt: string | null;
  retryAfterAppliedMs: number | null;
  tripCount: number;
};


export function getRdapEndpointHealthSnapshot(): RdapEndpointHealthSnapshot[] {
  const now = Date.now();
  return [...rdapEndpointHealth.entries()]
    .map(([key, s]) => ({
      key,
      state: s.state,
      consecutiveFailures: s.consecutiveFailures,
      openedAt: s.openedAt ? new Date(s.openedAt).toISOString() : null,
      unhealthyUntil: s.unhealthyUntil ? new Date(s.unhealthyUntil).toISOString() : null,
      retryInMs: s.state === "open" ? Math.max(0, s.unhealthyUntil - now) : 0,
      nextRetryAt: s.unhealthyUntil ? new Date(s.unhealthyUntil).toISOString() : null,
      lastError: s.lastError,
      lastStatus: s.lastStatus,
      lastAttemptAt: s.lastAttemptAt ? new Date(s.lastAttemptAt).toISOString() : null,
      lastSuccessAt: s.lastSuccessAt ? new Date(s.lastSuccessAt).toISOString() : null,
      totalFailures: s.totalFailures,
      totalSuccesses: s.totalSuccesses,
      lastTripReason: s.lastTripReason,
      lastTripAt: s.lastTripAt ? new Date(s.lastTripAt).toISOString() : null,
      retryAfterAppliedMs: s.retryAfterAppliedMs,
      tripCount: s.tripCount,
    }))

    .sort((a, b) => (b.retryInMs || 0) - (a.retryInMs || 0));
}

export function resetRdapEndpointBreaker(key?: string) {
  if (key) rdapEndpointHealth.delete(key);
  else rdapEndpointHealth.clear();
}

async function fetchRdapEndpoint(domain: string, endpoint: RdapEndpoint): Promise<RdapResult & { retryAfterMs?: number }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), RDAP_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint.url, {
      method: "GET",
      headers: {
        accept: "application/rdap+json",
        "user-agent": RDAP_USER_AGENT,
      },
      signal: ctrl.signal,
      redirect: "follow",
    });
    const redirected = res.redirected === true || res.url !== endpoint.url;
    const finalUrl = res.url ?? null;
    if (res.status === 404) {
      recordRdapTldEvent(domain, endpoint.url, {
        status: "404", ok: true, redirected, finalUrl, error: null,
      });
      return { registered: false, registeredAt: null, status: "404", error: null };
    }
    if (res.status === 200) {
      let registeredAt: string | null = null;
      let parseError: string | null = null;
      try {
        const body = (await res.json()) as { events?: Array<{ eventAction?: string; eventDate?: string }> };
        const ev = body?.events?.find((e) => e.eventAction === "registration");
        const d = ev?.eventDate;
        if (d && !Number.isNaN(Date.parse(d))) registeredAt = new Date(d).toISOString();
        else parseError = "RDAP 200 but no registration event";
      } catch (e) {
        parseError = `RDAP 200 parse error: ${e instanceof Error ? e.message : String(e)}`;
      }
      recordRdapTldEvent(domain, endpoint.url, {
        status: registeredAt ? "200" : "200-no-reg",
        ok: !!registeredAt,
        redirected,
        finalUrl,
        error: registeredAt ? null : parseError,
      });
      return {
        registered: true,
        registeredAt,
        status: "200",
        error: registeredAt ? null : parseError,
      };
    }
    const ra = res.headers.get("retry-after");
    const raSec = ra ? Number(ra) : NaN;
    const retryAfterMs = Number.isFinite(raSec) && raSec > 0 ? Math.min(raSec * 1000, 30_000) : undefined;
    const status = String(res.status);
    const error = `RDAP ${res.status} ${res.statusText || ""} via ${rdapHostLabel(endpoint.url)}`.trim();
    recordRdapTldEvent(domain, endpoint.url, {
      status, ok: false, redirected, finalUrl, error,
    });
    return {
      registered: null,
      registeredAt: null,
      status,
      retryAfterMs,
      error,
    };
  } catch (e) {
    const name = (e as { name?: string })?.name;
    const msg = e instanceof Error ? e.message : String(e);
    if (name !== "AbortError") console.error("rdap failed", domain, e);
    const status = name === "AbortError" ? "timeout" : "network";
    const error = name === "AbortError"
      ? `Timed out after ${RDAP_TIMEOUT_MS}ms via ${rdapHostLabel(endpoint.url)}`
      : `${msg} via ${rdapHostLabel(endpoint.url)}`;
    recordRdapTldEvent(domain, endpoint.url, {
      status, ok: false, redirected: false, finalUrl: null, error,
    });
    return {
      registered: null,
      registeredAt: null,
      status,
      error,
    };
  } finally {
    clearTimeout(t);
  }
}

function isRetryableRdapStatus(status: string | null | undefined) {
  if (!status) return false;
  return status === "429" || status === "timeout" || status === "network" || /^[5]/.test(status);
}

export async function rdapLookup(domain: string, cacheTtlSeconds: number = DEFAULT_LOOKUP_CACHE_TTL_SECONDS): Promise<RdapResult> {
  if (cacheTtlSeconds > 0) {
    const cached = getCachedRdap(domain);
    if (cached) {
      rdapCacheHits += 1;
      return { ...cached, status: cached.status ?? "cache-hit" };
    }
    rdapCacheMisses += 1;
  }
  const endpoints = await resolveRdapEndpoints(domain);
  let last: RdapResult | null = null;

  for (let attempt = 0; attempt <= RDAP_MAX_RETRIES; attempt += 1) {
    // Tick each endpoint so cooldowns that have elapsed transition to half-open.
    for (const endpoint of endpoints) tickBreakerState(endpoint);
    const available = endpoints.filter((endpoint) => !endpointIsCoolingDown(endpoint));
    const pool = available.length > 0 ? available : endpoints;
    const endpoint = pool[attempt % pool.length];
    const result = await fetchRdapEndpoint(domain, endpoint);
    if (result.registered !== null) {
      markEndpointHealthy(endpoint);
      setCachedRdap(domain, result, cacheTtlSeconds);
      return result;
    }

    last = result;
    if (isRetryableRdapStatus(result.status)) {
      markEndpointUnhealthy(endpoint, result.error, result.status, result.retryAfterMs);
      // Local retry backoff: exponential with jitter, capped, respecting Retry-After.
      const base = 650 * 2 ** attempt;
      const jitter = Math.floor(Math.random() * 400);
      const waitMs = result.retryAfterMs ?? Math.min(8_000, base + jitter);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }

    return result;
  }

  return last ?? {
    registered: null,
    registeredAt: null,
    status: "network",
    error: "No RDAP endpoint returned a usable response",
  };
}



export type WarmResult = {
  domain: string;
  cached: boolean;
  registered: boolean | null;
  status: string | null;
  error?: string | null;
  fromCache: boolean;
};

export async function warmRdapLookupCache(
  inputDomains: string[],
  opts: { concurrency?: number; cacheTtlSeconds?: number } = {},
): Promise<{ requested: number; results: WarmResult[]; skipped: string[] }> {
  const seen = new Set<string>();
  const skipped: string[] = [];
  const domains: string[] = [];
  for (const raw of inputDomains) {
    const d = String(raw ?? "").trim().toLowerCase();
    if (!d) continue;
    if (seen.has(d)) continue;
    seen.add(d);
    if (!DOMAIN_RE.test(d)) {
      skipped.push(d);
      continue;
    }
    domains.push(d);
  }

  const ttl = opts.cacheTtlSeconds ?? DEFAULT_LOOKUP_CACHE_TTL_SECONDS;
  const concurrency = Math.min(Math.max(opts.concurrency ?? 4, 1), 8);
  const results: WarmResult[] = new Array(domains.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= domains.length) return;
      const domain = domains[i];
      const preHit = getCachedRdap(domain);
      if (preHit) {
        results[i] = {
          domain,
          cached: true,
          fromCache: true,
          registered: preHit.registered,
          status: preHit.status ?? "cache-hit",
        };
        continue;
      }
      try {
        const r = await rdapLookup(domain, ttl);
        results[i] = {
          domain,
          cached: r.registered !== null && ttl > 0,
          fromCache: false,
          registered: r.registered,
          status: r.status ?? null,
          error: r.error ?? null,
        };
      } catch (e) {
        results[i] = {
          domain,
          cached: false,
          fromCache: false,
          registered: null,
          status: "network",
          error: e instanceof Error ? e.message : String(e),
        };
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  return { requested: domains.length, results, skipped };
}

export async function fetchRecentDomainsForWarmup(limit: number): Promise<string[]> {
  const capped = Math.min(Math.max(limit, 1), 50);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("dropped_domains")
    .select("domain")
    .eq("status", "approved")
    .order("availability_checked_at", { ascending: true, nullsFirst: true })
    .limit(capped);
  return ((data ?? []) as Array<{ domain: string }>).map((r) => r.domain).filter(Boolean);
}



const DEFAULT_REGISTERED_AT_TTL_HOURS = 720; // 30 days — registration dates rarely change

type SettingsReader = {
  from: (t: string) => {
    select: (c: string) => {
      eq: (k: string, v: string) => {
        maybeSingle: () => Promise<{ data: { value?: unknown } | null }>;
      };
    };
  };
};

async function readNumericSetting(
  supabaseAdmin: unknown,
  key: string,
  fallback: number,
  altField?: string,
): Promise<number> {
  try {
    const client = supabaseAdmin as SettingsReader;
    const { data } = await client
      .from("platform_settings")
      .select("value")
      .eq("key", key)
      .maybeSingle();
    const raw = (data as { value?: unknown } | null)?.value;
    const n =
      typeof raw === "number"
        ? raw
        : typeof raw === "string"
          ? Number(raw)
          : altField
            ? Number((raw as Record<string, unknown>)?.[altField])
            : NaN;
    if (Number.isFinite(n) && n >= 0) return n;
  } catch {
    // fall through to default
  }
  return fallback;
}

async function readRegisteredAtTtlHours(supabaseAdmin: unknown): Promise<number> {
  return readNumericSetting(supabaseAdmin, "rdap_registered_at_ttl_hours", DEFAULT_REGISTERED_AT_TTL_HOURS, "hours");
}

async function readStaleMinutes(supabaseAdmin: unknown): Promise<number> {
  return readNumericSetting(supabaseAdmin, "rdap_stale_minutes", DEFAULT_STALE_MINUTES, "minutes");
}

async function readFailureCooldownMinutes(supabaseAdmin: unknown): Promise<number> {
  return readNumericSetting(supabaseAdmin, "rdap_failure_cooldown_minutes", DEFAULT_FAILURE_COOLDOWN_MINUTES, "minutes");
}

async function readLookupCacheTtlSeconds(supabaseAdmin: unknown): Promise<number> {
  return readNumericSetting(supabaseAdmin, "rdap_lookup_cache_ttl_seconds", DEFAULT_LOOKUP_CACHE_TTL_SECONDS, "seconds");
}

export async function checkAvailability(
  opts: { limit?: number; staleMinutes?: number; registeredAtTtlHours?: number; onlyMissingRegisteredAt?: boolean; ids?: string[]; respectFailureCooldown?: boolean; lookupCacheTtlSeconds?: number } = {},
) {
  const limit = Math.min(Math.max(opts.limit ?? 40, 1), 200);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const staleMinutes = Math.max(
    opts.staleMinutes ?? (await readStaleMinutes(supabaseAdmin)),
    0,
  );
  const cutoffIso = new Date(Date.now() - staleMinutes * 60_000).toISOString();

  const registeredAtTtlHours = Math.max(
    opts.registeredAtTtlHours ?? (await readRegisteredAtTtlHours(supabaseAdmin)),
    0,
  );
  const registeredAtCutoffMs = Date.now() - registeredAtTtlHours * 3_600_000;
  const failureCooldownMinutes = Math.max(await readFailureCooldownMinutes(supabaseAdmin), 0);
  const respectFailureCooldown = opts.respectFailureCooldown ?? true;
  const failureCooldownCutoffMs = Date.now() - failureCooldownMinutes * 60_000;
  const lookupCacheTtlSeconds = Math.max(
    opts.lookupCacheTtlSeconds ?? (await readLookupCacheTtlSeconds(supabaseAdmin)),
    0,
  );

  let q = supabaseAdmin
    .from("dropped_domains")
    .select("id, domain, is_available, taken_at, availability_checked_at, registered_at, rdap_last_status, rdap_last_attempt_at")
    .eq("status", "approved")
    .order("availability_checked_at", { ascending: true, nullsFirst: true })
    .limit(limit);
  if (opts.ids && opts.ids.length > 0) {
    // Targeted retry: only the specified IDs, bypass TTL filter.
    q = q.in("id", opts.ids);
  } else if (opts.onlyMissingRegisteredAt) {
    // Retry mode: only rows where RDAP has never returned a registration date.
    q = q.is("registered_at", null);
  } else if (staleMinutes > 0) {
    // Skip rows that were checked more recently than the TTL cutoff.
    q = q.or(`availability_checked_at.is.null,availability_checked_at.lt.${cutoffIso}`);
  }

  const { data: rows, error } = await q;
  if (error) throw new Error(error.message);
  let deferred = 0;
  const list = (rows ?? []).filter((r) => {
    if (!respectFailureCooldown || failureCooldownMinutes <= 0) return true;
    const lastAttempt = r.rdap_last_attempt_at ? Date.parse(r.rdap_last_attempt_at) : 0;
    if (lastAttempt >= failureCooldownCutoffMs && isRetryableRdapStatus(r.rdap_last_status)) {
      deferred += 1;
      return false;
    }
    return true;
  });
  if (list.length === 0) return { checked: 0, taken: 0, premium: 0, skipped: 0, cached: 0, deferred };

  const now = new Date().toISOString();
  const patches: Array<Record<string, unknown>> = [];
  const historyRows: Array<Record<string, unknown>> = [];
  let taken = 0;
  let premium = 0;
  let skipped = 0;
  let cached = 0;

  // Split rows: those with a fresh cached registered_at can skip the network
  // call entirely and reuse the stored value. Only the remainder hit RDAP.
  const cachedRows: typeof list = [];
  const toLookup = list.filter((r) => {
    const hasRegAt = !!(r as { registered_at?: string | null }).registered_at;
    const checkedAt = r.availability_checked_at ? Date.parse(r.availability_checked_at) : 0;
    const fresh = registeredAtTtlHours > 0 && hasRegAt && checkedAt >= registeredAtCutoffMs;
    if (fresh) {
      cached += 1;
      cachedRows.push(r);
    }
    return !fresh;
  });

  // Record cache-hit diagnostics so the UI can badge these rows as "from cache".
  cachedRows.forEach((r) => {
    patches.push({
      id: r.id,
      domain: r.domain,
      rdap_last_status: "cache",
      rdap_last_error: null,
      rdap_last_attempt_at: now,
      registered_at_source: "cache",
    });
  });

  // Fixed-size batches with a short pause between them — bulk rate limiting.
  for (let i = 0; i < toLookup.length; i += RDAP_CONCURRENCY) {
    const batch = toLookup.slice(i, i + RDAP_CONCURRENCY);
    const results = await Promise.all(batch.map((r) => rdapLookup(r.domain, lookupCacheTtlSeconds)));

    results.forEach((result, idx) => {
      const r = batch[idx] as typeof batch[number] & { registered_at?: string | null };
      const registered = result.registered;
      const attemptFields = {
        rdap_last_status: result.status,
        rdap_last_error: result.error,
        rdap_last_attempt_at: now,
      };
      if (registered === null) {
        skipped += 1;
        patches.push({ id: r.id, domain: r.domain, ...attemptFields });
        return;
      }
      const patch: Record<string, unknown> = {
        id: r.id,
        domain: r.domain,
        availability_checked_at: now,
        ...attemptFields,
      };
      if (registered) {
        patch.is_available = false;
        if (!r.taken_at) patch.taken_at = now;
        if (r.is_available) taken += 1;
        if (result.registeredAt) {
          if (!r.registered_at) patch.registered_at = result.registeredAt;
          // Mark registered_at as freshly sourced from RDAP on this run.
          patch.registered_at_source = "rdap";
          patch.registered_at_fetched_at = now;
        }
      } else {
        patch.is_available = true;
        patch.taken_at = null;
        patch.registered_at = null;
        patch.registered_at_source = null;
        patch.registered_at_fetched_at = null;
        const p = estimatePremium(r.domain);
        patch.is_premium = p.isPremium;
        patch.premium_price_usd = p.priceUsd;
        if (p.isPremium) premium += 1;
      }
      patches.push(patch);
      historyRows.push({
        domain: r.domain,
        is_available: patch.is_available ?? null,
        is_premium: patch.is_premium ?? null,
        premium_price_usd: patch.premium_price_usd ?? null,
        source: "rdap",
        checked_at: now,
      });
    });
    if (i + RDAP_CONCURRENCY < toLookup.length) {
      await new Promise((r) => setTimeout(r, RDAP_BATCH_PAUSE_MS));
    }
  }


  // Batched DB writes: run per-row updates concurrently (rows already exist,
  // so upsert with required NOT NULL columns isn't appropriate here) and one
  // bulk insert for the append-only history log.
  if (patches.length > 0) {
    await Promise.all(
      patches.map((p) => {
        const { id, domain: _domain, ...update } = p as {
          id: string;
          domain: string;
          [k: string]: unknown;
        };
        return supabaseAdmin
          .from("dropped_domains")
          .update(update as never)
          .eq("id", id);
      }),
    );
  }
  if (historyRows.length > 0) {
    const { error: insErr } = await supabaseAdmin
      .from("dropped_domain_checks")
      .insert(historyRows as never);
    if (insErr) console.error("bulk history insert failed", insErr.message);
  }


  return { checked: patches.length, taken, premium, skipped, cached, deferred };
}


// Heuristic premium detection. Registrar pricing APIs require paid keys, so
// we approximate: short SLDs and dictionary words on .com / .ai are almost
// always priced above standard reg fees. Admins can override in the DB.
function estimatePremium(domain: string): { isPremium: boolean; priceUsd: number | null } {
  const [sld = "", tld = ""] = domain.toLowerCase().split(".");
  const len = sld.length;
  const isPremiumTld = tld === "com" || tld === "ai";
  if (!isPremiumTld) return { isPremium: false, priceUsd: null };
  if (len <= 3) return { isPremium: true, priceUsd: tld === "com" ? 25000 : 8000 };
  if (len === 4) return { isPremium: true, priceUsd: tld === "com" ? 5000 : 2000 };
  if (len === 5) return { isPremium: true, priceUsd: tld === "com" ? 1500 : 800 };
  if (COMMON_WORDS.has(sld) && len <= 8) {
    return { isPremium: true, priceUsd: tld === "com" ? 3000 : 1200 };
  }
  return { isPremium: false, priceUsd: null };
}



// Test-only surface: exposes the pure circuit-breaker primitives so unit tests
// can drive OPEN/HALF_OPEN/CLOSED transitions and backoff math without a real
// RDAP server. Not part of the public runtime API.
export const __rdapBreakerInternals = {
  markEndpointUnhealthy,
  markEndpointHealthy,
  tickBreakerState,
  endpointIsCoolingDown,
  computeBackoffMs,
  getOrInitHealth,
  constants: {
    CB_FAILURE_THRESHOLD,
    CB_BASE_COOLDOWN_MS,
    CB_MAX_COOLDOWN_MS,
    CB_JITTER_RATIO,
  },
};


