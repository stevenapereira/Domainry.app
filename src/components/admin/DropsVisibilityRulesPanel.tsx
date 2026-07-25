import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Save, Sparkles } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  getDropsVisibilitySettings,
  updateDropsVisibilitySettings,
} from "@/lib/dropped-domains.functions";

export function DropsVisibilityRulesPanel() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["drops-visibility-settings"],
    queryFn: () => getDropsVisibilitySettings(),
    staleTime: 60_000,
  });
  const [ribbon, setRibbon] = useState<string>("24");
  const [hide, setHide] = useState<string>("72");

  useEffect(() => {
    if (q.data) {
      setRibbon(String(q.data.ribbon_hours));
      setHide(String(q.data.taken_hide_hours));
    }
  }, [q.data]);

  const save = useMutation({
    mutationFn: () =>
      updateDropsVisibilitySettings({
        data: {
          ribbon_hours: Math.max(1, Math.min(720, parseInt(ribbon, 10) || 24)),
          taken_hide_hours: Math.max(1, Math.min(720, parseInt(hide, 10) || 72)),
        },
      }),
    onSuccess: () => {
      toast.success("Drops visibility rules saved");
      qc.invalidateQueries({ queryKey: ["drops-visibility-settings"] });
      qc.invalidateQueries({ queryKey: ["dropped-domains"] });
      qc.invalidateQueries({ queryKey: ["homepage-drops"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Failed to save"),
  });

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-500" /> Drops visibility rules
        </CardTitle>
        <CardDescription>
          Control how long newly-discovered domains show the NEW ribbon and are pinned
          to the top, and how long taken/unavailable drops stay visible before being
          auto-hidden from the drops page and homepage.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="ribbon-hours">NEW ribbon window (hours)</Label>
          <Input
            id="ribbon-hours"
            type="number"
            min={1}
            max={720}
            value={ribbon}
            onChange={(e) => setRibbon(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Default 24. New drops display the NEW ribbon and float to the top for this window.
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="hide-hours">Auto-hide taken drops after (hours)</Label>
          <Input
            id="hide-hours"
            type="number"
            min={1}
            max={720}
            value={hide}
            onChange={(e) => setHide(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Default 72. Domains marked taken/unavailable are removed from public listings after this window.
          </p>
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
