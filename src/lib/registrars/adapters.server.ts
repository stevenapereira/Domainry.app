// Server-only registrar adapters. Each returns a normalized portfolio list.
// Import only inside server-function handlers.

export type RegistrarProvider = "godaddy" | "namecheap" | "dynadot" | "sav" | "namecom";

export interface RegistrarDomain {
  domain: string;
  expiry_date?: string | null;
  nameservers?: string[];
  registrar?: string | null;
  source_ref?: string | null;
}

export interface RegistrarCredentials {
  api_key: string;
  api_secret?: string | null;
  account_ref?: string | null;
  extra?: Record<string, unknown>;
}

export interface RegistrarAdapter {
  id: RegistrarProvider;
  label: string;
  fields: Array<{ key: "api_key" | "api_secret" | "account_ref"; label: string; required: boolean; hint?: string }>;
  listDomains(creds: RegistrarCredentials): Promise<RegistrarDomain[]>;
}

// ---------- GoDaddy ----------
const godaddy: RegistrarAdapter = {
  id: "godaddy",
  label: "GoDaddy",
  fields: [
    { key: "api_key", label: "API Key", required: true, hint: "Create at developer.godaddy.com — production key" },
    { key: "api_secret", label: "API Secret", required: true },
  ],
  async listDomains({ api_key, api_secret }) {
    if (!api_key || !api_secret) throw new Error("GoDaddy requires API key and secret");
    const res = await fetch("https://api.godaddy.com/v1/domains?statuses=ACTIVE&limit=1000", {
      headers: { Authorization: `sso-key ${api_key}:${api_secret}`, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`GoDaddy API ${res.status}: ${await res.text()}`);
    const rows = (await res.json()) as Array<{ domain: string; expires?: string; nameServers?: string[] }>;
    return rows.map((r) => ({
      domain: r.domain,
      expiry_date: r.expires ?? null,
      nameservers: r.nameServers ?? [],
      registrar: "GoDaddy",
    }));
  },
};

// ---------- Namecheap ----------
const namecheap: RegistrarAdapter = {
  id: "namecheap",
  label: "Namecheap",
  fields: [
    { key: "api_key", label: "API Key", required: true, hint: "namecheap.com → Profile → Tools → Namecheap API Access" },
    { key: "account_ref", label: "API Username", required: true, hint: "Your Namecheap login username" },
    { key: "api_secret", label: "Client IP", required: true, hint: "The whitelisted IP that will make the API calls (your server's egress IP)" },
  ],
  async listDomains({ api_key, api_secret, account_ref }) {
    if (!api_key || !api_secret || !account_ref) throw new Error("Namecheap requires API key, username, and client IP");
    const url = new URL("https://api.namecheap.com/xml.response");
    url.searchParams.set("ApiUser", account_ref);
    url.searchParams.set("ApiKey", api_key);
    url.searchParams.set("UserName", account_ref);
    url.searchParams.set("Command", "namecheap.domains.getList");
    url.searchParams.set("ClientIp", api_secret);
    url.searchParams.set("PageSize", "100");
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`Namecheap API ${res.status}`);
    const xml = await res.text();
    const out: RegistrarDomain[] = [];
    const re = /<Domain\s+([^>]+?)\/?>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml))) {
      const attrs = m[1];
      const name = /Name="([^"]+)"/i.exec(attrs)?.[1];
      const expires = /Expires="([^"]+)"/i.exec(attrs)?.[1];
      if (name) out.push({ domain: name, expiry_date: expires ?? null, registrar: "Namecheap" });
    }
    return out;
  },
};

// ---------- Dynadot ----------
const dynadot: RegistrarAdapter = {
  id: "dynadot",
  label: "Dynadot",
  fields: [
    { key: "api_key", label: "API Key", required: true, hint: "Dynadot → Tools → API → New API Key" },
  ],
  async listDomains({ api_key }) {
    if (!api_key) throw new Error("Dynadot requires API key");
    const res = await fetch(`https://api.dynadot.com/api3.json?key=${encodeURIComponent(api_key)}&command=list_domain`);
    if (!res.ok) throw new Error(`Dynadot API ${res.status}`);
    const json = (await res.json()) as { ListDomainInfoResponse?: { MainDomains?: { DomainInfo?: Array<{ Name?: string; Expiration?: string; NameServerSettings?: { NameServers?: string[] } }> } } };
    const list = json.ListDomainInfoResponse?.MainDomains?.DomainInfo ?? [];
    return list.filter((d) => d.Name).map((d) => ({
      domain: d.Name!,
      expiry_date: d.Expiration ? new Date(Number(d.Expiration)).toISOString().slice(0, 10) : null,
      nameservers: d.NameServerSettings?.NameServers ?? [],
      registrar: "Dynadot",
    }));
  },
};

// ---------- Sav ----------
const sav: RegistrarAdapter = {
  id: "sav",
  label: "Sav",
  fields: [
    { key: "api_key", label: "API Key", required: true, hint: "sav.com → Account → API" },
  ],
  async listDomains({ api_key }) {
    if (!api_key) throw new Error("Sav requires API key");
    const res = await fetch("https://api.sav.com/domain/v1/list", {
      headers: { Authorization: `Bearer ${api_key}`, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Sav API ${res.status}: ${await res.text()}`);
    const json = (await res.json()) as { data?: Array<{ domain?: string; expires_at?: string }> };
    return (json.data ?? []).filter((d) => d.domain).map((d) => ({
      domain: d.domain!,
      expiry_date: d.expires_at ?? null,
      registrar: "Sav",
    }));
  },
};

// ---------- Name.com ----------
const namecom: RegistrarAdapter = {
  id: "namecom",
  label: "Name.com",
  fields: [
    { key: "account_ref", label: "API Username", required: true, hint: "Name.com → Account → API tokens" },
    { key: "api_key", label: "API Token", required: true },
  ],
  async listDomains({ api_key, account_ref }) {
    if (!api_key || !account_ref) throw new Error("Name.com requires username and token");
    const auth = Buffer.from(`${account_ref}:${api_key}`).toString("base64");
    const res = await fetch("https://api.name.com/v4/domains?perPage=1000", {
      headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Name.com API ${res.status}: ${await res.text()}`);
    const json = (await res.json()) as { domains?: Array<{ domainName?: string; expireDate?: string; nameservers?: string[] }> };
    return (json.domains ?? []).filter((d) => d.domainName).map((d) => ({
      domain: d.domainName!,
      expiry_date: d.expireDate ?? null,
      nameservers: d.nameservers ?? [],
      registrar: "Name.com",
    }));
  },
};

export const REGISTRAR_ADAPTERS: Record<RegistrarProvider, RegistrarAdapter> = {
  godaddy, namecheap, dynadot, sav, namecom,
};

export function getAdapter(id: RegistrarProvider): RegistrarAdapter {
  const a = REGISTRAR_ADAPTERS[id];
  if (!a) throw new Error(`Unknown registrar: ${id}`);
  return a;
}

export const REGISTRAR_META: Array<{ id: RegistrarProvider; label: string; fields: RegistrarAdapter["fields"] }> =
  (Object.keys(REGISTRAR_ADAPTERS) as RegistrarProvider[]).map((id) => ({
    id,
    label: REGISTRAR_ADAPTERS[id].label,
    fields: REGISTRAR_ADAPTERS[id].fields,
  }));
