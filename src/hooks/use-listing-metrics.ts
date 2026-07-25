import { useEffect, useRef } from "react";
import { trackListingMetric } from "@/lib/listing-metrics.functions";

const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour
const memory = new Set<string>();

function seen(key: string): boolean {
  if (memory.has(key)) return true;
  if (typeof window === "undefined") return false;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return false;
    const ts = Number(raw);
    if (Number.isFinite(ts) && Date.now() - ts < SESSION_TTL_MS) return true;
  } catch {}
  return false;
}

function mark(key: string) {
  memory.add(key);
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, String(Date.now()));
  } catch {}
}

function detectDevice(): "mobile" | "tablet" | "desktop" {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return "tablet";
  if (/Mobi|Android|iPhone|iPod|Opera Mini|IEMobile/i.test(ua)) return "mobile";
  return "desktop";
}

async function send(
  listingId: string,
  kind: "impression" | "click",
  listingType?: string,
) {
  const type = listingType ?? "unknown";
  const device = detectDevice();
  const key = `lm:${kind}:${listingId}:${type}:${device}`;
  if (seen(key)) return;
  mark(key);
  try {
    await trackListingMetric({
      data: { listingId, kind, listingType: type, device },
    });
  } catch {
    /* best-effort */
  }
}

/** Fire an impression once when the referenced element becomes ~50% visible. */
export function useListingImpression(
  listingId: string | undefined,
  listingType?: string,
) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!listingId || !ref.current || typeof IntersectionObserver === "undefined") return;
    const el = ref.current;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            void send(listingId, "impression", listingType);
            obs.disconnect();
            break;
          }
        }
      },
      { threshold: 0.5 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [listingId, listingType]);
  return ref;
}

export function trackListingClick(
  listingId: string | undefined,
  listingType?: string,
) {
  if (!listingId) return;
  void send(listingId, "click", listingType);
}
