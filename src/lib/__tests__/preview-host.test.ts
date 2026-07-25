import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isPreviewHost, PREVIEW_BYPASS_TOKEN } from "@/lib/preview-host";

describe("isPreviewHost", () => {
  it("matches Lovable preview subdomain variants", () => {
    expect(isPreviewHost("id-preview--48b16d74.lovable.app")).toBe(true);
    expect(isPreviewHost("my-project-preview--abc.lovable.app")).toBe(true);
    expect(isPreviewHost("preview--abc.lovable.app")).toBe(true);
    expect(isPreviewHost("project--abc-dev.lovable.app")).toBe(true);
    expect(isPreviewHost("some-slug--abc123-dev.lovable.app")).toBe(true);
  });

  it("matches Lovable sandbox / staging surfaces", () => {
    expect(isPreviewHost("abc123.lovableproject.com")).toBe(true);
    expect(isPreviewHost("anything.lovable.dev")).toBe(true);
  });

  it("matches localhost / local dev", () => {
    expect(isPreviewHost("localhost")).toBe(true);
    expect(isPreviewHost("localhost:8080")).toBe(true);
    expect(isPreviewHost("127.0.0.1")).toBe(true);
    expect(isPreviewHost("myapp.local")).toBe(true);
  });

  it("rejects production / custom hosts", () => {
    expect(isPreviewHost("domainry.app")).toBe(false);
    expect(isPreviewHost("www.domainry.app")).toBe(false);
    expect(isPreviewHost("domainry.com")).toBe(false);
    expect(isPreviewHost("www.domainry.com")).toBe(false);
    expect(isPreviewHost("evil.com")).toBe(false);
    // No trailing Lovable suffix -> even with "preview" in the name, reject
    expect(isPreviewHost("preview.evil.com")).toBe(false);
    expect(isPreviewHost("id-preview--x.evil.com")).toBe(false);
    // Spoofed suffix
    expect(isPreviewHost("lovable.app.evil.com")).toBe(false);
  });

  it("handles empty / nullish input", () => {
    expect(isPreviewHost(null)).toBe(false);
    expect(isPreviewHost(undefined)).toBe(false);
    expect(isPreviewHost("")).toBe(false);
    expect(isPreviewHost("   ")).toBe(false);
  });
});

describe("verifyTurnstile preview bypass", () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env.TURNSTILE_SECRET_KEY = "test-secret";
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  async function loadVerify() {
    // Avoid pulling supabase admin client into jsdom; stub the module.
    vi.doMock("@/integrations/supabase/client.server", () => ({
      supabaseAdmin: {},
    }));
    const mod = await import("@/lib/security.server");
    return mod.verifyTurnstile;
  }

  it("accepts the preview bypass token only on preview hosts", async () => {
    const verify = await loadVerify();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(
      verify(PREVIEW_BYPASS_TOKEN, "1.1.1.1", "id-preview--x.lovable.app"),
    ).resolves.toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects the preview bypass token on production hosts", async () => {
    const verify = await loadVerify();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: false }), { status: 200 }),
    );

    // Bypass token on a non-preview host must go through real siteverify
    // (which we mock to fail) — result must be false.
    await expect(
      verify(PREVIEW_BYPASS_TOKEN, "1.1.1.1", "domainry.com"),
    ).resolves.toBe(false);
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toContain("challenges.cloudflare.com");
  });

  it("rejects the preview bypass token when host is missing", async () => {
    const verify = await loadVerify();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: false }), { status: 200 }),
    );
    await expect(verify(PREVIEW_BYPASS_TOKEN, "1.1.1.1", null)).resolves.toBe(false);
  });

  it("still calls Cloudflare siteverify for real tokens on production", async () => {
    const verify = await loadVerify();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    await expect(verify("real-token", "1.1.1.1", "domainry.com")).resolves.toBe(true);
    expect(fetchSpy).toHaveBeenCalledOnce();
  });
});
