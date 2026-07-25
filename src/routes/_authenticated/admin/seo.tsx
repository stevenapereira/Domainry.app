import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useMutation, useQueryClient, queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Loader2, Save, RotateCcw, Search, Trash2 } from "lucide-react";
import {
  listSeoOverrides,
  upsertSeoOverride,
  deleteSeoOverride,
  type SeoOverride,
} from "@/lib/seo-overrides.functions";

const listQuery = queryOptions({
  queryKey: ["seo-overrides", "all"],
  queryFn: () => listSeoOverrides({ data: {} }),
});

const ROUTE_TARGETS: { key: string; label: string; hint: string }[] = [
  { key: "/drops", label: "Drops — /drops", hint: "Target: 'domain drops', 'domains let go'" },
  { key: "/auctions", label: "Auctions — /auctions", hint: "Target: 'domain auctions'" },
  { key: "/browse", label: "Browse — /browse", hint: "Target: 'buy premium domains'" },
  { key: "/", label: "Homepage — /", hint: "Brand + primary intent" },
  { key: "/search", label: "Search — /search", hint: "Target: 'domain search'" },
  { key: "/pricing", label: "Pricing — /pricing", hint: "" },
  { key: "/how-it-works", label: "How it works — /how-it-works", hint: "" },
  { key: "/advertise", label: "Advertise — /advertise", hint: "" },
  { key: "/blog", label: "Blog index — /blog", hint: "" },
  { key: "/faq", label: "FAQ — /faq", hint: "" },
];

export const Route = createFileRoute("/_authenticated/admin/seo")({
  loader: ({ context }) => context.queryClient.ensureQueryData(listQuery),
  component: SeoAdmin,
  head: () => ({ meta: [{ title: "SEO — Admin | Domainry" }, { name: "robots", content: "noindex" }] }),
  errorComponent: ({ error }) => <div className="p-10 text-center text-muted-foreground">{error.message}</div>,
  notFoundComponent: () => <div className="p-10 text-center">Not found</div>,
});

function SeoAdmin() {
  const { data: overrides } = useSuspenseQuery(listQuery);
  const byKey = useMemo(() => {
    const m = new Map<string, SeoOverride>();
    for (const r of overrides) m.set(`${r.scope}:${r.key}`, r);
    return m;
  }, [overrides]);

  return (
    <div className="container max-w-5xl py-8">
      <header className="mb-6">
        <h1 className="text-3xl font-bold">SEO editor</h1>
        <p className="text-sm text-muted-foreground mt-2">
          Edit meta titles, descriptions, OG tags, intros and FAQs for site pages and individual
          domain listings. Overrides are picked up on the next page render — no code deploy needed.
          Aim for titles under 60 chars and descriptions under 160 chars for maximum SERP display.
        </p>
      </header>

      <Tabs defaultValue="pages">
        <TabsList>
          <TabsTrigger value="pages">Site pages</TabsTrigger>
          <TabsTrigger value="listings">Domain listings</TabsTrigger>
          <TabsTrigger value="all">All overrides</TabsTrigger>
        </TabsList>

        <TabsContent value="pages" className="space-y-4 mt-4">
          {ROUTE_TARGETS.map((t) => (
            <SeoEditor
              key={t.key}
              scope="route"
              targetKey={t.key}
              label={t.label}
              hint={t.hint}
              existing={byKey.get(`route:${t.key}`) ?? null}
            />
          ))}
        </TabsContent>

        <TabsContent value="listings" className="space-y-4 mt-4">
          <ListingEditor byKey={byKey} />
        </TabsContent>

        <TabsContent value="all" className="mt-4">
          <AllOverridesList overrides={overrides} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function SeoEditor({
  scope,
  targetKey,
  label,
  hint,
  existing,
  onSaved,
}: {
  scope: "route" | "listing";
  targetKey: string;
  label: string;
  hint?: string;
  existing: SeoOverride | null;
  onSaved?: () => void;
}) {
  const qc = useQueryClient();
  const upsert = useServerFn(upsertSeoOverride);
  const del = useServerFn(deleteSeoOverride);
  const [form, setForm] = useState({
    title: existing?.title ?? "",
    description: existing?.description ?? "",
    og_title: existing?.og_title ?? "",
    og_description: existing?.og_description ?? "",
    og_image: existing?.og_image ?? "",
    keywords: existing?.keywords ?? "",
    h1: existing?.h1 ?? "",
    intro_md: existing?.intro_md ?? "",
    noindex: existing?.noindex ?? false,
  });

  const save = useMutation({
    mutationFn: () =>
      upsert({
        data: {
          scope,
          key: targetKey,
          title: form.title || null,
          description: form.description || null,
          og_title: form.og_title || null,
          og_description: form.og_description || null,
          og_image: form.og_image || null,
          keywords: form.keywords || null,
          h1: form.h1 || null,
          intro_md: form.intro_md || null,
          noindex: form.noindex,
        },
      }),
    onSuccess: () => {
      toast.success("Saved");
      qc.invalidateQueries({ queryKey: ["seo-overrides"] });
      onSaved?.();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: () => del({ data: { scope, key: targetKey } }),
    onSuccess: () => {
      toast.success("Reset to defaults");
      qc.invalidateQueries({ queryKey: ["seo-overrides"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{label}</CardTitle>
        {hint && <CardDescription>{hint}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-3">
        <Field label={`Meta title (${form.title.length}/60)`}>
          <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={200} />
        </Field>
        <Field label={`Meta description (${form.description.length}/160)`}>
          <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} maxLength={500} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="OG title"><Input value={form.og_title} onChange={(e) => setForm({ ...form, og_title: e.target.value })} /></Field>
          <Field label="OG image URL"><Input value={form.og_image} onChange={(e) => setForm({ ...form, og_image: e.target.value })} placeholder="https://…" /></Field>
        </div>
        <Field label="OG description">
          <Textarea value={form.og_description} onChange={(e) => setForm({ ...form, og_description: e.target.value })} rows={2} />
        </Field>
        <Field label="Keywords (comma separated — used in JSON-LD)">
          <Input value={form.keywords} onChange={(e) => setForm({ ...form, keywords: e.target.value })} placeholder="domain drops, domains let go" />
        </Field>
        <Field label="H1 (visible page heading)">
          <Input value={form.h1} onChange={(e) => setForm({ ...form, h1: e.target.value })} />
        </Field>
        <Field label="Intro copy (Markdown, appears above the list — great for SEO context)">
          <Textarea value={form.intro_md} onChange={(e) => setForm({ ...form, intro_md: e.target.value })} rows={4} maxLength={4000} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={form.noindex} onCheckedChange={(v) => setForm({ ...form, noindex: v })} />
          <span>Hide from search engines (noindex)</span>
        </label>
        <div className="flex gap-2 pt-2">
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
            Save
          </Button>
          {existing && (
            <Button variant="outline" onClick={() => remove.mutate()} disabled={remove.isPending}>
              <RotateCcw className="h-4 w-4 mr-2" /> Reset to defaults
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs uppercase tracking-wider text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

function ListingEditor({ byKey }: { byKey: Map<string, SeoOverride> }) {
  const [slug, setSlug] = useState("");
  const [active, setActive] = useState<string | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Per-domain SEO override</CardTitle>
        <CardDescription>
          Enter the listing slug (the URL segment after <code>/domains/</code>). Overrides apply on top of
          the auto-generated meta for that listing.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="e.g. brandable-domain-com"
              value={slug}
              onChange={(e) => setSlug(e.target.value.trim())}
            />
          </div>
          <Button onClick={() => setActive(slug || null)} disabled={!slug}>Load</Button>
        </div>
        {active && (
          <SeoEditor
            scope="listing"
            targetKey={active}
            label={`Listing: ${active}`}
            hint={`Applies to /domains/${active}`}
            existing={byKey.get(`listing:${active}`) ?? null}
          />
        )}
      </CardContent>
    </Card>
  );
}

function AllOverridesList({ overrides }: { overrides: SeoOverride[] }) {
  const qc = useQueryClient();
  const del = useServerFn(deleteSeoOverride);
  if (!overrides.length) return <p className="text-sm text-muted-foreground">No overrides yet.</p>;
  return (
    <div className="space-y-2">
      {overrides.map((o) => (
        <div key={o.id} className="flex items-center justify-between rounded border p-3 text-sm">
          <div className="min-w-0">
            <div className="font-mono text-xs text-muted-foreground">{o.scope}:{o.key}</div>
            <div className="truncate">{o.title ?? <span className="text-muted-foreground">(no title override)</span>}</div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              await del({ data: { scope: o.scope, key: o.key } });
              qc.invalidateQueries({ queryKey: ["seo-overrides"] });
              toast.success("Removed");
            }}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
    </div>
  );
}
