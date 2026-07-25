/**
 * In-app onboarding wizard for ICANN CZDS setup.
 *
 * Walks admins through the portal steps (account, zone requests, approvals)
 * and detects the in-app steps automatically (credentials saved, source
 * enabled, at least one successful run). Portal-side steps are tracked
 * with per-user checkboxes persisted in localStorage — we can't observe
 * ICANN's dashboard from here.
 */
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  Loader2,
  ChevronDown,
  ChevronRight,
  Sparkles,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { StevieHeading } from "@/components/site/StevieHeading";
import { listDropSourceCredentials } from "@/lib/drop-source-credentials.functions";
import { listDropSourceRuns } from "@/lib/drop-sources.functions";

const STORAGE_KEY = "domainry.czds-wizard.manual-steps.v1";

type ManualKey = "account" | "sftp_ips" | "requested" | "approved";

type Step = {
  id: string;
  title: string;
  body: React.ReactNode;
  cta?: { label: string; href?: string };
  /** If undefined, this is a manual checkbox step. */
  auto?: boolean;
  manualKey?: ManualKey;
};

function useManualSteps() {
  const [state, setState] = useState<Record<ManualKey, boolean>>({
    account: false,
    sftp_ips: false,
    requested: false,
    approved: false,
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setState((s) => ({ ...s, ...JSON.parse(raw) }));
    } catch {
      // ignore
    }
  }, []);

  const toggle = (key: ManualKey, value: boolean) => {
    setState((s) => {
      const next = { ...s, [key]: value };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };
  return { manual: state, toggle };
}

export function CzdsOnboardingWizard() {
  const listCreds = useServerFn(listDropSourceCredentials);
  const listRuns = useServerFn(listDropSourceRuns);
  const [open, setOpen] = useState(true);
  const { manual, toggle } = useManualSteps();

  const credsQ = useQuery({
    queryKey: ["czds-wizard", "credentials"],
    queryFn: () => listCreds(),
    refetchInterval: 15_000,
  });
  const runsQ = useQuery({
    queryKey: ["czds-wizard", "runs"],
    queryFn: () => listRuns({ data: { source: "czds", limit: 5 } }),
    refetchInterval: 20_000,
  });

  const czds = useMemo(
    () => credsQ.data?.find((r) => r.source === "czds"),
    [credsQ.data],
  );

  const hasCreds = !!(
    czds &&
    czds.credentials?.username &&
    czds.credentials?.password
  );
  const isEnabled = !!czds?.enabled;
  const hasSuccessfulRun = !!(runsQ.data ?? []).find(
    (r) => r.status === "ok" || r.status === "partial",
  );

  const steps: Step[] = [
    {
      id: "account",
      title: "Create your ICANN CZDS account",
      body: (
        <>
          Sign up (or sign in) at the CZDS portal. Use a work email you can
          keep — approvals emails go there.
        </>
      ),
      cta: { label: "Open CZDS portal", href: "https://czds.icann.org" },
      manualKey: "account",
    },
    {
      id: "sftp_ips",
      title: "Leave the “SFTP IP Addresses” field blank",
      body: (
        <>
          Domainry pulls zones via the CZDS HTTPS API, not SFTP. You do not
          need to whitelist any IPs. Mark this done once you've saved your
          profile with the field left empty.
        </>
      ),
      manualKey: "sftp_ips",
    },
    {
      id: "requested",
      title: "Request access to TLD zone files",
      body: (
        <>
          In CZDS, open <span className="font-medium">Create New Requests</span>{" "}
          and select the TLDs you want (start with <code>com</code>,{" "}
          <code>net</code>, <code>org</code>, <code>info</code>, <code>biz</code>
          , <code>io</code>, <code>ai</code>, <code>co</code>). Write a short
          purpose statement (“Domain drop discovery for a marketplace”).
        </>
      ),
      cta: {
        label: "CZDS: Create New Requests",
        href: "https://czds.icann.org/zone-requests/all",
      },
      manualKey: "requested",
    },
    {
      id: "approved",
      title: "Wait for at least one TLD approval",
      body: (
        <>
          Most TLDs approve within 1–3 business days. Check back on the CZDS
          portal — approved TLDs move to the <em>Approved</em> tab. You only
          need one to proceed; more can be added later.
        </>
      ),
      cta: {
        label: "View approved zones",
        href: "https://czds.icann.org/zone-requests/approved",
      },
      manualKey: "approved",
    },
    {
      id: "creds",
      title: "Save your CZDS username & password below",
      body: (
        <>
          Scroll to the <span className="font-medium">CZDS</span> card in the
          credentials panel and paste your ICANN portal login. We detect this
          automatically.
        </>
      ),
      auto: hasCreds,
    },
    {
      id: "enabled",
      title: "Enable the CZDS source",
      body: (
        <>
          Flip the <span className="font-medium">Enabled</span> toggle on the
          CZDS credentials card so the scheduler picks it up.
        </>
      ),
      auto: isEnabled,
    },
    {
      id: "run",
      title: "Trigger a test run",
      body: (
        <>
          Open the Sources panel above and press{" "}
          <span className="font-medium">Run now</span> on the CZDS row. A
          successful run marks this step complete.
        </>
      ),
      auto: hasSuccessfulRun,
    },
  ];

  const completed = steps.filter((s) =>
    s.manualKey ? manual[s.manualKey] : !!s.auto,
  ).length;
  const total = steps.length;
  const pct = Math.round((completed / total) * 100);
  const allDone = completed === total;

  return (
    <div className="rounded-lg border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 p-4 text-left"
      >
        {open ? (
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        )}
        <Sparkles className="h-4 w-4 text-amber-500" />
        <div className="flex-1">
          <StevieHeading as="p" title="CZDS onboarding" className="text-lg" />
          <p className="text-xs text-muted-foreground">
            {allDone
              ? "All steps complete — CZDS is ingesting zone files."
              : `${completed} of ${total} steps complete`}
          </p>
        </div>
        <div className="hidden w-40 md:block">
          <Progress value={pct} className="h-2" />
        </div>
        <Badge variant={allDone ? "default" : "secondary"}>
          {allDone ? "Ready" : `${pct}%`}
        </Badge>
      </button>

      {open && (
        <div className="border-t p-4">
          {(credsQ.isLoading || runsQ.isLoading) && (
            <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Detecting current status…
            </div>
          )}
          <ol className="space-y-3">
            {steps.map((s, i) => {
              const done = s.manualKey ? manual[s.manualKey] : !!s.auto;
              return (
                <li
                  key={s.id}
                  className={`flex gap-3 rounded-md border p-3 ${
                    done ? "border-emerald-500/40 bg-emerald-500/5" : "bg-background"
                  }`}
                >
                  <div className="pt-0.5">
                    {done ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                    ) : (
                      <Circle className="h-5 w-5 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono text-muted-foreground">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <span className="font-medium">{s.title}</span>
                      {s.auto !== undefined && (
                        <Badge variant="outline" className="text-[10px]">
                          auto-detected
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 text-sm text-muted-foreground">
                      {s.body}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      {s.cta?.href && (
                        <a
                          href={s.cta.href}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                        >
                          {s.cta.label}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {s.manualKey && (
                        <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                          <Checkbox
                            checked={done}
                            onCheckedChange={(v) =>
                              toggle(s.manualKey!, v === true)
                            }
                          />
                          Mark as done
                        </label>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="mt-4 flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              Auto-detected steps refresh every ~15 seconds.
            </p>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                credsQ.refetch();
                runsQ.refetch();
              }}
            >
              Recheck now
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
