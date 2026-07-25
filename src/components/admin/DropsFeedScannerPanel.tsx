import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Radar, ExternalLink, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StevieHeading } from "@/components/site/StevieHeading";
import { scanDropFeed, KNOWN_DROP_FEEDS } from "@/lib/dropped-domains.functions";

const CUSTOM_ID = "__custom__";

type ScanFailure = {
  domain: string;
  code: string | null;
  reason: string;
  phase: "insert" | "update";
};

type ScanResult = {
  feed_url: string;
  scanned: number;
  considered: number;
  new_count: number;
  updated_count: number;
  auto_approved_count: number;
  failed_count?: number;
  new_domains: string[];
  auto_approved_domains: string[];
  failures?: ScanFailure[];
};


export function DropsFeedScannerPanel() {
  const scanFn = useServerFn(scanDropFeed);
  const qc = useQueryClient();

  const [feedId, setFeedId] = useState<string>(KNOWN_DROP_FEEDS[0]?.id ?? CUSTOM_ID);
  const [customUrl, setCustomUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);

  const activeFeed = useMemo(() => {
    if (feedId === CUSTOM_ID) {
      return { id: CUSTOM_ID, label: "Custom URL", url: customUrl.trim() };
    }
    return KNOWN_DROP_FEEDS.find((f) => f.id === feedId) ?? null;
  }, [feedId, customUrl]);

  async function handleScan() {
    if (!activeFeed || !activeFeed.url) {
      toast.error("Pick a feed or paste a valid URL");
      return;
    }
    try {
      new URL(activeFeed.url);
    } catch {
      toast.error("Invalid URL");
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const res = (await scanFn({
        data: { feed_url: activeFeed.url, feed_label: activeFeed.label },
      })) as ScanResult;
      setResult(res);
      toast.success(
        res.new_count > 0
          ? `${res.new_count} new domain${res.new_count === 1 ? "" : "s"} found`
          : "No new domains — everything already in DB",
      );
      // Refresh the drops table below
      await qc.invalidateQueries({ queryKey: ["admin", "drops"] });
      await qc.invalidateQueries({ queryKey: ["drops"] });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error(`Feed scan failed: ${msg}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 rounded-xl border border-border/50 bg-card/40 p-5">
      <StevieHeading as="h2" title="Scan expiring-drop feed" className="text-lg">
        Scan expiring-drop feed
      </StevieHeading>
      <p className="mt-1 text-xs text-muted-foreground">
        Pull domain names from a public expiring-drop list, diff them against
        your database, and auto-approve fresh ones through the safety filter above.
      </p>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Label htmlFor="drop-feed" className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Feed
          </Label>
          <Select value={feedId} onValueChange={setFeedId}>
            <SelectTrigger id="drop-feed" className="mt-1 h-9 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {KNOWN_DROP_FEEDS.map((f) => (
                <SelectItem key={f.id} value={f.id}>{f.label}</SelectItem>
              ))}
              <SelectItem value={CUSTOM_ID}>Custom URL…</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {feedId === CUSTOM_ID && (
          <div className="flex-[2]">
            <Label htmlFor="drop-feed-url" className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Custom feed URL
            </Label>
            <Input
              id="drop-feed-url"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://example.com/expiring-domains"
              className="mt-1 h-9 text-sm"
            />
          </div>
        )}
        <Button onClick={() => void handleScan()} disabled={busy} className="min-h-9">
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Radar className="mr-2 h-4 w-4" />}
          {busy ? "Scanning…" : "Scan feed & diff"}
        </Button>
      </div>

      {activeFeed?.url && (
        <a
          href={activeFeed.url}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
        >
          <ExternalLink className="h-3 w-3" />
          <span className="truncate max-w-[420px]">{activeFeed.url}</span>
        </a>
      )}

      {result && (
        <div className="mt-5 space-y-3">
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="outline">Scanned: {result.scanned}</Badge>
            <Badge variant="outline">Considered: {result.considered}</Badge>
            <Badge variant="default">New: {result.new_count}</Badge>
            <Badge variant="secondary">Already in DB: {result.updated_count}</Badge>
            <Badge variant="secondary">
              <CheckCircle2 className="mr-1 h-3 w-3" />
              Auto-approved: {result.auto_approved_count}
            </Badge>
            {(result.failed_count ?? 0) > 0 && (
              <Badge variant="destructive">Failed: {result.failed_count}</Badge>
            )}
          </div>

          {(result.failures?.length ?? 0) > 0 && (
            <details className="rounded-md border border-destructive/40 bg-destructive/5 p-3" open>
              <summary className="cursor-pointer text-xs font-medium text-destructive">
                Skipped rows ({result.failures!.length}) — scan continued
              </summary>
              <ul className="mt-2 space-y-1 text-[11px]">
                {result.failures!.map((f, i) => (
                  <li key={`${f.domain}-${i}`} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono">{f.domain}</span>
                    {f.code && (
                      <span className="rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-mono text-destructive">
                        {f.code}
                      </span>
                    )}
                    <span className="text-muted-foreground">{f.reason}</span>
                    <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                      · {f.phase}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] text-muted-foreground">
                These rows hit a unique/check constraint (e.g. duplicate or malformed) and were skipped. The rest of the scan succeeded.
              </p>
            </details>
          )}

          {result.new_domains.length > 0 && (
            <details className="rounded-md border border-border/50 bg-background/60 p-3" open>
              <summary className="cursor-pointer text-xs font-medium">
                New domains ({result.new_domains.length})
              </summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {result.new_domains.map((d) => {
                  const approved = result.auto_approved_domains.includes(d);

                  return (
                    <span
                      key={d}
                      className={`rounded px-2 py-0.5 text-[11px] font-mono ${
                        approved
                          ? "bg-emerald-500/15 text-emerald-500 border border-emerald-500/30"
                          : "bg-amber-500/10 text-amber-500 border border-amber-500/30"
                      }`}
                      title={approved ? "Auto-approved" : "Pending review"}
                    >
                      {d}
                    </span>
                  );
                })}
              </div>
              <p className="mt-2 text-[10px] text-muted-foreground">
                Green = auto-approved via filter · Amber = added as pending
              </p>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
