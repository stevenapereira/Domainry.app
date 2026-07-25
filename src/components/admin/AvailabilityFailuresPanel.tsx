import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2, RefreshCw, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { listRdapFailures, retryRdapForIds, type RdapFailureRow } from "@/lib/dropped-domains.functions";

const fmtWhen = (iso: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleString();
};

export function AvailabilityFailuresPanel() {
  const list = useServerFn(listRdapFailures);
  const retry = useServerFn(retryRdapForIds);
  const qc = useQueryClient();
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin", "rdap-failures", "panel"],
    queryFn: () => list({ data: { limit: 200 } }),
    staleTime: 30_000,
  });

  const rows: RdapFailureRow[] = data?.rows ?? [];

  const invalidateDrops = () => {
    qc.invalidateQueries({ queryKey: ["dropped-domains-admin"] });
    refetch();
  };

  const retryOne = async (row: RdapFailureRow) => {
    setRetrying((s) => new Set(s).add(row.id));
    try {
      const res = await retry({ data: { ids: [row.id] } });
      toast.success(`Retried ${row.domain}${res?.checked ? ` · ${res.checked} checked` : ""}`);
      invalidateDrops();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Retry failed");
    } finally {
      setRetrying((s) => {
        const n = new Set(s);
        n.delete(row.id);
        return n;
      });
    }
  };

  const retryAll = async () => {
    if (rows.length === 0) return;
    setBulkBusy(true);
    try {
      const ids = rows.slice(0, 200).map((r) => r.id);
      const res = await retry({ data: { ids } });
      toast.success(`Retried ${ids.length} domain${ids.length === 1 ? "" : "s"}${res?.checked ? ` · ${res.checked} checked` : ""}`);
      invalidateDrops();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Bulk retry failed");
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="mb-6 rounded-lg border border-red-500/20 bg-red-500/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-red-500" />
          <h2 className="font-serif text-lg">Availability failures</h2>
          <Badge variant="outline" className="border-red-500/40 text-red-500">
            {isLoading ? "…" : rows.length}
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => refetch()} disabled={isFetching}>
            {isFetching ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
            Reload
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={bulkBusy || rows.length === 0}
            onClick={retryAll}
            className="border-red-500/40 text-red-500 hover:bg-red-500/10"
          >
            {bulkBusy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
            Retry all ({rows.length})
          </Button>
        </div>
      </div>

      <p className="mt-1 text-xs text-muted-foreground">
        Approved domains whose most recent RDAP availability update failed (429, 5xx, timeout, or network error). Retries bypass the TTL.
      </p>

      {rows.length === 0 ? (
        <div className="mt-3 rounded border border-dashed border-border/60 bg-background/40 px-3 py-4 text-center text-xs text-muted-foreground">
          {isLoading ? "Loading failures…" : "No availability failures on record. 🎉"}
        </div>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr className="border-b border-border/50">
                <th className="py-2 pr-3 font-medium">Domain</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">Error</th>
                <th className="py-2 pr-3 font-medium">Last attempt</th>
                <th className="py-2 pr-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isRetrying = retrying.has(r.id);
                return (
                  <tr key={r.id} className="border-b border-border/30 last:border-0">
                    <td className="py-2 pr-3 font-mono">{r.domain}</td>
                    <td className="py-2 pr-3">
                      <Badge variant="outline" className="border-red-500/40 text-red-500">
                        {r.rdap_last_status ?? "—"}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3 max-w-[24rem] truncate text-muted-foreground" title={r.rdap_last_error ?? ""}>
                      {r.rdap_last_error ?? "—"}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">{fmtWhen(r.rdap_last_attempt_at)}</td>
                    <td className="py-2 pr-3 text-right">
                      <Button size="sm" variant="outline" disabled={isRetrying || bulkBusy} onClick={() => retryOne(r)}>
                        {isRetrying ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
                        Retry
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
