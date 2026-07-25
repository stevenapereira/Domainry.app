import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { getClientIp, rateLimit, verifyTurnstile } from "./security.server";

/** Public site-key fetch so the client widget can render without a build-time VITE_ var. */
export const getTurnstileSiteKey = createServerFn({ method: "GET" }).handler(async () => {
  return { siteKey: process.env.TURNSTILE_SITE_KEY ?? null };
});

/**
 * Combined captcha + IP rate-limit gate for public forms (signup, signin, password reset, contact).
 * Returns { ok: true } on success or { ok: false, reason } that the client can display.
 */
export const guardPublicForm = createServerFn({ method: "POST" })
  .inputValidator((data: { action: string; captchaToken?: string | null; identifierHint?: string | null }) =>
    z
      .object({
        action: z.enum([
          "auth_signup",
          "auth_signin",
          "auth_reset",
          "contact_form",
          "offer_create",
          "message_send",
          "checkout_start",
        ]),
        captchaToken: z.string().max(4096).nullable().optional(),
        identifierHint: z.string().max(255).nullable().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const request = getRequest();
    const ip = getClientIp(request.headers);
    const host = request.headers.get("host") ?? new URL(request.url).host;
    const captchaOk = await verifyTurnstile(data.captchaToken, ip, host);

    if (!captchaOk) {
      return { ok: false as const, reason: "captcha_failed" };
    }
    // Per-action limits (conservative defaults)
    const limits: Record<string, { max: number; windowSec: number }> = {
      auth_signup: { max: 5, windowSec: 3600 },
      auth_signin: { max: 10, windowSec: 300 },
      auth_reset: { max: 5, windowSec: 3600 },
      contact_form: { max: 5, windowSec: 3600 },
      offer_create: { max: 20, windowSec: 3600 },
      message_send: { max: 30, windowSec: 600 },
      checkout_start: { max: 15, windowSec: 600 },
    };
    const cfg = limits[data.action];
    const idParts = [ip, data.identifierHint ?? ""].filter(Boolean).join("|");
    const within = await rateLimit(idParts, data.action, cfg.max, cfg.windowSec);
    if (!within) return { ok: false as const, reason: "rate_limited" };
    return { ok: true as const };
  });
