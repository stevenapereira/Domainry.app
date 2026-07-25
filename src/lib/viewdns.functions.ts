import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// ViewDNS.info integration for the Portfolio "Discover" panel.
// Each user brings their own API key (viewdns.info/api).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_RE = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

async function callViewDns(
  endpoint: "reversewhois" | "reversens",
  params: Record<string, string>,
  apiKey: string,
): Promise<{ response?: { matches?: unknown[]; domains?: unknown[]; error?: string }; error?: string; query?: unknown }> {
  const url = new URL(`https://api.viewdns.info/${endpoint}/`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("apikey", apiKey);
  url.searchParams.set("output", "json");
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url.toString(), { signal: ctrl.signal, headers: { accept: "application/json" } });
    const text = await res.text();
    if (!res.ok) throw new Error(`ViewDNS ${endpoint} HTTP ${res.status}: ${text.slice(0, 200)}`);
    let json: unknown;
    try { json = JSON.parse(text); } catch { throw new Error(`ViewDNS ${endpoint} returned non-JSON: ${text.slice(0, 200)}`); }
    const obj = json as { response?: { error?: string }; error?: string };
    const err = obj.response?.error ?? obj.error;
    if (err && String(err).trim().length > 0) throw new Error(`ViewDNS: ${err}`);
    return obj as never;
  } finally {
    clearTimeout(timeout);
  }
}

// ---------- Key management ----------

export const getViewDnsKeyStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("user_viewdns_keys" as never)
      .select("label, last_used_at, last_error, created_at, updated_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    return { hasKey: !!data, meta: (data ?? null) as null | {
      label: string | null; last_used_at: string | null; last_error: string | null;
      created_at: string; updated_at: string;
    } };
  });

const SaveKey = z.object({
  api_key: z.string().trim().min(8, "Enter your ViewDNS API key").max(2048),
  label: z.string().max(64).optional().nullable(),
});

export const saveViewDnsKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SaveKey.parse(d))
  .handler(async ({ data, context }) => {
    // Live-validate the key with a cheap call before storing.
    try {
      await callViewDns("reversens", { ns: "ns1.google.com" }, data.api_key);
    } catch (e) {
      throw new Error(`Key check failed: ${e instanceof Error ? e.message : "unknown error"}`);
    }
    const { encryptSecret } = await import("@/server/portfolio-crypto.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("user_viewdns_keys" as never)
      .upsert({
        user_id: context.userId,
        api_key_ciphertext: encryptSecret(data.api_key),
        label: data.label ?? null,
        last_error: null,
      } as never, { onConflict: "user_id" });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteViewDnsKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("user_viewdns_keys" as never)
      .delete().eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ---------- Lookups ----------

async function loadKey(userId: string): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { decryptSecret } = await import("@/server/portfolio-crypto.server");
  const { data, error } = await supabaseAdmin
    .from("user_viewdns_keys" as never)
    .select("api_key_ciphertext")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Add your ViewDNS API key first.");
  return decryptSecret((data as { api_key_ciphertext: string }).api_key_ciphertext);
}

async function noteUsage(userId: string, errMsg: string | null) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("user_viewdns_keys" as never).update({
    last_used_at: new Date().toISOString(),
    last_error: errMsg,
  } as never).eq("user_id", userId);
}

const LookupInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("email"), query: z.string().trim().max(254) }),
  z.object({ type: z.literal("ns"), query: z.string().trim().max(253) }),
]);

export type ViewDnsMatch = { domain: string; created_date?: string | null; registrar?: string | null };

export const runViewDnsLookup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => LookupInput.parse(d))
  .handler(async ({ data, context }): Promise<{ type: "email" | "ns"; query: string; matches: ViewDnsMatch[] }> => {
    const key = await loadKey(context.userId);
    try {
      if (data.type === "email") {
        if (!EMAIL_RE.test(data.query)) throw new Error("Enter a valid email address.");
        const res = await callViewDns("reversewhois", { q: data.query }, key);
        const raw = (res.response?.matches ?? []) as Array<{ domain?: string; created_date?: string; registrar?: string }>;
        const matches: ViewDnsMatch[] = raw
          .map((m) => ({ domain: String(m.domain ?? "").toLowerCase().trim(), created_date: m.created_date ?? null, registrar: m.registrar ?? null }))
          .filter((m) => m.domain.length > 0);
        await noteUsage(context.userId, null);
        return { type: "email", query: data.query, matches };
      } else {
        if (!HOST_RE.test(data.query)) throw new Error("Enter a valid nameserver hostname (e.g. ns1.example.com).");
        const res = await callViewDns("reversens", { ns: data.query }, key);
        const raw = (res.response?.domains ?? []) as Array<{ name?: string } | string>;
        const matches: ViewDnsMatch[] = raw
          .map((d) => ({ domain: (typeof d === "string" ? d : String(d.name ?? "")).toLowerCase().trim() }))
          .filter((m) => m.domain.length > 0);
        await noteUsage(context.userId, null);
        return { type: "ns", query: data.query, matches };
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      await noteUsage(context.userId, msg);
      throw new Error(msg);
    }
  });

// ---------- Import into portfolio ----------

const ImportInput = z.object({
  source: z.enum(["whois_lookup", "nameserver_lookup"]),
  domains: z.array(z.string().trim().min(3).max(253)).min(1).max(1000),
});

export const importViewDnsResults = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ImportInput.parse(d))
  .handler(async ({ data, context }) => {
    const DOMAIN_RE = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
    const clean = Array.from(new Set(
      data.domains.map((d) => d.toLowerCase().trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, ""))
        .filter((d) => DOMAIN_RE.test(d)),
    ));
    if (clean.length === 0) return { inserted: 0, skipped: 0 };
    const rows = clean.map((d) => ({
      user_id: context.userId, domain: d, source: data.source as "whois_lookup" | "nameserver_lookup",
      verification_status: "pending" as const,
      verification_method: "dns_txt" as const,
    }));
    const { data: inserted, error } = await context.supabase
      .from("user_domains")
      .upsert(rows, { onConflict: "user_id,domain", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error(error.message);
    return { inserted: inserted?.length ?? 0, skipped: clean.length - (inserted?.length ?? 0) };
  });
