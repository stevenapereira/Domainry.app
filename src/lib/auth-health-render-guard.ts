// Render-time defense-in-depth: scrubs URL-shaped substrings out of any
// text node or title/aria-label attribute inside a given DOM subtree.
// This runs AFTER React commits and complements deepScrub/safeText so
// that a new field or a forgotten scrub call cannot leak a URL to the
// screen. Disabled when VITE_ENABLE_AUTH_HEALTH_URLS === "true".

import { useEffect, useRef } from "react";
import { URL_RE, isClientUrlExposureEnabled } from "@/lib/auth-health-scrub";
import { recordScrub } from "@/lib/auth-health-scrub-metrics";

const REDACTED = "[redacted-url]";
const SCRUB_ATTRS = ["title", "aria-label", "alt", "placeholder", "value"];

export function scrubNode(root: Node): number {
  let replacements = 0;
  let redactedChars = 0;
  let firstPath: string | undefined;

  const noteHit = (kind: string, name: string, hits: RegExpMatchArray) => {
    replacements += hits.length;
    redactedChars += hits.reduce((s, h) => s + h.length, 0);
    if (!firstPath) firstPath = `${kind}:${name}`;
  };

  const walker = (root.ownerDocument ?? (root as Document))
    .createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);

  let current: Node | null = walker.currentNode;
  current = walker.nextNode();
  while (current) {
    if (current.nodeType === Node.TEXT_NODE) {
      const t = current.nodeValue ?? "";
      URL_RE.lastIndex = 0;
      const hits = t.match(URL_RE);
      if (hits) {
        current.nodeValue = t.replace(URL_RE, REDACTED);
        noteHit("text", (current.parentElement?.tagName || "node").toLowerCase(), hits);
      }
      URL_RE.lastIndex = 0;
    } else if (current.nodeType === Node.ELEMENT_NODE) {
      const el = current as Element;
      for (const attr of SCRUB_ATTRS) {
        const v = el.getAttribute(attr);
        if (!v) continue;
        URL_RE.lastIndex = 0;
        const hits = v.match(URL_RE);
        if (hits) {
          el.setAttribute(attr, v.replace(URL_RE, REDACTED));
          noteHit("attr", `${el.tagName.toLowerCase()}[${attr}]`, hits);
        }
        URL_RE.lastIndex = 0;
      }
    }
    current = walker.nextNode();
  }

  if (replacements > 0) {
    recordScrub("renderGuard", replacements, redactedChars, firstPath);
  }
  return replacements;
}

export function useRenderScrubGuard<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    if (isClientUrlExposureEnabled()) return;
    const root = ref.current;
    if (!root || typeof MutationObserver === "undefined") return;

    // Initial sweep after mount.
    scrubNode(root);

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "characterData" && m.target) {
          scrubNode(m.target);
        } else if (m.type === "childList") {
          m.addedNodes.forEach((n) => scrubNode(n));
        } else if (m.type === "attributes" && m.target.nodeType === Node.ELEMENT_NODE) {
          scrubNode(m.target);
        }
      }
    });
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: SCRUB_ATTRS,
    });
    return () => observer.disconnect();
  }, []);
  return ref;
}
