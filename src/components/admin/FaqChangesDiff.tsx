import { Badge } from "@/components/ui/badge";

export type FaqAuditAction =
  | "faq.create"
  | "faq.update"
  | "faq.delete"
  | "faq.reorder"
  | "faq.revert";

type Changed = Record<string, { from: unknown; to: unknown }>;

type Details = {
  changed?: Changed;
  question?: string;
  published?: boolean;
  sort_order?: number;
  from?: string[];
  to?: string[];
  reverted_audit_id?: string;
} & Record<string, unknown>;

const FIELD_LABELS: Record<string, string> = {
  question: "Question",
  answer: "Answer",
  sort_order: "Sort order",
  published: "Published",
};

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "string") return v;
  return JSON.stringify(v, null, 2);
}

function ValueBlock({
  label,
  tone,
  value,
}: {
  label: string;
  tone: "removed" | "added" | "neutral";
  value: unknown;
}) {
  const toneClasses =
    tone === "removed"
      ? "border-destructive/40 bg-destructive/5 text-foreground"
      : tone === "added"
        ? "border-emerald-500/40 bg-emerald-500/5 text-foreground"
        : "border-border bg-muted/40 text-foreground";
  return (
    <div className={`rounded-md border p-3 ${toneClasses}`}>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
        {label}
      </div>
      <pre className="text-xs whitespace-pre-wrap break-words font-mono">
        {formatValue(value)}
      </pre>
    </div>
  );
}

function FieldDiff({ field, from, to }: { field: string; from: unknown; to: unknown }) {
  return (
    <div className="border rounded-lg p-3 space-y-2">
      <div className="flex items-center gap-2">
        <span className="font-medium text-sm">{FIELD_LABELS[field] ?? field}</span>
        <Badge variant="outline" className="text-[10px]">changed</Badge>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <ValueBlock label="Before" tone="removed" value={from} />
        <ValueBlock label="After" tone="added" value={to} />
      </div>
    </div>
  );
}

export function FaqChangesDiff({
  action,
  details,
}: {
  action: FaqAuditAction | string;
  details: Details | null;
}) {
  if (!details) {
    return <p className="text-sm text-muted-foreground">No details recorded.</p>;
  }

  if (action === "faq.create") {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">FAQ created with:</p>
        <div className="grid gap-2 md:grid-cols-2">
          <ValueBlock label="Question" tone="added" value={details.question} />
          <ValueBlock label="Published" tone="added" value={details.published} />
          <ValueBlock label="Sort order" tone="added" value={details.sort_order} />
        </div>
      </div>
    );
  }

  if (action === "faq.delete") {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">FAQ deleted:</p>
        <ValueBlock label="Question" tone="removed" value={details.question} />
      </div>
    );
  }

  if (action === "faq.reorder") {
    const from = details.from ?? [];
    const to = details.to ?? [];
    const moved = new Set<string>();
    to.forEach((id, i) => {
      if (from[i] !== id) moved.add(id);
    });
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Order changed. {moved.size} of {to.length} moved.
        </p>
        <div className="grid gap-2 md:grid-cols-2">
          <div className="rounded-md border p-3 bg-destructive/5 border-destructive/40">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-2">Before</div>
            <ol className="text-xs font-mono space-y-1 list-decimal list-inside">
              {from.map((id) => (
                <li key={`f-${id}`} className={moved.has(id) ? "opacity-90" : "opacity-60"}>
                  {id.slice(0, 8)}
                </li>
              ))}
            </ol>
          </div>
          <div className="rounded-md border p-3 bg-emerald-500/5 border-emerald-500/40">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-2">After</div>
            <ol className="text-xs font-mono space-y-1 list-decimal list-inside">
              {to.map((id) => (
                <li key={`t-${id}`} className={moved.has(id) ? "font-semibold" : "opacity-60"}>
                  {id.slice(0, 8)}
                  {moved.has(id) && (
                    <Badge variant="outline" className="ml-2 text-[10px]">moved</Badge>
                  )}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    );
  }

  // faq.update and faq.revert both carry `changed`
  const changed = details.changed ?? {};
  const keys = Object.keys(changed);
  if (keys.length === 0) {
    return <p className="text-sm text-muted-foreground">No field-level changes recorded.</p>;
  }
  return (
    <div className="space-y-3">
      {action === "faq.revert" && details.reverted_audit_id && (
        <p className="text-xs text-muted-foreground">
          Reverted audit entry <span className="font-mono">{String(details.reverted_audit_id).slice(0, 8)}</span>.
        </p>
      )}
      <div className="space-y-3">
        {keys.map((k) => (
          <FieldDiff key={k} field={k} from={changed[k].from} to={changed[k].to} />
        ))}
      </div>
    </div>
  );
}
