import { createStart, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";
import { attachCorrelationId } from "./lib/correlation-middleware";
import { CORRELATION_HEADER, newCorrelationId } from "./lib/correlation";

// Request-scoped correlation ID: reads `x-correlation-id` from the incoming
// request (set by the browser via `attachCorrelationId`), generates one when
// missing, stashes it in AsyncLocalStorage for the duration of the request,
// and emits `[trace]` start/end/failure lines so every 500 in dev-server
// output is traceable end-to-end. Loaders/server fns pick up the same ID via
// `instrumentLoader` / `getCurrentCorrelationId`.
const correlationRequestMiddleware = createMiddleware().server(
  async ({ next, request }) => {
    const cid = request.headers.get(CORRELATION_HEADER) ?? newCorrelationId();
    const { runWithCorrelationId } = await import("./lib/correlation-context.server");
    const url = new URL(request.url).pathname;
    const startedAt = Date.now();
    return runWithCorrelationId(cid, async () => {
      console.log(`[trace] {"event":"request.start","cid":"${cid}","method":"${request.method}","path":"${url}"}`);
      try {
        const result = await next();
        console.log(
          `[trace] {"event":"request.end","cid":"${cid}","path":"${url}","ms":${Date.now() - startedAt}}`,
        );
        return result;
      } catch (error) {
        // Tag the error with the correlation ID so error boundaries surface it.
        if (error instanceof Error) {
          (error as Error & { correlationId?: string }).correlationId = cid;
        }
        console.error(
          `[trace] {"event":"request.error","cid":"${cid}","path":"${url}","ms":${Date.now() - startedAt}}`,
        );
        throw error;
      }
    });
  },
);

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth, attachCorrelationId],
  requestMiddleware: [correlationRequestMiddleware, errorMiddleware],
}));
