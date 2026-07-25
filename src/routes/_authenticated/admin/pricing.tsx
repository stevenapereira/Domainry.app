import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { StevieHeading } from "@/components/site/StevieHeading";
import { FieldTip, HelpTip, PageHelp } from "@/components/admin/HelpTip";
import {
  adminListTiers,
  adminUpsertTier,
  adminDeleteTier,
  type MembershipTier,
} from "@/lib/pricing.functions";

// Human-readable explanations shown next to every field in the tier editor.
// Keep concise — these render inside a small tooltip popover.
const FIELD_HELP: Record<string, string> = {
  slug: "URL-safe identifier used internally (e.g. 'pro'). Cannot be changed after creation because it links Stripe products, webhooks, and existing subscriptions.",
  name: "Display name shown on the /pricing page and in checkout (e.g. 'Professional').",
  price: "Monthly price in US dollars. Set 0 for a free tier. Annual billing is derived automatically on the pricing page.",
  tagline: "Short one-line pitch shown under the tier name on the pricing card (e.g. 'For serious domain investors').",
  closingFee: "Percentage taken from each successful sale, rental, or auction close on this tier. Lower fees are typically reserved for higher-priced tiers.",
  maxListings: "How many active listings a member on this tier can have at once. Leave blank for unlimited.",
  sortOrder: "Controls the left-to-right order on the pricing page. Lower numbers appear first.",
  canSell: "Allow members on this tier to list domains for outright sale.",
  canRent: "Allow members on this tier to list domains for monthly rental.",
  canAuction: "Allow members on this tier to run timed auctions (3/7/14 day durations).",
  showInBrowse: "Include this tier's listings in the public /browse marketplace results.",
  showOnHome: "Feature this tier's listings in curated slots on the home page.",
  prioritySupport: "Members get faster response times from support and a priority inbox routing tag.",
  editorialCuration: "Our editors hand-pick domains from this tier to feature in home-page slots, drops highlights, and newsletters. Great for maximising visibility.",
  verifiedBadge: "Adds a 'Verified seller' checkmark next to the member's name and on their listings, which increases buyer trust.",
  mostPopular: "Shows a highlighted 'Most popular' ribbon on this tier's pricing card to steer visitors toward it. Only one tier should be marked at a time.",
  published: "When off, the tier is hidden from /pricing and cannot be purchased, but existing subscribers keep their benefits.",
  bullets: "Extra selling points listed on the pricing card, one per line. These appear below the auto-generated capability list.",
};

// Local alias so existing call sites (<FieldLabel help="…">Label</FieldLabel>)
// keep working while delegating to the hardened shared helper.
function FieldLabel({
  children,
  help,
  htmlFor,
}: {
  children: React.ReactNode;
  help: string;
  htmlFor?: string;
}) {
  return <FieldTip label={children} help={help} htmlFor={htmlFor} />;
}

export const Route = createFileRoute("/_authenticated/admin/pricing")({
  beforeLoad: ({ context }) => {
    if (!context.access?.isAdmin) throw redirect({ to: "/admin/audit" });
  },
  head: () => ({ meta: [{ title: "Pricing & tiers — Domainry admin" }, { name: "robots", content: "noindex" }] }),
  component: PricingAdmin,
});

type Draft = Omit<MembershipTier, "id"> & { id?: string };

function emptyDraft(sort_order = 100): Draft {
  return {
    slug: "",
    name: "",
    tagline: "",
    price_cents: 0,
    closing_fee_bps: 1000,
    can_sell: true,
    can_rent: true,
    can_auction: true,
    show_in_browse: true,
    show_on_home: false,
    max_active_listings: null,
    perk_priority_support: false,
    perk_editorial_curation: false,
    perk_verified_badge: false,
    feature_bullets: [],
    most_popular: false,
    sort_order,
    published: true,
  };
}

function PricingAdmin() {
  const qc = useQueryClient();
  const list = useServerFn(adminListTiers);
  const upsert = useServerFn(adminUpsertTier);
  const del = useServerFn(adminDeleteTier);

  const { data: tiers = [], isLoading } = useQuery({
    queryKey: ["admin", "membership_tiers"],
    queryFn: () => list(),
  });

  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [newDraft, setNewDraft] = useState<Draft | null>(null);

  const draftFor = (t: MembershipTier): Draft => drafts[t.id] ?? { ...t };
  const patch = (id: string, changes: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [id]: { ...(d[id] ?? tiers.find((t) => t.id === id)!), ...changes } }));

  const upsertMut = useMutation({
    mutationFn: (d: Draft) => upsert({ data: d as never }),
    onSuccess: async () => {
      toast.success("Tier saved");
      setNewDraft(null);
      setDrafts({});
      await qc.invalidateQueries({ queryKey: ["admin", "membership_tiers"] });
      await qc.invalidateQueries({ queryKey: ["pricing", "tiers"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Save failed"),
  });

  const delMut = useMutation({
    mutationFn: (id: string) => del({ data: { id } }),
    onSuccess: async () => {
      toast.success("Tier deleted");
      await qc.invalidateQueries({ queryKey: ["admin", "membership_tiers"] });
      await qc.invalidateQueries({ queryKey: ["pricing", "tiers"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Delete failed"),
  });

  return (
    <div className="container max-w-5xl py-10">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-brass">Admin</p>
          <div className="flex items-center gap-1"><StevieHeading as="h1" title="Membership tiers" className="mt-2 text-3xl" /><PageHelp>Configure the plans shown on /pricing — capabilities, closing fee, placement, and perks. Hover any field for details.</PageHelp></div>
          <p className="mt-1 text-sm text-muted-foreground">
            Configure the plans shown on <code>/pricing</code>. Toggle capabilities, closing fee, and placement.
          </p>
        </div>
        {!newDraft && (
          <Button onClick={() => setNewDraft(emptyDraft((tiers.at(-1)?.sort_order ?? 100) + 10))}>
            <Plus className="mr-2 h-4 w-4" /> Add tier
          </Button>
        )}
      </header>

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="space-y-4">
          {newDraft && (
            <TierEditor
              draft={newDraft}
              onChange={(c) => setNewDraft((d) => ({ ...(d ?? emptyDraft()), ...c }))}
              onSave={() => upsertMut.mutate(newDraft)}
              onCancel={() => setNewDraft(null)}
              saving={upsertMut.isPending}
              isNew
            />
          )}
          {tiers.map((t) => (
            <TierEditor
              key={t.id}
              draft={draftFor(t)}
              onChange={(c) => patch(t.id, c)}
              onSave={() => upsertMut.mutate(draftFor(t))}
              onDelete={() => {
                if (confirm(`Delete ${t.name}?`)) delMut.mutate(t.id);
              }}
              saving={upsertMut.isPending}
              deleting={delMut.isPending}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TierEditor({
  draft,
  onChange,
  onSave,
  onDelete,
  onCancel,
  saving,
  deleting,
  isNew,
}: {
  draft: Draft;
  onChange: (c: Partial<Draft>) => void;
  onSave: () => void;
  onDelete?: () => void;
  onCancel?: () => void;
  saving?: boolean;
  deleting?: boolean;
  isNew?: boolean;
}) {
  return (
    <div className="rounded-lg border bg-card p-5">
      <div className="grid gap-4 md:grid-cols-3">
        {/* HelpTip brings its own TooltipProvider so no wrapper is needed. */}
          <div>
            <FieldLabel help={FIELD_HELP.slug}>Slug</FieldLabel>
            <Input value={draft.slug} onChange={(e) => onChange({ slug: e.target.value })} disabled={!isNew} />
          </div>
          <div>
            <FieldLabel help={FIELD_HELP.name}>Name</FieldLabel>
            <Input value={draft.name} onChange={(e) => onChange({ name: e.target.value })} />
          </div>
          <div>
            <FieldLabel help={FIELD_HELP.price}>Price (USD/mo)</FieldLabel>
            <Input
              type="number"
              min={0}
              step={1}
              value={(draft.price_cents / 100).toString()}
              onChange={(e) => onChange({ price_cents: Math.round(Number(e.target.value) * 100) })}
            />
          </div>
          <div className="md:col-span-2">
            <FieldLabel help={FIELD_HELP.tagline}>Tagline</FieldLabel>
            <Input value={draft.tagline ?? ""} onChange={(e) => onChange({ tagline: e.target.value })} />
          </div>
          <div>
            <FieldLabel help={FIELD_HELP.closingFee}>Closing fee (%)</FieldLabel>
            <Input
              type="number"
              min={0}
              max={50}
              step={0.1}
              value={(draft.closing_fee_bps / 100).toString()}
              onChange={(e) => onChange({ closing_fee_bps: Math.round(Number(e.target.value) * 100) })}
            />
          </div>
          <div>
            <FieldLabel help={FIELD_HELP.maxListings}>Max active listings (blank = unlimited)</FieldLabel>
            <Input
              type="number"
              min={0}
              value={draft.max_active_listings ?? ""}
              onChange={(e) =>
                onChange({
                  max_active_listings: e.target.value === "" ? null : Math.max(0, Math.floor(Number(e.target.value))),
                })
              }
            />
          </div>
          <div>
            <FieldLabel help={FIELD_HELP.sortOrder}>Sort order</FieldLabel>
            <Input
              type="number"
              value={draft.sort_order}
              onChange={(e) => onChange({ sort_order: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="mt-4 grid gap-2 md:grid-cols-3">
          <ToggleRow label="Can sell" help={FIELD_HELP.canSell} checked={draft.can_sell} onChange={(v) => onChange({ can_sell: v })} />
          <ToggleRow label="Can rent" help={FIELD_HELP.canRent} checked={draft.can_rent} onChange={(v) => onChange({ can_rent: v })} />
          <ToggleRow label="Can auction" help={FIELD_HELP.canAuction} checked={draft.can_auction} onChange={(v) => onChange({ can_auction: v })} />
          <ToggleRow label="Show in Browse" help={FIELD_HELP.showInBrowse} checked={draft.show_in_browse} onChange={(v) => onChange({ show_in_browse: v })} />
          <ToggleRow label="Show on Home" help={FIELD_HELP.showOnHome} checked={draft.show_on_home} onChange={(v) => onChange({ show_on_home: v })} />
          <ToggleRow label="Priority support" help={FIELD_HELP.prioritySupport} checked={draft.perk_priority_support} onChange={(v) => onChange({ perk_priority_support: v })} />
          <ToggleRow label="Editorial curation" help={FIELD_HELP.editorialCuration} checked={draft.perk_editorial_curation} onChange={(v) => onChange({ perk_editorial_curation: v })} />
          <ToggleRow label="Verified badge" help={FIELD_HELP.verifiedBadge} checked={draft.perk_verified_badge} onChange={(v) => onChange({ perk_verified_badge: v })} />
          <ToggleRow label="Most popular" help={FIELD_HELP.mostPopular} checked={draft.most_popular} onChange={(v) => onChange({ most_popular: v })} />
          <ToggleRow label="Published" help={FIELD_HELP.published} checked={draft.published} onChange={(v) => onChange({ published: v })} />
        </div>

        <div className="mt-4">
          <FieldLabel help={FIELD_HELP.bullets}>Extra feature bullets (one per line)</FieldLabel>
          <Textarea
            rows={3}
            value={draft.feature_bullets.join("\n")}
            onChange={(e) => onChange({ feature_bullets: e.target.value.split("\n").map((l) => l.trim()).filter(Boolean) })}
          />
        </div>

        <div className="mt-4 flex justify-end gap-2">
          {onCancel && (
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          )}
          {onDelete && (
            <Button variant="destructive" onClick={onDelete} disabled={deleting}>
              <Trash2 className="mr-2 h-4 w-4" /> Delete
            </Button>
          )}
          <Button onClick={onSave} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
      </div>
    </div>
  );
}

function ToggleRow({ label, help, checked, onChange }: { label: string; help: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between rounded-md border bg-background px-3 py-2">
      <div className="flex items-center gap-1.5">
        <span className="text-sm">{label}</span>
        <HelpTip ariaLabel={`Help for ${label}`}>{help}</HelpTip>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
