// Returns a short, non-reversible hash of the current request's Supabase auth
// cookie (if any). Used purely as a stable log correlator across a single
// user's requests — never as an identity or a security check.

import { getRequest } from "@tanstack/react-start/server";

async function sha1Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function getRequestSessionHash(): Promise<string | null> {
  try {
    const req = getRequest();
    const cookie = req.headers.get("cookie") ?? "";
    // Match any Supabase auth cookie shape (`sb-<project>-auth-token[.n]`).
    const match = /sb-[^=;]+-auth-token[^=]*=([^;]+)/i.exec(cookie);
    if (!match) return null;
    const digest = await sha1Hex(match[1]);
    return `sh_${digest.slice(0, 10)}`;
  } catch {
    return null;
  }
}
