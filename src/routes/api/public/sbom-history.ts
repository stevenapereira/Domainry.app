import { createFileRoute } from "@tanstack/react-router";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

// Returns aggregated per-component history across all ingested SBOM snapshots
// so CI can render a browsable "when did this component appear / change" report.
//
// Auth: HMAC-SHA256 over the exact string `history:{timestamp}` using
// SBOM_INGEST_SECRET. Client sends:
//   x-sbom-timestamp: <unix seconds>
//   x-sbom-signature: sha256=<hex>
// Timestamp must be within ±300s of the server clock.

const WINDOW_SECONDS = 300;

function verify(secret: string, ts: string | null, sig: string | null): boolean {
  if (!ts || !sig) return false;
  const n = Number(ts);
  if (!Number.isFinite(n)) return false;
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - n) > WINDOW_SECONDS) return false;
  const clean = sig.startsWith("sha256=") ? sig.slice(7) : sig;
  const expected = createHmac("sha256", secret).update(`history:${ts}`).digest("hex");
  const a = Buffer.from(clean, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

type ComponentRow = { name?: string; version?: string; purl?: string };

export const Route = createFileRoute("/api/public/sbom-history")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const secret = process.env.SBOM_INGEST_SECRET;
        if (!secret) return new Response("Not configured", { status: 503 });

        if (
          !verify(
            secret,
            request.headers.get("x-sbom-timestamp"),
            request.headers.get("x-sbom-signature"),
          )
        ) {
          return new Response("Invalid signature", { status: 401 });
        }

        const url = new URL(request.url);
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 200)));

        const supabase = createClient<Database>(
          process.env.SUPABASE_URL!,
          process.env.SUPABASE_SERVICE_ROLE_KEY!,
          { auth: { persistSession: false, autoRefreshToken: false } },
        );

        const { data, error } = await supabase
          .from("sbom_snapshots")
          .select(
            "commit_sha, ref, actor, event_name, workflow_run_url, component_count, created_at, components, advisories",
          )
          .order("created_at", { ascending: true })
          .limit(limit);

        if (error) {
          console.error("sbom-history fetch failed:", error);
          return new Response(`DB error: ${error.message}`, { status: 500 });
        }

        // Aggregate: per component name -> ordered version timeline.
        type Event = {
          version: string;
          commit_sha: string;
          created_at: string;
          ref: string | null;
          workflow_run_url: string | null;
          change: "first_seen" | "version_changed";
        };
        const history = new Map<string, Event[]>();

        for (const snap of data ?? []) {
          const comps = (snap.components as unknown as ComponentRow[]) ?? [];
          for (const c of comps) {
            if (!c?.name) continue;
            const key = c.name;
            const version = String(c.version ?? "");
            const events = history.get(key) ?? [];
            const last = events[events.length - 1];
            if (!last) {
              events.push({
                version,
                commit_sha: snap.commit_sha,
                created_at: snap.created_at,
                ref: snap.ref,
                workflow_run_url: snap.workflow_run_url,
                change: "first_seen",
              });
              history.set(key, events);
            } else if (last.version !== version) {
              events.push({
                version,
                commit_sha: snap.commit_sha,
                created_at: snap.created_at,
                ref: snap.ref,
                workflow_run_url: snap.workflow_run_url,
                change: "version_changed",
              });
              history.set(key, events);
            }
          }
        }

        const components = [...history.entries()]
          .map(([name, events]) => ({ name, events }))
          .sort((a, b) => a.name.localeCompare(b.name));

        return Response.json({
          generated_at: new Date().toISOString(),
          snapshot_count: data?.length ?? 0,
          component_count: components.length,
          snapshots: (data ?? []).map((s) => ({
            commit_sha: s.commit_sha,
            ref: s.ref,
            actor: s.actor,
            event_name: s.event_name,
            workflow_run_url: s.workflow_run_url,
            component_count: s.component_count,
            created_at: s.created_at,
          })),
          components,
        });
      },
    },
  },
});
