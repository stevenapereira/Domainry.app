import { describe, it, expect, vi, beforeAll } from "vitest";

// Env vars are read at handler execution time.
beforeAll(() => {
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_PUBLISHABLE_KEY = "test-key";
});

// Mock Supabase to return zero published posts.
vi.mock("@supabase/supabase-js", () => {
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    limit: () => Promise.resolve({ data: [], error: null }),
  };
  return {
    createClient: () => ({ from: () => builder }),
  };
});

// TanStack's route file registers into the generated tree; import it after mocks.
async function invokeRss(): Promise<Response> {
  const mod = await import("../rss[.]xml");
  const handler = (mod as any).Route.options.server.handlers.GET as (
    ctx: { request: Request },
  ) => Promise<Response>;
  return handler({ request: new Request("https://domainry.app/rss.xml") });
}

describe("GET /rss.xml — empty feed", () => {
  it("returns 200 with an RSS content-type", async () => {
    const res = await invokeRss();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/rss\+xml/i);
  });

  it("emits well-formed XML with the channel envelope and zero <item>s", async () => {
    const res = await invokeRss();
    const xml = await res.text();
    expect(xml.startsWith("<?xml")).toBe(true);
    expect(xml).toContain("<rss");
    expect(xml).toContain("<channel>");
    expect(xml).toContain("</channel>");
    expect(xml).toContain("</rss>");
    expect(xml).not.toContain("<item>");
  });

  it("omits <lastBuildDate> entirely rather than emitting a broken/empty date", async () => {
    const xml = await (await invokeRss()).text();
    expect(xml).not.toContain("<lastBuildDate>");
    // No stray "Invalid Date" or empty date tags.
    expect(xml).not.toMatch(/Invalid Date/);
    expect(xml).not.toMatch(/<lastBuildDate>\s*<\/lastBuildDate>/);
    expect(xml).not.toMatch(/<pubDate>\s*<\/pubDate>/);
  });

  it("includes the 'first dispatch coming soon' empty-state notice", async () => {
    const xml = await (await invokeRss()).text();
    expect(xml).toMatch(/first dispatch coming soon/i);
  });
});
