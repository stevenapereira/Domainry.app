import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { previewRegistrarLinks } from "@/lib/dropped-domains.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, X, ExternalLink, Copy } from "lucide-react";
import { toast } from "sonner";
import { PageHelp } from "@/components/admin/HelpTip";

export const Route = createFileRoute("/_authenticated/admin/affiliate-preview")({
  head: () => ({
    meta: [{ title: "Affiliate link preview — Admin" }],
  }),
  component: AffiliatePreviewPage,
});

function Yes() {
  return (
    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
      <Check className="size-3.5" /> present
    </span>
  );
}
function No() {
  return (
    <span className="inline-flex items-center gap-1 text-destructive">
      <X className="size-3.5" /> missing
    </span>
  );
}

function AffiliatePreviewPage() {
  const router = useRouter();
  const runPreview = useServerFn(previewRegistrarLinks);
  const [domain, setDomain] = useState("example.com");
  const [submitted, setSubmitted] = useState("example.com");

  const { data, isFetching, error } = useQuery({
    queryKey: ["affiliate-preview", submitted],
    queryFn: () => runPreview({ data: { domain: submitted } }),
    staleTime: 30_000,
  });

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("URL copied");
    } catch {
      toast.error("Copy failed");
    }
  };

  return (
    <div className="container max-w-5xl py-8 space-y-6">
      <header className="space-y-1">
        <div className="flex items-center gap-1"><h1 className="text-2xl font-semibold">Affiliate link preview</h1><PageHelp>Simulator that renders the outbound affiliate URL for any domain + registrar combination so you can sanity-check the tracking tags before going live.</PageHelp></div>
        <p className="text-sm text-muted-foreground">
          Verify that every registrar URL we generate includes the configured
          referral parameter and UTM tags. Affiliate IDs are shown masked.
        </p>
      </header>

      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(domain.trim().toLowerCase());
        }}
      >
        <Input
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          placeholder="example.com"
          className="max-w-xs"
        />
        <Button type="submit" disabled={isFetching}>
          {isFetching ? "Checking…" : "Preview"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => router.invalidate()}
        >
          Refresh
        </Button>
      </form>

      {error ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {(error as Error).message}
        </div>
      ) : null}

      <div className="grid gap-4">
        {data?.probes.map((p) => {
          const allGood =
            (!p.affiliateConfigured || p.affiliateDetected) &&
            p.utmDetected.source &&
            p.utmDetected.medium &&
            p.utmDetected.campaign;
          return (
            <Card key={p.registrar}>
              <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
                <CardTitle className="text-base flex items-center gap-2">
                  {p.label}
                  {p.affiliateConfigured ? (
                    <Badge variant="secondary">
                      id: {p.affiliateIdMasked}
                    </Badge>
                  ) : (
                    <Badge variant="outline">no affiliate id</Badge>
                  )}
                  {allGood ? (
                    <Badge className="bg-emerald-600 hover:bg-emerald-600">OK</Badge>
                  ) : (
                    <Badge variant="destructive">check</Badge>
                  )}
                </CardTitle>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => copy(p.url)}>
                    <Copy className="size-4" />
                  </Button>
                  <Button size="sm" variant="ghost" asChild>
                    <a href={p.url} target="_blank" rel="noopener noreferrer nofollow">
                      <ExternalLink className="size-4" />
                    </a>
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="rounded-md border bg-muted/40 p-2 text-xs font-mono break-all">
                  {p.url}
                </div>
                <div className="grid gap-2 text-sm sm:grid-cols-2">
                  <div className="flex justify-between border-b pb-1">
                    <span className="text-muted-foreground">
                      Affiliate marker <code className="text-xs">{p.affiliateMarker}</code>
                    </span>
                    {p.affiliateConfigured ? (
                      p.affiliateDetected ? <Yes /> : <No />
                    ) : (
                      <span className="text-xs text-muted-foreground">not configured</span>
                    )}
                  </div>
                  <div className="flex justify-between border-b pb-1">
                    <span className="text-muted-foreground">utm_source=domainry</span>
                    {p.utmDetected.source ? <Yes /> : <No />}
                  </div>
                  <div className="flex justify-between border-b pb-1">
                    <span className="text-muted-foreground">utm_medium=drops</span>
                    {p.utmDetected.medium ? <Yes /> : <No />}
                  </div>
                  <div className="flex justify-between border-b pb-1">
                    <span className="text-muted-foreground">utm_campaign={submitted}</span>
                    {p.utmDetected.campaign ? <Yes /> : <No />}
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        Note: per-row <code>affiliate_override_url</code> values on individual
        drops bypass the built-in builder — verify manual overrides contain the
        referral marker themselves.
      </p>
    </div>
  );
}
