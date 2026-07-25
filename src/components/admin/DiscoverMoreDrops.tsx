import { useState, useMemo } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import { Search, Loader2, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  previewDropCandidates,
  importDropCandidates,
} from "@/lib/dropped-domains.functions";

type Candidate = {
  domain: string;
  tld: string;
  length: number;
  score: number;
  is_dictionary_word: boolean;
  already_imported: boolean;
};

export function DiscoverMoreDrops({ onImported }: { onImported?: () => void }) {
  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [hideExisting, setHideExisting] = useState(true);

  const previewFn = useServerFn(previewDropCandidates);
  const importFn = useServerFn(importDropCandidates);

  const preview = useMutation({
    mutationFn: async () => previewFn({ data: undefined as never }),
    onSuccess: (res: {
      candidates: Candidate[];
      total: number;
      new_count: number;
      scanned: number;
    }) => {
      setCandidates(res.candidates);
      setSelected(new Set());
      toast.success(
        `Scanned ${res.scanned} · Found ${res.total} candidates · ${res.new_count} new`,
      );
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Scan failed"),
  });

  const importer = useMutation({
    mutationFn: async (chosen: Candidate[]) =>
      importFn({
        data: {
          domains: chosen.map((c) => ({
            domain: c.domain,
            tld: c.tld,
            length: c.length,
            score: c.score,
            is_dictionary_word: c.is_dictionary_word,
          })),
        },
      }),
    onSuccess: (res: { imported: number }) => {
      toast.success(`Imported ${res.imported} domain${res.imported === 1 ? "" : "s"}`);
      setSelected(new Set());
      if (candidates) {
        // Mark them as already_imported so the UI reflects state.
        const importedSet = new Set(Array.from(selected));
        setCandidates(
          candidates.map((c) =>
            importedSet.has(c.domain) ? { ...c, already_imported: true } : c,
          ),
        );
      }
      onImported?.();
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Import failed"),
  });

  const filtered = useMemo(() => {
    if (!candidates) return [];
    const q = query.trim().toLowerCase();
    return candidates.filter((c) => {
      if (hideExisting && c.already_imported) return false;
      if (q && !c.domain.includes(q)) return false;
      return true;
    });
  }, [candidates, query, hideExisting]);

  const toggle = (domain: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(domain)) next.delete(domain);
      else next.add(domain);
      return next;
    });
  };

  const selectAllVisible = () => {
    const eligible = filtered.filter((c) => !c.already_imported).map((c) => c.domain);
    setSelected(new Set(eligible));
  };

  const chosenRows = candidates
    ? candidates.filter((c) => selected.has(c.domain) && !c.already_imported)
    : [];

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) {
          setCandidates(null);
          setSelected(new Set());
          setQuery("");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" title="Preview all scraped candidates and hand-pick extras to import">
          <Search className="mr-1 h-3 w-3" />
          Discover more drops
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Discover more dropped domains</DialogTitle>
          <DialogDescription>
            Re-scrape the drop sources and preview every candidate — including
            those the automated 500-cap would skip. Pick any and import them.
          </DialogDescription>
        </DialogHeader>

        {!candidates ? (
          <div className="flex flex-col items-center gap-3 py-8">
            <p className="text-sm text-muted-foreground text-center">
              Runs a fresh Firecrawl scrape of the daily-drops sources and
              extracts every eligible candidate.
            </p>
            <Button
              onClick={() => preview.mutate()}
              disabled={preview.isPending}
            >
              {preview.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Scanning…
                </>
              ) : (
                <>
                  <Search className="mr-2 h-4 w-4" />
                  Start scan
                </>
              )}
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                placeholder="Filter…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-8 max-w-[220px]"
              />
              <label className="flex items-center gap-1.5 text-xs">
                <Checkbox
                  checked={hideExisting}
                  onCheckedChange={(v) => setHideExisting(v === true)}
                />
                Hide already imported
              </label>
              <span className="ml-auto text-xs text-muted-foreground">
                {filtered.length} shown · {selected.size} selected
              </span>
              <Button size="sm" variant="ghost" onClick={selectAllVisible}>
                Select all visible
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
            </div>

            <div className="max-h-[380px] overflow-y-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted/60 text-xs">
                  <tr>
                    <th className="w-8 p-2"></th>
                    <th className="p-2 text-left">Domain</th>
                    <th className="p-2 text-right">Score</th>
                    <th className="p-2 text-center">Word</th>
                    <th className="p-2 text-center">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-muted-foreground">
                        No candidates match.
                      </td>
                    </tr>
                  )}
                  {filtered.map((c) => (
                    <tr key={c.domain} className="border-t">
                      <td className="p-2 text-center">
                        <Checkbox
                          checked={selected.has(c.domain)}
                          disabled={c.already_imported}
                          onCheckedChange={() => toggle(c.domain)}
                        />
                      </td>
                      <td className="p-2 font-mono">{c.domain}</td>
                      <td className="p-2 text-right tabular-nums">{c.score}</td>
                      <td className="p-2 text-center">
                        {c.is_dictionary_word ? "✓" : ""}
                      </td>
                      <td className="p-2 text-center">
                        {c.already_imported ? (
                          <Badge variant="secondary">Imported</Badge>
                        ) : (
                          <Badge variant="outline">New</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            variant="ghost"
            size="sm"
            disabled={preview.isPending}
            onClick={() => preview.mutate()}
          >
            {preview.isPending ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Search className="mr-1 h-3 w-3" />
            )}
            Re-scan
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Close
            </Button>
            <Button
              disabled={chosenRows.length === 0 || importer.isPending}
              onClick={() => importer.mutate(chosenRows)}
            >
              {importer.isPending ? (
                <>
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  Importing…
                </>
              ) : (
                <>
                  <Download className="mr-1 h-3 w-3" />
                  Import selected ({chosenRows.length})
                </>
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
