import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import {
  REGISTRARS,
  getDefaultRegistrar,
  setDefaultRegistrar,
  getAffiliateIds,
  type Registrar,
} from "@/lib/dropped-domains.functions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function DefaultRegistrarPanel() {
  const getFn = useServerFn(getDefaultRegistrar);
  const setFn = useServerFn(setDefaultRegistrar);
  const getAffFn = useServerFn(getAffiliateIds);
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["drops-default-registrar"],
    queryFn: () => getFn(),
  });
  const { data: affData, isLoading: affLoading } = useQuery({
    queryKey: ["drops-affiliate-ids"],
    queryFn: () => getAffFn(),
  });
  const [value, setValue] = useState<Registrar>("namecheap");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data?.registrar) setValue(data.registrar);
  }, [data?.registrar]);

  const configuredSet = useMemo(() => {
    const s = new Set<Registrar>();
    for (const e of affData?.entries ?? []) {
      if (e.effective) s.add(e.registrar);
    }
    return s;
  }, [affData]);

  const dirty = data && value !== data.registrar;
  const currentHasCode = configuredSet.has(value);

  const save = async () => {
    if (!currentHasCode) {
      toast.error("This registrar has no affiliate code configured");
      return;
    }
    setSaving(true);
    try {
      await setFn({ data: { registrar: value } });
      toast.success(`Default registrar → ${REGISTRARS.find((r) => r.id === value)?.label}`);
      await qc.invalidateQueries({ queryKey: ["drops-default-registrar"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mb-6 rounded-lg border border-border/60 bg-card/40 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="default-registrar" className="text-[10px] uppercase tracking-widest text-muted-foreground">
            Default affiliate / registrar for new drops
          </Label>
          <Select value={value} onValueChange={(v) => setValue(v as Registrar)} disabled={isLoading || saving || affLoading}>
            <SelectTrigger id="default-registrar" className="h-9 w-[260px] text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REGISTRARS.map((r) => {
                const has = configuredSet.has(r.id);
                return (
                  <SelectItem key={r.id} value={r.id} disabled={!has}>
                    {r.label}
                    {!has && <span className="ml-2 text-[10px] text-muted-foreground">(no affiliate code)</span>}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
        <Button size="sm" onClick={() => void save()} disabled={!dirty || saving || isLoading || !currentHasCode}>
          {saving ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Save className="mr-1 h-3 w-3" />}
          {saving ? "Saving…" : "Save default"}
        </Button>
        <p className="ml-auto max-w-md text-xs text-muted-foreground">
          Only registrars with an affiliate code configured in <span className="font-medium">Admin → Affiliates</span> can be selected. Existing rows keep their current registrar — use the bulk affiliate tool to change those.
        </p>
      </div>
    </div>
  );
}
