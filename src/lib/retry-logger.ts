// Structured retry logger — emits single-line JSON `[retry] ...` entries so
// manual retry attempts (e.g. the /drops error page) are traceable across
// client console and server logs. Each attempt carries its own `attemptId`
// while also referencing the failure's original `parentCorrelationId`, so
// support can walk from user-facing reference → client retry log → server
// loader log with one query.

import { newCorrelationId } from "./correlation";

export type RetryEvent = "retry.start" | "retry.completed" | "retry.failed";

export interface RetryLogFields {
  route: string;
  attempt: number;
  attemptId: string;
  event: RetryEvent;
  parentCorrelationId?: string | null;
  durationMs?: number;
  error?: { name?: string; message?: string };
  [key: string]: unknown;
}

function envLabel(): "client" | "server" {
  return typeof window === "undefined" ? "server" : "client";
}

export function logRetryEvent(fields: RetryLogFields): void {
  const payload = {
    ts: new Date().toISOString(),
    env: envLabel(),
    ...fields,
  };
  const line = `[retry] ${JSON.stringify(payload)}`;
  if (fields.event === "retry.failed") console.error(line);
  else console.log(line);
}

export interface RetryHandle {
  attemptId: string;
  succeeded: (extra?: Record<string, unknown>) => void;
  failed: (err: unknown, extra?: Record<string, unknown>) => void;
}

/**
 * Begin a traced retry attempt. Returns a handle whose `succeeded`/`failed`
 * finalizers emit the paired end event with the same `attemptId`.
 */
export function beginRetry(
  route: string,
  attempt: number,
  parentCorrelationId?: string | null,
  extra: Record<string, unknown> = {},
): RetryHandle {
  const attemptId = newCorrelationId();
  const startedAt = Date.now();
  logRetryEvent({
    route,
    attempt,
    attemptId,
    parentCorrelationId: parentCorrelationId ?? null,
    event: "retry.start",
    ...extra,
  });
  return {
    attemptId,
    succeeded: (endExtra = {}) => {
      logRetryEvent({
        route,
        attempt,
        attemptId,
        parentCorrelationId: parentCorrelationId ?? null,
        event: "retry.completed",
        durationMs: Date.now() - startedAt,
        ...extra,
        ...endExtra,
      });
    },
    failed: (err, endExtra = {}) => {
      const e =
        err instanceof Error
          ? { name: err.name, message: err.message }
          : { message: String(err) };
      logRetryEvent({
        route,
        attempt,
        attemptId,
        parentCorrelationId: parentCorrelationId ?? null,
        event: "retry.failed",
        durationMs: Date.now() - startedAt,
        error: e,
        ...extra,
        ...endExtra,
      });
    },
  };
}
