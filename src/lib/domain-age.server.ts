// Server-only helper: on-demand RDAP lookup for registration date.
// Used to enrich marketplace listings whose domains aren't in the
// scheduled drops crawl, so cards can still show the registration-age badge.
//
// Results are cached in the `dropped_domains` table (unique on `domain`),
// so subsequent requests avoid the RDAP hop entirely.

const RDAP_TIMEOUT_MS = 6_000;
const RDAP_CONCURRENCY = 4;
const RDAP_USER_AGENT =
  "DomainryBot/1.0 (+https://domainry.app; marketplace-age-lookup)";
const IANA_BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
const BOOTSTRAP_TTL_MS = 24 * 60 * 60 * 1000;

type RdapEvent = { eventAction?: string; eventDate?: string };

// Hard-coded fallbacks for common TLDs so we work even if IANA bootstrap fails.
const STATIC_RDAP_BASES: Record<string, string[]> = {
  com: ["https://rdap.verisign.com/com/v1"],
  net: ["https://rdap.verisign.com/net/v1"],
  org: ["https://rdap.publicinterestregistry.org/rdap"],
  io: ["https://rdap.identitydigital.services/rdap"],
  co: ["https://rdap.nic.co"],
  ai: ["https://rdap.nic.ai"],
  app: ["https://rdap.nic.google"],
  dev: ["https://rdap.nic.google"],
  xyz: ["https://rdap.centralnic.com/xyz"],
  shop: ["https://rdap.gmoregistry.net/rdap"],
};

let bootstrapCache: { at: number; map: Map<string, string[]> } | null = null;

async function loadBootstrap(): Promise<Map<string, string[]>> {
  const now = Date.now();
  if (bootstrapCache && now - bootstrapCache.at < BOOTSTRAP_TTL_MS) {
    return bootstrapCache.map;
  }
  const map = new Map<string, string[]>();
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), RDAP_TIMEOUT_MS);
    const res = await fetch(IANA_BOOTSTRAP_URL, {
      headers: { accept: "application/json", "user-agent": RDAP_USER_AGENT },
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (res.ok) {
      const body = (await res.json()) as { services?: Array<[string[], string[]]> };
      for (const svc of body.services ?? []) {
        const [tlds, bases] = svc;
        const clean = (bases ?? []).map((b) => b.replace(/\/+$/, ""));
        for (const tld of tlds ?? []) map.set(tld.toLowerCase(), clean);
      }
    }
  } catch {
    /* fall through to static */
  }
  for (const [tld, bases] of Object.entries(STATIC_RDAP_BASES)) {
    if (!map.has(tld)) map.set(tld, bases);
  }
  bootstrapCache = { at: now, map };
  return map;
}

async function fetchRdapEvents(url: string): Promise<RdapEvent[] | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), RDAP_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        accept: "application/rdap+json",
        "user-agent": RDAP_USER_AGENT,
      },
      signal: ctrl.signal,
      redirect: "follow",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { events?: RdapEvent[] };
    return body?.events ?? [];
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** RDAP source classification. */
export type RdapSourceKind =
  | "rdap_authoritative"   // came from an IANA-bootstrapped / static registry endpoint
  | "rdap_org_fallback"    // came from the public rdap.org proxy
  | "rdap_none";           // every endpoint tried, none returned a registration event

async function rdapRegisteredAt(
  domain: string,
): Promise<{ registeredAt: string | null; source: RdapSourceKind }> {
  const tld = (domain.split(".").pop() ?? "").toLowerCase();
  if (!tld) return { registeredAt: null, source: "rdap_none" };
  const bootstrap = await loadBootstrap();
  const bases = bootstrap.get(tld) ?? STATIC_RDAP_BASES[tld] ?? [];
  const authoritative = bases.map((b) => ({
    url: `${b}/domain/${encodeURIComponent(domain)}`,
    kind: "rdap_authoritative" as const,
  }));
  const fallback = {
    url: `https://rdap.org/domain/${encodeURIComponent(domain)}`,
    kind: "rdap_org_fallback" as const,
  };
  // Try authoritative endpoints first, then rdap.org as a last resort.
  const urls = [...authoritative, fallback];
  for (const { url, kind } of urls) {
    const events = await fetchRdapEvents(url);
    if (!events) continue;
    const ev = events.find((e) => e.eventAction === "registration");
    const d = ev?.eventDate;
    if (d && !Number.isNaN(Date.parse(d))) {
      return { registeredAt: new Date(d).toISOString(), source: kind };
    }
    // Server responded but had no registration event: record which tier
    // answered so the UI can explain the "unknown" state.
    return { registeredAt: null, source: kind };
  }
  return { registeredAt: null, source: "rdap_none" };
}



/**
 * Ensures every requested domain has a `registered_at` row in
 * `dropped_domains`. Returns a map of domain → ISO registration date
 * (or null if RDAP couldn't confirm one). Bounded to avoid slow responses.
 */
export async function ensureRegisteredAt(
  domains: string[],
  opts: { maxLookups?: number } = {},
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const uniq = [...new Set(domains.filter((d) => typeof d === "string" && d.length > 0))];
  if (uniq.length === 0) return out;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // Read what we already have cached.
  const { data: rows } = await supabaseAdmin
    .from("dropped_domains")
    .select("domain, registered_at")
    .in("domain", uniq);
  const cached = new Map<string, string | null>();
  for (const r of (rows ?? []) as Array<{ domain: string; registered_at: string | null }>) {
    cached.set(r.domain, r.registered_at);
    out.set(r.domain, r.registered_at);
  }

  // Missing = never seen OR seen but registered_at still null.
  const missing = uniq.filter((d) => cached.get(d) == null);
  if (missing.length === 0) return out;

  const cap = Math.max(0, Math.min(opts.maxLookups ?? 12, missing.length));
  const toFetch = missing.slice(0, cap);

  const nowIso = new Date().toISOString();
  const results: Array<{
    domain: string;
    registered_at: string | null;
    registered_at_source: RdapSourceKind;
    registered_at_fetched_at: string;
  }> = [];
  for (let i = 0; i < toFetch.length; i += RDAP_CONCURRENCY) {
    const batch = toFetch.slice(i, i + RDAP_CONCURRENCY);
    const settled = await Promise.all(
      batch.map(async (d) => {
        const { registeredAt, source } = await rdapRegisteredAt(d);
        return {
          domain: d,
          registered_at: registeredAt,
          registered_at_source: source,
          registered_at_fetched_at: nowIso,
        };
      }),
    );
    results.push(...settled);
  }

  // Split into inserts (never-seen rows) and updates (existing rows that just
  // needed registered_at filled in). Updates only touch age fields so we
  // don't clobber score / is_dictionary_word / premium flags on drops rows.
  const inserts: Array<{
    domain: string;
    tld: string;
    length: number;
    score: number;
    source: string;
    registered_at: string | null;
    registered_at_source: RdapSourceKind;
    registered_at_fetched_at: string;
  }> = [];
  const updates: Array<{
    domain: string;
    registered_at: string | null;
    registered_at_source: RdapSourceKind;
    registered_at_fetched_at: string;
  }> = [];
  for (const r of results) {
    if (cached.has(r.domain)) {
      // Always record the attempt (source + timestamp), even when the lookup
      // returned no registration event — that's how the UI distinguishes
      // "never checked" from "checked, still unknown (via rdap.org)".
      updates.push(r);
    } else {
      const tld = (r.domain.split(".").pop() ?? "").toLowerCase();
      inserts.push({
        domain: r.domain,
        tld,
        length: r.domain.length,
        score: 0,
        source: "marketplace_rdap",
        registered_at: r.registered_at,
        registered_at_source: r.registered_at_source,
        registered_at_fetched_at: r.registered_at_fetched_at,
      });
    }
  }
  if (inserts.length > 0) {
    await supabaseAdmin
      .from("dropped_domains")
      .upsert(inserts as never, { onConflict: "domain", ignoreDuplicates: true });
  }
  for (const u of updates) {
    const patch: Record<string, string | null> = {
      registered_at_source: u.registered_at_source,
      registered_at_fetched_at: u.registered_at_fetched_at,
    };
    if (u.registered_at) patch.registered_at = u.registered_at;
    await supabaseAdmin
      .from("dropped_domains")
      .update(patch as never)
      .eq("domain", u.domain);
  }
  for (const r of results) out.set(r.domain, r.registered_at);
  return out;
}

