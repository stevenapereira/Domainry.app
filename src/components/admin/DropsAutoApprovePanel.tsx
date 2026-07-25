import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Save, ShieldCheck } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  getDropsAutoApproveSettings,
  updateDropsAutoApproveSettings,
} from "@/lib/dropped-domains.functions";

export function DropsAutoApprovePanel() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["drops-auto-approve-settings"],
    queryFn: () => getDropsAutoApproveSettings(),
    staleTime: 60_000,
  });

  const [enabled, setEnabled] = useState(false);
  const [minScore, setMinScore] = useState("60");
  const [minLength, setMinLength] = useState("4");
  const [maxLength, setMaxLength] = useState("20");
  const [requireNonDict, setRequireNonDict] = useState(false);
  const [allowedTlds, setAllowedTlds] = useState("");

  useEffect(() => {
    if (!q.data) return;
    setEnabled(q.data.enabled);
    setMinScore(String(q.data.min_score));
    setMinLength(String(q.data.min_length));
    setMaxLength(String(q.data.max_length));
    setRequireNonDict(q.data.require_non_dictionary);
    setAllowedTlds(q.data.allowed_tlds.join(", "));
  }, [q.data]);

  const save = useMutation({
    mutationFn: () =>
      updateDropsAutoApproveSettings({
        data: {
          enabled,
          min_score: Math.max(0, Math.min(200, parseInt(minScore, 10) || 0)),
          min_length: Math.max(1, Math.min(64, parseInt(minLength, 10) || 1)),
          max_length: Math.max(1, Math.min(64, parseInt(maxLength, 10) || 64)),
          require_non_dictionary: requireNonDict,
          allowed_tlds: allowedTlds
            .split(/[,\s]+/)
            .map((t) => t.trim().toLowerCase().replace(/^\./, ""))
            .filter(Boolean)
            .slice(0, 50),
        },
      }),
    onSuccess: () => {
      toast.success("Auto-approve rules saved");
      qc.invalidateQueries({ queryKey: ["drops-auto-approve-settings"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Failed to save"),
  });

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-500" /> Auto-approve on import
        </CardTitle>
        <CardDescription>
          When enabled, newly-discovered drops that pass the safety filter are
          approved automatically during scheduled runs, admin "Import drops now",
          and the public "Check for new drops" button — so the NEW ribbon appears
          without manual moderation. Domains that fail the filter still land in
          the pending queue.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2 flex items-center justify-between gap-3 rounded-md border bg-muted/20 p-3">
          <div className="min-w-0">
            <div className="text-sm font-medium">Enable auto-approve</div>
            <p className="text-xs text-muted-foreground">
              Off = every new drop stays pending (manual moderation, current behavior).
            </p>
          </div>
          <Switch
            checked={enabled}
            onCheckedChange={setEnabled}
            aria-label="Enable drop auto-approve"
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="aa-min-score">Minimum quality score (0–200)</Label>
          <Input
            id="aa-min-score"
            type="number"
            min={0}
            max={200}
            value={minScore}
            onChange={(e) => setMinScore(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">Default 60. Higher = stricter.</p>
        </div>

        <div className="grid gap-2">
          <Label>Length range (chars)</Label>
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="number"
              min={1}
              max={64}
              value={minLength}
              onChange={(e) => setMinLength(e.target.value)}
              aria-label="Minimum length"
            />
            <Input
              type="number"
              min={1}
              max={64}
              value={maxLength}
              onChange={(e) => setMaxLength(e.target.value)}
              aria-label="Maximum length"
            />
          </div>
          <p className="text-xs text-muted-foreground">Defaults 4 – 20.</p>
        </div>

        <div className="grid gap-2">
          <Label htmlFor="aa-tlds">Allowed TLDs (comma-separated, blank = any)</Label>
          <Input
            id="aa-tlds"
            placeholder="com, net, io"
            value={allowedTlds}
            onChange={(e) => setAllowedTlds(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Only drops on these TLDs are auto-approved.
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/20 p-3">
          <div className="min-w-0">
            <div className="text-sm font-medium">Require non-dictionary</div>
            <p className="text-xs text-muted-foreground">
              Skip common dictionary words (safer, fewer generic terms).
            </p>
          </div>
          <Switch
            checked={requireNonDict}
            onCheckedChange={setRequireNonDict}
            aria-label="Require non-dictionary"
          />
        </div>

        <div className="md:col-span-2 flex items-center justify-end gap-2">
          <Button onClick={() => save.mutate()} disabled={save.isPending || q.isLoading}>
            {save.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            Save rules
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
