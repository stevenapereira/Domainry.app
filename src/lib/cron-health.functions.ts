import { createServerFn } from "@tanstack/react-start";
import { getRequestHost, getRequestHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";
import { CronExpressionParser } from "cron-parser";


export type CronJobHealth = {
  jobid: number;
  jobname: string;
  schedule: string;
  active: boolean;
  url: string | null;
  method: "http" | "sql";
  lastStart: string | null;
  lastEnd: string | null;
  lastStatus: string | null;
  lastReturnMessage: string | null;
  nextRun: string | null;
  hasSecret: boolean;
  authOk: boolean | null; // null when job is SQL-only (no auth check applicable)
  lastHttpStatus: number | null;
  lastHttpAt: string | null;
};

export type CronHealthResponse = {
  jobs: CronJobHealth[];
  cronSecretConfigured: boolean;
  recentHttp: { id: number; status_code: number | null; error_msg: string | null; created: string }[];
  serverNow: string;
};

function extractUrl(cmd: string): string | null {
  const m = cmd.match(/url\s*:=\s*'([^']+)'/i);
  return m ? m[1] : null;
}

function extractSecret(cmd: string): string | null {
  // matches literal jsonb '{"x-cron-secret":"..."}' or jsonb_build_object('x-cron-secret','...')
  const a = cmd.match(/"x-cron-secret"\s*:\s*"([^"]+)"/i);
  if (a) return a[1];
  const b = cmd.match(/'x-cron-secret'\s*,\s*'([^']+)'/i);
  if (b) return b[1];
  return null;
}

function nextRunISO(schedule: string): string | null {
  try {
    const it = CronExpressionParser.parse(schedule, { tz: "UTC" });
    return it.next().toDate().toISOString();
  } catch {
    return null;
  }
}

function safeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export const getCronHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CronHealthResponse> => {
    const { supabase, userId } = context;
    const { data: isAdmin } = await supabase.rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    const cronSecret = process.env.CRON_SECRET ?? "";

    const [{ data: jobsData, error: jerr }, { data: httpData }] = await Promise.all([
      supabase.rpc("get_cron_health"),
      supabase.rpc("get_recent_http_responses", { p_limit: 20 }),
    ]);
    if (jerr) throw new Error(jerr.message);

    const jobs: CronJobHealth[] = (jobsData ?? []).map((j: {
      jobid: number; jobname: string; schedule: string; active: boolean; command: string;
      last_start: string | null; last_end: string | null; last_status: string | null; last_return_message: string | null;
    }) => {
      const url = extractUrl(j.command);
      const secret = extractSecret(j.command);
      const isHttp = !!url;
      const authOk = isHttp
        ? cronSecret.length > 0 && secret !== null && safeEq(secret, cronSecret)
        : null;
      return {
        jobid: j.jobid,
        jobname: j.jobname,
        schedule: j.schedule,
        active: j.active,
        url,
        method: isHttp ? "http" : "sql",
        lastStart: j.last_start,
        lastEnd: j.last_end,
        lastStatus: j.last_status,
        lastReturnMessage: j.last_return_message,
        nextRun: nextRunISO(j.schedule),
        hasSecret: !!secret,
        authOk,
        lastHttpStatus: null,
        lastHttpAt: null,
      };
    });

    return {
      jobs,
      cronSecretConfigured: cronSecret.length > 0,
      recentHttp: (httpData ?? []) as CronHealthResponse["recentHttp"],
      serverNow: new Date().toISOString(),
    };
  });

export type TestCronResult = {
  ok: boolean;
  status: number;
  durationMs: number;
  url: string;
  bodyPreview: string;
  error?: string;
};

export const testAvailabilityCron = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<TestCronResult> => {
    const { supabase, userId } = context;

    const secret = process.env.CRON_SECRET ?? "";
    const host = getRequestHost();
    const proto = getRequestHeader("x-forwarded-proto") ?? "https";
    const url = `${proto}://${host}/api/public/hooks/check-drops-availability?limit=1`;

    const started = Date.now();
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-cron-secret": secret,
        },
        body: "{}",
      });
      const text = await res.text();
      return {
        ok: res.ok,
        status: res.status,
        durationMs: Date.now() - started,
        url,
        bodyPreview: text.slice(0, 500),
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        ok: false,
        status: 0,
        durationMs: Date.now() - started,
        url,
        bodyPreview: "",
        error: msg,
      };
    }
  });

export const AVAILABILITY_CRON_JOB = "check-drops-availability";

export const getAvailabilityCronActive = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ active: boolean | null; isAdmin: boolean }> => {
    const { supabase, userId } = context;
    const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
    if (!isAdmin) return { active: null, isAdmin: false };
    const { data, error } = await supabase.rpc("get_cron_job_active", { p_job_name: AVAILABILITY_CRON_JOB });
    if (error) throw new Error(error.message);
    return { active: (data as boolean | null) ?? null, isAdmin: true };
  });

export const setAvailabilityCronActive = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: { active: boolean }) => input)
  .handler(async ({ data, context }): Promise<{ active: boolean }> => {
    const { supabase, userId } = context;
    const { data: result, error } = await supabase.rpc("set_cron_job_active", {
      p_job_name: AVAILABILITY_CRON_JOB,
      p_active: data.active,
    });
    if (error) throw new Error(error.message);
    return { active: (result as boolean) ?? data.active };
  });


