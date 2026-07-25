import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  error: unknown;
  reset?: () => void;
  title?: string;
  compact?: boolean;
}

export function AdminErrorFallback({ error, reset, title = "Something went wrong", compact = false }: Props) {
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "Unexpected error";

  return (
    <div
      role="alert"
      className={`rounded-lg border border-destructive/40 bg-destructive/5 text-foreground ${
        compact ? "p-3 text-sm" : "p-6"
      }`}
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className={compact ? "h-4 w-4 mt-0.5 text-destructive" : "h-5 w-5 mt-0.5 text-destructive"} />
        <div className="flex-1 min-w-0">
          <div className={compact ? "font-medium" : "font-semibold text-base"}>{title}</div>
          <div className="mt-1 text-muted-foreground break-words">{message}</div>
          {reset && (
            <div className="mt-3">
              <Button size="sm" variant="outline" onClick={reset}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                Try again
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
