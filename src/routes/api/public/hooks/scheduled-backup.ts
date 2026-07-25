import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "crypto";
import { runBackupJob } from "@/lib/backup.functions";

function authorize(request: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("Server not configured", { status: 500 });
  const header =
    request.headers.get("x-cron-secret") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  const a = Buffer.from(header);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return new Response("Unauthorized", { status: 401 });
  }
  return null;
}

export const Route = createFileRoute("/api/public/hooks/scheduled-backup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = authorize(request);
        if (denied) return denied;

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

          // Load schedule config
          const { data: setting } = await supabaseAdmin
            .from("platform_settings")
            .select("value")
            .eq("key", "backup_schedule")
            .maybeSingle();
          const cfg = (setting?.value ?? {}) as {
            enabled?: boolean;
            include_storage?: boolean;
            window_start_hour?: number;
            window_end_hour?: number;
          };

          if (cfg.enabled === false) {
            return Response.json({ ok: true, skipped: "disabled" });
          }

          // Respect optional UTC time window
          const nowHour = new Date().getUTCHours();
          const startH =
            typeof cfg.window_start_hour === "number" ? cfg.window_start_hour : null;
          const endH =
            typeof cfg.window_end_hour === "number" ? cfg.window_end_hour : null;
          if (startH !== null && endH !== null && startH !== endH) {
            const inWindow =
              startH < endH
                ? nowHour >= startH && nowHour < endH
                : nowHour >= startH || nowHour < endH;
            if (!inWindow) {
              return Response.json({
                ok: true,
                skipped: "outside_window",
                now_utc_hour: nowHour,
                window: { start: startH, end: endH },
              });
            }
          }

          const jobId = `scheduled-${new Date().toISOString().replace(/[:.]/g, "-")}`;
          const startedAt = new Date().toISOString();
          const result = await runBackupJob(
            {
              includeStorage: cfg.include_storage !== false,
              storageAll: true,
              storageBuckets: [],
              jobId,
              persistToStorage: true,
            },
            { userId: null, claims: { email: "cron@scheduled-backup" } },
          );

          // Record run
          await supabaseAdmin.from("backup_event_log").insert({
            job_id: jobId,
            kind: "scheduled",
            phase: result.canceled ? "canceled" : result.ok ? "done" : "error",
            message: `Scheduled backup ${result.ok ? "completed" : "failed"}: ${result.filename || ""} (${result.bytes} bytes)`,
            current_item: result.storedPath ?? null,
          });

          return Response.json({
            ok: result.ok,
            filename: result.filename,
            bytes: result.bytes,
            storedPath: result.storedPath,
            startedAt,
            finishedAt: new Date().toISOString(),
          });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error("scheduled-backup error:", msg);
          return Response.json({ ok: false, error: msg }, { status: 500 });
        }
      },
    },
  },
});
