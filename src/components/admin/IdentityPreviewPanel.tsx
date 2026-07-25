// Live preview of the computed brand identity for a domain: renders the
// DomainLogo the /drops grid will show, plus the resolved category,
// palette swatches, monogram, and font. Admins use this to sanity-check
// what an unpublished domain will look like before approving it, and can
// publish the computed identity as a style_override in one click.
import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DomainLogo } from "@/components/DomainLogo";
import {
  identityForDomain,
  iconKeyFor,
  fontKeyFor,
  type CategoryDef,
} from "@/lib/domain-category";
import { publishDomainIdentity } from "@/lib/dropped-domains.functions";

export function IdentityPreviewPanel({ categories }: { categories?: CategoryDef[] | null }) {
  const [domain, setDomain] = useState("");
  const trimmed = domain.trim().toLowerCase();
  const valid = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(trimmed);

  const id = useMemo(
    () => (valid ? identityForDomain(trimmed, null, categories ?? null) : null),
    [trimmed, valid, categories],
  );

  const qc = useQueryClient();
  const publishFn = useServerFn(publishDomainIdentity);
  const publish = useMutation({
    mutationFn: async () => {
      if (!id) throw new Error("Enter a valid domain first.");
      return publishFn({
        data: {
          domain: trimmed,
          style_override: {
            icon: id.Icon ? iconKeyFor(id.Icon) : null,
            font: fontKeyFor(id.fontClass),
            hue: Math.round(id.hue),
            saturation: 55,
            monogram: id.monogram,
          },
        },
      });
    },
    onSuccess: (res) => {
      if (!res.matched) {
        toast.warning(`${trimmed} isn't on the drops list yet — add it first, then publish.`);
        return;
      }
      toast.success(`Published identity for ${trimmed}`);
      qc.invalidateQueries({ queryKey: ["dropped-domains-admin"] });
      qc.invalidateQueries({ queryKey: ["dropped-domains"] });
    },
    onError: (e: Error) => toast.error(e.message || "Failed to publish identity"),
  });

  return (
    <section
      aria-labelledby="identity-preview-heading"
      className="mb-6 rounded-lg border border-hairline bg-surface/40 p-4"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.35em] text-brass">
            Identity preview
          </p>
          <h2 id="identity-preview-heading" className="mt-1 font-serif text-lg">
            Preview a domain before publishing
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Type any domain to see the icon, palette, and monogram the drops grid will use.
          </p>
        </div>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="space-y-2">
          <Label htmlFor="identity-preview-input" className="text-xs">
            Domain
          </Label>
          <Input
            id="identity-preview-input"
            placeholder="e.g. stonecoldrock.com"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            className="font-mono"
            autoComplete="off"
          />
          {domain && !valid && (
            <p className="text-xs text-muted-foreground">Enter a full domain like example.com.</p>
          )}

          {id && (
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <div className="col-span-2 flex items-center gap-2">
                <dt className="text-muted-foreground">Category</dt>
                <dd>
                  <Badge variant="outline" className="text-[10px]">{id.categoryLabel}</Badge>
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Monogram</dt>
                <dd className="font-mono">{id.monogram}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Icon</dt>
                <dd className="font-mono">{id.Icon ? iconKeyFor(id.Icon) : "monogram"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Font</dt>
                <dd>{id.fontLabel}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Hue</dt>
                <dd className="font-mono">{Math.round(id.hue)}°</dd>
              </div>
              <div className="col-span-2">
                <dt className="mb-1 text-muted-foreground">Palette</dt>
                <dd className="flex items-center gap-1.5">
                  {[
                    { key: "tint", v: id.tint, label: "Tint" },
                    { key: "tintStrong", v: id.tintStrong, label: "Fill" },
                    { key: "border", v: id.border, label: "Border" },
                    { key: "ink", v: id.ink, label: "Ink" },
                  ].map((s) => (
                    <span
                      key={s.key}
                      className="h-6 w-6 rounded border border-hairline"
                      style={{ background: s.v }}
                      title={`${s.label}: ${s.v}`}
                      aria-label={`${s.label} swatch`}
                    />
                  ))}
                </dd>
              </div>
            </dl>
          )}

          <div className="mt-4 flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => publish.mutate()}
              disabled={!id || publish.isPending}
            >
              {publish.isPending ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <UploadCloud className="mr-1.5 h-3.5 w-3.5" />
              )}
              Publish identity
            </Button>
            {id && (
              <span className="text-[11px] text-muted-foreground">
                Saves icon, font, hue &amp; monogram as an override on this domain.
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center justify-center rounded-md border border-dashed border-hairline bg-background/40 p-6 md:min-w-[220px]">
          {valid ? (
            <div className="flex flex-col items-center gap-3">
              <DomainLogo domain={trimmed} size="lg" categories={categories ?? null} />
              <span className={id ? `text-lg ${id.fontClass}` : "text-lg"}>{trimmed}</span>
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">Preview appears here</span>
          )}
        </div>
      </div>
    </section>
  );
}
