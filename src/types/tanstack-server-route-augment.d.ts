// Project-local module augmentation to add the `server: { handlers }` block
// to file-based route options. Upstream `@tanstack/start-client-core` ships
// this augmentation, but it isn't being picked up in this project's tsgo
// resolution — declaring it here (in a src-owned .d.ts) guarantees the merge.
import type { AnyRoute } from "@tanstack/router-core";

declare module "@tanstack/router-core" {
  interface FilebaseRouteOptionsInterface<
    TRegister,
    TParentRoute extends AnyRoute = AnyRoute,
    TId extends string = string,
    TPath extends string = string,
    TSearchValidator = undefined,
    TParams = {},
    TLoaderDeps extends Record<string, any> = {},
    TLoaderFn = undefined,
    TRouterContext = {},
    TRouteContextFn = unknown,
    TBeforeLoadFn = unknown,
    TRemountDepsFn = unknown,
    TSSR = unknown,
    TServerMiddlewares = unknown,
    THandlers = undefined,
  > {
    server?: {
      middleware?: readonly unknown[];
      handlers?:
        | Partial<
            Record<
              "ANY" | "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS" | "HEAD",
              (ctx: {
                request: Request;
                params: Record<string, string>;
                pathname: string;
                context: Record<string, unknown>;
                next: (opts?: { context?: unknown }) => { isNext: true; context: unknown };
              }) => Response | Promise<Response> | undefined | Promise<undefined>
            >
          >
        | ((opts: {
            createHandlers: (methods: Record<string, unknown>) => Record<string, unknown>;
          }) => Record<string, unknown>);
    };
  }
}
