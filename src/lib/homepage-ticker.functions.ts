/**
 * Homepage secondary "ticker bar" — the scrolling strip that renders directly
 * under the top promo banner. Content is either pulled from live listings, a
 * curated list of custom messages, or a mix of both. Every field is admin-
 * controlled via `platform_settings` (same pattern as the top banner).
 */
import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";
import type { Database } from "@/integrations/supabase/types";

export type TickerMessage = {
  id: string;
  text: string;
  href?: string | null;
  emphasis?: string | null; // optional trailing accent (e.g. price, tag)
  /** ISO datetime. Message hidden from public until this moment. Null = no start gate. */
  start_at?: string | null;
  /** ISO datetime. Message hidden from public after this moment. Null = no end gate. */
  end_at?: string | null;
  /** Admin kill-switch. When false, the row is kept in the admin list but never shown publicly. Defaults true. */
  enabled?: boolean;
};

export type TickerSource = "listings" | "custom" | "mixed";
export type TickerBackground = "default" | "brass" | "dark" | "hidden";

export type TickerSettings = {
  enabled: boolean;
  source: TickerSource;
  messages: TickerMessage[];
  speed_seconds: number; // full loop duration; lower = faster
  max_items: number;
  show_prices: boolean;
  pause_on_hover: boolean;
  direction: "left" | "right";
  background: TickerBackground;
};

const SETTING_KEYS = [
  "ticker_enabled",
  "ticker_source",
  "ticker_messages",
  "ticker_speed_seconds",
  "ticker_max_items",
  "ticker_show_prices",
  "ticker_pause_on_hover",
  "ticker_direction",
  "ticker_background",
];

const SOURCES = ["listings", "custom", "mixed"] as const;
const BACKGROUNDS = ["default", "brass", "dark", "hidden"] as const;

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeIso(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

function normalizeMessages(v: unknown): TickerMessage[] {
  if (!Array.isArray(v)) return [];
  const out: TickerMessage[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const text = typeof r.text === "string" ? r.text.trim() : "";
    if (!text) continue;
    out.push({
      id: typeof r.id === "string" && r.id ? r.id : crypto.randomUUID(),
      text: text.slice(0, 240),
      href: typeof r.href === "string" && r.href ? r.href.slice(0, 2048) : null,
      emphasis:
        typeof r.emphasis === "string" && r.emphasis ? r.emphasis.slice(0, 60) : null,
      start_at: normalizeIso(r.start_at),
      end_at: normalizeIso(r.end_at),
      enabled: r.enabled === false ? false : true, // default true for legacy rows
    });
  }
  return out.slice(0, 40);
}

/** Returns true when the message is enabled AND inside its scheduled window (or has none). */
export function isTickerMessageActive(m: TickerMessage, now: Date = new Date()): boolean {
  if (m.enabled === false) return false;
  const t = now.getTime();
  if (m.start_at && Date.parse(m.start_at) > t) return false;
  if (m.end_at && Date.parse(m.end_at) <= t) return false;
  return true;
}

function parseSettings(rows: Array<{ key: string; value: unknown }> | null): TickerSettings {
  const map = new Map((rows ?? []).map((r) => [r.key, r.value]));
  const srcRaw = map.get("ticker_source");
  const bgRaw = map.get("ticker_background");
  const dirRaw = map.get("ticker_direction");
  return {
    enabled: map.get("ticker_enabled") !== false, // default on
    source: (SOURCES as readonly string[]).includes(srcRaw as string)
      ? (srcRaw as TickerSource)
      : "listings",
    messages: normalizeMessages(map.get("ticker_messages")),
    speed_seconds: clampNum(map.get("ticker_speed_seconds"), 15, 240, 60),
    max_items: clampNum(map.get("ticker_max_items"), 4, 40, 16),
    show_prices: map.get("ticker_show_prices") !== false,
    pause_on_hover: map.get("ticker_pause_on_hover") !== false,
    direction: dirRaw === "right" ? "right" : "left",
    background: (BACKGROUNDS as readonly string[]).includes(bgRaw as string)
      ? (bgRaw as TickerBackground)
      : "default",
  };
}

function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

/** Public read: current ticker settings. Filters messages to their scheduled window. */
export const getTickerSettings = createServerFn({ method: "GET" }).handler(
  async (): Promise<TickerSettings> => {
    try {
      const sb = publicClient();
      const { data } = await sb
        .from("platform_settings")
        .select("key, value")
        .in("key", SETTING_KEYS);
      const parsed = parseSettings(data as Array<{ key: string; value: unknown }> | null);
      const now = new Date();
      return { ...parsed, messages: parsed.messages.filter((m) => isTickerMessageActive(m, now)) };
    } catch {
      return parseSettings(null);
    }
  },
);

// ---- Admin ----

/** Admin read returns ALL messages (including scheduled/expired) for management. */
export const adminGetTickerSettings = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<TickerSettings> => {
    const { data } = await context.supabase
      .from("platform_settings")
      .select("key, value")
      .in("key", SETTING_KEYS);
    return parseSettings(data as Array<{ key: string; value: unknown }> | null);
  });

const messageSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  text: z.string().min(1).max(240),
  href: z.string().max(2048).nullable().optional(),
  emphasis: z.string().max(60).nullable().optional(),
  start_at: z.string().datetime().nullable().optional(),
  end_at: z.string().datetime().nullable().optional(),
  enabled: z.boolean().optional(),
});

const settingsSchema = z.object({
  enabled: z.boolean(),
  source: z.enum(SOURCES),
  messages: z.array(messageSchema).max(40).default([]),
  speed_seconds: z.number().min(15).max(240),
  max_items: z.number().int().min(4).max(40),
  show_prices: z.boolean(),
  pause_on_hover: z.boolean(),
  direction: z.enum(["left", "right"]),
  background: z.enum(BACKGROUNDS),
});

export const adminSetTickerSettings = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => settingsSchema.parse(d))
  .handler(async ({ data, context }) => {
    const messages = data.messages.map((m) => ({
      id: m.id ?? crypto.randomUUID(),
      text: m.text,
      href: m.href ?? null,
      emphasis: m.emphasis ?? null,
      start_at: m.start_at ?? null,
      end_at: m.end_at ?? null,
      enabled: m.enabled !== false,
    }));
    const rows: Array<{ key: string; value: unknown }> = [
      { key: "ticker_enabled", value: data.enabled },
      { key: "ticker_source", value: data.source },
      { key: "ticker_messages", value: messages },
      { key: "ticker_speed_seconds", value: data.speed_seconds },
      { key: "ticker_max_items", value: data.max_items },
      { key: "ticker_show_prices", value: data.show_prices },
      { key: "ticker_pause_on_hover", value: data.pause_on_hover },
      { key: "ticker_direction", value: data.direction },
      { key: "ticker_background", value: data.background },
    ];
    for (const r of rows) {
      const { error } = await context.supabase
        .from("platform_settings")
        .upsert(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { key: r.key, value: r.value as any, updated_at: new Date().toISOString() },
          { onConflict: "key" },
        );
      if (error) throw error;
    }
    return { ok: true };
  });

// ---- Click tracking ----

const clickSchema = z.object({
  message_id: z.string().max(64).nullable().optional(),
  listing_id: z.string().uuid().nullable().optional(),
  href: z.string().max(2048).nullable().optional(),
});

/** Public: record a click on a ticker link. Fire-and-forget from the client. */
export const recordTickerClick = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => clickSchema.parse(d))
  .handler(async ({ data }) => {
    if (!data.message_id && !data.listing_id) return { ok: true };
    try {
      const sb = publicClient();
      await sb.rpc("record_ticker_click", {
        p_message_id: data.message_id ?? "",
        p_listing_id: (data.listing_id ?? null) as unknown as string,
        p_href: data.href ?? "",
      });
    } catch {
      // best-effort
    }
    return { ok: true };
  });

export type TickerClickCount = {
  message_id: string | null;
  listing_id: string | null;
  href: string | null;
  total_clicks: number;
  clicks_7d: number;
  last_click_at: string | null;
};

/** Admin: aggregated per-message/listing click counts. */
export const adminGetTickerClickCounts = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<TickerClickCount[]> => {
    const { data, error } = await context.supabase.rpc("get_ticker_click_counts");
    if (error) throw error;
    return (data ?? []).map((r: {
      message_id: string | null;
      listing_id: string | null;
      href: string | null;
      total_clicks: number | string;
      clicks_7d: number | string;
      last_click_at: string | null;
    }) => ({
      message_id: r.message_id,
      listing_id: r.listing_id,
      href: r.href,
      total_clicks: Number(r.total_clicks) || 0,
      clicks_7d: Number(r.clicks_7d) || 0,
      last_click_at: r.last_click_at,
    }));
  });
