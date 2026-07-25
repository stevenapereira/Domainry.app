/**
 * Admin settings form for Dynadot, GoDaddy Auctions, Sav, and CZDS.
 *
 * Renders a per-source card with:
 *   - credential inputs (masked "•••••" placeholders for already-set secrets),
 *   - non-secret config (sandbox toggle, endpoint override, rate limit),
 *   - a readiness pill computed server-side,
 *   - live client-side validation via zod, mirroring the server schema.
 *
 * All state changes are persisted to `public.drop_source_settings` via
 * `saveDropSourceCredentials`. Secrets left untouched (placeholder value)
 * are preserved server-side.
 */
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Loader2, Lock, Save, ShieldCheck, ShieldAlert, Eye, EyeOff, KeyRound, X, PlayCircle } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { StevieHeading } from "@/components/site/StevieHeading";
import {
  listDropSourceCredentials,
  reencryptPlaintextCredentials,
  saveDropSourceCredentials,
  type DropSourceId,
  type SourceCredentialsRow,
} from "@/lib/drop-source-credentials.functions";
import {
  getReencryptJob,
  processReencryptJobBatch,
  startReencryptJob,
  type ReencryptJob,
} from "@/lib/reencrypt-job.functions";


// Client-side schemas mirror the server ones. Keeping them here means the
// user gets immediate feedback without a round-trip.
const httpsUrl = z
  .string()
  .trim()
  .max(512)
  .optional()
  .refine((v) => !v || /^https:\/\//i.test(v), {
    message: "Must be an https:// URL",
  });

const configSchema = z.object({
  sandbox: z.boolean().optional(),
  endpoint_override: httpsUrl,
  rate_limit_per_hour: z
    .union([z.number().int().min(1).max(1000), z.nan()])
    .optional(),
});

const perSourceSchemas = {
  dynadot: z.object({
    api_key: z.string().trim().max(256).optional(),
    affiliate_id: z.string().trim().max(64).optional(),
  }),
  godaddy_auctions: z.object({
    api_key: z.string().trim().max(256).optional(),
    api_secret: z.string().trim().max(256).optional(),
    shopper_id: z.string().trim().max(64).optional(),
  }),
  sav: z.object({
    api_key: z.string().trim().max(256).optional(),
    affiliate_id: z.string().trim().max(64).optional(),
  }),
  czds: z.object({
    username: z.string().trim().max(128).optional(),
    password: z.string().trim().max(256).optional(),
    approved_tlds: z
      .string()
      .trim()
      .max(1024)
      .optional()
      .refine(
        (v) =>
          !v ||
          v
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
            .every((t) => /^[a-z0-9-]{2,63}$/.test(t)),
        { message: "Comma-separated lowercase TLD labels only (e.g. com, net, org)" },
      ),
  }),
} as const;

type SourceMeta = {
  id: DropSourceId;
  label: string;
  helper: string;
  fields: {
    key: string;
    label: string;
    secret?: boolean;
    placeholder?: string;
    helper?: string;
  }[];
};

const SOURCE_META: SourceMeta[] = [
  {
    id: "dynadot",
    label: "Dynadot",
    helper:
      "Public marketplace + expired auctions. API key is required for authenticated pulls; affiliate ID attaches to outbound buy links.",
    fields: [
      { key: "api_key", label: "API key", secret: true, placeholder: "dyn_live_..." },
      { key: "affiliate_id", label: "Affiliate ID", placeholder: "e.g. 12345" },
    ],
  },
  {
    id: "godaddy_auctions",
    label: "GoDaddy Auctions",
    helper:
      "Requires GoDaddy developer key + secret. Shopper ID scopes reseller pulls; leave blank for standard account access.",
    fields: [
      { key: "api_key", label: "API key", secret: true, placeholder: "dV6..." },
      { key: "api_secret", label: "API secret", secret: true, placeholder: "hidden" },
      { key: "shopper_id", label: "Shopper ID (optional)", placeholder: "e.g. 987654321" },
    ],
  },
  {
    id: "sav",
    label: "Sav",
    helper:
      "Marketplace + expired-drop auctions. API key unlocks authenticated inventory feeds; affiliate ID attaches to buy links.",
    fields: [
      { key: "api_key", label: "API key", secret: true, placeholder: "sav_..." },
      { key: "affiliate_id", label: "Affiliate ID", placeholder: "e.g. abc123" },
    ],
  },
  {
    id: "czds",
    label: "ICANN CZDS",
    helper:
      "Zone file access — requires per-TLD ICANN approval. Store the approved-portal login and the comma-separated list of TLDs you were approved for.",
    fields: [
      { key: "username", label: "CZDS username", placeholder: "you@example.com" },
      { key: "password", label: "CZDS password", secret: true, placeholder: "hidden" },
      {
        key: "approved_tlds",
        label: "Approved TLDs (comma-separated)",
        placeholder: "com, net, org",
        helper: "Lowercase labels only. Only these zones will be pulled.",
      },
    ],
  },
];

type FieldErrors = Record<string, string>;

function SourceCard({
  meta,
  initial,
  onSaved,
}: {
  meta: SourceMeta;
  initial: SourceCredentialsRow;
  onSaved: () => void;
}) {
  const saveFn = useServerFn(saveDropSourceCredentials);
  const [saving, setSaving] = useState(false);
  const [showSecrets, setShowSecrets] = useState(false);

  // For each secret field we track whether the admin has an "existing" stored
  // value (server sent the ••••• placeholder + `<key>_set: true`). Those
  // fields stay locked until the admin explicitly clicks "Change", at which
  // point a fresh input + confirm pair appears. The decrypted value is
  // never sent to the browser, so "change only" is the only supported edit.
  const secretKeys = useMemo(
    () => meta.fields.filter((f) => f.secret).map((f) => f.key),
    [meta.fields],
  );

  const [creds, setCreds] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const f of meta.fields) {
      const v = initial.credentials[f.key];
      out[f.key] = typeof v === "string" ? v : "";
    }
    return out;
  });
  const initialStored = useMemo(() => {
    const out: Record<string, boolean> = {};
    for (const k of secretKeys) {
      out[k] = initial.credentials[k] === "••••••••";
    }
    return out;
  }, [initial.credentials, secretKeys]);
  const [changing, setChanging] = useState<Record<string, boolean>>(() => {
    // Fields with no stored value start in "editable" mode automatically.
    const out: Record<string, boolean> = {};
    for (const k of secretKeys) out[k] = !initialStored[k];
    return out;
  });
  const [confirms, setConfirms] = useState<Record<string, string>>({});

  const [config, setConfig] = useState({
    sandbox: Boolean(initial.config.sandbox ?? false),
    endpoint_override:
      typeof initial.config.endpoint_override === "string"
        ? initial.config.endpoint_override
        : "",
    rate_limit_per_hour:
      typeof initial.config.rate_limit_per_hour === "number"
        ? String(initial.config.rate_limit_per_hour)
        : "",
  });

  const [errors, setErrors] = useState<FieldErrors>({});
  const [configErrors, setConfigErrors] = useState<FieldErrors>({});

  function beginChange(key: string) {
    setChanging((c) => ({ ...c, [key]: true }));
    setCreds((c) => ({ ...c, [key]: "" }));
    setConfirms((c) => ({ ...c, [key]: "" }));
    setErrors((e) => {
      const { [key]: _, [`${key}_confirm`]: __, ...rest } = e;
      return rest;
    });
  }
  function cancelChange(key: string) {
    setChanging((c) => ({ ...c, [key]: false }));
    // Restore the placeholder so save preserves the stored value.
    setCreds((c) => ({ ...c, [key]: "••••••••" }));
    setConfirms((c) => ({ ...c, [key]: "" }));
    setErrors((e) => {
      const { [key]: _, [`${key}_confirm`]: __, ...rest } = e;
      return rest;
    });
  }

  const readiness = useMemo(() => {
    // A secret is "set" if it's still the redaction placeholder (unchanged)
    // or the admin typed a new value.
    const isPlaceholder = (v: string) => v === "••••••••";
    const has = (k: string) =>
      (creds[k] ?? "").length > 0 || isPlaceholder(creds[k] ?? "");
    if (meta.id === "dynadot") return has("api_key");
    if (meta.id === "godaddy_auctions") return has("api_key") && has("api_secret");
    if (meta.id === "sav") return has("api_key");
    if (meta.id === "czds") return has("username") && has("password") && has("approved_tlds");
    return false;
  }, [creds, meta.id]);

  function validate(): boolean {
    const credsForCheck: Record<string, string> = {};
    for (const [k, v] of Object.entries(creds)) {
      if (v === "••••••••") continue;
      credsForCheck[k] = v;
    }
    const schema = perSourceSchemas[meta.id];
    const credRes = schema.safeParse(credsForCheck);
    const nextCredErrs: FieldErrors = {};
    if (!credRes.success) {
      for (const issue of credRes.error.issues) {
        const path = issue.path[0];
        if (typeof path === "string") nextCredErrs[path] = issue.message;
      }
    }
    // Confirm-match check for any secret being changed.
    for (const k of secretKeys) {
      if (!changing[k]) continue;
      const newVal = creds[k] ?? "";
      if (newVal.length === 0) continue; // empty = clear; allowed
      if ((confirms[k] ?? "") !== newVal) {
        nextCredErrs[`${k}_confirm`] = "Values don't match";
      }
    }
    setErrors(nextCredErrs);

    const cfgRes = configSchema.safeParse({
      sandbox: config.sandbox,
      endpoint_override: config.endpoint_override || undefined,
      rate_limit_per_hour:
        config.rate_limit_per_hour === ""
          ? undefined
          : Number(config.rate_limit_per_hour),
    });
    const nextCfgErrs: FieldErrors = {};
    if (!cfgRes.success) {
      for (const issue of cfgRes.error.issues) {
        const path = issue.path[0];
        if (typeof path === "string") nextCfgErrs[path] = issue.message;
      }
    }
    setConfigErrors(nextCfgErrs);

    return (
      Object.keys(nextCredErrs).length === 0 &&
      Object.keys(nextCfgErrs).length === 0
    );
  }

  async function handleSave() {
    if (!validate()) {
      toast.error("Fix the highlighted fields before saving.");
      return;
    }
    setSaving(true);
    try {
      // Only send secret fields the admin explicitly changed. Non-secret
      // fields (usernames, IDs, TLD lists) always ride along so an admin
      // can edit them without touching the password.
      const payloadCreds: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(creds)) {
        if (secretKeys.includes(k) && !changing[k]) continue;
        payloadCreds[k] = v;
      }
      await saveFn({
        data: {
          source: meta.id,
          credentials: payloadCreds,
          config: {
            sandbox: config.sandbox,
            endpoint_override: config.endpoint_override || undefined,
            rate_limit_per_hour:
              config.rate_limit_per_hour === ""
                ? undefined
                : Number(config.rate_limit_per_hour),
          },
        },
      });
      toast.success(`${meta.label} settings saved`);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-white/10 bg-black/40 p-4 space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-semibold text-lg">{meta.label}</h3>
            {readiness ? (
              <Badge
                variant="outline"
                className="bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
              >
                <ShieldCheck className="w-3 h-3 mr-1" /> Configured
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="bg-amber-500/10 text-amber-400 border-amber-500/30"
              >
                <ShieldAlert className="w-3 h-3 mr-1" /> Incomplete
              </Badge>
            )}
            {initial.enabled && (
              <Badge variant="outline" className="bg-sky-500/10 text-sky-400 border-sky-500/30">
                enabled
              </Badge>
            )}
          </div>
          <p className="text-xs text-neutral-400 mt-1 max-w-xl">{meta.helper}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setShowSecrets((v) => !v)}
          className="text-xs"
        >
          {showSecrets ? (
            <><EyeOff className="w-3 h-3 mr-1" /> Hide input</>
          ) : (
            <><Eye className="w-3 h-3 mr-1" /> Show typed input</>
          )}
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {meta.fields.map((f) => {
          const val = creds[f.key] ?? "";
          const err = errors[f.key];
          const isSecret = Boolean(f.secret);
          const hasStored = isSecret && initialStored[f.key];
          const isChanging = isSecret ? Boolean(changing[f.key]) : true;
          const confirmErr = errors[`${f.key}_confirm`];

          // Locked state: stored secret, not currently being changed.
          if (isSecret && hasStored && !isChanging) {
            return (
              <div key={f.key} className="space-y-1">
                <Label className="text-xs">{f.label}</Label>
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-neutral-400">
                    <Lock className="w-3.5 h-3.5 text-emerald-400/70" />
                    <span className="font-mono tracking-widest">••••••••</span>
                    <span className="text-[11px] text-neutral-500 ml-auto">stored, hidden</span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => beginChange(f.key)}
                  >
                    <KeyRound className="w-3.5 h-3.5 mr-1" /> Change
                  </Button>
                </div>
                <p className="text-[11px] text-neutral-500">
                  Encrypted at rest. The decrypted value is never shown — click
                  Change to replace it.
                </p>
              </div>
            );
          }

          return (
            <div key={f.key} className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor={`${meta.id}-${f.key}`} className="text-xs">
                  {f.label}
                  {isSecret && hasStored && (
                    <span className="ml-2 text-[10px] uppercase tracking-wide text-amber-400/80">
                      replacing stored value
                    </span>
                  )}
                </Label>
                {isSecret && hasStored && (
                  <button
                    type="button"
                    onClick={() => cancelChange(f.key)}
                    className="text-[11px] text-neutral-400 hover:text-neutral-200 inline-flex items-center gap-1"
                  >
                    <X className="w-3 h-3" /> Cancel
                  </button>
                )}
              </div>
              <Input
                id={`${meta.id}-${f.key}`}
                type={isSecret && !showSecrets ? "password" : "text"}
                autoComplete={isSecret ? "new-password" : "off"}
                spellCheck={false}
                placeholder={isSecret && hasStored ? "Enter new value" : f.placeholder}
                value={val}
                onChange={(e) =>
                  setCreds((c) => ({ ...c, [f.key]: e.target.value }))
                }
                className={err ? "border-red-500/60" : ""}
              />
              {isSecret && isChanging && (
                <Input
                  id={`${meta.id}-${f.key}-confirm`}
                  type={!showSecrets ? "password" : "text"}
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder={`Confirm ${f.label.toLowerCase()}`}
                  value={confirms[f.key] ?? ""}
                  onChange={(e) =>
                    setConfirms((c) => ({ ...c, [f.key]: e.target.value }))
                  }
                  className={confirmErr ? "border-red-500/60 mt-1" : "mt-1"}
                />
              )}
              {confirmErr && (
                <p className="text-[11px] text-red-400">{confirmErr}</p>
              )}
              {f.helper && !err && !confirmErr && (
                <p className="text-[11px] text-neutral-500">{f.helper}</p>
              )}
              {isSecret && hasStored && !err && !confirmErr && (
                <p className="text-[11px] text-neutral-500">
                  Leave blank and save to clear the stored value.
                </p>
              )}
              {err && <p className="text-[11px] text-red-400">{err}</p>}
            </div>
          );
        })}
      </div>


      <div className="border-t border-white/5 pt-3 space-y-3">
        <p className="text-xs uppercase tracking-wide text-neutral-500">Options</p>
        <div className="flex items-center gap-3">
          <Switch
            id={`${meta.id}-sandbox`}
            checked={config.sandbox}
            onCheckedChange={(v) => setConfig((c) => ({ ...c, sandbox: v }))}
          />
          <Label htmlFor={`${meta.id}-sandbox`} className="text-sm">
            Sandbox mode
          </Label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={`${meta.id}-endpoint`} className="text-xs">
              Endpoint override (https)
            </Label>
            <Input
              id={`${meta.id}-endpoint`}
              placeholder="https://api.example.com"
              value={config.endpoint_override}
              onChange={(e) =>
                setConfig((c) => ({ ...c, endpoint_override: e.target.value }))
              }
              className={configErrors.endpoint_override ? "border-red-500/60" : ""}
            />
            {configErrors.endpoint_override && (
              <p className="text-[11px] text-red-400">{configErrors.endpoint_override}</p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${meta.id}-rate`} className="text-xs">
              Rate limit (req / hour)
            </Label>
            <Input
              id={`${meta.id}-rate`}
              inputMode="numeric"
              placeholder="e.g. 60"
              value={config.rate_limit_per_hour}
              onChange={(e) =>
                setConfig((c) => ({
                  ...c,
                  rate_limit_per_hour: e.target.value.replace(/[^\d]/g, ""),
                }))
              }
              className={configErrors.rate_limit_per_hour ? "border-red-500/60" : ""}
            />
            {configErrors.rate_limit_per_hour && (
              <p className="text-[11px] text-red-400">
                {configErrors.rate_limit_per_hour}
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <Button size="sm" onClick={handleSave} disabled={saving}>
          {saving ? (
            <Loader2 className="w-4 h-4 mr-1 animate-spin" />
          ) : (
            <Save className="w-4 h-4 mr-1" />
          )}
          Save {meta.label}
        </Button>
      </div>
    </div>
  );
}

function ReencryptButton({ onDone }: { onDone: () => void }) {
  const runFn = useServerFn(reencryptPlaintextCredentials);
  const [preview, setPreview] = useState<Awaited<
    ReturnType<typeof reencryptPlaintextCredentials>
  > | null>(null);

  const previewMut = useMutation({
    mutationFn: () => runFn({ data: { dryRun: true } }),
    onSuccess: (res) => {
      setPreview(res);
      if (res.updatedFields === 0) {
        toast.success(
          res.scanned === 0
            ? "No source rows to scan yet."
            : "Nothing to re-encrypt — all fields are already wrapped with the current key.",
        );
      } else {
        toast.info(
          `Preview: ${res.updatedFields} field${res.updatedFields === 1 ? "" : "s"} across ${res.updatedRows} row${res.updatedRows === 1 ? "" : "s"} would be re-encrypted.`,
        );
      }
    },
    onError: (e) => toast.error((e as Error).message || "Preview failed"),
  });

  const applyMut = useMutation({
    mutationFn: () => runFn({ data: { dryRun: false } }),
    onSuccess: (res) => {
      setPreview(null);
      if (res.updatedFields === 0) {
        toast.success(
          res.scanned === 0
            ? "No source rows to scan yet."
            : "All stored credentials are already encrypted at rest.",
        );
      } else {
        const detail = res.details
          .map((d) => `${d.source} (${d.fields.join(", ")})`)
          .join("; ");
        toast.success(
          `Re-encrypted ${res.updatedFields} field${res.updatedFields === 1 ? "" : "s"} across ${res.updatedRows} row${res.updatedRows === 1 ? "" : "s"} — ${detail}.`,
        );
      }
      onDone();
    },
    onError: (e) =>
      toast.error((e as Error).message || "Re-encryption failed"),
  });

  // --- Batched background job ---
  const startFn = useServerFn(startReencryptJob);
  const batchFn = useServerFn(processReencryptJobBatch);
  const jobFn = useServerFn(getReencryptJob);
  const [job, setJob] = useState<ReencryptJob | null>(null);
  const [batchDryRun, setBatchDryRun] = useState(false);
  const [driving, setDriving] = useState(false);

  const drive = async (jobId: string) => {
    setDriving(true);
    try {
      // Loop small batches until the server marks the job terminal. Each
      // request is bounded (batchSize=1 by default) so it can't time out.
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const next = await batchFn({ data: { jobId, batchSize: 1 } });
        setJob(next);
        if (next.status !== "running") {
          if (next.status === "completed") {
            if (next.updatedFields === 0) {
              toast.success(
                next.dryRun
                  ? "Batched dry-run: nothing to re-encrypt."
                  : "Batched run: all credentials already encrypted.",
              );
            } else {
              toast.success(
                `${next.dryRun ? "Would re-encrypt" : "Re-encrypted"} ${next.updatedFields} field${next.updatedFields === 1 ? "" : "s"} across ${next.updatedRows} row${next.updatedRows === 1 ? "" : "s"}.`,
              );
            }
            if (!next.dryRun) onDone();
          } else if (next.status === "failed") {
            toast.error(next.error || "Batched re-encryption failed");
          }
          break;
        }
      }
    } catch (e) {
      toast.error((e as Error).message || "Batched re-encryption failed");
      // Best-effort refresh so the panel reflects the last known state.
      try {
        setJob(await jobFn({ data: { jobId } }));
      } catch {
        /* ignore */
      }
    } finally {
      setDriving(false);
    }
  };

  const startMut = useMutation({
    mutationFn: (dryRun: boolean) => startFn({ data: { dryRun } }),
    onSuccess: async (created, dryRun) => {
      setBatchDryRun(dryRun);
      setJob(created);
      if (created.status === "completed") {
        toast.success("Nothing to scan.");
        return;
      }
      await drive(created.id);
    },
    onError: (e) => toast.error((e as Error).message || "Failed to start job"),
  });

  const busy =
    previewMut.isPending || applyMut.isPending || startMut.isPending || driving;

  const percent =
    job && job.totalRows > 0
      ? Math.round((job.processedRows / job.totalRows) * 100)
      : 0;

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => previewMut.mutate()}
          disabled={busy}
          className="whitespace-nowrap"
        >
          {previewMut.isPending ? (
            <Loader2 className="mr-1 h-4 w-4 animate-spin" />
          ) : (
            <Eye className="mr-1 h-4 w-4" />
          )}
          Preview (dry-run)
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => applyMut.mutate()}
          disabled={busy || (preview !== null && preview.updatedFields === 0)}
          className="whitespace-nowrap"
        >
          {applyMut.isPending ? (
            <Loader2 className="mr-1 h-4 w-4 animate-spin" />
          ) : (
            <Lock className="mr-1 h-4 w-4" />
          )}
          Re-encrypt legacy credentials
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => startMut.mutate(true)}
          disabled={busy}
          className="whitespace-nowrap"
          title="Batched dry-run with progress"
        >
          {startMut.isPending && batchDryRun ? (
            <Loader2 className="mr-1 h-4 w-4 animate-spin" />
          ) : (
            <PlayCircle className="mr-1 h-4 w-4" />
          )}
          Batched dry-run
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => startMut.mutate(false)}
          disabled={busy}
          className="whitespace-nowrap"
          title="Runs one source per request so large sets don't time out"
        >
          {driving && !batchDryRun ? (
            <Loader2 className="mr-1 h-4 w-4 animate-spin" />
          ) : (
            <PlayCircle className="mr-1 h-4 w-4" />
          )}
          Run batched (background)
        </Button>
      </div>

      {job && (
        <div className="w-full max-w-md rounded-lg border border-white/10 bg-neutral-900/70 p-3 text-xs text-neutral-300">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium text-neutral-100">
              Batched {job.dryRun ? "dry-run" : "re-encryption"} ·{" "}
              <span
                className={
                  job.status === "completed"
                    ? "text-emerald-300"
                    : job.status === "failed"
                      ? "text-red-300"
                      : job.status === "running"
                        ? "text-sky-300"
                        : "text-neutral-400"
                }
              >
                {job.status}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setJob(null)}
              className="text-neutral-500 hover:text-neutral-200"
              aria-label="Dismiss progress"
              disabled={driving}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <Progress value={percent} className="mb-2 h-1.5" />
          <div className="mb-2 text-neutral-400">
            {job.processedRows} / {job.totalRows} sources · {job.updatedFields}{" "}
            field{job.updatedFields === 1 ? "" : "s"} in {job.updatedRows} row
            {job.updatedRows === 1 ? "" : "s"}
            {job.primaryKid && (
              <>
                {" "}
                · primary <code className="text-neutral-200">{job.primaryKid}</code>
              </>
            )}
            {job.legacyKids.length > 0 && (
              <> · legacy {job.legacyKids.join(", ")}</>
            )}
          </div>
          {job.error && (
            <div className="mb-2 rounded bg-red-500/10 px-2 py-1 text-red-300">
              {job.error}
            </div>
          )}
          {job.details.length > 0 && (
            <ul className="space-y-1">
              {job.details.map((d) => (
                <li key={d.source}>
                  <span className="font-medium text-neutral-100">{d.source}</span>{" "}
                  <span className="text-neutral-400">→</span>{" "}
                  {d.fields.map((f) => (
                    <span
                      key={f}
                      className="mr-1 inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5"
                    >
                      <code>{f}</code>
                      <span
                        className={
                          d.reasons[f] === "plaintext"
                            ? "text-amber-300"
                            : "text-sky-300"
                        }
                      >
                        {d.reasons[f]}
                      </span>
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          )}
          {job.verification && (
            <div
              className={
                "mt-2 rounded border px-2 py-1.5 " +
                (job.verification.ok
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                  : "border-red-500/30 bg-red-500/10 text-red-200")
              }
            >
              <div className="mb-1 flex items-center gap-1">
                {job.verification.ok ? (
                  <ShieldCheck className="h-3.5 w-3.5" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" />
                )}
                <span className="font-medium">
                  Verification{" "}
                  {job.verification.ok ? "passed" : "failed"}
                </span>
                <span className="ml-auto text-[10px] opacity-80">
                  {job.verification.checkedFields - job.verification.failedFields}
                  /{job.verification.checkedFields} fields decrypt under{" "}
                  <code>{job.verification.primaryKid}</code>
                </span>
              </div>
              {!job.verification.ok && (
                <ul className="space-y-0.5">
                  {job.verification.sources
                    .filter((s) => !s.ok)
                    .map((s) => (
                      <li key={s.source}>
                        <span className="font-medium">{s.source}</span>:{" "}
                        {s.fields
                          .filter((f) => !f.ok)
                          .map((f) => `${f.field} (${f.error ?? "unknown"})`)
                          .join(", ")}
                      </li>
                    ))}
                </ul>
              )}
            </div>
          )}

          {job.dryRun && job.status === "completed" && job.updatedFields > 0 && (
            <div className="mt-2 text-neutral-500">
              Dry-run only. Click “Re-encrypt legacy credentials” or “Run
              batched (background)” to apply.
            </div>
          )}
        </div>
      )}

      {preview && !job && (
        <div className="w-full max-w-md rounded-lg border border-white/10 bg-neutral-900/70 p-3 text-xs text-neutral-300">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium text-neutral-100">
              Dry-run preview
            </span>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="text-neutral-500 hover:text-neutral-200"
              aria-label="Dismiss preview"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mb-2 text-neutral-400">
            Scanned {preview.scanned} row{preview.scanned === 1 ? "" : "s"} ·
            primary kid <code className="text-neutral-200">{preview.primaryKid}</code>
            {preview.legacyKids.length > 0 && (
              <> · legacy {preview.legacyKids.join(", ")}</>
            )}
          </div>
          {preview.updatedFields === 0 ? (
            <div className="text-emerald-300">
              No changes needed. Nothing would be written.
            </div>
          ) : (
            <ul className="space-y-1">
              {preview.details.map((d) => (
                <li key={d.source}>
                  <span className="font-medium text-neutral-100">{d.source}</span>{" "}
                  <span className="text-neutral-400">→</span>{" "}
                  {d.fields.map((f) => (
                    <span
                      key={f}
                      className="mr-1 inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5"
                    >
                      <code>{f}</code>
                      <span
                        className={
                          d.reasons[f] === "plaintext"
                            ? "text-amber-300"
                            : "text-sky-300"
                        }
                      >
                        {d.reasons[f]}
                      </span>
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 text-neutral-500">
            Nothing has been written yet. Click “Re-encrypt legacy credentials”
            to apply.
          </div>
        </div>
      )}
    </div>
  );
}



export function DropSourceCredentialsPanel() {
  const qc = useQueryClient();
  const listFn = useServerFn(listDropSourceCredentials);

  const q = useQuery({
    queryKey: ["drop-source-credentials"],
    queryFn: () => listFn({}),
  });

  const rows = (q.data as SourceCredentialsRow[] | undefined) ?? [];

  useEffect(() => {
    if (q.error) toast.error(String((q.error as Error).message));
  }, [q.error]);

  return (
    <section className="rounded-2xl border border-white/10 bg-neutral-950/60 p-6 space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <StevieHeading as="h2" title="Source credentials" className="text-2xl" />
          <p className="text-sm text-neutral-400 mt-1 max-w-2xl">
            Configure API credentials and per-source options. Secrets are masked
            after saving — leave the placeholder untouched to keep the stored
            value. Values are admin-only and never exposed to the public site.
          </p>
        </div>
        <ReencryptButton
          onDone={() =>
            qc.invalidateQueries({ queryKey: ["drop-source-credentials"] })
          }
        />
      </div>

      {q.isLoading && (
        <div className="flex items-center gap-2 text-sm text-neutral-400">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading settings…
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {SOURCE_META.map((meta) => {
          const initial =
            rows.find((r) => r.source === meta.id) ??
            ({
              source: meta.id,
              enabled: false,
              notes: null,
              credentials: {},
              config: {},
              updated_at: null,
            } as SourceCredentialsRow);
          return (
            <SourceCard
              key={meta.id}
              meta={meta}
              initial={initial}
              onSaved={() =>
                qc.invalidateQueries({ queryKey: ["drop-source-credentials"] })
              }
            />
          );
        })}
      </div>
    </section>
  );
}
