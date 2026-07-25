import { describe, it, expect } from "vitest";
import { __test } from "@/lib/drop-source-audit.functions";

const { sanitizeErrorMessage, summarizeErrors } = __test;

describe("drop-source audit sanitization", () => {
  it("redacts Supabase keys", () => {
    const out = sanitizeErrorMessage("fetch failed: apikey=sb_secret_ABCDEFGHIJKLMNOP");
    expect(out).not.toContain("sb_secret_");
    expect(out).toMatch(/\[redacted/);
  });

  it("redacts JWT-shaped tokens", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature_signature";
    const out = sanitizeErrorMessage(`Authorization: Bearer ${jwt}`);
    expect(out).not.toContain(jwt);
    expect(out).not.toContain("Bearer eyJ");
  });

  it("redacts inline api_key=... assignments", () => {
    const out = sanitizeErrorMessage("upstream said api_key=supersecret12345");
    expect(out).not.toContain("supersecret12345");
    expect(out.toLowerCase()).toContain("[redacted]");
  });

  it("redacts URL with embedded credentials", () => {
    const out = sanitizeErrorMessage("connect https://user:pass@example.com/api failed");
    expect(out).not.toContain("user:pass@");
  });

  it("caps runaway messages", () => {
    const out = sanitizeErrorMessage("x".repeat(5000));
    expect(out.length).toBeLessThanOrEqual(500);
  });

  it("summarizes a list and preserves url + error shape", () => {
    const s = summarizeErrors([
      { url: "https://example.com/a", message: "boom" },
      { url: "https://example.com/b", message: "scrape failed" },
      { message: "insert: duplicate key" },
      { message: "extra 1" },
      { message: "extra 2" },
    ]);
    expect(s.count).toBe(5);
    expect(s.summary).toContain("https://example.com/a: boom");
    expect(s.summary).toContain("(+2 more)");
  });

  it("returns empty for nullish input", () => {
    expect(summarizeErrors(null)).toEqual({ count: 0, summary: "" });
    expect(sanitizeErrorMessage(null)).toBe("");
  });
});
