import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { Loader2, Save, Check, X, ExternalLink, Copy, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import {
  getAffiliateIds,
  updateAffiliateIds,
  REGISTRARS,
  type Registrar,
  type AffiliateIdEntry,
} from "@/lib/dropped-domains.functions";
import { FieldTip, PageHelp } from "@/components/admin/HelpTip";

const affiliatesQuery = queryOptions({
  queryKey: ["admin-affiliate-ids"],
  queryFn: () => getAffiliateIds(),
});

export const Route = createFileRoute("/_authenticated/admin/affiliates")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({
    meta: [
      { title: "Affiliate IDs — Admin — Domainry" },
      { name: "description", content: "Manage registrar affiliate/referral IDs used to build outbound registration links." },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(affiliatesQuery),
  errorComponent: ({ error }) => (
    <div className="p-10 text-center text-muted-foreground">
      {error.message === "Forbidden" ? "Admins only." : error.message}
    </div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
  component: AffiliateIdsPage,
});

// Same rule as the server-side validator; keeps the two in sync.
const AFFILIATE_ID_RE = /^[A-Za-z0-9._~-]*$/;

function validate(value: string): string | null {
  if (value.length > 128) return "Max 128 characters.";
  if (!AFFILIATE_ID_RE.test(value)) return "Only letters, numbers, and . _ ~ - are allowed.";
  return null;
}

function AffiliateIdsPage() {
  const { data } = useSuspenseQuery(affiliatesQuery);
  const qc = useQueryClient();
  const save = useServerFn(updateAffiliateIds);

  const initial = useMemo(() => {
    const m: Record<Registrar, string> = { namecheap: "", godaddy: "", dynadot: "", porkbun: "", sav: "" };
    for (const e of data.entries) m[e.registrar] = e.dbValue ?? "";
    return m;
  }, [data.entries]);

  const [values, setValues] = useState<Record<Registrar, string>>(initial);
  const [saving, setSaving] = useState(false);

  useEffect(() => setValues(initial), [initial]);

  const errors = useMemo(() => {
    const e: Partial<Record<Registrar, string>> = {};
    for (const r of REGISTRARS) {
      const err = validate(values[r.id]);
      if (err) e[r.id] = err;
    }
    return e;
  }, [values]);

  const dirty = REGISTRARS.some((r) => values[r.id] !== initial[r.id]);
  const hasErrors = Object.keys(errors).length > 0;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (hasErrors || !dirty) return;
    setSaving(true);
    try {
      await save({ data: values });
      await qc.invalidateQueries({ queryKey: ["admin-affiliate-ids"] });
      await qc.invalidateQueries({ queryKey: ["affiliate-preview"] });
      await qc.invalidateQueries({ queryKey: ["admin-dropped-domains"] });
      toast.success("Affiliate IDs saved. New links will include the updated referrals.");
    } catch (err) {
      toast.error((err as Error).message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function copy(v: string) {
    try {
      await navigator.clipboard.writeText(v);
      toast.success("Copied");
    } catch {
      toast.error("Copy failed");
    }
  }

  return (
    <>
      <SiteHeader />
      <main className="container max-w-4xl py-8 space-y-6">
        <header className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-primary" />
            <div className="flex items-center gap-1"><h1 className="text-2xl font-semibold">Registrar affiliate IDs</h1><PageHelp>Set the affiliate/publisher IDs each registrar should use when we redirect a visitor from a drops or listing card.</PageHelp></div>
          </div>
          <p className="text-sm text-muted-foreground">
            Values saved here override the matching environment variable and are used to build every
            outbound registration link. Leave a field blank to fall back to its environment secret.
          </p>
        </header>

        <form onSubmit={onSubmit} className="space-y-4">
          {data.entries.map((entry) => (
            <AffiliateRow
              key={entry.registrar}
              entry={entry}
              value={values[entry.registrar]}
              error={errors[entry.registrar]}
              onChange={(v) => setValues((s) => ({ ...s, [entry.registrar]: v }))}
              onCopy={copy}
            />
          ))}

          <div className="flex items-center justify-between gap-3 pt-2">
            <p className="text-xs text-muted-foreground">
              Need to verify a live link?{" "}
              <Link to="/admin/affiliate-preview" className="underline">
                Open the affiliate link preview
              </Link>
              .
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setValues(initial)}
                disabled={!dirty || saving}
              >
                Reset
              </Button>
              <Button type="submit" disabled={!dirty || hasErrors || saving}>
                {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
                Save affiliate IDs
              </Button>
            </div>
          </div>
        </form>
      </main>
      <SiteFooter />
    </>
  );
}

function AffiliateRow({
  entry,
  value,
  error,
  onChange,
  onCopy,
}: {
  entry: AffiliateIdEntry;
  value: string;
  error: string | undefined;
  onChange: (v: string) => void;
  onCopy: (v: string) => void;
}) {
  const sourceBadge =
    entry.source === "database" ? (
      <Badge variant="secondary">from database</Badge>
    ) : entry.source === "environment" ? (
      <Badge variant="outline">
        from env <code className="ml-1 text-[10px]">{entry.envKey}</code>
      </Badge>
    ) : (
      <Badge variant="destructive">not configured</Badge>
    );

  const validation = entry.effective
    ? entry.sampleDetected
      ? (
        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
          <Check className="size-3.5" /> referral verified in built URL
        </span>
      )
      : (
        <span className="inline-flex items-center gap-1 text-destructive">
          <X className="size-3.5" /> referral NOT detected in built URL
        </span>
      )
    : (
      <span className="text-muted-foreground">No affiliate ID — links will be un-attributed.</span>
    );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base flex items-center gap-2">
          {entry.label}
          {sourceBadge}
          {entry.maskedEffective ? (
            <Badge variant="secondary" className="font-mono">
              {entry.maskedEffective}
            </Badge>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2">
          <FieldTip
            htmlFor={`aff-${entry.registrar}`}
            label="Affiliate / referral ID"
            help={`Your publisher/affiliate identifier for ${entry.label}. We append it to every outbound registration link so ${entry.label} credits the sale back to Domainry. Leave blank to fall back to the ${entry.envKey} environment secret. Allowed characters: letters, numbers, and . _ ~ -`}
          />
          <Input
            id={`aff-${entry.registrar}`}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={entry.envValue ? `env fallback: ${maskInline(entry.envValue)}` : "e.g. domainry"}
            autoComplete="off"
            spellCheck={false}
            className="max-w-md font-mono"
            aria-invalid={!!error}
            aria-describedby={error ? `aff-${entry.registrar}-err` : undefined}
          />
          {error ? (
            <p id={`aff-${entry.registrar}-err`} className="text-xs text-destructive">
              {error}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Marker for verification: <code>{entry.sampleMarker}</code>
            </p>
          )}
        </div>

        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">Sample link (example.com)</div>
          <div className="flex items-start gap-2">
            <div className="flex-1 rounded-md border bg-muted/40 p-2 text-xs font-mono break-all">
              {entry.sampleUrl}
            </div>
            <div className="flex flex-col gap-1">
              <Button size="sm" variant="ghost" type="button" onClick={() => onCopy(entry.sampleUrl)}>
                <Copy className="size-4" />
              </Button>
              <Button size="sm" variant="ghost" type="button" asChild>
                <a href={entry.sampleUrl} target="_blank" rel="noopener noreferrer nofollow">
                  <ExternalLink className="size-4" />
                </a>
              </Button>
            </div>
          </div>
          <div className="text-xs">{validation}</div>
        </div>
      </CardContent>
    </Card>
  );
}

function maskInline(id: string) {
  if (id.length <= 4) return "•".repeat(id.length);
  return `${id.slice(0, 2)}${"•".repeat(Math.max(id.length - 4, 2))}${id.slice(-2)}`;
}
