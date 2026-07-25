import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, ArrowRight, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  upsertRedirect,
  deleteRedirect,
  listRedirects,
  type PathRedirect,
} from "@/lib/redirects.functions";

export function CreateRedirectButton({
  fromPath,
  suggestedTo,
  label = "Create redirect",
  size = "sm",
}: {
  fromPath: string;
  suggestedTo?: string;
  label?: string;
  size?: "sm" | "default";
}) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(suggestedTo ?? "/");
  const [code, setCode] = useState<301 | 302 | 307 | 308>(301);
  const [note, setNote] = useState("");
  const qc = useQueryClient();
  const upsertFn = useServerFn(upsertRedirect);
  const mut = useMutation({
    mutationFn: () => upsertFn({ data: { from_path: fromPath, to_path: to, code, note: note || null } }),
    onSuccess: () => {
      toast.success(`Redirect saved: ${fromPath} → ${to}`);
      qc.invalidateQueries({ queryKey: ["admin", "redirects"] });
      setOpen(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size={size} variant="outline" className="gap-1">
          <Plus className="h-3.5 w-3.5" /> {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create redirect</DialogTitle>
          <DialogDescription>
            Send visitors hitting a broken URL to the right destination.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div>
            <Label>From</Label>
            <Input value={fromPath} readOnly className="font-mono" />
          </div>
          <div>
            <Label>To</Label>
            <Input
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="/somewhere"
              className="font-mono"
              autoFocus
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Type</Label>
              <Select value={String(code)} onValueChange={(v) => setCode(Number(v) as 301)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="301">301 Permanent</SelectItem>
                  <SelectItem value="302">302 Temporary</SelectItem>
                  <SelectItem value="307">307 Temporary (preserve method)</SelectItem>
                  <SelectItem value="308">308 Permanent (preserve method)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Note (optional)</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why?" />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={() => mut.mutate()} disabled={mut.isPending || !to.trim()}>
            {mut.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save redirect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RedirectsPanel() {
  const listFn = useServerFn(listRedirects);
  const deleteFn = useServerFn(deleteRedirect);
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["admin", "redirects"],
    queryFn: () => listFn(),
  });
  const del = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Redirect removed");
      qc.invalidateQueries({ queryKey: ["admin", "redirects"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rows = (data ?? []) as PathRedirect[];

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h3 className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          Active redirects ({rows.length})
        </h3>
        {isLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      </div>
      {rows.length === 0 && !isLoading ? (
        <p className="p-4 text-center text-xs text-muted-foreground">No redirects yet.</p>
      ) : (
        <ul className="divide-y">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-2 px-4 py-2 text-xs">
              <span className="font-mono truncate max-w-[220px]">{r.from_path}</span>
              <ArrowRight className="h-3 w-3 text-muted-foreground" />
              <span className="font-mono truncate max-w-[220px] text-foreground">{r.to_path}</span>
              <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{r.code}</span>
              <span className="ml-auto tabular-nums text-muted-foreground">{r.hit_count} hits</span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => del.mutate(r.id)}
                disabled={del.isPending}
                aria-label="Delete redirect"
              >
                {del.variables === r.id && del.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <span className="sr-only"><X /></span>
    </div>
  );
}
