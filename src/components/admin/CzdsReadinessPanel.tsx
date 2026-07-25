import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  MinusCircle,
} from "lucide-react";
import {
  runCzdsReadinessCheck,
  type CzdsReadinessCheck,
  type CzdsReadinessCheckStatus,
  type CzdsReadinessResult,
} from "@/lib/czds-readiness.functions";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

const STATUS_ICON: Record<
  CzdsReadinessCheckStatus,
  { icon: typeof CheckCircle2; className: string; label: string }
> = {
  pass: { icon: CheckCircle2, className: "text-emerald-600", label: "Pass" },
  warn: { icon: AlertTriangle, className: "text-amber-600", label: "Warning" },
  fail: { icon: XCircle, className: "text-destructive", label: "Fail" },
  skipped: {
    icon: MinusCircle,
    className: "text-muted-foreground",
    label: "Skipped",
  },
};

function overallBadge(overall: CzdsReadinessResult["overall"]) {
  if (overall === "pass") {
    return (
      <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">
        Ready
      </Badge>
    );
  }
  if (overall === "warn") {
    return (
      <Badge className="bg-amber-500 text-white hover:bg-amber-500">
        Ready with warnings
      </Badge>
    );
  }
  return <Badge variant="destructive">Not ready</Badge>;
}

export function CzdsReadinessPanel() {
  const fn = useServerFn(runCzdsReadinessCheck);
  const m = useMutation<CzdsReadinessResult>({
    mutationFn: () => fn(),
  });
  const result = m.data;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-purple-600" />
            <CardTitle>Readiness check</CardTitle>
          </div>
          <Button
            size="sm"
            onClick={() => m.mutate()}
            disabled={m.isPending}
          >
            {m.isPending ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" /> Running…
              </>
            ) : (
              <>Run readiness check</>
            )}
          </Button>
        </div>
        <CardDescription>
          Verifies the stored password decrypts under a currently-configured
          encryption key and performs a live test authentication against CZDS.
          Secrets never leave the server.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {m.isError && (
          <Alert variant="destructive" className="mb-4">
            <AlertTitle>Check could not run</AlertTitle>
            <AlertDescription>
              {(m.error as Error).message}
            </AlertDescription>
          </Alert>
        )}

        {!result && !m.isPending && (
          <p className="text-sm text-muted-foreground">
            No readiness check has been run in this session. Click "Run
            readiness check" to verify decryption and a test CZDS connection.
          </p>
        )}

        {result && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">Overall:</span>
                {overallBadge(result.overall)}
              </div>
              <div className="text-xs text-muted-foreground tabular-nums">
                {new Date(result.checkedAt).toLocaleString()} ·{" "}
                {result.durationMs} ms
              </div>
            </div>

            <ul className="space-y-2">
              {result.checks.map((c) => (
                <CheckRow key={c.id} check={c} />
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CheckRow({ check }: { check: CzdsReadinessCheck }) {
  const tone = STATUS_ICON[check.status];
  const Icon = tone.icon;
  return (
    <li className="flex items-start gap-3 rounded-md border p-3">
      <Icon className={`h-5 w-5 mt-0.5 shrink-0 ${tone.className}`} />
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-sm">{check.label}</span>
          <Badge variant="outline" className={`text-xs ${tone.className}`}>
            {tone.label}
          </Badge>
          {check.detail && (
            <span className="text-xs text-muted-foreground font-mono">
              {check.detail}
            </span>
          )}
        </div>
        <p className="text-sm text-muted-foreground mt-1 break-words">
          {check.message}
        </p>
      </div>
    </li>
  );
}
