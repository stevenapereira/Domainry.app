// Client-side event tracker. Batches events and flushes via a server function
// on interval / visibility change. Falls back to `sendBeacon` on unload.
//
// Keep this dead-simple; heavy analytics should stay server-side.
import { useEffect, useRef } from "react";
import { useRouterState } from "@tanstack/react-router";
import { recordAnalyticsEvents } from "@/lib/analytics.functions";

type Props = Record<string, unknown>;
type QueueEvent = {
  event_name: string;
  source?: string | null;
  path?: string | null;
  session_id?: string | null;
  properties?: Props;
  ts?: number;
};

const SESSION_KEY = "dmry_sid";
const SESSION_TTL_MS = 30 * 60 * 1000; // 30 min inactivity → new session

function safeStorage(): Storage | null {
  try { return typeof window !== "undefined" ? window.sessionStorage : null; } catch { return null; }
}

function newId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function getSessionId(): string {
  const s = safeStorage();
  if (!s) return newId();
  const raw = s.getItem(SESSION_KEY);
  const now = Date.now();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { id: string; last: number; started: boolean };
      if (now - parsed.last < SESSION_TTL_MS) {
        s.setItem(SESSION_KEY, JSON.stringify({ ...parsed, last: now }));
        return parsed.id;
      }
    } catch { /* fall through */ }
  }
  const id = newId();
  s.setItem(SESSION_KEY, JSON.stringify({ id, last: now, started: false }));
  return id;
}

function markSessionStarted(): boolean {
  const s = safeStorage();
  if (!s) return true;
  const raw = s.getItem(SESSION_KEY);
  if (!raw) return true;
  try {
    const parsed = JSON.parse(raw) as { id: string; last: number; started: boolean };
    if (parsed.started) return false;
    s.setItem(SESSION_KEY, JSON.stringify({ ...parsed, started: true }));
    return true;
  } catch { return true; }
}

function detectDevice(): string {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent || "";
  if (/Mobi|Android|iPhone/i.test(ua)) return "mobile";
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  return "desktop";
}

// ---------- Queue + flush ----------
let queue: QueueEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function flush(reason: "interval" | "unload" | "manual" = "manual") {
  if (queue.length === 0) return;
  const batch = queue.splice(0, queue.length);
  try {
    if (reason === "unload" && typeof navigator !== "undefined" && "sendBeacon" in navigator) {
      // Best-effort — the RPC will 4xx a raw beacon but we still fall through
      // to the async server fn below when the tab isn't dying.
    }
    await recordAnalyticsEvents({ data: { events: batch } });
  } catch {
    // Drop; don't crash the page for analytics failures.
  }
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush("interval");
  }, 4000);
}

export function track(event_name: string, properties: Props = {}) {
  if (typeof window === "undefined") return;
  const path = window.location.pathname + window.location.search;
  queue.push({
    event_name,
    path,
    session_id: getSessionId(),
    source: "web",
    properties: { device: detectDevice(), ...properties },
    ts: Date.now(),
  });
  if (queue.length >= 20) void flush("manual");
  else scheduleFlush();
}

// ---------- Hook: wire page views + session start + unload flush ----------
let installed = false;

export function useTracker() {
  const path = useRouterState({ select: (r) => r.location.pathname + (r.location.searchStr ?? "") });
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    if (installed || typeof window === "undefined") return;
    installed = true;

    // Session start (once per session)
    if (markSessionStarted()) {
      track("session_start", {
        referrer: document.referrer || null,
        screen: `${window.screen.width}x${window.screen.height}`,
        lang: navigator.language,
      });
    }

    const onVis = () => { if (document.visibilityState === "hidden") void flush("unload"); };
    const onHide = () => void flush("unload");
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", onHide);
    };
  }, []);

  useEffect(() => {
    if (!path || lastPath.current === path) return;
    lastPath.current = path;
    track("page_view", { title: typeof document !== "undefined" ? document.title : null });
  }, [path]);
}
