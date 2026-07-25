import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Wand2 } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { renormalizeDroppedDomains } from "@/lib/dropped-domains.functions";

type Result = Awaited<ReturnType<typeof renormalizeDroppedDomains>>;

export function DropsRenormalizePanel() {
  const [result, setResult] = useState<Result | null>(null);

  const m = useMutation({
    mutationFn: () => renormalizeDroppedDomains(),
    onSuccess: (r) => {
      setResult(r);
      toast.success(
        `Scanned ${r.scanned} • normalized ${r.normalized} • removed ${r.duplicates_removed} dup${r.duplicates_removed === 1 ? "" : "s"} • ${r.invalid_count} invalid`,
      );
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Re-normalize failed"),
  });

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Wand2 className="h-4 w-4" /> Re-normalize & validate stored domains
        </CardTitle>
        <CardDescription>
          Lowercase and trim every stored drop, remove any duplicate rows that only differed by case
          or whitespace, and report any rows that don't match the strict domain format.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Button onClick={() => m.mutate()} disabled={m.isPending}>
          {m.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Run now
        </Button>

        {result ? (
          <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-5">
            <Stat label="Scanned" value={result.scanned} />
            <Stat label="Already clean" value={result.already_normalized} />
            <Stat label="Normalized" value={result.normalized} />
            <Stat label="Duplicates removed" value={result.duplicates_removed} />
            <Stat label="Invalid" value={result.invalid_count} />
          </div>
        ) : null}

        {result && result.invalid.length > 0 ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs">
            <div className="mb-2 font-medium text-destructive">
              Invalid rows (first {result.invalid.length})
            </div>
            <ul className="max-h-48 space-y-1 overflow-auto font-mono">
              {result.invalid.map((r) => (
                <li key={r.id}>
                  <span className="text-muted-foreground">{r.id.slice(0, 8)}…</span>{" "}
                  <span>{r.domain || "(empty)"}</span>{" "}
                  <span className="text-muted-foreground">— {r.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border bg-muted/30 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );
}
