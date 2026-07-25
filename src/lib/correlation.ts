// Correlation ID helpers — safe to import from both client and server code.
// The server-only AsyncLocalStorage store lives in
// `./correlation-context.server.ts` and is loaded dynamically to keep the
// server-only import out of client bundles.

export const CORRELATION_HEADER = "x-correlation-id";
const SESSION_KEY = "lovable.cid";

export function newCorrelationId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return g.crypto.randomUUID();
  return `cid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Client-side per-tab correlation ID. Reused across every server-fn call in
 * the same tab so admins can group all activity from one user session.
 * Safe on the server: returns a fresh ID when `sessionStorage` is absent.
 */
export function getClientCorrelationId(): string {
  if (typeof sessionStorage === "undefined") return newCorrelationId();
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const cid = newCorrelationId();
    sessionStorage.setItem(SESSION_KEY, cid);
    return cid;
  } catch {
    return newCorrelationId();
  }
}
