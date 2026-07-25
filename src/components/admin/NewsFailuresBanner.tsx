import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, X } from "lucide-react";
import { getRecentBlogNewsFailures } from "@/lib/blog-news.functions";
import { Button } from "@/components/ui/button";

const STORAGE_KEY = "domainry.dismissedNewsFailures";

function loadDismissed(): string[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function NewsFailuresBanner() {
  const fetchFailures = useServerFn(getRecentBlogNewsFailures);
  const { data: failures } = useQuery({
    queryKey: ["blog-news-failures"],
    queryFn: () => fetchFailures(),
    refetchInterval: 5 * 60 * 1000,
    staleTime: 60 * 1000,
  });
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    setDismissed(loadDismissed());
  }, []);

  const visible = (failures ?? []).filter((f) => !dismissed.includes(f.id));
  if (visible.length === 0) return null;

  const top = visible[0];
  const rest = visible.length - 1;

  const dismissAll = () => {
    const ids = (failures ?? []).map((f) => f.id);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
    setDismissed(ids);
  };

  return (
    <div className="border-b border-destructive/40 bg-destructive/10">
      <div className="container max-w-5xl flex items-start gap-3 py-2.5 text-sm">
        <AlertTriangle className="h-4 w-4 mt-0.5 text-destructive shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="font-medium text-destructive">
            News auto scheduled run failed
            {rest > 0 ? ` (+${rest} more)` : ""}
          </div>
          <div className="text-xs text-muted-foreground truncate">
            {new Date(top.created_at).toLocaleString()} —{" "}
            {top.error_message ?? "See run history for details"}
          </div>
        </div>
        <Link
          to="/admin/blog-news"
          className="text-xs font-medium underline underline-offset-2 shrink-0 mt-0.5"
        >
          View
        </Link>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-1 -mt-0.5 shrink-0"
          onClick={dismissAll}
          aria-label="Dismiss"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
