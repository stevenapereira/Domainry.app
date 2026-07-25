import { createServerFn } from "@tanstack/react-start";

/**
 * Server function wrapper around `getRequestSessionHash` so the loader can
 * request the coarse session marker without importing a `.server` module
 * into a client-reachable route file (import-protection would fail the
 * client build).
 */
export const getLoaderSessionHash = createServerFn({ method: "GET" }).handler(
  async () => {
    const { getRequestSessionHash } = await import("./session-hash.server");
    return (await getRequestSessionHash()) ?? null;
  },
);
