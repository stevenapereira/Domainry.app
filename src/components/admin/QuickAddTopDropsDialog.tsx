import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles, Loader2, Plus, GripVertical, ArrowUp, ArrowDown, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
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
  adminListTopDropsForBanner,
  adminAppendTopDropsToBanner,
  type QuickDropCandidate,
} from "@/lib/homepage-banner.functions";

export function QuickAddTopDropsDialog() {
  const [open, setOpen] = useState(false);
  // Ordered list of selected domains — order here becomes banner sort_order.
  const [selectedOrder, setSelectedOrder] = useState<string[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [duration, setDuration] = useState(7);
  const [glow, setGlow] = useState(true);
  const [limit, setLimit] = useState(20);

  const listFn = useServerFn(adminListTopDropsForBanner);
  const appendFn = useServerFn(adminAppendTopDropsToBanner);
  const qc = useQueryClient();

  const topDrops = useQuery({
    queryKey: ["admin", "banner", "top-drops", limit],
    queryFn: () => listFn({ data: { limit } }),
    enabled: open,
  });

  const append = useMutation({
    mutationFn: (domains: string[]) =>
      appendFn({ data: { domains, duration_days: duration, glow } }),
    onSuccess: (res) => {
      const parts: string[] = [`Added ${res.inserted} slot${res.inserted === 1 ? "" : "s"}`];
      if (res.skipped_duplicate) parts.push(`${res.skipped_duplicate} already on banner`);
      if (res.skipped_not_found) parts.push(`${res.skipped_not_found} not found`);
      toast.success(parts.join(" · "));
      setSelectedOrder([]);
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner", "top-drops"] });
      setOpen(false);
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Failed to add slots"),
  });

  const rows: QuickDropCandidate[] = topDrops.data ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => r.domain.toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  const selectedSet = useMemo(() => new Set(selectedOrder), [selectedOrder]);

  const toggle = (d: string) =>
    setSelectedOrder((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d],
    );

  const selectAllEligible = () =>
    setSelectedOrder((prev) => {
      const eligible = filtered.filter((r) => !r.already_on_banner).map((r) => r.domain);
      const merged = [...prev];
      for (const d of eligible) if (!merged.includes(d)) merged.push(d);
      return merged;
    });

  const move = (from: number, to: number) => {
    setSelectedOrder((prev) => {
      if (to < 0 || to >= prev.length || from === to) return prev;
      const next = prev.slice();
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  const onDragStart = (i: number) => (e: React.DragEvent) => {
    setDragIndex(i);
    e.dataTransfer.effectAllowed = "move";
    // Firefox needs data set for drag to fire.
    try {
      e.dataTransfer.setData("text/plain", String(i));
    } catch {
      /* ignore */
    }
  };
  const onDragOver = (i: number) => (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (overIndex !== i) setOverIndex(i);
  };
  const onDrop = (i: number) => (e: React.DragEvent) => {
    e.preventDefault();
    if (dragIndex !== null && dragIndex !== i) move(dragIndex, i);
    setDragIndex(null);
    setOverIndex(null);
  };
  const onDragEnd = () => {
    setDragIndex(null);
    setOverIndex(null);
  };

  const candidateMap = useMemo(() => {
    const m = new Map<string, QuickDropCandidate>();
    for (const r of rows) m.set(r.domain, r);
    return m;
  }, [rows]);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) {
          setSelectedOrder([]);
          setQuery("");
          setDragIndex(null);
          setOverIndex(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          title="Pick top drops and append them as new banner slots"
        >
          <Sparkles className="mr-1 h-4 w-4" />
          Quick add top drops
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Quick add top drops to banner</DialogTitle>
          <DialogDescription>
            Pick from the highest-scored approved drops, drag to reorder, then
            append them as new active slots. Existing slots are left in place.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[180px]">
            <Label htmlFor="qatd-filter" className="text-xs">Filter</Label>
            <Input
              id="qatd-filter"
              placeholder="Search…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-8"
            />
          </div>
          <div>
            <Label htmlFor="qatd-limit" className="text-xs">Show top</Label>
            <Input
              id="qatd-limit"
              type="number"
              min={5}
              max={50}
              value={limit}
              onChange={(e) => setLimit(Math.max(5, Math.min(50, Number(e.target.value) || 20)))}
              className="h-8 w-20"
            />
          </div>
          <div>
            <Label htmlFor="qatd-days" className="text-xs">Duration (days)</Label>
            <Input
              id="qatd-days"
              type="number"
              min={1}
              max={30}
              value={duration}
              onChange={(e) => setDuration(Math.max(1, Math.min(30, Number(e.target.value) || 7)))}
              className="h-8 w-20"
            />
          </div>
          <label className="flex items-center gap-1.5 text-xs pb-1">
            <Checkbox checked={glow} onCheckedChange={(v) => setGlow(v === true)} />
            Glow
          </label>
        </div>

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {filtered.length} shown · {selectedOrder.length} selected
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={selectAllEligible}>
              Select all eligible
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedOrder([])}>
              Clear
            </Button>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-[1fr_260px]">
          <div className="max-h-[380px] overflow-y-auto rounded-md border">
            {topDrops.isLoading ? (
              <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading top drops…
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted/60 text-xs">
                  <tr>
                    <th className="w-8 p-2"></th>
                    <th className="p-2 text-left">Domain</th>
                    <th className="p-2 text-right">Score</th>
                    <th className="p-2 text-center">Premium</th>
                    <th className="p-2 text-center">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-muted-foreground">
                        No candidates.
                      </td>
                    </tr>
                  )}
                  {filtered.map((c) => (
                    <tr key={c.domain} className="border-t">
                      <td className="p-2 text-center">
                        <Checkbox
                          checked={selectedSet.has(c.domain)}
                          disabled={c.already_on_banner}
                          onCheckedChange={() => toggle(c.domain)}
                        />
                      </td>
                      <td className="p-2 font-mono">{c.domain}</td>
                      <td className="p-2 text-right tabular-nums">{c.score ?? "—"}</td>
                      <td className="p-2 text-center">
                        {c.is_premium ? (
                          <Badge variant="secondary">
                            {c.premium_price_usd ? `$${c.premium_price_usd}` : "Premium"}
                          </Badge>
                        ) : (
                          ""
                        )}
                      </td>
                      <td className="p-2 text-center">
                        {c.already_on_banner ? (
                          <Badge variant="outline">On banner</Badge>
                        ) : (
                          <Badge>New</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="rounded-md border">
            <div className="flex items-center justify-between border-b bg-muted/60 px-2 py-1.5 text-xs">
              <span className="font-medium">Selected order</span>
              <span className="text-muted-foreground">
                {selectedOrder.length === 0
                  ? "drag to reorder"
                  : `top → bottom = banner order`}
              </span>
            </div>
            {selectedOrder.length === 0 ? (
              <p className="p-4 text-xs text-muted-foreground">
                Tick candidates on the left. They will appear here in the order
                they'll be appended to the banner.
              </p>
            ) : (
              <ol
                className="max-h-[340px] overflow-y-auto p-1"
                onDragEnd={onDragEnd}
              >
                {selectedOrder.map((d, i) => {
                  const info = candidateMap.get(d);
                  const isDragging = dragIndex === i;
                  const isOver = overIndex === i && dragIndex !== null && dragIndex !== i;
                  return (
                    <li
                      key={d}
                      draggable
                      onDragStart={onDragStart(i)}
                      onDragOver={onDragOver(i)}
                      onDrop={onDrop(i)}
                      className={[
                        "flex items-center gap-1 rounded px-1.5 py-1 text-xs",
                        isDragging ? "opacity-40" : "",
                        isOver ? "bg-primary/10 outline outline-1 outline-primary" : "hover:bg-muted/60",
                      ].join(" ")}
                    >
                      <GripVertical
                        className="h-3.5 w-3.5 cursor-grab text-muted-foreground active:cursor-grabbing"
                        aria-hidden
                      />
                      <span className="w-5 tabular-nums text-muted-foreground">
                        {i + 1}.
                      </span>
                      <span className="flex-1 truncate font-mono" title={d}>
                        {d}
                      </span>
                      {info?.is_premium && (
                        <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                          P
                        </Badge>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-5 w-5"
                        disabled={i === 0}
                        onClick={() => move(i, i - 1)}
                        aria-label={`Move ${d} up`}
                      >
                        <ArrowUp className="h-3 w-3" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-5 w-5"
                        disabled={i === selectedOrder.length - 1}
                        onClick={() => move(i, i + 1)}
                        aria-label={`Move ${d} down`}
                      >
                        <ArrowDown className="h-3 w-3" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-5 w-5"
                        onClick={() => toggle(d)}
                        aria-label={`Remove ${d}`}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" size="sm" onClick={() => topDrops.refetch()}>
            Refresh
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={selectedOrder.length === 0 || append.isPending}
              onClick={() => append.mutate(selectedOrder)}
            >
              {append.isPending ? (
                <>
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                  Adding…
                </>
              ) : (
                <>
                  <Plus className="mr-1 h-4 w-4" />
                  Add {selectedOrder.length || ""} to banner
                </>
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
