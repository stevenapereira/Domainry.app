// Server-only correlation-ID context. Uses AsyncLocalStorage so every loader,
// server fn, or server route handler that runs inside a request can read the
// same ID without threading it through function arguments.

import { AsyncLocalStorage } from "node:async_hooks";

const store = new AsyncLocalStorage<string>();

export function runWithCorrelationId<T>(id: string, work: () => Promise<T> | T): Promise<T> | T {
  return store.run(id, work);
}

export function getCurrentCorrelationId(): string | undefined {
  return store.getStore();
}
