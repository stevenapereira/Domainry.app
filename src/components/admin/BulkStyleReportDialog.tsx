import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";

export type BulkStyleRowResult = {
  id: string;
  domain: string;
  status: "applied" | "cleared" | "unchanged" | "not_found" | "failed";
  reason?: string;
};

export type BulkStyleReport = {
  mode: "merge" | "replace" | "clear";
  counts: Record<BulkStyleRowResult["status"], number>;
  results: BulkStyleRowResult[];
};

const statusVariant: Record<
  BulkStyleRowResult["status"],
  "default" | "secondary" | "destructive" | "outline"
> = {
  applied: "default",
  cleared: "default",
  unchanged: "secondary",
  not_found: "outline",
  failed: "destructive",
};

const statusLabel: Record<BulkStyleRowResult["status"], string> = {
  applied: "Applied",
  cleared: "Cleared",
  unchanged: "Unchanged",
  not_found: "Not found",
  failed: "Failed",
};

export function BulkStyleReportDialog({
  report,
  onClose,
  onCopy,
  onOpenEditor,
}: {
  report: BulkStyleReport | null;
  onClose: () => void;
  onCopy?: () => void;
  /** If provided, failed/not_found rows render as clickable buttons that open the per-domain editor. */
  onOpenEditor?: (row: BulkStyleRowResult) => void;
}) {
  const open = report !== null;


  const copyReport = async () => {
    if (!report) return;
    const lines = [
      `Bulk style report (mode: ${report.mode})`,
      ...(Object.entries(report.counts) as Array<[BulkStyleRowResult["status"], number]>).map(
        ([k, v]) => `- ${statusLabel[k]}: ${v}`,
      ),
      "",
      ...report.results.map(
        (r) => `${r.domain}\t${statusLabel[r.status]}${r.reason ? `\t${r.reason}` : ""}`,
      ),
    ];
    await navigator.clipboard?.writeText(lines.join("\n"));
    onCopy?.();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Bulk style update report</DialogTitle>
          <DialogDescription>
            Per-domain outcome for the {report?.mode} operation across {report?.results.length ?? 0}{" "}
            row{report?.results.length === 1 ? "" : "s"}.
          </DialogDescription>
        </DialogHeader>

        {report ? (
          <>
            <div className="flex flex-wrap gap-2 pb-2">
              {(Object.entries(report.counts) as Array<[BulkStyleRowResult["status"], number]>)
                .filter(([, v]) => v > 0)
                .map(([k, v]) => (
                  <Badge key={k} variant={statusVariant[k]}>
                    {statusLabel[k]}: {v}
                  </Badge>
                ))}
            </div>

            <ScrollArea className="max-h-80 rounded-md border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-background/95 backdrop-blur">
                  <tr className="text-left">
                    <th className="px-3 py-2 font-medium">Domain</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {report.results.map((r) => {
                    const editable =
                      !!onOpenEditor && (r.status === "failed" || r.status === "not_found");
                    return (
                      <tr key={r.id} className="border-t">
                        <td className="px-3 py-2 font-mono">
                          {editable ? (
                            <button
                              type="button"
                              onClick={() => onOpenEditor!(r)}
                              className="text-left text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                              title="Open per-domain editor"
                            >
                              {r.domain}
                            </button>
                          ) : (
                            r.domain
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <Badge variant={statusVariant[r.status]}>{statusLabel[r.status]}</Badge>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">{r.reason ?? "—"}</td>
                      </tr>
                    );
                  })}

                </tbody>
              </table>
            </ScrollArea>
          </>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={copyReport} disabled={!report}>
            Copy report
          </Button>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
