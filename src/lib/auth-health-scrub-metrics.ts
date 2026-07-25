// Client-side instrumentation for scrub events. Records only metadata —
// never the raw URL that was redacted — so telemetry cannot leak the very
// data the scrubber is designed to hide.
//
// Gated by isClientUrlExposureEnabled(): when URL exposure is ON, no
// scrubbing occurs, so recording is a no-op. When OFF (default), each
// redaction increments a counter and appends a bounded ring buffer of
// events with source, match count, redacted length, and timestamp.

import { isClientUrlExposureEnabled } from "@/lib/auth-health-scrub";

export type ScrubSource = "deepScrub" | "safeText" | "renderGuard";

export type ScrubEvent = {
  ts: number;
  source: ScrubSource;
  matches: number;
  redactedChars: number;
  path?: string;
};

const MAX_EVENTS = 200;

type Counters = Record<ScrubSource, number>;

const state = {
  events: [] as ScrubEvent[],
  counters: { deepScrub: 0, safeText: 0, renderGuard: 0 } as Counters,
  listeners: new Set<(e: ScrubEvent) => void>(),
};

export function recordScrub(
  source: ScrubSource,
  matches: number,
  redactedChars: number,
  path?: string,
): void {
  if (isClientUrlExposureEnabled()) return;
  if (matches <= 0) return;
  const evt: ScrubEvent = {
    ts: Date.now(),
    source,
    matches,
    redactedChars,
    path,
  };
  state.counters[source] += matches;
  state.events.push(evt);
  if (state.events.length > MAX_EVENTS) {
    state.events.splice(0, state.events.length - MAX_EVENTS);
  }
  for (const l of state.listeners) {
    try {
      l(evt);
    } catch {
      // ignore
    }
  }
}

export function getScrubEvents(): ReadonlyArray<ScrubEvent> {
  return state.events.slice();
}

export function getScrubCounters(): Readonly<Counters> {
  return { ...state.counters };
}

export function resetScrubInstrumentation(): void {
  state.events = [];
  state.counters = { deepScrub: 0, safeText: 0, renderGuard: 0 };
}

export function subscribeScrub(listener: (e: ScrubEvent) => void): () => void {
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}
