/**
 * Server-only AES-256-GCM helpers for encrypting drop-source credentials
 * at rest.
 *
 * Key rotation
 * ------------
 * Multiple keys can be configured at once so that after rotating
 * CREDENTIAL_ENCRYPTION_KEY, older ciphertext written with the previous
 * key can still be decrypted:
 *
 *   CREDENTIAL_ENCRYPTION_KEY        — primary (used for all NEW encryptions)
 *   CREDENTIAL_ENCRYPTION_KEYS_OLD   — optional; one or more legacy keys used
 *                                      only for decryption. Comma or newline
 *                                      separated. Whitespace is trimmed.
 *
 * Each key derives a stable 8-hex-char "kid" (first bytes of SHA-256 of the
 * raw key material). We tag every new ciphertext with its kid so decryption
 * can jump straight to the right key. Ciphertext without a kid (legacy v1)
 * falls back to trying every configured key in order.
 *
 * Ciphertext envelopes
 * --------------------
 *   v2 (current): { __enc: "v2", kid: "<8 hex>", data: "<base64>" }
 *   v1 (legacy):  { __enc: "v1",                  data: "<base64>" }
 *   plaintext:    "<string>"  — treated as unencrypted, returned as-is
 *
 * base64 payload = [12-byte IV | ciphertext+GCM-tag].
 *
 * This file must never be imported from browser code.
 */

const ENC_MARKER_V1 = "v1";
const ENC_MARKER_V2 = "v2";

type EncryptedValueV1 = { __enc: "v1"; data: string };
type EncryptedValueV2 = { __enc: "v2"; kid: string; data: string };
type EncryptedValue = EncryptedValueV1 | EncryptedValueV2;

export function isEncrypted(v: unknown): v is EncryptedValue {
  if (typeof v !== "object" || v === null) return false;
  const marker = (v as { __enc?: unknown }).__enc;
  const data = (v as { data?: unknown }).data;
  if (typeof data !== "string") return false;
  return marker === ENC_MARKER_V1 || marker === ENC_MARKER_V2;
}

function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256(bytes: Uint8Array): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
}

function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

type LoadedKey = {
  kid: string;
  key: CryptoKey;
  role: "primary" | "legacy";
};

// Cache derived CryptoKeys for the lifetime of the worker. The list is
// re-read from env every call so rotating a secret at runtime picks up
// immediately once the worker recycles.
const keyCache = new Map<string, CryptoKey>();

async function importKey(raw: string): Promise<{ kid: string; key: CryptoKey }> {
  const material = new TextEncoder().encode(raw);
  const digest = await sha256(material);
  const kid = toHex(new Uint8Array(digest).slice(0, 4));
  const cached = keyCache.get(kid);
  if (cached) return { kid, key: cached };
  const key = await crypto.subtle.importKey(
    "raw",
    digest,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  keyCache.set(kid, key);
  return { kid, key };
}

function readLegacyKeyList(): string[] {
  const raw = process.env.CREDENTIAL_ENCRYPTION_KEYS_OLD;
  if (!raw) return [];
  return raw
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Return all configured keys: the primary first, followed by any legacy
 * keys. Duplicate kids are collapsed so a legacy entry equal to the
 * primary doesn't waste a decryption attempt.
 */
async function loadKeys(): Promise<LoadedKey[]> {
  const primaryRaw = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!primaryRaw) throw new Error("CREDENTIAL_ENCRYPTION_KEY is not configured");
  const out: LoadedKey[] = [];
  const seen = new Set<string>();
  const primary = await importKey(primaryRaw);
  out.push({ ...primary, role: "primary" });
  seen.add(primary.kid);
  for (const raw of readLegacyKeyList()) {
    const k = await importKey(raw);
    if (seen.has(k.kid)) continue;
    out.push({ ...k, role: "legacy" });
    seen.add(k.kid);
  }
  return out;
}

async function getPrimaryKey(): Promise<LoadedKey> {
  const [primary] = await loadKeys();
  return primary;
}

/** Exposed for admin/rotation UIs. Does not reveal key material. */
export async function getPrimaryKid(): Promise<string> {
  return (await getPrimaryKey()).kid;
}

/** Exposed for admin/rotation UIs. Kids only, no key material. */
export async function listConfiguredKids(): Promise<
  { kid: string; role: "primary" | "legacy" }[]
> {
  const keys = await loadKeys();
  return keys.map(({ kid, role }) => ({ kid, role }));
}

/** Kid of the key that encrypted this envelope, or null for v1/plaintext. */
export function kidOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const marker = (value as { __enc?: unknown }).__enc;
  if (marker !== ENC_MARKER_V2) return null;
  const kid = (value as { kid?: unknown }).kid;
  return typeof kid === "string" ? kid : null;
}

export async function encryptSecret(plaintext: string): Promise<EncryptedValueV2> {
  const { kid, key } = await getPrimaryKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(plaintext),
    ),
  );
  const combined = new Uint8Array(iv.length + ct.length);
  combined.set(iv, 0);
  combined.set(ct, iv.length);
  return { __enc: ENC_MARKER_V2, kid, data: b64encode(combined) };
}

async function tryDecryptWithKey(
  key: CryptoKey,
  combined: Uint8Array,
): Promise<string | null> {
  try {
    const iv = combined.slice(0, 12);
    const ct = combined.slice(12);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    return new TextDecoder().decode(pt);
  } catch {
    // GCM tag mismatch — wrong key. Caller will try the next one.
    return null;
  }
}

export async function decryptSecret(value: unknown): Promise<string | null> {
  if (value == null) return null;
  // Legacy plaintext row — return as-is so reads keep working during migration.
  if (typeof value === "string") return value;
  if (!isEncrypted(value)) return null;

  const combined = b64decode(value.data);
  const keys = await loadKeys();
  const envKid = kidOf(value);

  // Fast path: v2 envelope tells us exactly which key to use.
  if (envKid) {
    const match = keys.find((k) => k.kid === envKid);
    if (match) {
      const pt = await tryDecryptWithKey(match.key, combined);
      if (pt !== null) return pt;
    }
    // Envelope claims a kid we don't have, or the claimed key rejected —
    // fall through and try everything else in case of a mislabelled row.
  }

  // v1 or fallback: try every configured key in order. Primary first so
  // freshly-rewritten rows decrypt on the first attempt.
  for (const k of keys) {
    if (envKid && k.kid === envKid) continue; // already tried above
    const pt = await tryDecryptWithKey(k.key, combined);
    if (pt !== null) return pt;
  }
  return null;
}
