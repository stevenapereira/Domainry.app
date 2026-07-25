// Structured logging helper for route loaders.
// Emits single-line JSON so entries are grep-friendly in dev-server output
// and searchable in Worker/server logs.

import { createIsomorphicFn } from "@tanstack/react-start";


export type LoaderLogLevel = "info" | "warn" | "error";

export interface LoaderLogFields {
  route: string;
  correlationId: string;
  event: string;
  durationMs?: number;
  [key: string]: unknown;
}

function newCorrelationId(): string {
  // Prefer crypto.randomUUID (available in Workers + modern browsers/Node).
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return g.crypto.randomUUID();
  return `cid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// createIsomorphicFn strips the `.server()` branch (and any modules it
// dynamically imports) from client bundles at build time — unlike a
// `typeof window` runtime guard, which still ships the chunk.
const readServerCorrelationId = createIsomorphicFn()
  .client(async (): Promise<string | undefined> => undefined)
  .server(async (): Promise<string | undefined> => {
    try {
      const { getCurrentCorrelationId } = await import("./correlation-context.server");
      return getCurrentCorrelationId();
    } catch {
      return undefined;
    }
  });

async function resolveCorrelationId(): Promise<string> {
  const existing = await readServerCorrelationId();
  if (existing) return existing;
  return newCorrelationId();
}

interface PersistFailureInput {
  route: string;
  correlationId: string;
  errorName: string | null;
  errorMessage: string | null;
  errorStack: string | null;
  durationMs: number;
}

const persistFailureIsomorphic = createIsomorphicFn()
  .client(async (_input: PersistFailureInput): Promise<void> => {
    // No-op on the client — loader failures during client navigation stay
    // in the browser console; server-side loaders own persistence.
  })
  .server(async (input: PersistFailureInput): Promise<void> => {
    try {
      const mod = await import("./loader-failure-log.server");
      const { userAgent, url } = await mod.readRequestContext();
      await mod.persistLoaderFailure({ ...input, userAgent, url });
    } catch (persistErr) {
      console.error(`[loader] persistence failed for ${input.route}:`, persistErr);
    }
  });




function envLabel(): "server" | "client" {
  return typeof window === "undefined" ? "server" : "client";
}

export function logLoaderEvent(level: LoaderLogLevel, fields: LoaderLogFields): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    env: envLabel(),
    ...fields,
  };
  const line = `[loader] ${JSON.stringify(payload)}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

/** Serialize an unknown error to a structured, log-safe shape. */
export function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      stack: err.stack?.split("\n").slice(0, 6).join("\n"),
      cause: err.cause ? String(err.cause) : undefined,
    };
  }
  return { message: String(err) };
}

export interface InstrumentedLoaderResult<T> {
  data: T;
  correlationId: string;
}

// Keys forbidden in loader metadata — anything matching gets dropped rather
// than logged. Keeps PII / auth tokens out of log output even if a caller
// accidentally passes them.
const FORBIDDEN_META_KEYS = /(password|token|secret|authorization|cookie|email|phone|ip|address)/i;
const MAX_STRING_LEN = 200;

function sanitizeMetadata(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (FORBIDDEN_META_KEYS.test(key)) continue;
    if (value == null) continue;
    if (typeof value === "string") {
      out[key] = value.length > MAX_STRING_LEN ? `${value.slice(0, MAX_STRING_LEN)}…` : value;
    } else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 20).map((v) => (typeof v === "object" ? JSON.stringify(v).slice(0, 80) : v));
    } else if (typeof value === "object") {
      // Shallow-stringify nested objects so we never dump large blobs.
      out[key] = JSON.stringify(value).slice(0, MAX_STRING_LEN);
    }
  }
  return out;
}

/**
 * Wraps a route loader with structured start/success/failure logs and a
 * correlation ID that is attached to the returned data and re-thrown errors.
 *
 * `metadata` is merged into every log line for the loader. Callers should
 * pass ONLY non-sensitive descriptors — search params, pagination, filter
 * counts, and hashed/derived identifiers. Never pass raw emails, tokens,
 * IPs, or full user IDs.
 */
export async function instrumentLoader<T>(
  route: string,
  work: (correlationId: string) => Promise<T>,
  metadata: Record<string, unknown> = {},
): Promise<InstrumentedLoaderResult<T>> {
  const correlationId = await resolveCorrelationId();
  const startedAt = Date.now();
  const safeMeta = sanitizeMetadata(metadata);
  logLoaderEvent("info", { route, correlationId, event: "loader.start", ...safeMeta });
  try {
    const data = await work(correlationId);
    logLoaderEvent("info", {
      route,
      correlationId,
      event: "loader.success",
      durationMs: Date.now() - startedAt,
      ...safeMeta,
    });
    return { data, correlationId };
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const serialized = serializeError(error);
    logLoaderEvent("error", {
      route,
      correlationId,
      event: "loader.failure",
      durationMs,
      error: serialized,
      ...safeMeta,
    });
    // Attach correlationId so error boundaries can surface it to the user.
    if (error instanceof Error) {
      (error as Error & { correlationId?: string }).correlationId = correlationId;
    }
    // Persist to the database (server only, best-effort — never masks the
    // original loader error). createIsomorphicFn strips the server body
    // (and its dynamic import of `./loader-failure-log.server`) from the
    // client bundle at build time.
    await persistFailureIsomorphic({
      route,
      correlationId,
      errorName: typeof serialized.name === "string" ? serialized.name : null,
      errorMessage:
        typeof serialized.message === "string" ? serialized.message : null,
      errorStack: typeof serialized.stack === "string" ? serialized.stack : null,
      durationMs,
    });


    throw error;
  }
}
