/**
 * End-to-end style test: render the Dynadot affiliate link into the DOM,
 * simulate a user click on it, and assert the URL the browser would follow
 * carries ONLY the searched domain plus Dynadot's canonical `s=` referral —
 * never `utm_*`, `sid`, duplicate `s`, or any `rsc*` variants (those trip
 * Dynadot's WAF and cause the "blocked" page reported in prod).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { buildRegisterUrl } from "../dropped-domains.functions";

const AFF_ID = "domainry";

function renderAffiliateAnchor(href: string): HTMLAnchorElement {
  document.body.innerHTML = "";
  const a = document.createElement("a");
  a.href = href;
  a.textContent = "Buy on Dynadot";
  a.setAttribute("data-testid", "dynadot-affiliate-link");
  a.setAttribute("rel", "noopener noreferrer sponsored");
  a.setAttribute("target", "_blank");
  document.body.appendChild(a);
  return a;
}

describe("Dynadot affiliate link — click-through e2e", () => {
  let navigatedTo: string | null = null;

  beforeEach(() => {
    navigatedTo = null;
    // jsdom does not implement navigation; intercept default click behavior
    // and record the URL that WOULD have been followed.
    document.addEventListener(
      "click",
      (ev) => {
        const target = (ev.target as HTMLElement | null)?.closest("a");
        if (target instanceof HTMLAnchorElement) {
          ev.preventDefault();
          navigatedTo = target.href;
        }
      },
      true,
    );
  });

  it("click follows a URL containing s= and no rsc* params", () => {
    const href = buildRegisterUrl("example.com", "dynadot", { dynadot: AFF_ID });
    const anchor = renderAffiliateAnchor(href);

    anchor.click();

    expect(navigatedTo).not.toBeNull();
    const url = new URL(navigatedTo!);

    // Hostname is the real Dynadot search surface (not a wrapper/lookalike).
    expect(url.hostname).toBe("www.dynadot.com");
    expect(url.pathname).toBe("/domain/search");

    // Canonical referral is present exactly once.
    expect(url.searchParams.get("s")).toBe(AFF_ID);
    expect(url.searchParams.getAll("s")).toHaveLength(1);

    // Domain being searched round-trips.
    expect(url.searchParams.get("domain")).toBe("example.com");

    // No extra tracking params — Dynadot blocks the search page when these
    // are appended. Click attribution is handled by Domainry's internal beacon.
    expect([...url.searchParams.keys()].sort()).toEqual(["domain", "s"]);

    // No rsc* referral variants — these trigger Dynadot's WAF block page.
    const rscKeys = [...url.searchParams.keys()].filter((k) => /^rsc/i.test(k));
    expect(rscKeys).toEqual([]);
  });

  it("without an affiliate id, click follows a bare search URL with no s= or rsc*", () => {
    const href = buildRegisterUrl("example.com", "dynadot", {});
    const anchor = renderAffiliateAnchor(href);

    anchor.click();

    expect(navigatedTo).not.toBeNull();
    const url = new URL(navigatedTo!);
    expect(url.hostname).toBe("www.dynadot.com");
    expect(url.searchParams.get("s")).toBeNull();
    expect([...url.searchParams.keys()]).toEqual(["domain"]);
    const rscKeys = [...url.searchParams.keys()].filter((k) => /^rsc/i.test(k));
    expect(rscKeys).toEqual([]);
  });

  it("repeated clicks never accumulate duplicate s= or introduce rsc* params", () => {
    // Rebuild each iteration to mimic the real UI re-rendering the card,
    // and re-click the same anchor to catch any in-place href mutation.
    const followed: string[] = [];

    for (let i = 0; i < 10; i++) {
      const href = buildRegisterUrl("example.com", "dynadot", { dynadot: AFF_ID });
      const anchor = renderAffiliateAnchor(href);

      // Click the same anchor 3 times per render.
      for (let c = 0; c < 3; c++) {
        navigatedTo = null;
        anchor.click();
        expect(navigatedTo).not.toBeNull();
        followed.push(navigatedTo!);
      }
    }

    expect(followed).toHaveLength(30);

    for (const raw of followed) {
      const url = new URL(raw);
      expect(url.hostname).toBe("www.dynadot.com");

      // Exactly one s= — never duplicated across clicks or re-renders.
      const sValues = url.searchParams.getAll("s");
      expect(sValues).toEqual([AFF_ID]);

      // No sid / utm drift across repeated card clicks.
      expect([...url.searchParams.keys()].sort()).toEqual(["domain", "s"]);

      // Never any rsc* variants, no matter how many times we click.
      const rscKeys = [...url.searchParams.keys()].filter((k) => /^rsc/i.test(k));
      expect(rscKeys).toEqual([]);
    }

    // Every follow is byte-identical — no drift, no growing query string.
    expect(new Set(followed).size).toBe(1);
  });
});
