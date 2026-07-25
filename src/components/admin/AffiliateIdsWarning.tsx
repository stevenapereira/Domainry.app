import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle } from "lucide-react";
import { getAffiliateIds } from "@/lib/dropped-domains.functions";

export function AffiliateIdsWarning() {
  const fetchIds = useServerFn(getAffiliateIds);
  const { data } = useQuery({
    queryKey: ["admin-affiliate-ids"],
    queryFn: () => fetchIds(),
    staleTime: 60 * 1000,
  });

  const entries = data?.entries ?? [];
  const missing = entries.filter((e) => !e.effective);
  const misconfigured = entries.filter((e) => e.effective && !e.sampleDetected);
  if (missing.length === 0 && misconfigured.length === 0) return null;

  return (
    <div
      className="border-b border-amber-500/40 bg-amber-500/10"
      role="alert"
      aria-live="polite"
    >
      <div className="container max-w-5xl flex items-start gap-3 py-2.5 text-sm">
        <AlertTriangle className="h-4 w-4 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
        <div className="flex-1 min-w-0 space-y-1">
          <div className="font-medium text-amber-700 dark:text-amber-300">
            Registrar affiliate IDs need attention
          </div>
          {missing.length > 0 && (
            <div className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Not configured:</span>{" "}
              {missing.map((m) => m.label).join(", ")}. Outbound links for these
              registrars will be generated without your referral marker — you
              won't earn commission on clicks to{" "}
              {missing.map((m) => m.label).join(" / ")}.
            </div>
          )}
          {misconfigured.length > 0 && (
            <div className="text-xs text-muted-foreground">
              <span className="font-medium text-destructive">
                Referral marker missing in built URL:
              </span>{" "}
              {misconfigured.map((m) => m.label).join(", ")}. The saved ID
              didn't appear in the audited sample link — verify it in Affiliate
              preview.
            </div>
          )}
        </div>
        <Link
          to="/admin/affiliates"
          className="text-xs font-medium underline underline-offset-2 shrink-0 mt-0.5"
        >
          Fix
        </Link>
      </div>
    </div>
  );
}
