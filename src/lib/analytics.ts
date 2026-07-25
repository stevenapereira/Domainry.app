import { supabase } from "@/integrations/supabase/client";

const SESSION_KEY = "domainry.analytics.session";

function getSessionId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    let sid = window.sessionStorage.getItem(SESSION_KEY);
    if (!sid) {
      sid =
        (crypto.randomUUID?.() ??
          `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
      window.sessionStorage.setItem(SESSION_KEY, sid);
    }
    return sid;
  } catch {
    return null;
  }
}

export type AnalyticsEventName =
  | "blog_empty_state_viewed"
  | "blog_category_filter_changed"
  | "blog_search"
  | "blog_rss_subscribe_opened"
  | "blog_rss_subscribe_clicked"
  | "blog_rss_copy_clicked"
  | "blog_rss_raw_feed_clicked"
  | "read_original_clicked"
  | "loader_error_shown"
  | "loader_error_retry_clicked"
  | "loader_error_retry_result"
  | "drops_public_refresh_clicked";

/** Coarse viewport bucket for segmenting recovery rates by device class. */
export function getViewportTag():
  | "mobile"
  | "tablet"
  | "desktop"
  | "unknown" {
  if (typeof window === "undefined") return "unknown";
  const w = window.innerWidth || 0;
  if (w < 640) return "mobile";
  if (w < 1024) return "tablet";
  return "desktop";
}

export interface TrackOptions {
  source?: string;
  properties?: Record<string, unknown>;
}

/**
 * Fire-and-forget lightweight event tracker.
 * Never throws; failures are swallowed so UI is unaffected.
 */
export function trackEvent(
  event: AnalyticsEventName,
  { source, properties }: TrackOptions = {},
): void {
  if (typeof window === "undefined") return;
  const path = window.location?.pathname ?? null;
  const session_id = getSessionId();

  // Fire-and-forget; do not await, never throw.
  try {
    void supabase.from("analytics_events").insert({
      event_name: event,
      source: source ?? null,
      path,
      session_id,
      properties: (properties ?? {}) as never,
    });
  } catch {
    // ignore
  }
}

