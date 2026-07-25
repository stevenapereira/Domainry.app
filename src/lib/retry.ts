// Retry helper for transient upstream failures (Cloudflare 5xx, network blips).
// Uses exponential backoff with jitter. Only retries on errors that look
// transient — never on 4xx auth errors (invalid credentials, etc.).

export type RetryOptions = {
  retries?: number;
  baseMs?: number;
  maxMs?: number;
  onAttempt?: (attempt: number, err: unknown) => void;
};

const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);

export function isTransientError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { status?: number; statusCode?: number; message?: string; name?: string };
  const status = e.status ?? e.statusCode;
  if (typeof status === "number" && TRANSIENT_STATUS.has(status)) return true;
  const msg = (e.message ?? "").toLowerCase();
  if (!msg) return false;
  if (e.name === "TypeError" && msg.includes("fetch")) return true; // network / CORS blip
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network error") ||
    msg.includes("load failed") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    /\b(502|503|504|520|521|522|523|524|525|526|527|530)\b/.test(msg) ||
    msg.includes("cloudflare") ||
    msg.includes("handshake")
  );
}

export async function retryWithBackoff<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  const base = opts.baseMs ?? 400;
  const max = opts.maxMs ?? 4000;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === retries || !isTransientError(err)) throw err;
      opts.onAttempt?.(attempt + 1, err);
      const delay = Math.min(max, base * 2 ** attempt) * (0.75 + Math.random() * 0.5);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
