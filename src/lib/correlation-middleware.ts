// Attaches the per-tab correlation ID as `x-correlation-id` on every server-fn
// RPC. Paired with the server-side request middleware in `src/start.ts`, this
// lets us trace a single browser action through SSR, server fns, and database
// failures with one ID.

import { createMiddleware } from "@tanstack/react-start";
import { CORRELATION_HEADER, getClientCorrelationId } from "./correlation";

// One-shot correlation override. Set by client code that wants the next batch
// of server-fn calls (e.g. a manual retry) to be tagged with a specific
// attempt ID instead of the sticky per-tab ID. Cleared automatically via
// `withCorrelationOverride`.
let correlationOverride: string | null = null;

export function setCorrelationOverride(id: string | null): void {
  correlationOverride = id;
}

export async function withCorrelationOverride<T>(
  id: string,
  work: () => Promise<T>,
): Promise<T> {
  const prev = correlationOverride;
  correlationOverride = id;
  try {
    return await work();
  } finally {
    correlationOverride = prev;
  }
}

export const attachCorrelationId = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    const cid = correlationOverride ?? getClientCorrelationId();
    return next({ headers: { [CORRELATION_HEADER]: cid } });
  },
);

