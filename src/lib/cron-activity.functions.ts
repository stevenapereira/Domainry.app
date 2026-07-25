import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";
import { CronExpressionParser } from "cron-parser";


export type CronActivityRow = {
  jobid: number;
  jobname: string;
  schedule: string;
  active: boolean;
  runs_24h: number;
  succeeded_24h: number;
  failed_24h: number;
  avg_ms_24h: number | null;
  max_ms_24h: number | null;
  runs_window: number;
  succeeded_window: number;
  failed_window: number;
  avg_ms_window: number | null;
  max_ms_window: number | null;
  last_start: string | null;
  last_end: string | null;
  last_status: string | null;
  last_return_message: string | null;
  next_run: string | null;
};

export type CronActivityResponse = {
  jobs: CronActivityRow[];
  windowHours: number;
  serverNow: string;
};

function nextRun(schedule: string): string | null {
  try {
    return CronExpressionParser.parse(schedule, { tz: "UTC" }).next().toDate().toISOString();
  } catch {
    return null;
  }
}

export const getCronActivity = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CronActivityResponse> => {
    const { supabase, userId } = context;
    const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");

    const { data, error } = await supabase.rpc("get_cron_activity", { p_hours: 168 });
    if (error) throw new Error(error.message);

    const jobs: CronActivityRow[] = (data ?? []).map((j: Omit<CronActivityRow, "next_run">) => ({
      ...j,
      runs_24h: Number(j.runs_24h ?? 0),
      succeeded_24h: Number(j.succeeded_24h ?? 0),
      failed_24h: Number(j.failed_24h ?? 0),
      runs_window: Number(j.runs_window ?? 0),
      succeeded_window: Number(j.succeeded_window ?? 0),
      failed_window: Number(j.failed_window ?? 0),
      avg_ms_24h: j.avg_ms_24h == null ? null : Number(j.avg_ms_24h),
      max_ms_24h: j.max_ms_24h == null ? null : Number(j.max_ms_24h),
      avg_ms_window: j.avg_ms_window == null ? null : Number(j.avg_ms_window),
      max_ms_window: j.max_ms_window == null ? null : Number(j.max_ms_window),
      next_run: nextRun(j.schedule),
    }));

    return { jobs, windowHours: 168, serverNow: new Date().toISOString() };
  });

export const setCronJobActive = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { jobname: string; active: boolean }) => input)
  .handler(async ({ data, context }): Promise<{ jobname: string; active: boolean }> => {
    const { supabase } = context;
    const { data: result, error } = await supabase.rpc("set_cron_job_active", {
      p_job_name: data.jobname,
      p_active: data.active,
    });
    if (error) throw new Error(error.message);
    return { jobname: data.jobname, active: (result as boolean) ?? data.active };
  });

export const setAllCronJobsActive = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { active: boolean }) => input)
  .handler(async ({ data, context }): Promise<{ changed: number; active: boolean }> => {
    const { supabase } = context;
    const { data: acts, error: aerr } = await supabase.rpc("get_cron_activity", { p_hours: 24 });
    if (aerr) throw new Error(aerr.message);
    const targets = (acts ?? []).filter((j: { active: boolean }) => j.active !== data.active);
    for (const j of targets as Array<{ jobname: string }>) {
      const { error } = await supabase.rpc("set_cron_job_active", {
        p_job_name: j.jobname,
        p_active: data.active,
      });
      if (error) throw new Error(error.message);
    }
    return { changed: targets.length, active: data.active };
  });

