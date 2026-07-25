// Server-only security helpers. Never import from client bundles.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isPreviewHost, PREVIEW_BYPASS_TOKEN } from "@/lib/preview-host";


/** Extract best-effort client IP from Cloudflare / proxy headers. */
export function getClientIp(headers: Headers): string {
  return (
    headers.get("cf-connecting-ip") ??
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    headers.get("x-real-ip") ??
    "unknown"
  );
}

/** Atomic per-identifier + action throttle. Returns true if the caller is within the limit. */
export async function rateLimit(
  identifier: string,
  action: string,
  maxCount: number,
  windowSeconds: number,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc("check_rate_limit", {
    p_identifier: identifier,
    p_action: action,
    p_max_count: maxCount,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error("[rateLimit] rpc error", error);
    return true; // fail-open so a DB blip doesn't lock users out
  }
  return data === true;
}

/** Verify a Cloudflare Turnstile token. Returns true when the site key/secret aren't configured (dev). */
export async function verifyTurnstile(
  token: string | undefined | null,
  remoteIp?: string,
  requestHost?: string | null,
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // not configured yet — allow, keep dev unblocked
  if (token === PREVIEW_BYPASS_TOKEN && isPreviewHost(requestHost)) return true;
  if (!token) return false;

  try {
    const body = new URLSearchParams({ secret, response: token });
    if (remoteIp) body.set("remoteip", remoteIp);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
    });
    const json = (await res.json()) as { success?: boolean };
    return json.success === true;
  } catch (e) {
    console.error("[verifyTurnstile] error", e);
    return false;
  }
}

const URL_RE = /(https?:\/\/|www\.|t\.me\/|bit\.ly\/|tinyurl\.|goo\.gl\/)/gi;
const REPEAT_CHAR_RE = /(.)\1{6,}/;
const ALLCAPS_RE = /\b[A-Z]{8,}\b/;

/** Heuristic spam score. Higher = spammier. 0 clean, 10+ auto-flag. */
export async function scoreContent(text: string): Promise<{ score: number; reasons: string[] }> {
  const reasons: string[] = [];
  let score = 0;
  const lower = text.toLowerCase();

  const urls = text.match(URL_RE);
  if (urls && urls.length >= 1) {
    score += urls.length * 3;
    reasons.push("links");
  }
  if (REPEAT_CHAR_RE.test(text)) {
    score += 4;
    reasons.push("repeat_chars");
  }
  if (ALLCAPS_RE.test(text)) {
    score += 2;
    reasons.push("shouting");
  }
  if (text.length > 0 && text.length < 4) {
    score += 2;
    reasons.push("too_short");
  }

  const { data: keywords } = await supabaseAdmin.from("spam_keywords").select("keyword,weight");
  for (const k of keywords ?? []) {
    if (lower.includes(k.keyword.toLowerCase())) {
      score += k.weight;
      reasons.push(`keyword:${k.keyword}`);
    }
  }
  return { score, reasons };
}

/** Persist a content flag for admin review. Non-blocking; swallows errors. */
export async function flagContent(params: {
  contentType: "message" | "offer" | "listing" | "profile";
  contentId: string;
  userId?: string | null;
  score: number;
  reasons: string[];
  snippet: string;
}) {
  try {
    await supabaseAdmin.from("content_flags").insert({
      content_type: params.contentType,
      content_id: params.contentId,
      user_id: params.userId ?? null,
      score: params.score,
      reasons: params.reasons,
      snippet: params.snippet.slice(0, 500),
    });
  } catch (e) {
    console.error("[flagContent] failed", e);
  }
}
