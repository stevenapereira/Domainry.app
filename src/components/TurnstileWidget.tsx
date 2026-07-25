import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getTurnstileSiteKey } from "@/lib/security.functions";
import { isPreviewHost, PREVIEW_BYPASS_TOKEN } from "@/lib/preview-host";


declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: { sitekey: string; callback: (t: string) => void; "error-callback"?: () => void; "expired-callback"?: () => void; theme?: "light" | "dark" | "auto"; size?: "normal" | "compact" | "flexible" }) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
    __turnstileLoading?: Promise<void>;
  }
}

function loadTurnstile(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (window.__turnstileLoading) return window.__turnstileLoading;
  window.__turnstileLoading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("turnstile load failed"));
    document.head.appendChild(s);
  });
  return window.__turnstileLoading;
}

export function TurnstileWidget({ onToken }: { onToken: (token: string | null) => void }) {
  const getKey = useServerFn(getTurnstileSiteKey);
  const { data } = useQuery({ queryKey: ["turnstile-site-key"], queryFn: () => getKey(), staleTime: Infinity });
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetId = useRef<string | null>(null);
  const [ready, setReady] = useState(false);

  const previewBypass = typeof window !== "undefined" && isPreviewHost(window.location.hostname);

  useEffect(() => {
    if (previewBypass) {
      onToken(PREVIEW_BYPASS_TOKEN);
      setReady(true);
      return;
    }
    if (!data?.siteKey || !containerRef.current) return;
    let cancelled = false;
    loadTurnstile()
      .then(() => {
        if (cancelled || !window.turnstile || !containerRef.current) return;
        widgetId.current = window.turnstile.render(containerRef.current, {
          sitekey: data.siteKey!,
          theme: "dark",
          size: "flexible",
          callback: (t) => onToken(t),
          "error-callback": () => onToken(null),
          "expired-callback": () => onToken(null),
        });
        setReady(true);
      })
      .catch((e) => console.error("[Turnstile]", e));
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetId.current);
        } catch {
          /* noop */
        }
        widgetId.current = null;
      }
    };
  }, [data?.siteKey, onToken, previewBypass]);

  if (previewBypass) return null; // silent bypass on preview hosts
  if (!data?.siteKey) return null; // not configured yet — widget silently disabled

  return (
    <div>
      <div ref={containerRef} />
      {!ready && <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">loading anti-bot check…</p>}
    </div>
  );
}
