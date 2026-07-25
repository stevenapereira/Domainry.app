import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { RegistrarProvider } from "@/lib/registrars/adapters.server";

const DomainInput = z.object({
  domain: z.string().min(3).max(253),
  price: z.number().positive().nullable().optional(),
  currency: z.string().length(3).optional(),
  min_offer: z.number().positive().nullable().optional(),
  category: z.string().max(64).nullable().optional(),
  tags: z.array(z.string().max(32)).max(20).optional(),
  description: z.string().max(1000).nullable().optional(),
});

const DOMAIN_RE = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function normalize(d: string): string {
  return d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
}

// ============ Portfolio reads ============

export const listMyDomains = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("user_domains")
      .select("*")
      .eq("user_id", context.userId)
      .order("imported_at", { ascending: false })
      .limit(2000);
    if (error) throw new Error(error.message);
    return { domains: data ?? [] };
  });

export const listMyImportBatches = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("user_domain_import_batches")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return { batches: data ?? [] };
  });

// ============ CSV / manual import ============

const CsvCommitInput = z.object({
  rows: z.array(DomainInput).min(1).max(5000),
});

export const previewCsvImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => CsvCommitInput.parse(d))
  .handler(async ({ data, context }) => {
    const seen = new Set<string>();
    const valid: typeof data.rows = [];
    const invalid: Array<{ index: number; domain: string; reason: string }> = [];
    data.rows.forEach((r, i) => {
      const d = normalize(r.domain);
      if (!DOMAIN_RE.test(d)) { invalid.push({ index: i, domain: r.domain, reason: "invalid domain format" }); return; }
      if (seen.has(d)) { invalid.push({ index: i, domain: r.domain, reason: "duplicate in upload" }); return; }
      seen.add(d);
      valid.push({ ...r, domain: d });
    });
    const domains = Array.from(seen);
    const { data: existing } = await context.supabase
      .from("user_domains").select("domain").eq("user_id", context.userId).in("domain", domains);
    const already = new Set((existing ?? []).map((x) => x.domain));
    const wouldInsert = valid.filter((v) => !already.has(v.domain));
    return {
      total: data.rows.length,
      valid_count: valid.length,
      invalid_count: invalid.length,
      duplicate_in_account: valid.length - wouldInsert.length,
      would_insert: wouldInsert.length,
      invalid_sample: invalid.slice(0, 50),
      sample: wouldInsert.slice(0, 20).map((v) => v.domain),
    };
  });

export const commitCsvImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => CsvCommitInput.parse(d))
  .handler(async ({ data, context }) => {
    const seen = new Set<string>();
    const cleaned = data.rows
      .map((r) => ({ ...r, domain: normalize(r.domain) }))
      .filter((r) => DOMAIN_RE.test(r.domain))
      .filter((r) => { if (seen.has(r.domain)) return false; seen.add(r.domain); return true; });

    if (cleaned.length === 0) throw new Error("No valid domains to import.");

    const { data: batch, error: bErr } = await context.supabase
      .from("user_domain_import_batches")
      .insert({
        user_id: context.userId, source: "csv", mode: "import",
        total_rows: cleaned.length, stage: "inserting", progress_total: cleaned.length,
      })
      .select().single();
    if (bErr) throw new Error(bErr.message);

    const payload = cleaned.map((r) => ({
      user_id: context.userId,
      domain: r.domain,
      source: "csv" as const,
      verification_status: "pending" as const,
      verification_method: "dns_txt" as const,
      suggested_price: r.price ?? null,
      suggested_currency: (r.currency ?? "USD").toUpperCase(),
      suggested_min_offer: r.min_offer ?? null,
      suggested_category: r.category ?? null,
      suggested_tags: r.tags ?? null,
      suggested_description: r.description ?? null,
    }));

    const { data: inserted, error: iErr } = await context.supabase
      .from("user_domains")
      .upsert(payload, { onConflict: "user_id,domain", ignoreDuplicates: true })
      .select("id");
    if (iErr) {
      await context.supabase.from("user_domain_import_batches").update({
        stage: "failed", stage_detail: iErr.message, completed_at: new Date().toISOString(),
      }).eq("id", batch.id);
      throw new Error(iErr.message);
    }
    const newCount = inserted?.length ?? 0;
    await context.supabase.from("user_domain_import_batches").update({
      stage: "completed",
      new_count: newCount,
      duplicate_count: cleaned.length - newCount,
      progress_current: cleaned.length,
      completed_at: new Date().toISOString(),
    }).eq("id", batch.id);
    return { batch_id: batch.id, inserted: newCount, duplicates: cleaned.length - newCount };
  });

// ============ Manual add ============

export const addManualDomain = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => DomainInput.parse(d))
  .handler(async ({ data, context }) => {
    const d = normalize(data.domain);
    if (!DOMAIN_RE.test(d)) throw new Error("Invalid domain");
    const { data: row, error } = await context.supabase
      .from("user_domains")
      .upsert({
        user_id: context.userId, domain: d, source: "manual",
        verification_status: "pending", verification_method: "dns_txt",
        suggested_price: data.price ?? null,
        suggested_currency: (data.currency ?? "USD").toUpperCase(),
        suggested_min_offer: data.min_offer ?? null,
        suggested_category: data.category ?? null,
        suggested_tags: data.tags ?? null,
        suggested_description: data.description ?? null,
      }, { onConflict: "user_id,domain" })
      .select().single();
    if (error) throw new Error(error.message);
    return { domain: row };
  });

// ============ Delete ============

export const deleteMyDomains = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("user_domains").delete().eq("user_id", context.userId).in("id", data.ids);
    if (error) throw new Error(error.message);
    return { deleted: data.ids.length };
  });

// ============ DNS TXT verification ============

export const verifyDomainOwnership = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("user_domains").select("*").eq("id", data.id).eq("user_id", context.userId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Domain not found");
    if (row.verification_status === "verified") return { verified: true, message: "Already verified" };
    if (!row.verification_token) throw new Error("Missing verification token");

    const host = `_domainry-verify.${row.domain}`;
    const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=TXT`;
    const res = await fetch(url, { headers: { Accept: "application/dns-json" } });
    if (!res.ok) throw new Error(`DNS lookup failed (${res.status})`);
    const json = (await res.json()) as { Answer?: Array<{ data?: string }> };
    const answers = (json.Answer ?? []).map((a) => (a.data ?? "").replace(/^"|"$/g, ""));
    const expected = `domainry-verify=${row.verification_token}`;
    const match = answers.some((a) => a.includes(expected));

    if (!match) {
      await context.supabase.from("user_domains").update({
        verification_status: "failed",
      }).eq("id", row.id);
      return { verified: false, message: `TXT record not found. Add TXT ${host} = "${expected}" and retry (DNS may take a few minutes).`, found: answers };
    }
    await context.supabase.from("user_domains").update({
      verification_status: "verified", verified_at: new Date().toISOString(),
    }).eq("id", row.id);
    return { verified: true, message: "Verified!" };
  });

// ============ Create listing from portfolio row ============

const CreateListingsInput = z.object({
  ids: z.array(z.string().uuid()).min(1).max(100),
  mode: z.enum(["draft", "active"]),
});

export const createListingsFromDomains = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => CreateListingsInput.parse(d))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("user_domains").select("*").eq("user_id", context.userId).in("id", data.ids);
    if (error) throw new Error(error.message);
    if (!rows || rows.length === 0) throw new Error("No domains selected");

    if (data.mode === "active") {
      const unverified = rows.filter((r) => r.verification_status !== "verified");
      if (unverified.length > 0) {
        throw new Error(`Cannot publish ${unverified.length} unverified domain(s). Verify ownership first or choose Draft.`);
      }
    }

    let created = 0, skipped = 0;
    const status = data.mode === "active" ? "active" : "draft";
    for (const r of rows) {
      if (r.linked_listing_id) { skipped++; continue; }
      const dot = r.domain.indexOf(".");
      const tld = dot >= 0 ? r.domain.slice(dot + 1) : "";
      const slugBase = r.domain.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const slug = `${slugBase}-${Math.random().toString(36).slice(2, 6)}`;

      const { data: listing, error: lErr } = await context.supabase
        .from("listings" as never)
        .insert({
          seller_id: context.userId,
          domain: r.domain,
          tld,
          slug,
          listing_type: "buy",
          status,
          verification: r.verification_status === "verified" ? "verified" : "unverified",
          description: r.suggested_description ?? null,
          category: r.suggested_category ?? null,
          buy_price: r.suggested_price ?? null,
          currency: (r.suggested_currency ?? "USD"),
          allow_offers: r.suggested_min_offer != null,
        } as never)
        .select("id").single();
      if (lErr || !listing) { skipped++; continue; }
      await context.supabase.from("user_domains").update({
        linked_listing_id: (listing as { id: string }).id,
        default_action: data.mode === "active" ? "active_listing" : "draft_listing",
      }).eq("id", r.id);
      created++;
    }
    return { created, skipped };
  });

// ============ Registrar connections (server-managed) ============

const RegProviders = z.enum(["godaddy", "namecheap", "dynadot", "sav", "namecom"]);

export const listMyRegistrarConnections = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("user_registrar_connections" as never)
      .select("id, registrar, label, status, domains_count, last_sync_at, last_sync_error, account_ref, created_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return { connections: (data ?? []) as Array<{
      id: string; registrar: RegistrarProvider; label: string | null; status: string;
      domains_count: number; last_sync_at: string | null; last_sync_error: string | null;
      account_ref: string | null; created_at: string;
    }> };
  });

const SaveConn = z.object({
  registrar: RegProviders,
  label: z.string().max(64).optional(),
  api_key: z.string().min(4).max(2048),
  api_secret: z.string().max(2048).optional().nullable(),
  account_ref: z.string().max(128).optional().nullable(),
});

export const saveRegistrarConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SaveConn.parse(d))
  .handler(async ({ data, context }) => {
    const { encryptSecret } = await import("@/server/portfolio-crypto.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getAdapter } = await import("@/lib/registrars/adapters.server");
    // Validate credentials by making one live call before storing.
    try {
      await getAdapter(data.registrar).listDomains({
        api_key: data.api_key,
        api_secret: data.api_secret ?? null,
        account_ref: data.account_ref ?? null,
      });
    } catch (e) {
      throw new Error(`Credential check failed: ${e instanceof Error ? e.message : "unknown error"}`);
    }
    const { data: row, error } = await supabaseAdmin
      .from("user_registrar_connections" as never)
      .insert({
        user_id: context.userId,
        registrar: data.registrar,
        label: data.label ?? null,
        api_key_ciphertext: encryptSecret(data.api_key),
        api_secret_ciphertext: data.api_secret ? encryptSecret(data.api_secret) : null,
        account_ref: data.account_ref ?? null,
        status: "active",
      } as never)
      .select("id").single();
    if (error) throw new Error(error.message);
    return { id: (row as { id: string }).id };
  });

export const deleteRegistrarConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("user_registrar_connections" as never)
      .delete().eq("id", data.id).eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const syncRegistrarConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { decryptSecret } = await import("@/server/portfolio-crypto.server");
    const { getAdapter } = await import("@/lib/registrars/adapters.server");

    const { data: conn, error } = await supabaseAdmin
      .from("user_registrar_connections" as never)
      .select("*").eq("id", data.id).eq("user_id", context.userId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!conn) throw new Error("Connection not found");
    const c = conn as {
      id: string; registrar: RegistrarProvider; api_key_ciphertext: string;
      api_secret_ciphertext: string | null; account_ref: string | null; last_sync_at: string | null;
    };
    if (c.last_sync_at && Date.now() - new Date(c.last_sync_at).getTime() < 60_000) {
      throw new Error("Sync rate-limited: please wait a minute between runs.");
    }

    const { data: batch } = await supabaseAdmin
      .from("user_domain_import_batches" as never)
      .insert({
        user_id: context.userId, source: c.registrar, mode: "import",
        connection_id: c.id, stage: "fetching",
      } as never)
      .select("id").single();
    const batchId = (batch as { id: string } | null)?.id ?? null;

    try {
      const domains = await getAdapter(c.registrar).listDomains({
        api_key: decryptSecret(c.api_key_ciphertext),
        api_secret: c.api_secret_ciphertext ? decryptSecret(c.api_secret_ciphertext) : null,
        account_ref: c.account_ref,
      });
      if (batchId) await supabaseAdmin.from("user_domain_import_batches" as never).update({
        stage: "inserting", total_rows: domains.length, progress_total: domains.length,
      } as never).eq("id", batchId);

      const payload = domains.map((d) => ({
        user_id: context.userId,
        domain: normalize(d.domain),
        source: c.registrar,
        source_ref: c.id,
        verification_status: "verified" as const,
        verification_method: "registrar_connection" as const,
        verified_at: new Date().toISOString(),
        expiry_date: d.expiry_date ?? null,
        nameservers: d.nameservers ?? null,
        registrar: d.registrar ?? null,
        last_sync_at: new Date().toISOString(),
      }));
      const { data: inserted } = await supabaseAdmin
        .from("user_domains" as never)
        .upsert(payload as never, { onConflict: "user_id,domain", ignoreDuplicates: false })
        .select("id");
      const total = domains.length;
      const insertedCount = inserted?.length ?? 0;

      await supabaseAdmin.from("user_registrar_connections" as never).update({
        last_sync_at: new Date().toISOString(),
        last_sync_error: null,
        domains_count: total,
        status: "active",
      } as never).eq("id", c.id);
      if (batchId) await supabaseAdmin.from("user_domain_import_batches" as never).update({
        stage: "completed", new_count: insertedCount, duplicate_count: total - insertedCount,
        progress_current: total, completed_at: new Date().toISOString(),
      } as never).eq("id", batchId);
      return { fetched: total, upserted: insertedCount };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "sync failed";
      await supabaseAdmin.from("user_registrar_connections" as never).update({
        last_sync_error: msg, status: "error",
      } as never).eq("id", c.id);
      if (batchId) await supabaseAdmin.from("user_domain_import_batches" as never).update({
        stage: "failed", stage_detail: msg, completed_at: new Date().toISOString(),
      } as never).eq("id", batchId);
      throw new Error(msg);
    }
  });

export const listRegistrarProviders = createServerFn({ method: "GET" })
  .handler(async () => {
    const { REGISTRAR_META } = await import("@/lib/registrars/adapters.server");
    return { providers: REGISTRAR_META };
  });
