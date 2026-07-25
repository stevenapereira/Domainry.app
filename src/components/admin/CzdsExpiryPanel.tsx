import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlarmClock,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  getCzdsExpiryOverview,
  runCzdsExpiryCheckNow,
  CZDS_EXPIRY_THRESHOLDS,
} from "@/lib/czds-expiry.functions";

function tone(days: number) {
  if (days <= 0)
    return {
      badge: <Badge variant="destructive">Expired</Badge>,
      row: "bg-destructive/10",
    };
  if (days <= 1)
    return {
      badge: <Badge variant="destructive">≤ 1 day</Badge>,
      row: "bg-destructive/5",
    };
  if (days <= 7)
    return {
      badge: <Badge className="bg-amber-600 text-white hover:bg-amber-600">≤ 7 days</Badge>,
      row: "bg-amber-500/5",
    };
  if (days <= 14)
    return {
      badge: <Badge className="bg-amber-500 text-white hover:bg-amber-500">≤ 14 days</Badge>,
      row: "",
    };
  if (days <= 30)
    return {
      badge: <Badge variant="secondary">≤ 30 days</Badge>,
      row: "",
    };
  return { badge: <Badge variant="outline">Healthy</Badge>, row: "" };
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function CzdsExpiryPanel() {
  const qc = useQueryClient();
  const load = useServerFn(getCzdsExpiryOverview);
  const runCheck = useServerFn(runCzdsExpiryCheckNow);

  const q = useQuery({
    queryKey: ["czds-expiry-overview"],
    queryFn: () => load(),
    staleTime: 60_000,
  });

  const checkMut = useMutation({
    mutationFn: () => runCheck(),
    onSuccess: (res) => {
      if (res.skippedReason) {
        toast.warning(res.skippedReason);
        return;
      }
      if (res.notificationsCreated === 0) {
        toast.success(
          res.findings.length === 0
            ? "No approvals near expiry — nothing to do."
            : "All expiring approvals already have active reminders.",
        );
      } else {
        toast.success(
          `Created ${res.notificationsCreated} reminder${res.notificationsCreated === 1 ? "" : "s"} across ${res.adminsNotified} admin${res.adminsNotified === 1 ? "" : "s"}.`,
        );
      }
      void qc.invalidateQueries({ queryKey: ["czds-expiry-overview"] });
    },
    onError: (e) =>
      toast.error((e as Error).message || "Expiry check failed"),
  });

  const rows = useMemo(() => q.data?.tlds ?? [], [q.data]);
  const soonest = rows[0];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <AlarmClock className="h-4 w-4" /> CZDS approval expiry reminders
        </CardTitle>
        <CardDescription>
          ICANN CZDS approvals expire (typically after one year). A daily background
          job checks approval expiry dates and sends in-app reminders at{" "}
          {CZDS_EXPIRY_THRESHOLDS.join(", ")} days out — visit your{" "}
          <a href="/notifications" className="underline underline-offset-2">
            notifications
          </a>{" "}
          to see them. Click below to run the check on demand.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {q.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading approvals…
          </div>
        ) : !q.data?.configured ? (
          <Alert>
            <ShieldAlert className="h-4 w-4" />
            <AlertTitle>CZDS not configured</AlertTitle>
            <AlertDescription>
              Add your ICANN CZDS credentials in the drop-sources panel first, then
              come back to enable expiry reminders.
            </AlertDescription>
          </Alert>
        ) : !q.data.authOk ? (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Can't reach CZDS</AlertTitle>
            <AlertDescription>
              We couldn't authenticate against ICANN CZDS, so expiry dates are
              unavailable. Fix authentication in the drop-sources panel, then run
              the check again.
            </AlertDescription>
          </Alert>
        ) : rows.length === 0 ? (
          <Alert>
            <CheckCircle2 className="h-4 w-4" />
            <AlertTitle>All clear</AlertTitle>
            <AlertDescription>
              No approved TLDs currently report expiry dates. If you have active
              approvals, run a check to refresh the list.
            </AlertDescription>
          </Alert>
        ) : (
          <>
            {soonest && soonest.daysUntilExpiry <= 30 && (
              <Alert
                variant={
                  soonest.daysUntilExpiry <= 7 ? "destructive" : "default"
                }
              >
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>
                  {soonest.daysUntilExpiry <= 0
                    ? `.${soonest.tld} has expired`
                    : `.${soonest.tld} expires in ${soonest.daysUntilExpiry} day${soonest.daysUntilExpiry === 1 ? "" : "s"}`}
                </AlertTitle>
                <AlertDescription>
                  Renew the CZDS request in the ICANN portal before{" "}
                  {fmtDate(soonest.expiresAt)} to keep the daily zone-file import
                  working.
                </AlertDescription>
              </Alert>
            )}

            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>TLD</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Expires</TableHead>
                    <TableHead className="text-right">Days</TableHead>
                    <TableHead>Urgency</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const t = tone(r.daysUntilExpiry);
                    return (
                      <TableRow key={r.tld} className={t.row}>
                        <TableCell className="font-mono">.{r.tld}</TableCell>
                        <TableCell>
                          <Badge
                            variant="secondary"
                            className="bg-emerald-600/10 text-emerald-700"
                          >
                            {r.status}
                          </Badge>
                        </TableCell>
                        <TableCell>{fmtDate(r.expiresAt)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {r.daysUntilExpiry}
                        </TableCell>
                        <TableCell>{t.badge}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="text-xs text-muted-foreground">
            Reminders are deduped per TLD × threshold × expiry date so the daily
            job won't spam.
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => checkMut.mutate()}
            disabled={checkMut.isPending}
          >
            {checkMut.isPending ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <AlarmClock className="mr-1 h-4 w-4" />
            )}
            Run expiry check now
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
