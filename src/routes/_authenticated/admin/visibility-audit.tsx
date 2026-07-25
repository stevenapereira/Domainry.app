import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RefreshCw, Eye, EyeOff, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { StevieHeading } from "@/components/site/StevieHeading";
import { getVisibilityAudit } from "@/lib/visibility-audit.functions";

export const Route = createFileRoute("/_authenticated/admin/visibility-audit")({
  head: () => ({
    meta: [
      { title: "Visibility audit — Admin" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: VisibilityAuditPage,
});

type Filter = "all" | "off" | "on";

function StateBadge({ enabled }: { enabled: boolean }) {
  return enabled ? (
    <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
      <Eye className="mr-1 h-3 w-3" /> ON
    </Badge>
  ) : (
    <Badge variant="outline" className="border-destructive/30 bg-destructive/10 text-destructive">
      <EyeOff className="mr-1 h-3 w-3" /> OFF
    </Badge>
  );
}

function VisibilityAuditPage() {
  const fetcher = useServerFn(getVisibilityAudit);
  const q = useQuery({
    queryKey: ["admin", "visibility-audit"],
    queryFn: () => fetcher(),
  });

  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  const pages = useMemo(() => {
    const raw = q.data?.pages ?? [];
    const term = search.trim().toLowerCase();
    const match = (t: string) => !term || t.toLowerCase().includes(term);
    return raw
      .map((p) => {
        const keepSection = (s: (typeof p.sections)[number]) => {
          if (filter === "off" && s.enabled) return false;
          if (filter === "on" && !s.enabled) return false;
          return match(`${p.page_label} ${s.section_label ?? ""} ${s.hides}`);
        };
        const pageMatches =
          (filter === "all" || (filter === "off" ? !p.page.enabled : p.page.enabled)) &&
          match(`${p.page_label} ${p.page.hides}`);
        return {
          ...p,
          sections: p.sections.filter(keepSection),
          _pageMatches: pageMatches,
        };
      })
      .filter((p) => p._pageMatches || p.sections.length > 0);
  }, [q.data, filter, search]);

  return (
    <div className="container max-w-6xl py-10">
      <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Admin</p>
          <StevieHeading as="h1" title="Visibility audit" className="mt-3 text-3xl md:text-4xl" />
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Every homepage and app section with its current ON/OFF state and what visitors would
            see when it's off. Rows never touched default to ON.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={`mr-2 h-4 w-4 ${q.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Link
            to="/admin/visibility"
            className="text-xs font-medium text-primary underline-offset-4 hover:underline"
          >
            Edit in Launch & visibility →
          </Link>
        </div>
      </header>

      {q.data && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Badge variant="outline">{q.data.totals.pages_total} pages tracked</Badge>
          <Badge variant="outline">{q.data.totals.sections_total} sections</Badge>
          <Badge
            variant="outline"
            className="border-destructive/30 bg-destructive/10 text-destructive"
          >
            {q.data.totals.pages_off} pages OFF
          </Badge>
          <Badge
            variant="outline"
            className="border-destructive/30 bg-destructive/10 text-destructive"
          >
            {q.data.totals.sections_off} sections OFF
          </Badge>
          <span className="ml-auto text-xs text-muted-foreground">
            Generated {new Date(q.data.generated_at).toLocaleString()}
          </span>
        </div>
      )}

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search page or section…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>
        {(["all", "off", "on"] as const).map((f) => (
          <Button
            key={f}
            variant={filter === f ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(f)}
          >
            {f === "all" ? "All" : f === "off" ? "Only OFF" : "Only ON"}
          </Button>
        ))}
      </div>

      {q.isLoading && (
        <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          Auditing visibility…
        </div>
      )}
      {q.error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Failed to load: {(q.error as Error).message}
        </div>
      )}

      <div className="space-y-6">
        {pages.map((p) => (
          <section key={p.page_slug} className="rounded-lg border bg-card">
            <header className="flex flex-wrap items-center gap-3 border-b p-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="font-medium">{p.page_label}</h2>
                  <code className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    /{p.page_slug === "home" ? "" : p.page_slug}
                  </code>
                  {!p.page.configured && (
                    <Badge variant="outline" className="text-[10px]">
                      default
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{p.page.hides}</p>
              </div>
              <StateBadge enabled={p.page.enabled} />
            </header>

            {p.sections.length > 0 ? (
              <ul className="divide-y">
                {p.sections.map((s) => (
                  <li
                    key={`${p.page_slug}:${s.section_key}`}
                    className="flex flex-wrap items-start gap-3 p-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-sm">{s.section_label}</span>
                        <code className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {s.section_key}
                        </code>
                        {!s.configured && (
                          <Badge variant="outline" className="text-[10px]">
                            default
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{s.hides}</p>
                      {s.updated_at && (
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          Updated {new Date(s.updated_at).toLocaleString()}
                        </p>
                      )}
                    </div>
                    <StateBadge enabled={s.enabled} />
                  </li>
                ))}
              </ul>
            ) : (
              <div className="p-4 text-xs text-muted-foreground">No named sub-sections.</div>
            )}
          </section>
        ))}
        {!q.isLoading && pages.length === 0 && (
          <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
            No matches.
          </div>
        )}
      </div>
    </div>
  );
}
