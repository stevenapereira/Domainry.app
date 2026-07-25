import { describe, it, expect } from "vitest";
import { detectAffiliate, buildRegisterUrl } from "../dropped-domains.functions";
import { registrarForDropSource } from "../drop-sources.functions";

const ID = "domainry";

function dynadotUrl(sValue: string | null = ID) {
  const u = new URL("https://www.dynadot.com/domain/search?domain=example.com");
  if (sValue !== null) u.searchParams.set("s", sValue);
  return u.toString();
}

describe("detectAffiliate — Dynadot (?s= referral)", () => {
  it("detects a properly-formed referral", () => {
    const res = detectAffiliate("dynadot", dynadotUrl(), ID);
    expect(res.detected).toBe(true);
    expect(res.marker).toContain(ID);
  });

  it("returns not-detected when no affiliate id is configured", () => {
    const res = detectAffiliate("dynadot", dynadotUrl(), null);
    expect(res.detected).toBe(false);
    expect(res.marker).toMatch(/no affiliate id/i);
  });

  it("flags missing s parameter", () => {
    const res = detectAffiliate("dynadot", dynadotUrl(null), ID);
    expect(res.detected).toBe(false);
  });

  it("flags a malformed s value", () => {
    const res = detectAffiliate("dynadot", dynadotUrl("someoneelse"), ID);
    expect(res.detected).toBe(false);
  });

  it("flags a bare Dynadot url with no referral params", () => {
    const res = detectAffiliate("dynadot", "https://www.dynadot.com/domain/search?domain=example.com", ID);
    expect(res.detected).toBe(false);
  });

  it("is case-sensitive on the affiliate id (rejects wrong casing)", () => {
    const res = detectAffiliate("dynadot", dynadotUrl("DOMAINRY"), ID);
    expect(res.detected).toBe(false);
  });

  it("rejects empty string values", () => {
    const res = detectAffiliate("dynadot", dynadotUrl(""), ID);
    expect(res.detected).toBe(false);
  });

  it("rejects a lookalike hostname", () => {
    const spoof = `https://www.dynadot.com.evil.com/domain/search?domain=example.com&s=${ID}`;
    expect(detectAffiliate("dynadot", spoof, ID).detected).toBe(false);
  });

  it("still detects when extra unrelated params are appended", () => {
    const url = dynadotUrl() + "&utm_source=domainry&utm_medium=drops";
    const res = detectAffiliate("dynadot", url, ID);
    expect(res.detected).toBe(true);
  });
});

describe("detectAffiliate — Namecheap (impact.com pxf.io)", () => {
  const good = `https://namecheap.pxf.io/c/${ID}?u=${encodeURIComponent("https://www.namecheap.com/domains/registration/results/?domain=example.com")}`;

  it("detects when the pxf.io wrapper carries the affiliate id", () => {
    const res = detectAffiliate("namecheap", good, ID);
    expect(res.detected).toBe(true);
    expect(res.marker).toContain(ID);
  });

  it("rejects a bare Namecheap search url with no wrapper", () => {
    const bare = "https://www.namecheap.com/domains/registration/results/?domain=example.com";
    expect(detectAffiliate("namecheap", bare, ID).detected).toBe(false);
  });

  it("rejects a lookalike hostname", () => {
    const spoof = `https://namecheap.pxf.io.evil.com/c/${ID}?u=x`;
    expect(detectAffiliate("namecheap", spoof, ID).detected).toBe(false);
  });

  it("rejects wrong affiliate id in the path", () => {
    const bad = `https://namecheap.pxf.io/c/someoneelse?u=x`;
    expect(detectAffiliate("namecheap", bad, ID).detected).toBe(false);
  });

  it("returns not-detected when no id is configured", () => {
    expect(detectAffiliate("namecheap", good, null).detected).toBe(false);
  });
});

describe("detectAffiliate — GoDaddy (CJ anrdoezrs.net)", () => {
  const good = `https://www.anrdoezrs.net/click-${ID}-13480408?url=${encodeURIComponent("https://www.godaddy.com/domainsearch/find?domainToCheck=example.com")}`;

  it("detects a properly-wrapped CJ deep link", () => {
    const res = detectAffiliate("godaddy", good, ID);
    expect(res.detected).toBe(true);
    expect(res.marker).toContain(ID);
  });

  it("rejects a bare GoDaddy search url", () => {
    const bare = "https://www.godaddy.com/domainsearch/find?domainToCheck=example.com";
    expect(detectAffiliate("godaddy", bare, ID).detected).toBe(false);
  });

  it("rejects a lookalike CJ hostname", () => {
    const spoof = `https://www.anrdoezrs.net.evil.com/click-${ID}-13480408?url=x`;
    expect(detectAffiliate("godaddy", spoof, ID).detected).toBe(false);
  });

  it("rejects wrong affiliate id in the click segment", () => {
    const bad = `https://www.anrdoezrs.net/click-someoneelse-13480408?url=x`;
    expect(detectAffiliate("godaddy", bad, ID).detected).toBe(false);
  });

  it("returns not-detected when no id is configured", () => {
    expect(detectAffiliate("godaddy", good, null).detected).toBe(false);
  });
});

describe("detectAffiliate — Porkbun (?ref=)", () => {
  const good = `https://porkbun.com/checkout/search?q=example.com&ref=${ID}`;

  it("detects the ref parameter", () => {
    const res = detectAffiliate("porkbun", good, ID);
    expect(res.detected).toBe(true);
    expect(res.marker).toContain(ID);
  });

  it("rejects missing ref", () => {
    expect(
      detectAffiliate("porkbun", "https://porkbun.com/checkout/search?q=example.com", ID).detected,
    ).toBe(false);
  });

  it("rejects a wrong ref value", () => {
    expect(
      detectAffiliate("porkbun", `https://porkbun.com/checkout/search?q=example.com&ref=someoneelse`, ID).detected,
    ).toBe(false);
  });

  it("rejects an empty ref value", () => {
    expect(
      detectAffiliate("porkbun", `https://porkbun.com/checkout/search?q=example.com&ref=`, ID).detected,
    ).toBe(false);
  });

  it("is case-sensitive on the affiliate id", () => {
    expect(
      detectAffiliate("porkbun", `https://porkbun.com/checkout/search?q=example.com&ref=DOMAINRY`, ID).detected,
    ).toBe(false);
  });

  it("returns not-detected when no id is configured", () => {
    expect(detectAffiliate("porkbun", good, null).detected).toBe(false);
  });
});

describe("detectAffiliate — Sav (?ref=)", () => {
  const good = `https://www.sav.com/domain_search?q=example.com&ref=${ID}`;

  it("detects the ref parameter on Sav search links", () => {
    const res = detectAffiliate("sav", good, ID);
    expect(res.detected).toBe(true);
    expect(res.marker).toContain(ID);
  });

  it("rejects a bare Sav search url with no referral params", () => {
    expect(detectAffiliate("sav", "https://www.sav.com/domain_search?q=example.com", ID).detected).toBe(false);
  });

  it("rejects a lookalike hostname", () => {
    const spoof = `https://www.sav.com.evil.com/domain_search?q=example.com&ref=${ID}`;
    expect(detectAffiliate("sav", spoof, ID).detected).toBe(false);
  });

  it("returns not-detected when no id is configured", () => {
    expect(detectAffiliate("sav", good, null).detected).toBe(false);
  });
});

describe("detectAffiliate — end-to-end with buildRegisterUrl", () => {
  const registrars = ["namecheap", "godaddy", "dynadot", "porkbun", "sav"] as const;

  it.each(registrars)("built %s url is detected as affiliated", (r) => {
    const url = buildRegisterUrl("example.com", r, {
      namecheap: ID,
      godaddy: ID,
      dynadot: ID,
      porkbun: ID,
      sav: ID,
    });
    expect(detectAffiliate(r, url, ID).detected).toBe(true);
  });

  it.each(registrars)("built %s url without an affiliate id is NOT detected", (r) => {
    const url = buildRegisterUrl("example.com", r, {});
    expect(detectAffiliate(r, url, ID).detected).toBe(false);
  });
});

describe("drop source registrar mapping", () => {
  it("keeps imported source rows on their matching affiliate registrar", () => {
    expect(registrarForDropSource("dynadot")).toBe("dynadot");
    expect(registrarForDropSource("godaddy_auctions")).toBe("godaddy");
    expect(registrarForDropSource("sav")).toBe("sav");
  });
});
