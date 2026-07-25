import { Badge } from "@/components/ui/badge";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Trash2, Plus, CalendarIcon, Lock, Sparkles, Link2, Loader2, AlertCircle, RefreshCw } from "lucide-react";
import { format } from "date-fns";
import type { DateRange } from "react-day-picker";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  adminActivateDropsTakeover,
  adminAdjustPaidSlotEnd,
  adminDeactivateDropsTakeover,
  adminDeleteBannerSlot,
  adminPublishBannerSlotNow,
  adminPublishAllBannerSlotsNow,
  adminGetPublishAllUndoState,
  adminUndoPublishAllBannerSlots,
  adminDeletePaidSlotAudited,
  adminDeleteSimulatorPreset,
  adminGetBannerSettings,
  adminGetDropsTakeoverState,
  adminGetDropsTakeoverSchedule,
  adminListDropsTakeoverLog,
  adminPreviewDropsTakeover,
  adminSetDropsTakeoverSchedule,
  adminUndoDropsTakeover,
  adminListBannerSlots,
  adminListPaidSlotAudit,
  adminListRotationAudit,
  adminListSimulatorPresets,
  adminSaveSimulatorPreset,
  adminSetBannerSettings,
  adminSnapshotRotation,
  adminUpsertBannerSlot,
  type BannerRotationAuditEntry,
  type BannerSlot,
  type BannerStatus,
  type PaidSlotAuditEntry,
  applyRotationRules,
  describeRotationFallback,
  type RotationMode,
  type SimulatorPreset,
  type SimulatorPresetPayload,
} from "@/lib/homepage-banner.functions";
import { listDroppedDomains } from "@/lib/dropped-domains.functions";
import { suggestListings } from "@/lib/marketplace.functions";
import { BannerStrip } from "@/components/site/TopBanner";
import { cn } from "@/lib/utils";
import { PageHelp } from "@/components/admin/HelpTip";
import { BannerSlotAnalyticsPanel } from "@/components/admin/BannerSlotAnalyticsPanel";
import { BannerContrastDiagnosticsPanel } from "@/components/admin/BannerContrastDiagnosticsPanel";
import { QuickAddTopDropsDialog } from "@/components/admin/QuickAddTopDropsDialog";

import { AdminErrorBoundary } from "@/components/admin/AdminErrorBoundary";
import { AdminErrorFallback } from "@/components/admin/AdminErrorFallback";
import { useRouter } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/admin/homepage-banner")({
  head: () => ({ meta: [{ title: "Top banner — Domainry admin" }] }),
  component: HomepageBannerAdmin,
  errorComponent: ({ error, reset }) => {
    // Route-level boundary: catches crashes from loaders, providers, and any
    // uncaught render error inside the admin banner tree so the user sees an
    // inline message with retry instead of a fully blank page.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const router = useRouter();
    return (
      <div className="container mx-auto p-6">
        <AdminErrorFallback
          error={error}
          title="The homepage banner admin failed to render"
          reset={() => {
            router.invalidate();
            reset();
          }}
        />
      </div>
    );
  },
});

const STYLES = [
  { value: "ticker", label: "Ticker tape (auto-scroll)" },
  { value: "marquee", label: "Centered marquee (crossfade)" },
  { value: "split", label: "Split (promoted | drops)" },
  { value: "stack", label: "Stacked pills (horizontal scroll)" },
] as const;

function emptySlot(): Partial<BannerSlot> {
  const now = new Date();
  const in7 = new Date(now.getTime() + 7 * 86400_000);
  return {
    domain: "",
    label_kind: "buy",
    label_price: null,
    currency: "USD",
    cta_url: "",
    starts_at: now.toISOString(),
    ends_at: in7.toISOString(),
    is_paid: false,
    glow: true,
    sort_order: 0,
    source: "listing",
    color_source: "auto",
    brand_color: null,
    logo_url: null,
    duration_days: 7,
    status: "active",
    listing_id: null,
    account_name: null,
    account_number: null,
  };
}

// Cool, on-brand phrases used as the domain label for empty advertising slots.
// Rotated randomly each time an admin adds an "Advert slot".
const ADVERT_PHRASES = [
  "Advertise here",
  "Your brand, front row",
  "Rent this spotlight",
  "Buy this space",
  "Marquee slot open",
  "Claim this stage",
  "Sponsor this ticker",
  "Your name in lights",
  "Prime shelf — vacant",
  "Featured spot available",
];

// Curated jewel-tone palette that reads well on both light and dark banners.
const ADVERT_COLORS = [
  "#7c3aed", // violet
  "#db2777", // pink
  "#059669", // emerald
  "#ea580c", // amber-orange
  "#0891b2", // cyan
  "#dc2626", // red
  "#4338ca", // indigo
  "#65a30d", // lime
  "#c026d3", // fuchsia
  "#0284c7", // sky
];

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** Return `count` unique random items from `arr` (falls back to random if count > length). */
function pickUnique<T>(arr: readonly T[], count: number): T[] {
  const pool = [...arr];
  const out: T[] = [];
  while (out.length < count) {
    if (pool.length === 0) {
      out.push(pick(arr));
    } else {
      const idx = Math.floor(Math.random() * pool.length);
      out.push(pool.splice(idx, 1)[0]);
    }
  }
  return out;
}


/** Build a ready-to-save advertising slot with a random colour, glow, and phrase. */
function randomAdvertSlot(
  existingCount: number,
  overrides: { phrase?: string; color?: string } = {},
): Partial<BannerSlot> {
  const now = new Date();
  const in30 = new Date(now.getTime() + 30 * 86400_000);
  return {
    domain: overrides.phrase ?? pick(ADVERT_PHRASES),
    label_kind: null,
    label_price: null,
    currency: "USD",
    cta_url: "/pricing#banner",
    starts_at: now.toISOString(),
    ends_at: in30.toISOString(),
    is_paid: false,
    glow: Math.random() < 0.5,
    sort_order: existingCount + 1,
    source: "manual",
    color_source: "custom",
    brand_color: overrides.color ?? pick(ADVERT_COLORS),
    logo_url: null,
    duration_days: 30,
    status: "active",
    listing_id: null,
    account_name: null,
    account_number: null,
  };
}

/** Return colours from ADVERT_COLORS excluding any already in use; falls back to the full palette. */
function availableColors(usedColors: readonly string[]): readonly string[] {
  const used = new Set(usedColors.map((c) => c.toLowerCase()));
  const remaining = ADVERT_COLORS.filter((c) => !used.has(c.toLowerCase()));
  return remaining.length > 0 ? remaining : ADVERT_COLORS;
}

/** Build a batch of advert slots with colours distinct from existing slots and each other. */
function buildAdvertSlotBatch(
  existingCount: number,
  count: number,
  usedColors: readonly string[] = [],
): Partial<BannerSlot>[] {
  const phrases = pickUnique(ADVERT_PHRASES, count);
  const colors = pickUnique(availableColors(usedColors), count);
  return Array.from({ length: count }, (_, i) =>
    randomAdvertSlot(existingCount + i, { phrase: phrases[i], color: colors[i] }),
  );
}

/** Fill in required BannerSlot fields on a partial advert-slot payload for preview rendering only. */
function toPreviewSlot(p: Partial<BannerSlot>): BannerSlot {
  const now = new Date().toISOString();
  return {
    id: p.id ?? `preview-${Math.random().toString(36).slice(2)}`,
    domain: p.domain ?? "Advertise here",
    label_price: p.label_price ?? null,
    currency: p.currency ?? "USD",
    label_kind: p.label_kind ?? null,
    cta_url: p.cta_url ?? "/pricing#banner",
    starts_at: p.starts_at ?? now,
    ends_at: p.ends_at ?? now,
    is_paid: !!p.is_paid,
    glow: !!p.glow,
    sort_order: p.sort_order ?? 0,
    source: p.source ?? "manual",
    logo_url: p.logo_url ?? null,
    brand_color: p.brand_color ?? null,
    color_source: p.color_source ?? "custom",
    duration_days: p.duration_days ?? null,
    status: p.status ?? "active",
    listing_id: p.listing_id ?? null,
    account_name: p.account_name ?? null,
    account_number: p.account_number ?? null,
  };
}





function HomepageBannerAdmin() {
  const qc = useQueryClient();
  const slots = useQuery({ queryKey: ["admin", "banner-slots"], queryFn: () => adminListBannerSlots() });
  const settings = useQuery({ queryKey: ["admin", "banner-settings"], queryFn: () => adminGetBannerSettings() });

  const [editing, setEditing] = useState<Partial<BannerSlot> | null>(null);
  const [disabledPathsText, setDisabledPathsText] = useState<string | null>(null);
  const [previewVariant, setPreviewVariant] = useState<
    "ticker" | "marquee" | "split" | "stack" | null
  >(null);
  const [previewLayout, setPreviewLayout] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [previewPage, setPreviewPage] = useState<"home" | "browse" | "drops" | "detail">("home");
  const [previewDemo, setPreviewDemo] = useState(false);
  // Newly-created advert slots to preview before redirecting to purchase.
  const [advertPreview, setAdvertPreview] = useState<BannerSlot[] | null>(null);




  const upsert = useMutation({
    mutationFn: (v: Partial<BannerSlot>) => adminUpsertBannerSlot({ data: v as never }),
    onSuccess: () => {
      toast.success("Saved.");
      setEditing(null);
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["top-banner"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const del = useMutation({
    mutationFn: (id: string) => adminDeleteBannerSlot({ data: { id } }),
    onSuccess: () => {
      toast.success("Deleted.");
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["top-banner"] });
    },
  });

  // ---- Bulk selection ----
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState<null | string>(null);
  const toggleSelected = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const clearSelection = () => setSelectedIds(new Set());
  const [pendingBulk, setPendingBulk] = useState<
    | {
        label: string;
        title: string;
        description: string;
        confirmLabel: string;
        tone: "default" | "destructive";
        run: () => Promise<void> | void;
      }
    | null
  >(null);
  const runBulk = async (
    label: string,
    fn: (slot: BannerSlot) => Promise<unknown>,
    allSlots: BannerSlot[],
  ) => {
    const targets = allSlots.filter((s) => selectedIds.has(s.id));
    if (targets.length === 0) return;
    setBulkBusy(label);
    let ok = 0;
    let fail = 0;
    for (const s of targets) {
      try {
        await fn(s);
        ok += 1;
      } catch (e) {
        fail += 1;
        console.error(`Bulk ${label} failed for ${s.domain}`, e);
      }
    }
    setBulkBusy(null);
    clearSelection();
    qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
    qc.invalidateQueries({ queryKey: ["top-banner"] });
    if (fail === 0) toast.success(`${label}: ${ok} slot${ok === 1 ? "" : "s"} updated.`);
    else toast.error(`${label}: ${ok} succeeded, ${fail} failed.`);
  };
  const publishNow = useMutation({
    mutationFn: (id: string) => adminPublishBannerSlotNow({ data: { id } }),
    onSuccess: () => {
      toast.success("Slot published — live now.");
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["top-banner"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const publishAllUndo = useQuery({
    queryKey: ["admin", "banner-publish-all-undo"],
    queryFn: () => adminGetPublishAllUndoState({}),
    refetchInterval: 15000,
  });
  const [undoNow, setUndoNow] = useState(() => Date.now());
  useEffect(() => {
    if (!publishAllUndo.data?.undo_until) return;
    const id = setInterval(() => setUndoNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [publishAllUndo.data?.undo_until]);
  const undoMsLeft = publishAllUndo.data?.undo_until
    ? Math.max(0, new Date(publishAllUndo.data.undo_until).getTime() - undoNow)
    : 0;
  const undoMmSs = (() => {
    const s = Math.floor(undoMsLeft / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  })();

  const publishAll = useMutation({
    mutationFn: () => adminPublishAllBannerSlotsNow({}),
    onSuccess: (r) => {
      if (r.updated === 0) toast.info("Nothing to publish — every slot is already live.");
      else toast.success(`Published ${r.updated} slot${r.updated === 1 ? "" : "s"} — live now.`);
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["top-banner"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-publish-all-undo"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const undoPublishAll = useMutation({
    mutationFn: () => adminUndoPublishAllBannerSlots({}),
    onSuccess: (r) => {
      toast.success(
        `Undo complete — ${r.restored} slot${r.restored === 1 ? "" : "s"} successfully reverted to previous timing.`,
        { description: "Previous starts_at, ends_at and status have been restored." },
      );

      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["top-banner"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-publish-all-undo"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const saveSettings = useMutation({
    mutationFn: (v: {
      style_variant: string;
      disabled_paths: string[];
      rotation_mode?: "strict" | "best_value" | "paid_first";
      paid_weight?: number;
      free_min_share?: number;
      auto_rotate?: boolean;
      glow_intensity?: number;
    }) => {
      const merged = {
        style_variant: v.style_variant,
        disabled_paths: v.disabled_paths,
        rotation_mode: v.rotation_mode ?? settings.data?.rotation_mode ?? "strict",
        paid_weight: v.paid_weight ?? settings.data?.paid_weight ?? 3,
        free_min_share: v.free_min_share ?? settings.data?.free_min_share ?? 0.25,
        auto_rotate: v.auto_rotate ?? settings.data?.auto_rotate ?? false,
        glow_intensity: v.glow_intensity ?? settings.data?.glow_intensity ?? 1,
      };
      return adminSetBannerSettings({ data: merged as never });
    },
    onSuccess: () => {
      toast.success("Settings saved.");
      setDisabledPathsText(null);
      qc.invalidateQueries({ queryKey: ["admin", "banner-settings"] });
      qc.invalidateQueries({ queryKey: ["top-banner"] });
    },
  });


  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <header>
        <div className="flex items-center gap-1"><h1 className="font-serif text-2xl">Top promo banner</h1><PageHelp>Schedule and configure the site-wide top promo banner — colours, logo, marquee/stack style, and per-page toggles.</PageHelp></div>
        <p className="mt-1 text-sm text-muted-foreground">
          Rotating strip above every public page. Choose the style, which paths to hide it on, and manage slots.
          Colors are auto-derived from the domain unless the advertiser uploaded a brand color/logo.
        </p>
      </header>

      {/* Settings */}
      <section className="rounded-lg border bg-card p-4">
        <h2 className="mb-3 font-serif text-lg">Style & placement</h2>
        {settings.data && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label>Banner style</Label>
              <Select
                value={settings.data.style_variant}
                onValueChange={(v) =>
                  saveSettings.mutate({
                    style_variant: v,
                    disabled_paths: settings.data!.disabled_paths,
                  })
                }
                disabled={settings.data.auto_rotate}
              >
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STYLES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="mt-3 flex items-start justify-between gap-3 rounded-md border bg-muted/30 p-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium">Auto-rotate all styles hourly</div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Cycles Ticker → Marquee → Split → Stack on the top of every hour. Overrides the style above.
                  </p>
                </div>
                <Switch
                  checked={settings.data.auto_rotate}
                  onCheckedChange={(checked) =>
                    saveSettings.mutate({
                      style_variant: settings.data!.style_variant,
                      disabled_paths: settings.data!.disabled_paths,
                      auto_rotate: checked,
                    })
                  }
                />
              </div>
            </div>

            <div>
              <Label>Hide on these paths (one per line)</Label>
              <Textarea
                className="mt-1 h-24 font-mono text-xs"
                value={disabledPathsText ?? settings.data.disabled_paths.join("\n")}
                onChange={(e) => setDisabledPathsText(e.target.value)}
              />
              <Button
                size="sm"
                className="mt-2"
                onClick={() =>
                  saveSettings.mutate({
                    style_variant: settings.data!.style_variant,
                    disabled_paths: (disabledPathsText ?? settings.data!.disabled_paths.join("\n"))
                      .split(/\n+/)
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
              >
                Save paths
              </Button>
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="glow-intensity">Glow intensity</Label>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {(settings.data.glow_intensity ?? 1).toFixed(2)}×
                </span>
              </div>
              <input
                id="glow-intensity"
                type="range"
                min={0.25}
                max={2}
                step={0.05}
                defaultValue={settings.data.glow_intensity ?? 1}
                onChange={(e) => {
                  // Live preview: mirror the value onto the document so any
                  // banner on the current page reflects the change immediately.
                  document.documentElement.style.setProperty(
                    "--banner-glow-intensity",
                    e.target.value,
                  );
                }}
                onMouseUp={(e) =>
                  saveSettings.mutate({
                    style_variant: settings.data!.style_variant,
                    disabled_paths: settings.data!.disabled_paths,
                    glow_intensity: Number((e.target as HTMLInputElement).value),
                  })
                }
                onTouchEnd={(e) =>
                  saveSettings.mutate({
                    style_variant: settings.data!.style_variant,
                    disabled_paths: settings.data!.disabled_paths,
                    glow_intensity: Number((e.target as HTMLInputElement).value),
                  })
                }
                className="mt-2 w-full accent-primary"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                Scales the pulsing halo on glowing slots. 0.25× is subtle, 1× default, 2× very prominent.
              </p>
            </div>
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          Use the Launch controls page to fully switch the banner off with the <code>banner_enabled</code> flag.
        </p>
      </section>

      {/* Rotation rules */}
      {settings.data && (
        <RotationRulesPanel
          mode={settings.data.rotation_mode}
          paidWeight={settings.data.paid_weight}
          freeMinShare={settings.data.free_min_share}
          saving={saveSettings.isPending}
          onSave={(v) =>
            saveSettings.mutate({
              style_variant: settings.data!.style_variant,
              disabled_paths: settings.data!.disabled_paths,
              rotation_mode: v.mode,
              paid_weight: v.paidWeight,
              free_min_share: v.freeMinShare,
            })
          }
        />
      )}



      {/* Rotation metrics (paid vs free selection counts in current window) */}
      {settings.data && (
        <RotationMetricsPanel slots={slots.data ?? []} settings={settings.data} />
      )}

      {/* Rotation history/audit log */}
      <RotationAuditPanel slots={slots.data ?? []} />

      {/* Per-slot analytics + previous slots history */}
      <AdminErrorBoundary title="Slot analytics panel crashed">
        <BannerSlotAnalyticsPanel />
      </AdminErrorBoundary>





      {/* Live preview */}
      <LivePreviewPanel
        slots={slots.data ?? []}
        savedVariant={settings.data?.style_variant ?? "ticker"}
        variant={previewVariant ?? settings.data?.style_variant ?? "ticker"}
        onVariantChange={setPreviewVariant}
        layout={previewLayout}
        onLayoutChange={setPreviewLayout}
        page={previewPage}
        onPageChange={setPreviewPage}
        demo={previewDemo}
        onDemoChange={setPreviewDemo}

        onSaveVariant={(v) => {
          if (!settings.data) return;
          saveSettings.mutate({ style_variant: v, disabled_paths: settings.data.disabled_paths });
        }}
        saving={saveSettings.isPending}
      />

      {/* Slots */}
      <section className="rounded-lg border bg-card p-4">
        <DropsTakeoverToggle />
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-serif text-lg">Slots</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                const existing = slots.data ?? [];
                const usedColors = existing
                  .map((s) => s.brand_color)
                  .filter((c): c is string => !!c);
                const unused = availableColors(usedColors);
                if (unused.length === 0) {
                  const ok = window.confirm(
                    "Every brand colour in the palette is already in use by an existing slot. " +
                      "If you continue, the new slot will reuse one of the existing colours at random " +
                      "(it may visually match another slot). Continue anyway?",
                  );
                  if (!ok) return;
                  toast.warning("No unused colours left — the new slot will reuse an existing colour.");
                }
                const [color] = pickUnique(availableColors(usedColors), 1);
                const slot = randomAdvertSlot(existing.length, { color });
                try {
                  await upsert.mutateAsync(slot);
                  setAdvertPreview([toPreviewSlot(slot)]);
                } catch {
                  /* toast handled by mutation.onError */
                }
              }}
              disabled={upsert.isPending}
              title="Create a randomly-styled 'Advertise here' slot with a colour not already used"
            >
              <Plus className="mr-1 h-4 w-4" /> Advert slot
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                const requested = 5 + Math.floor(Math.random() * 2); // 5 or 6
                const existing = slots.data ?? [];
                const usedColors = existing
                  .map((s) => s.brand_color)
                  .filter((c): c is string => !!c);
                const unused = availableColors(usedColors);
                let count = requested;
                if (unused.length < requested) {
                  if (unused.length === 0) {
                    const ok = window.confirm(
                      `You asked for ${requested} advert slots, but every brand colour in the palette is already ` +
                        `in use. If you continue, all ${requested} new slots will reuse existing colours at random ` +
                        `(some may visually match existing slots or each other). Continue anyway?`,
                    );
                    if (!ok) return;
                    toast.warning(
                      `No unused colours left — creating ${requested} slots with repeated colours.`,
                    );
                  } else {
                    const choice = window.confirm(
                      `Only ${unused.length} unused brand colour${unused.length === 1 ? "" : "s"} left, ` +
                        `but ${requested} advert slots were requested.\n\n` +
                        `OK: create only ${unused.length} slot${unused.length === 1 ? "" : "s"} (all unique colours).\n` +
                        `Cancel: create all ${requested} slots and let the extras reuse existing colours.`,
                    );
                    if (choice) {
                      count = unused.length;
                      toast.info(`Creating ${count} slot${count === 1 ? "" : "s"} to keep colours unique.`);
                    } else {
                      toast.warning(
                        `Creating ${requested} slots — ${requested - unused.length} will reuse an existing colour.`,
                      );
                    }
                  }
                }
                const batch = buildAdvertSlotBatch(existing.length, count, usedColors);
                try {
                  await Promise.all(batch.map((slot) => upsert.mutateAsync(slot)));
                  setAdvertPreview(batch.map(toPreviewSlot));
                } catch {
                  /* toast handled by mutation.onError */
                }
              }}
              disabled={upsert.isPending}
              title="Create 5–6 advert slots at once with unique random colors and phrases"
            >
              <Plus className="mr-1 h-4 w-4" /> Advert slots ×5–6
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                const existing = slots.data ?? [];
                // "Advert slots" are the auto-generated manual, unpaid,
                // unlinked slots created by the Advert slot buttons.
                const adverts = existing.filter(
                  (s) => s.source === "manual" && !s.is_paid && !s.listing_id,
                );
                if (adverts.length === 0) {
                  toast.info("No advert slots to refresh — create some first with '+ Advert slot'.");
                  return;
                }
                const ok = window.confirm(
                  `Regenerate colours & phrases for ${adverts.length} advert slot${
                    adverts.length === 1 ? "" : "s"
                  }?\n\nTiming (start, end, duration) and CTA links are preserved. ` +
                    `Colours, phrase labels and glow will be randomised — unique across the batch where possible.`,
                );
                if (!ok) return;
                const newColors = pickUnique(ADVERT_COLORS, adverts.length);
                const newPhrases = pickUnique(ADVERT_PHRASES, adverts.length);
                const updated = adverts.map((s, i) => ({
                  ...s,
                  domain: newPhrases[i],
                  brand_color: newColors[i],
                  color_source: "custom" as const,
                  glow: Math.random() < 0.5,
                }));
                try {
                  await Promise.all(updated.map((slot) => upsert.mutateAsync(slot)));
                  setAdvertPreview(updated.map(toPreviewSlot));
                  toast.success(
                    `Refreshed ${updated.length} advert slot${updated.length === 1 ? "" : "s"} — timing unchanged.`,
                  );
                } catch {
                  /* toast handled by mutation.onError */
                }
              }}
              disabled={upsert.isPending}
              title="Randomise colours, phrases and glow on existing advert slots without changing their scheduled timing"
            >
              <Plus className="mr-1 h-4 w-4" /> Regenerate colours & phrases
            </Button>

            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const pending = (slots.data ?? []).filter(
                  (s) => s.status !== "active" || new Date(s.starts_at).getTime() > Date.now(),
                );
                if (pending.length === 0) {
                  toast.info("Every slot is already live.");
                  return;
                }
                if (
                  window.confirm(
                    `Publish ${pending.length} slot${pending.length === 1 ? "" : "s"} immediately? ` +
                      `Each slot's original duration is preserved from now.`,
                  )
                ) {
                  publishAll.mutate();
                }
              }}
              disabled={publishAll.isPending}
              title="Publish every scheduled / paused slot right now, preserving each slot's duration"
            >
              {publishAll.isPending ? "Publishing…" : "Publish all"}
            </Button>

            {publishAllUndo.data?.undo_until && undoMsLeft > 0 && (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const n = publishAllUndo.data?.count ?? 0;
                    if (
                      window.confirm(
                        `Undo the last Publish all? ${n} slot${n === 1 ? "" : "s"} will revert to their previous starts_at / ends_at / status.`,
                      )
                    ) {
                      undoPublishAll.mutate();
                    }
                  }}
                  disabled={undoPublishAll.isPending}
                  title={`Revert ${publishAllUndo.data?.count ?? 0} slot(s) to their previous timing (within the 10-minute window)`}
                >
                  {undoPublishAll.isPending
                    ? "Undoing…"
                    : `Undo Publish all — ${publishAllUndo.data?.count ?? 0} slot${(publishAllUndo.data?.count ?? 0) === 1 ? "" : "s"} (${undoMmSs})`}
                </Button>
                <span className="text-xs text-muted-foreground" aria-live="polite">
                  {publishAllUndo.data?.count ?? 0} slot
                  {(publishAllUndo.data?.count ?? 0) === 1 ? "" : "s"} will revert
                </span>
              </div>
            )}




            <QuickAddTopDropsDialog />

            <Button size="sm" onClick={() => setEditing(emptySlot())}>
              <Plus className="mr-1 h-4 w-4" /> Add slot
            </Button>



          </div>
        </div>

        {slots.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            {(slots.data ?? []).length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-hairline bg-muted/30 px-3 py-2">
                <Checkbox
                  id="slots-select-all"
                  checked={
                    (slots.data ?? []).length > 0 &&
                    selectedIds.size === (slots.data ?? []).length
                  }
                  onCheckedChange={(c) => {
                    if (c) setSelectedIds(new Set((slots.data ?? []).map((s) => s.id)));
                    else clearSelection();
                  }}
                  aria-label="Select all slots"
                />
                <Label htmlFor="slots-select-all" className="text-xs">
                  {selectedIds.size > 0
                    ? `${selectedIds.size} of ${(slots.data ?? []).length} selected`
                    : "Select all"}
                </Label>
                {selectedIds.size > 0 && (
                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!bulkBusy}
                      onClick={() =>
                        runBulk(
                          "Enable glow",
                          (s) => adminUpsertBannerSlot({ data: { ...s, glow: true } as never }),
                          slots.data ?? [],
                        )
                      }
                    >
                      {bulkBusy === "Enable glow" ? "Working…" : "Enable glow"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!bulkBusy}
                      onClick={() =>
                        runBulk(
                          "Disable glow",
                          (s) => adminUpsertBannerSlot({ data: { ...s, glow: false } as never }),
                          slots.data ?? [],
                        )
                      }
                    >
                      {bulkBusy === "Disable glow" ? "Working…" : "Disable glow"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!bulkBusy}
                      onClick={() => {
                        const count = (slots.data ?? []).filter((s) => selectedIds.has(s.id)).length;
                        if (count === 0) return;
                        setPendingBulk({
                          label: "Publish now",
                          title: "Publish selected slots now?",
                          description: `This will immediately publish ${count} banner slot${count === 1 ? "" : "s"} to the live site.`,
                          confirmLabel: "Publish now",
                          tone: "default",
                          run: () =>
                            runBulk(
                              "Publish now",
                              (s) => adminPublishBannerSlotNow({ data: { id: s.id } }),
                              slots.data ?? [],
                            ),
                        });
                      }}
                    >
                      {bulkBusy === "Publish now" ? "Working…" : "Publish now"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!bulkBusy}
                      onClick={() => {
                        const count = (slots.data ?? []).filter((s) => selectedIds.has(s.id)).length;
                        if (count === 0) return;
                        setPendingBulk({
                          label: "Deactivate",
                          title: "Deactivate selected slots?",
                          description: `${count} banner slot${count === 1 ? "" : "s"} will be paused and hidden from the live banner until re-activated.`,
                          confirmLabel: "Deactivate",
                          tone: "default",
                          run: () =>
                            runBulk(
                              "Deactivate",
                              (s) =>
                                adminUpsertBannerSlot({
                                  data: { ...s, status: "paused" satisfies BannerStatus } as never,
                                }),
                              slots.data ?? [],
                            ),
                        });
                      }}
                    >
                      {bulkBusy === "Deactivate" ? "Working…" : "Deactivate"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!bulkBusy}
                      onClick={() => {
                        const count = (slots.data ?? []).filter((s) => selectedIds.has(s.id)).length;
                        if (count === 0) return;
                        setPendingBulk({
                          label: "Activate",
                          title: "Activate selected slots?",
                          description: `${count} banner slot${count === 1 ? "" : "s"} will become live on the banner immediately.`,
                          confirmLabel: "Activate",
                          tone: "default",
                          run: () =>
                            runBulk(
                              "Activate",
                              (s) =>
                                adminUpsertBannerSlot({
                                  data: { ...s, status: "active" satisfies BannerStatus } as never,
                                }),
                              slots.data ?? [],
                            ),
                        });
                      }}
                    >
                      {bulkBusy === "Activate" ? "Working…" : "Activate"}
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={!!bulkBusy}
                      onClick={() => {
                        const count = (slots.data ?? []).filter((s) => selectedIds.has(s.id)).length;
                        if (count === 0) return;
                        setPendingBulk({
                          label: "Delete",
                          title: `Delete ${count} banner slot${count === 1 ? "" : "s"}?`,
                          description: "This permanently removes the selected banner slots. This action cannot be undone.",
                          confirmLabel: "Delete",
                          tone: "destructive",
                          run: () =>
                            runBulk(
                              "Delete",
                              (s) => adminDeleteBannerSlot({ data: { id: s.id } }),
                              slots.data ?? [],
                            ),
                        });
                      }}
                    >
                      {bulkBusy === "Delete" ? "Deleting…" : "Delete"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={clearSelection} disabled={!!bulkBusy}>
                      Clear
                    </Button>
                  </div>
                )}
              </div>
            )}
            <AlertDialog open={!!pendingBulk} onOpenChange={(o) => { if (!o) setPendingBulk(null); }}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{pendingBulk?.title}</AlertDialogTitle>
                  <AlertDialogDescription>{pendingBulk?.description}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={!!bulkBusy}>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className={pendingBulk?.tone === "destructive" ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : undefined}
                    onClick={async (e) => {
                      e.preventDefault();
                      const p = pendingBulk;
                      if (!p) return;
                      setPendingBulk(null);
                      await p.run();
                    }}
                  >
                    {pendingBulk?.confirmLabel ?? "Confirm"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <ul className="divide-y divide-hairline">
              {(slots.data ?? []).map((s) => (
                <SlotRow
                  key={s.id}
                  slot={s}
                  selected={selectedIds.has(s.id)}
                  onToggleSelected={(c) => toggleSelected(s.id, c)}
                  onEdit={() => setEditing(s)}
                  onDelete={() => {
                    if (confirm(`Delete banner slot for ${s.domain}?`)) del.mutate(s.id);
                  }}
                  onQuickSave={(patch) => upsert.mutate({ ...s, ...patch })}
                  onPublishNow={() => {
                    if (
                      confirm(
                        `Publish "${s.domain}" now? starts_at will be set to now and ends_at will shift to preserve the slot's duration.`,
                      )
                    ) {
                      publishNow.mutate(s.id);
                    }
                  }}
                  publishing={publishNow.isPending && publishNow.variables === s.id}
                  saving={upsert.isPending}
                />
              ))}
              {slots.data?.length === 0 && (
                <li className="py-6 text-center text-sm text-muted-foreground">
                  No slots yet. Add one to promote a domain.
                </li>
              )}
            </ul>
          </>
        )}
      </section>

      <AdminErrorBoundary title="Contrast diagnostics panel crashed">
        <BannerContrastDiagnosticsPanel slots={slots.data ?? []} />
      </AdminErrorBoundary>



      {editing && (
        <SlotEditor
          value={editing}
          onCancel={() => setEditing(null)}
          onSave={(v) => upsert.mutate(v)}
          saving={upsert.isPending}
        />
      )}

      <Dialog
        open={!!advertPreview}
        onOpenChange={(open) => {
          if (!open) setAdvertPreview(null);
        }}
      >
        <DialogContent className="sm:max-w-[720px]">
          <DialogHeader>
            <DialogTitle className="font-serif">
              {advertPreview && advertPreview.length > 1
                ? `Preview ${advertPreview.length} new advert slots`
                : "Preview your new advert slot"}
            </DialogTitle>
            <DialogDescription>
              This is how the slot{advertPreview && advertPreview.length > 1 ? "s" : ""} will
              appear in the site banner. Confirm it looks right, then continue to purchase.
            </DialogDescription>
          </DialogHeader>

          {advertPreview && (
            <div className="rounded-md border bg-background p-3">
              <BannerStrip
                slots={advertPreview}
                variant={settings.data?.style_variant ?? "ticker"}
              />
            </div>
          )}

          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="outline" onClick={() => setAdvertPreview(null)}>
              Looks good, close
            </Button>
            <Button
              onClick={() => {
                const url = advertPreview?.[0]?.cta_url || "/pricing#banner";
                window.open(url, "_blank", "noopener,noreferrer");
                setAdvertPreview(null);
              }}
            >
              Continue to purchase
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>

  );
}

function StatusBadge({ status }: { status?: string | null }) {
  const s = (status ?? "active").toLowerCase();
  const variant: "default" | "secondary" | "destructive" | "outline" =
    s === "active" ? "default" : s === "paused" ? "secondary" : s === "expired" ? "outline" : "outline";
  const className =
    s === "active"
      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20"
      : s === "paused"
        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 hover:bg-amber-500/20"
        : s === "expired"
          ? "bg-muted text-muted-foreground border-border"
          : "";
  return (
    <Badge variant={variant} className={`h-5 px-1.5 text-[10px] font-semibold uppercase tracking-wide ${className}`} title={`Status: ${s}`}>
      {s}
    </Badge>
  );
}

function SlotRow({
  slot,
  selected,
  onToggleSelected,
  onEdit,
  onDelete,
  onQuickSave,
  onPublishNow,
  publishing,
  saving,
}: {
  slot: BannerSlot;
  selected: boolean;
  onToggleSelected: (checked: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  onQuickSave: (patch: Partial<BannerSlot>) => void;
  onPublishNow: () => void;
  publishing: boolean;
  saving: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [domain, setDomain] = useState(slot.domain);
  const [ctaUrl, setCtaUrl] = useState(slot.cta_url ?? "");
  const [glow, setGlow] = useState(!!slot.glow);

  // Reset local state whenever the underlying slot changes (e.g. after save).
  useEffect(() => {
    setDomain(slot.domain);
    setCtaUrl(slot.cta_url ?? "");
    setGlow(!!slot.glow);
  }, [slot.id, slot.domain, slot.cta_url, slot.glow]);

  const dirty =
    domain !== slot.domain ||
    (ctaUrl || null) !== (slot.cta_url ?? null) ||
    glow !== !!slot.glow;

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        <Checkbox
          checked={selected}
          onCheckedChange={(c) => onToggleSelected(c === true)}
          aria-label={`Select ${slot.domain}`}
        />
        <span
          className="grid h-9 w-9 place-items-center rounded font-serif"
          style={{
            background:
              slot.color_source === "custom" && slot.brand_color
                ? `${slot.brand_color}33`
                : undefined,
            color:
              slot.color_source === "custom" && slot.brand_color ? slot.brand_color : undefined,
          }}
        >
          {slot.domain[0]?.toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate font-medium">{slot.domain}</p>
            <StatusBadge status={slot.status} />
          </div>
          <p className="text-xs text-muted-foreground">
            {slot.source} · {slot.label_kind ?? "—"} ·{" "}
            {slot.label_price != null ? `$${slot.label_price}` : "no price"} ·{" "}
            {new Date(slot.ends_at) > new Date() ? "active" : "expired"}
            {slot.is_paid ? " · PAID" : ""}
            {slot.glow ? " · glow" : ""}
          </p>
        </div>
        <Button
          variant="default"
          size="sm"
          onClick={onPublishNow}
          disabled={publishing || saving}
          title="Set starts_at to now, mark active, keep duration"
        >
          {publishing ? "Publishing…" : "Publish now"}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen((o) => !o)}>
          {open ? "Close" : "Quick edit"}
        </Button>
        <Button variant="outline" size="sm" onClick={onEdit}>
          Edit
        </Button>
        <Button variant="ghost" size="sm" onClick={onDelete}>
          <Trash2 className="h-4 w-4 text-destructive" />
        </Button>
      </div>

      {open && (
        <div className="mt-3 grid gap-3 rounded-md border bg-muted/30 p-3 md:grid-cols-[2fr_2fr_auto_auto]">
          <div className="space-y-1">
            <Label htmlFor={`phrase-${slot.id}`} className="text-xs">
              Phrase / domain
            </Label>
            <Input
              id={`phrase-${slot.id}`}
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="e.g. Advertise here"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`cta-${slot.id}`} className="text-xs">
              CTA destination
            </Label>
            <Input
              id={`cta-${slot.id}`}
              value={ctaUrl}
              onChange={(e) => setCtaUrl(e.target.value)}
              placeholder="/pricing#banner or https://…"
            />
          </div>
          <div className="flex items-end gap-2 pb-1">
            <Switch id={`glow-${slot.id}`} checked={glow} onCheckedChange={setGlow} />
            <Label htmlFor={`glow-${slot.id}`} className="text-xs">
              Glow
            </Label>
          </div>
          <div className="flex items-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setDomain(slot.domain);
                setCtaUrl(slot.cta_url ?? "");
                setGlow(!!slot.glow);
              }}
              disabled={!dirty || saving}
            >
              Reset
            </Button>
            <Button
              size="sm"
              onClick={() =>
                onQuickSave({
                  domain: domain.trim() || slot.domain,
                  cta_url: ctaUrl.trim() || null,
                  glow,
                })
              }
              disabled={!dirty || saving || !domain.trim()}
            >
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}


function SlotEditor({
  value,
  onCancel,
  onSave,
  saving,
}: {
  value: Partial<BannerSlot>;
  onCancel: () => void;
  onSave: (v: Partial<BannerSlot>) => void;
  saving: boolean;
}) {
  const [v, setV] = useState<Partial<BannerSlot>>(value);
  const set = <K extends keyof BannerSlot>(k: K, val: BannerSlot[K] | null) =>
    setV((prev) => ({ ...prev, [k]: val }));

  // Preserve user edits when toggling Source between "drop" and "listing"
  // (and back) so switching doesn't lose manually typed values. Stashes the
  // outgoing source's fields, and restores the incoming source's stash if any.
  const stashRef = useRef<{
    listing?: Partial<BannerSlot>;
    drop?: Partial<BannerSlot>;
    manual?: Partial<BannerSlot>;
  }>({});
  // Snapshot of the slot immediately before the last Source change, plus the
  // stash state at that moment, so Undo restores exactly what changed.
  const [undoSnap, setUndoSnap] = useState<{
    slot: Partial<BannerSlot>;
    stash: typeof stashRef.current;
    from: string;
    to: string;
  } | null>(null);
  // Serialized snapshot of `v` taken right after each Source change; used to
  // detect manual edits the user made since, so Undo can warn before discarding them.
  const postChangeBaselineRef = useRef<string | null>(null);

  const stashFor = (src: string, s: Partial<BannerSlot>): Partial<BannerSlot> => {
    if (src === "listing") {
      return {
        domain: s.domain,
        listing_id: s.listing_id ?? null,
        label_kind: s.label_kind,
        label_price: s.label_price ?? null,
        currency: s.currency ?? null,
        cta_url: s.cta_url ?? null,
        account_name: s.account_name ?? null,
        account_number: s.account_number ?? null,
        logo_url: s.logo_url ?? null,
        brand_color: s.brand_color ?? null,
        color_source: s.color_source,
      };
    }
    if (src === "drop") {
      return { domain: s.domain, cta_url: s.cta_url ?? null };
    }
    return {
      domain: s.domain,
      label_kind: s.label_kind,
      label_price: s.label_price ?? null,
      cta_url: s.cta_url ?? null,
    };
  };

  const isDrop = (v.source ?? "manual") === "drop";



  // When Source = Drop, load available drops to power the domain picker.
  const dropsQ = useQuery({
    queryKey: ["admin", "banner-slot", "available-drops"],
    queryFn: () => listDroppedDomains({ data: { limit: 200 } }),
    enabled: isDrop,
    staleTime: 60_000,
  });
  const availableDrops = useMemo(
    () => (dropsQ.data?.domains ?? []).filter((d) => d.is_available === true),
    [dropsQ.data],
  );

  // Enforce drop-source rules whenever source becomes "drop".
  useEffect(() => {
    if (!isDrop) return;
    setV((prev) => ({
      ...prev,
      label_kind: "drop",
      label_price: null,
      color_source: "auto",
      brand_color: null,
      logo_url: null,
    }));
  }, [isDrop]);

  // Reciprocal: choosing "Drop" as the label flips Source to Drop too.
  useEffect(() => {
    if (v.label_kind === "drop" && (v.source ?? "manual") !== "drop") {
      setV((prev) => ({ ...prev, source: "drop" }));
    }
  }, [v.label_kind, v.source]);

  // Cascading: choosing Buy / Bid / Rent flips Source to Listing so the
  // domain picker pulls the matching marketplace listings.
  useEffect(() => {
    if (
      (v.label_kind === "buy" || v.label_kind === "bid" || v.label_kind === "rent") &&
      (v.source ?? "manual") === "drop"
    ) {
      setV((prev) => ({ ...prev, source: "listing" }));
    }
  }, [v.label_kind, v.source]);

  const isListing = (v.source ?? "manual") === "listing";
  const listingLocked = isListing && !!v.listing_id;

  // Typeahead: search listings by domain, filtered by label kind.
  const [listingQ, setListingQ] = useState("");
  const [listingOpen, setListingOpen] = useState(false);
  const listingType =
    v.label_kind === "bid" ? "auction" : v.label_kind === "rent" ? "rent" : "buy";
  const listingsQ = useQuery({
    queryKey: ["admin", "banner-slot", "listing-suggest", listingQ, listingType],
    queryFn: () =>
      suggestListings({ data: { q: listingQ, type: listingType, limit: 8 } }),
    enabled: isListing && listingQ.trim().length >= 2,
    staleTime: 30_000,
  });
  const listingSuggestions = listingsQ.data?.suggestions ?? [];

  const pickListing = (row: (typeof listingSuggestions)[number]) => {
    const price =
      v.label_kind === "rent"
        ? row.monthly_price
        : v.label_kind === "bid"
          ? (row.buy_price ?? row.monthly_price)
          : row.buy_price;
    setV((prev) => ({
      ...prev,
      domain: row.domain,
      source: "listing",
      listing_id: row.id,
      label_price: price ?? prev.label_price ?? null,
      currency: row.currency ?? prev.currency ?? "USD",
      cta_url: `/domains/${row.slug}`,
    }));
    setListingQ(row.domain);
    setListingOpen(false);
  };

  const unlinkListing = () =>
    setV((prev) => ({ ...prev, listing_id: null }));

  const pickDrop = (domain: string) => {
    const d = availableDrops.find((x) => x.domain === domain);
    setV((prev) => ({
      ...prev,
      domain,
      source: "drop",
      label_kind: "drop",
      label_price: null,
      color_source: "auto",
      brand_color: null,
      logo_url: null,
      cta_url: d?.register_url ?? `/drops#${encodeURIComponent(domain)}`,
    }));
  };


  const setDuration = (days: number) => {
    const starts = v.starts_at ? new Date(v.starts_at) : new Date();
    const ends = new Date(starts.getTime() + days * 86400_000);
    setV((p) => ({ ...p, duration_days: days, ends_at: ends.toISOString() }));
  };

  // Small inline badge to mark auto-filled / locked fields consistently.
  const FieldBadge = ({
    kind,
    children,
  }: {
    kind: "locked" | "auto" | "linked";
    children: React.ReactNode;
  }) => {
    const styles =
      kind === "locked"
        ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
        : kind === "linked"
          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
          : "bg-sky-500/15 text-sky-600 dark:text-sky-400";
    const Icon = kind === "locked" ? Lock : kind === "linked" ? Link2 : Sparkles;
    return (
      <span
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide ${styles}`}
      >
        <Icon className="h-3 w-3" />
        {children}
      </span>
    );
  };

  // Which fields are auto-managed by the current source? Drives the summary
  // strip and per-field badges so admins can see at a glance what they can
  // and can't edit.
  const managedFields: string[] = isDrop
    ? ["Domain (from available drops)", "Label kind = Drop", "Price (n/a)", "Branding", "CTA URL"]
    : listingLocked
      ? ["Domain", "Price", "CTA URL"]
      : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border bg-background p-5">
        <h3 className="mb-4 font-serif text-lg">
          {v.id ? "Edit slot" : "New banner slot"}
        </h3>
        {managedFields.length > 0 && (
          <div
            className={`mb-4 flex items-start gap-2 rounded-md border p-3 text-xs ${
              isDrop
                ? "border-sky-500/30 bg-sky-500/5"
                : "border-emerald-500/30 bg-emerald-500/5"
            }`}
          >
            {isDrop ? (
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" />
            ) : (
              <Link2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
            )}
            <div>
              <p className="font-medium text-foreground">
                {isDrop
                  ? "Source = Drop — these fields are auto-filled and locked:"
                  : "Linked to a marketplace listing — these fields are auto-filled and locked:"}
              </p>
              <p className="mt-1 text-muted-foreground">{managedFields.join(" · ")}</p>
              {listingLocked && (
                <p className="mt-1 text-muted-foreground">
                  Click <span className="font-medium">Unlink</span> below to edit them manually.
                </p>
              )}
            </div>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">

          <div>
            <div className="flex items-center justify-between">
              <Label>Source</Label>
              {undoSnap && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => {
                    // If the user made manual edits since the last Source change,
                    // confirm before discarding them.
                    const baseline = postChangeBaselineRef.current;
                    const dirty = baseline !== null && baseline !== JSON.stringify(v);
                    if (dirty) {
                      const ok = window.confirm(
                        "You've made edits since the last Source change. Undo will discard those edits and revert to the previous Source. Continue?",
                      );
                      if (!ok) return;
                    }
                    // Revert to the pre-change slot and stash snapshot.
                    setV(undoSnap.slot);
                    stashRef.current = {
                      listing: undoSnap.stash.listing,
                      drop: undoSnap.stash.drop,
                      manual: undoSnap.stash.manual,
                    };
                    setUndoSnap(null);
                    postChangeBaselineRef.current = null;
                  }}
                  title={`Undo Source: ${undoSnap.to} → ${undoSnap.from}`}
                >
                  ↶ Undo ({undoSnap.from})
                </Button>

              )}
            </div>
            <Select
              value={v.source ?? "manual"}
              onValueChange={(x) => {
                const next = x as BannerSlot["source"];
                const prevSource = v.source ?? "manual";
                if (next === prevSource) return;

                // Snapshot the current slot + stash BEFORE mutating anything
                // so Undo can restore both cleanly.
                const preSlot: Partial<BannerSlot> = { ...v };
                const preStash = {
                  listing: stashRef.current.listing
                    ? { ...stashRef.current.listing }
                    : undefined,
                  drop: stashRef.current.drop
                    ? { ...stashRef.current.drop }
                    : undefined,
                  manual: stashRef.current.manual
                    ? { ...stashRef.current.manual }
                    : undefined,
                };

                // Stash current source's edits so returning to it later
                // restores what the user typed instead of a blank form.
                stashRef.current[prevSource as "listing" | "drop" | "manual"] =
                  stashFor(prevSource, v);
                const restored = stashRef.current[next as "listing" | "drop" | "manual"];

                // Only prompt when there is real drop-derived work to lose
                // AND no listing stash exists to restore into (restoration
                // means nothing is being discarded).
                if (
                  prevSource === "drop" &&
                  next !== "drop" &&
                  (v.domain || v.logo_url || v.brand_color) &&
                  !restored
                ) {
                  const ok = window.confirm(
                    "Switching Source away from Drop will discard the drop-derived domain, branding, and label. Continue? (You can also Undo after switching.)",
                  );
                  if (!ok) {
                    // Roll back the stash write so state is untouched.
                    stashRef.current = preStash;
                    return;
                  }
                }

                let nextVSnapshot: Partial<BannerSlot> | null = null;
                setV((prev) => {
                  const base: Partial<BannerSlot> = { ...prev, source: next };
                  if (prevSource === "drop" && next !== "drop") {
                    base.domain = "";
                    base.logo_url = null;
                    base.brand_color = null;
                    if (base.label_kind === "drop") base.label_kind = "buy";
                  }
                  if (prevSource === "listing" && next !== "listing") {
                    base.listing_id = null;
                  }
                  if (restored) {
                    for (const [k, val] of Object.entries(restored)) {
                      if (val !== undefined) {
                        (base as Record<string, unknown>)[k] = val;
                      }
                    }
                  }
                  nextVSnapshot = base;
                  return base;
                });

                setUndoSnap({
                  slot: preSlot,
                  stash: preStash,
                  from: prevSource,
                  to: next ?? "manual",
                });
                // Capture the post-change baseline so we can detect any manual
                // edits the user makes before clicking Undo.
                postChangeBaselineRef.current = nextVSnapshot
                  ? JSON.stringify(nextVSnapshot)
                  : null;
              }}

            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="listing">Listing (existing marketplace)</SelectItem>
                <SelectItem value="drop">Drop</SelectItem>
                <SelectItem value="manual">Manual</SelectItem>
              </SelectContent>
            </Select>
          </div>


          <div>
            <Label className="flex items-center gap-2">
              Label kind
              {isDrop && <FieldBadge kind="locked">Locked · Drop</FieldBadge>}
            </Label>

            <Select
              value={v.label_kind ?? "buy"}
              onValueChange={(x) => set("label_kind", x)}
              disabled={isDrop}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="buy">Buy</SelectItem>
                <SelectItem value="bid">Bid (auction)</SelectItem>
                <SelectItem value="rent">Rent monthly</SelectItem>
                <SelectItem value="drop">Drop (no price)</SelectItem>
              </SelectContent>
            </Select>
            {isDrop && (
              <p className="mt-1 text-xs text-muted-foreground">
                Locked to “Drop” while Source = Drop.
              </p>
            )}
          </div>

          <div className="sm:col-span-2">
            <Label className="flex items-center gap-2">
              Domain
              {isDrop && <FieldBadge kind="auto">Auto · Drop</FieldBadge>}
              {listingLocked && <FieldBadge kind="linked">Linked · Listing</FieldBadge>}
            </Label>

            {isDrop ? (
              <>
                <Select
                  value={v.domain || ""}
                  onValueChange={pickDrop}
                  disabled={dropsQ.isLoading || availableDrops.length === 0}
                >
                  <SelectTrigger>
                    <SelectValue
                      placeholder={
                        dropsQ.isLoading
                          ? "Loading available drops…"
                          : availableDrops.length === 0
                            ? "No available drops"
                            : "Select an available drop"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent className="max-h-80">
                    {availableDrops.map((d) => (
                      <SelectItem key={d.id} value={d.domain}>
                        {d.domain}
                        {d.is_premium ? " · premium" : ""}
                        {typeof d.score === "number" ? ` · score ${d.score}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="mt-1 text-xs text-muted-foreground">
                  Populated from currently available drops. Branding & CTA are pulled from the drop automatically.
                </p>
              </>
            ) : isListing ? (
              <div className="relative">
                <Input
                  value={listingQ || v.domain || ""}
                  onChange={(e) => {
                    setListingQ(e.target.value);
                    setListingOpen(true);
                    if (v.listing_id) setV((p) => ({ ...p, listing_id: null }));
                    set("domain", e.target.value);
                  }}
                  onFocus={() => setListingOpen(true)}
                  onBlur={() => setTimeout(() => setListingOpen(false), 150)}
                  placeholder={`Start typing a ${listingType === "auction" ? "live-auction" : listingType} listing…`}
                  autoComplete="off"
                />
                {listingOpen && listingQ.trim().length >= 2 && (
                  <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-md border bg-popover shadow-lg">
                    {listingsQ.isLoading && (
                      <div className="p-2 text-xs text-muted-foreground">Searching…</div>
                    )}
                    {!listingsQ.isLoading && listingSuggestions.length === 0 && (
                      <div className="p-2 text-xs text-muted-foreground">
                        No matching {listingType} listings.
                      </div>
                    )}
                    {listingSuggestions.map((row) => (
                      <button
                        key={row.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => pickListing(row)}
                        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent"
                      >
                        <span className="font-mono">{row.domain}</span>
                        <span className="text-xs text-muted-foreground">
                          {row.listing_type}
                          {row.buy_price ? ` · $${row.buy_price}` : ""}
                          {row.monthly_price ? ` · $${row.monthly_price}/mo` : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  {listingLocked ? (
                    <>
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-500">
                        LINKED
                      </span>
                      Price & CTA are pulled from the linked listing.
                      <button
                        type="button"
                        onClick={unlinkListing}
                        className="underline underline-offset-2 hover:text-foreground"
                      >
                        Unlink
                      </button>
                    </>
                  ) : (
                    <>Pick from your marketplace — filtered by label kind ({listingType}).</>
                  )}
                </p>
              </div>
            ) : (
              <Input
                value={v.domain ?? ""}
                onChange={(e) => set("domain", e.target.value)}
                placeholder="example.com"
              />
            )}
          </div>

          <div>
            <Label className="flex items-center gap-2">
              <span>Price / bid ({v.currency ?? "USD"})</span>
              {isDrop && <FieldBadge kind="locked">n/a · Drop</FieldBadge>}
              {listingLocked && <FieldBadge kind="linked">Auto · Listing</FieldBadge>}
            </Label>

            <Input
              type="number"
              min={0}
              value={v.label_price ?? ""}
              disabled={isDrop || listingLocked}
              onChange={(e) =>
                set("label_price", e.target.value === "" ? null : Number(e.target.value))
              }
            />
            {isDrop && (
              <p className="mt-1 text-xs text-muted-foreground">
                Drops don’t carry a price.
              </p>
            )}
            {listingLocked && (
              <p className="mt-1 text-xs text-muted-foreground">
                Auto-filled from the linked listing.
              </p>
            )}
          </div>

          <div>
            <Label className="flex items-center gap-2">
              <span>CTA URL</span>
              {isDrop ? (
                <FieldBadge kind="auto">Auto · Drop</FieldBadge>
              ) : listingLocked ? (
                <FieldBadge kind="linked">Auto · Listing</FieldBadge>
              ) : (
                <span className="text-xs text-muted-foreground">(optional)</span>
              )}
            </Label>

            <Input
              value={v.cta_url ?? ""}
              onChange={(e) => set("cta_url", e.target.value)}
              placeholder="/domains/example.com"
              disabled={isDrop || listingLocked}
            />
          </div>

          {isListing && (
            <div className="sm:col-span-2 rounded-md border bg-muted/30 p-3">
              <p className="mb-2 text-sm font-medium">Advertiser account</p>
              <p className="mb-3 text-xs text-muted-foreground">
                Ties this slot to the advertiser’s billing account so paid placements can be reconciled.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Account name</Label>
                  <Input
                    value={v.account_name ?? ""}
                    placeholder="e.g. Harbor Studio Ltd."
                    onChange={(e) => set("account_name", e.target.value || null)}
                  />
                </div>
                <div>
                  <Label>Account number</Label>
                  <Input
                    value={v.account_number ?? ""}
                    placeholder="e.g. ACC-10245"
                    onChange={(e) => set("account_number", e.target.value || null)}
                  />
                </div>
              </div>
            </div>
          )}


          {!isDrop && (
            <div className="sm:col-span-2 rounded-md border bg-muted/30 p-3">
              <p className="mb-2 text-sm font-medium">Advertiser branding</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Color source</Label>
                  <Select
                    value={v.color_source ?? "auto"}
                    onValueChange={(x) => set("color_source", x as "auto" | "custom")}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto (from domain name)</SelectItem>
                      <SelectItem value="custom">Custom (brand color + logo)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {v.color_source === "custom" && (
                  <>
                    <div>
                      <Label>Brand color (#RRGGBB)</Label>
                      <Input
                        value={v.brand_color ?? ""}
                        placeholder="#8b5cf6"
                        onChange={(e) => set("brand_color", e.target.value || null)}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Label>Logo URL</Label>
                      <Input
                        value={v.logo_url ?? ""}
                        placeholder="https://…/logo.png"
                        onChange={(e) => set("logo_url", e.target.value || null)}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {isDrop && (
            <div className="sm:col-span-2 rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
              Advertiser branding is inherited from the drop’s style (colors & logo mark), matching how it appears on the Drops page.
            </div>
          )}

          <div>
            <Label>Starts at</Label>
            <Input
              type="datetime-local"
              value={v.starts_at ? new Date(v.starts_at).toISOString().slice(0, 16) : ""}
              onChange={(e) => set("starts_at", new Date(e.target.value).toISOString())}
            />
          </div>

          <div>
            <Label>Duration</Label>
            <div className="mt-1 flex flex-wrap gap-1">
              {[7, 14, 30].map((d) => (
                <Button
                  key={d}
                  size="sm"
                  variant={v.duration_days === d ? "default" : "outline"}
                  onClick={() => setDuration(d)}
                >
                  {d}d
                </Button>
              ))}
              <Input
                type="number"
                min={1}
                className="ml-1 w-20"
                placeholder="Custom"
                value={v.duration_days ?? ""}
                onChange={(e) => setDuration(Number(e.target.value) || 7)}
              />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Ends {v.ends_at ? new Date(v.ends_at).toLocaleString() : "—"}
            </p>
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Paid / featured</p>
              <p className="text-xs text-muted-foreground">Adds the glowing border.</p>
            </div>
            <Switch checked={!!v.is_paid} onCheckedChange={(c) => set("is_paid", c)} />
          </div>
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="text-sm font-medium">Glow border</p>
              <p className="text-xs text-muted-foreground">Even if not paid.</p>
            </div>
            <Switch checked={!!v.glow} onCheckedChange={(c) => set("glow", c)} />
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button
            onClick={() => onSave(v)}
            disabled={saving || !v.domain || !v.starts_at || !v.ends_at}
          >
            {saving ? "Saving…" : "Save slot"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---- Live preview ----

const LAYOUT_WIDTHS: Record<"desktop" | "tablet" | "mobile", string> = {
  desktop: "w-full",
  tablet: "w-[768px] max-w-full",
  mobile: "w-[390px] max-w-full",
};

const PAGE_MOCKS: Record<
  "home" | "browse" | "drops" | "detail",
  { label: string; render: () => React.ReactNode }
> = {
  home: {
    label: "Home",
    render: () => (
      <div className="space-y-3 p-4">
        <div className="h-32 rounded-md bg-muted" />
        <div className="grid grid-cols-3 gap-2">
          <div className="h-16 rounded bg-muted" />
          <div className="h-16 rounded bg-muted" />
          <div className="h-16 rounded bg-muted" />
        </div>
        <div className="h-6 w-40 rounded bg-muted" />
        <div className="h-24 rounded bg-muted/60" />
      </div>
    ),
  },
  browse: {
    label: "Browse",
    render: () => (
      <div className="space-y-3 p-4">
        <div className="h-8 w-1/2 rounded bg-muted" />
        <div className="grid grid-cols-3 gap-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 rounded bg-muted" />
          ))}
        </div>
      </div>
    ),
  },
  drops: {
    label: "Drops",
    render: () => (
      <div className="space-y-3 p-4">
        <div className="h-6 w-32 rounded bg-muted" />
        <div className="grid grid-cols-2 gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-28 rounded bg-muted" />
          ))}
        </div>
      </div>
    ),
  },
  detail: {
    label: "Domain detail",
    render: () => (
      <div className="space-y-3 p-4">
        <div className="h-10 w-2/3 rounded bg-muted" />
        <div className="h-4 w-1/3 rounded bg-muted/60" />
        <div className="h-40 rounded bg-muted" />
        <div className="flex gap-2">
          <div className="h-9 w-24 rounded bg-muted" />
          <div className="h-9 w-24 rounded bg-muted" />
        </div>
      </div>
    ),
  },
};

const STYLE_TABS: Array<{ value: "ticker" | "marquee" | "split" | "stack"; label: string }> = [
  { value: "ticker", label: "Ticker" },
  { value: "marquee", label: "Marquee" },
  { value: "split", label: "Split" },
  { value: "stack", label: "Stack" },
];

const DEMO_SLOTS: BannerSlot[] = [
  {
    id: "demo-1",
    domain: "lumen.io",
    label_price: 12500,
    currency: "USD",
    label_kind: "buy",
    cta_url: "/domains/lumen.io",
    starts_at: new Date(Date.now() - 86400_000).toISOString(),
    ends_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
    is_paid: true,
    glow: true,
    sort_order: 1,
    source: "manual",
    logo_url: null,
    brand_color: "#8b5cf6",
    color_source: "custom",
    duration_days: 7,
    status: "active",
  },
  {
    id: "demo-2",
    domain: "atelier.co",
    label_price: 240,
    currency: "USD",
    label_kind: "rent",
    cta_url: "/domains/atelier.co",
    starts_at: new Date(Date.now() - 86400_000).toISOString(),
    ends_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
    is_paid: true,
    glow: false,
    sort_order: 2,
    source: "listing",
    logo_url: null,
    brand_color: null,
    color_source: "auto",
    duration_days: 7,
    status: "active",
  },
  {
    id: "demo-3",
    domain: "verdant.club",
    label_price: 3200,
    currency: "USD",
    label_kind: "bid",
    cta_url: "/auctions/verdant.club",
    starts_at: new Date(Date.now() - 86400_000).toISOString(),
    ends_at: new Date(Date.now() + 2 * 86400_000).toISOString(),
    is_paid: false,
    glow: false,
    sort_order: 3,
    source: "listing",
    logo_url: null,
    brand_color: null,
    color_source: "auto",
    duration_days: 3,
    status: "active",
  },
  {
    id: "demo-4",
    domain: "kismet.xyz",
    label_price: null,
    currency: "USD",
    label_kind: "drop",
    cta_url: "/drops",
    starts_at: new Date(Date.now() - 3600_000).toISOString(),
    ends_at: new Date(Date.now() + 5 * 86400_000).toISOString(),
    is_paid: false,
    glow: false,
    sort_order: 4,
    source: "drop",
    logo_url: null,
    brand_color: null,
    color_source: "auto",
    duration_days: 5,
    status: "active",
  },
  {
    id: "demo-5",
    domain: "harbor.studio",
    label_price: 7800,
    currency: "USD",
    label_kind: "buy",
    cta_url: "/domains/harbor.studio",
    starts_at: new Date(Date.now() - 86400_000).toISOString(),
    ends_at: new Date(Date.now() + 14 * 86400_000).toISOString(),
    is_paid: true,
    glow: true,
    sort_order: 5,
    source: "manual",
    logo_url: null,
    brand_color: "#ec4899",
    color_source: "custom",
    duration_days: 14,
    status: "active",
  },
  {
    id: "demo-6",
    domain: "northwind.ai",
    label_price: 45000,
    currency: "USD",
    label_kind: "buy",
    cta_url: "/domains/northwind.ai",
    starts_at: new Date(Date.now() - 86400_000).toISOString(),
    ends_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
    is_paid: false,
    glow: false,
    sort_order: 6,
    source: "listing",
    logo_url: null,
    brand_color: null,
    color_source: "auto",
    duration_days: 30,
    status: "active",
  },
];

function LivePreviewPanel({
  slots,
  savedVariant,
  variant,
  onVariantChange,
  layout,
  onLayoutChange,
  page,
  onPageChange,
  demo,
  onDemoChange,
  onSaveVariant,
  saving,
}: {
  slots: BannerSlot[];
  savedVariant: "ticker" | "marquee" | "split" | "stack";
  variant: "ticker" | "marquee" | "split" | "stack";
  onVariantChange: (v: "ticker" | "marquee" | "split" | "stack") => void;
  layout: "desktop" | "tablet" | "mobile";
  onLayoutChange: (v: "desktop" | "tablet" | "mobile") => void;
  page: "home" | "browse" | "drops" | "detail";
  onPageChange: (v: "home" | "browse" | "drops" | "detail") => void;
  demo: boolean;
  onDemoChange: (v: boolean) => void;
  onSaveVariant: (v: "ticker" | "marquee" | "split" | "stack") => void;
  saving: boolean;
}) {
  const active = slots.filter(
    (s) =>
      s.status === "active" &&
      new Date(s.starts_at) <= new Date() &&
      new Date(s.ends_at) > new Date(),
  );
  const previewSlots = demo ? DEMO_SLOTS : active.length ? active : slots.slice(0, 6);
  const dirty = variant !== savedVariant;
  const mock = PAGE_MOCKS[page];


  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-lg">Live preview</h2>
          <p className="text-xs text-muted-foreground">
            Try each style and layout with your current slots. Changes here don't ship until you save.
          </p>
        </div>
        {dirty && (
          <Button size="sm" disabled={saving} onClick={() => onSaveVariant(variant)}>
            {saving ? "Saving…" : `Save style: ${variant}`}
          </Button>
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex rounded-md border p-0.5">
          {STYLE_TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => onVariantChange(t.value)}
              className={cn(
                "rounded px-3 py-1 text-xs font-medium",
                variant === t.value
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex rounded-md border p-0.5">
          {(["desktop", "tablet", "mobile"] as const).map((l) => (
            <button
              key={l}
              onClick={() => onLayoutChange(l)}
              className={cn(
                "rounded px-3 py-1 text-xs capitalize",
                layout === l
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="flex rounded-md border p-0.5">
          {(Object.keys(PAGE_MOCKS) as Array<keyof typeof PAGE_MOCKS>).map((p) => (
            <button
              key={p}
              onClick={() => onPageChange(p)}
              className={cn(
                "rounded px-3 py-1 text-xs",
                page === p
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {PAGE_MOCKS[p].label}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={demo} onCheckedChange={onDemoChange} aria-label="Use demo data" />
          <span>Demo data</span>
        </label>
        <span className="text-xs text-muted-foreground">
          {previewSlots.length} slot{previewSlots.length === 1 ? "" : "s"}
          {demo ? " (demo)" : " in rotation"}
        </span>

      </div>

      <div className="overflow-x-auto rounded-md border bg-muted/20 p-3">
        <div className={cn("mx-auto rounded border bg-background shadow-sm", LAYOUT_WIDTHS[layout])}>
          {/* Fake browser chrome */}
          <div className="flex items-center gap-1.5 border-b bg-muted/40 px-3 py-1.5">
            <span className="h-2 w-2 rounded-full bg-destructive/60" />
            <span className="h-2 w-2 rounded-full bg-brass/60" />
            <span className="h-2 w-2 rounded-full bg-success/60" />
            <span className="ml-3 truncate font-mono text-[10px] text-muted-foreground">
              domainry.app/{page === "home" ? "" : page}
            </span>
          </div>
          {/* Banner */}
          {previewSlots.length > 0 ? (
            <div className="border-b border-hairline bg-background/80 backdrop-blur">
              <div className="mx-auto flex max-w-7xl items-center gap-2 px-2 sm:px-4">
                <div className="min-w-0 flex-1">
                  <BannerStrip slots={previewSlots} variant={variant} />
                </div>
              </div>
            </div>
          ) : (
            <div className="border-b border-hairline px-4 py-3 text-center text-xs text-muted-foreground">
              No slots yet — add one below to see it here.
            </div>
          )}
          {/* Fake page */}
          <div className="min-h-[220px]">{mock.render()}</div>
        </div>
      </div>
    </section>
  );
}

const ROTATION_MODES = [
  {
    value: "strict" as const,
    label: "Strict start/end timing",
    description:
      "Show every active slot in its scheduled window, ordered by sort order. Paid and free are treated equally.",
  },
  {
    value: "paid_first" as const,
    label: "Paid first",
    description:
      "Show all paid slots at the top of the rotation, then fill with free. Fastest way to guarantee promoted airtime.",
  },
  {
    value: "best_value" as const,
    label: "Best value (weighted)",
    description:
      "Interleave paid and free using the weights below. Paid slots repeat more often but free slots keep a guaranteed share.",
  },
];

function RotationRulesPanel({
  mode,
  paidWeight,
  freeMinShare,
  saving,
  onSave,
}: {
  mode: "strict" | "best_value" | "paid_first";
  paidWeight: number;
  freeMinShare: number;
  saving: boolean;
  onSave: (v: {
    mode: "strict" | "best_value" | "paid_first";
    paidWeight: number;
    freeMinShare: number;
  }) => void;
}) {
  const [localMode, setLocalMode] = useState(mode);
  const [localWeight, setLocalWeight] = useState(paidWeight);
  const [localShare, setLocalShare] = useState(freeMinShare);
  const dirty =
    localMode !== mode || localWeight !== paidWeight || localShare !== freeMinShare;

  // Derived, human-readable guardrails
  const guardrails: { tone: "warn" | "info"; text: string }[] = [];
  if (localMode === "best_value") {
    if (localShare === 0) {
      guardrails.push({
        tone: "warn",
        text: "Free minimum share is 0% — free slots may never appear if any paid slot is active.",
      });
    }
    if (localWeight >= 8 && localShare < 0.2) {
      guardrails.push({
        tone: "warn",
        text: `Paid weight ${localWeight}× with only ${Math.round(localShare * 100)}% free share will heavily starve free slots.`,
      });
    }
    if (localWeight === 1 && localShare >= 0.9) {
      guardrails.push({
        tone: "info",
        text: "Paid weight 1× and near-100% free share behaves almost like Strict — paid gets no boost.",
      });
    }
  }
  if (localMode === "paid_first") {
    guardrails.push({
      tone: "info",
      text: "Free slots only appear after every paid slot has run. If paid slots fill the visible window, free may never render.",
    });
  }
  if (localMode === "strict") {
    guardrails.push({
      tone: "info",
      text: "Order is determined purely by sort_order + start/end windows. Paid promotions get no automatic priority.",
    });
  }

  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-lg">Rotation & scheduling</h2>
          <p className="text-xs text-muted-foreground">
            Pick how paid vs free slots take turns inside the banner.
          </p>
        </div>
        <Button
          size="sm"
          disabled={!dirty || saving}
          onClick={() =>
            onSave({ mode: localMode, paidWeight: localWeight, freeMinShare: localShare })
          }
        >
          {saving ? "Saving…" : "Save rules"}
        </Button>
      </div>

      {/* How rotation works — plain-language primer */}
      <div className="mb-4 rounded-md border border-hairline bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
        <div className="mb-1 font-medium text-foreground">How timing & weights decide what shows</div>
        <ul className="ml-4 list-disc space-y-1">
          <li>
            <span className="text-foreground">Start / end window:</span> a slot is
            only eligible while <code>now</code> is between its start and end times.
            Slots outside their window are hidden regardless of mode or weight.
          </li>
          <li>
            <span className="text-foreground">Sort order:</span> inside a window,
            lower <code>sort_order</code> renders earlier. Ties are broken by paid first.
          </li>
          <li>
            <span className="text-foreground">Paid weight:</span> in Best value, each paid slot
            is duplicated N times before interleaving, so a 5× paid slot appears
            roughly 5 times per loop.
          </li>
          <li>
            <span className="text-foreground">Free min share:</span> in Best value, at least this
            fraction of the loop is reserved for free slots so promoted airtime
            can't starve organic listings.
          </li>
        </ul>
      </div>



      <div className="grid gap-3">
        {ROTATION_MODES.map((m) => (
          <label
            key={m.value}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors",
              localMode === m.value
                ? "border-primary/60 bg-primary/5"
                : "border-hairline hover:bg-muted/40",
            )}
          >
            <input
              type="radio"
              name="rotation-mode"
              className="mt-1"
              checked={localMode === m.value}
              onChange={() => setLocalMode(m.value)}
            />
            <span className="flex-1">
              <span className="font-medium">{m.label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{m.description}</span>
            </span>
          </label>
        ))}
      </div>

      <div
        className={cn(
          "mt-4 grid gap-4 rounded-md border border-dashed p-3 sm:grid-cols-2",
          localMode === "best_value" ? "opacity-100" : "opacity-50",
        )}
      >
        <div>
          <Label className="text-xs">Paid weight ({localWeight}×)</Label>
          <input
            type="range"
            min={1}
            max={10}
            step={1}
            value={localWeight}
            disabled={localMode !== "best_value"}
            onChange={(e) => setLocalWeight(Number(e.target.value))}
            className="mt-2 w-full"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">
            How many times each paid slot appears in one rotation loop.
          </p>
        </div>
        <div>
          <Label className="text-xs">
            Free minimum share ({Math.round(localShare * 100)}%)
          </Label>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={localShare}
            disabled={localMode !== "best_value"}
            onChange={(e) => setLocalShare(Number(e.target.value))}
            className="mt-2 w-full"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">
            Guaranteed share of airtime for free slots relative to paid.
          </p>
        </div>
      </div>

      {guardrails.length > 0 && (
        <ul className="mt-3 space-y-1">
          {guardrails.map((g, i) => (
            <li
              key={i}
              className={cn(
                "rounded-md border px-3 py-2 text-[11px]",
                g.tone === "warn"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                  : "border-hairline bg-muted/40 text-muted-foreground",
              )}
            >
              {g.tone === "warn" ? "⚠︎ " : "ℹ︎ "}
              {g.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Rotation simulator — preview which slots win under each rotation mode
// without saving. Uses the same pure applyRotationRules as the live banner.
// -----------------------------------------------------------------------------

const SIM_MODES: { value: RotationMode; label: string; hint: string }[] = [
  { value: "strict", label: "Strict", hint: "DB order (sort_order asc, paid first)" },
  { value: "paid_first", label: "Paid first", hint: "All promoted slots, then free" },
  { value: "best_value", label: "Best value", hint: "Weighted interleave of paid vs free" },
];

function SimulatorPresetsBar({
  current,
  onLoad,
}: {
  current: SimulatorPresetPayload;
  onLoad: (payload: SimulatorPresetPayload) => void;
}) {
  const qc = useQueryClient();
  const presetsQ = useQuery({
    queryKey: ["admin", "banner-sim-presets"],
    queryFn: () => adminListSimulatorPresets(),
  });
  const [selectedId, setSelectedId] = useState<string>("");
  const [nameDraft, setNameDraft] = useState("");

  const presets = (presetsQ.data ?? []) as SimulatorPreset[];
  const selected = presets.find((p) => p.id === selectedId);

  const invalidate = () =>
    qc.invalidateQueries({ queryKey: ["admin", "banner-sim-presets"] });

  const saveM = useMutation({
    mutationFn: (v: { name: string }) =>
      adminSaveSimulatorPreset({ data: { name: v.name, payload: current } }),
    onSuccess: (row) => {
      toast.success(`Preset "${row.name}" saved`);
      setSelectedId(row.id);
      setNameDraft("");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message || "Failed to save preset"),
  });
  const deleteM = useMutation({
    mutationFn: (id: string) => adminDeleteSimulatorPreset({ data: { id } }),
    onSuccess: () => {
      toast.success("Preset deleted");
      setSelectedId("");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message || "Failed to delete preset"),
  });

  return (
    <div className="mb-3 rounded-md border border-dashed bg-muted/30 p-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-medium">Saved scenarios</div>
          <p className="text-xs text-muted-foreground">
            Save the current weights, window, and filters as a named preset so
            you can reload and compare Strict / Paid first / Best value later.
          </p>
        </div>
        <div className="text-xs text-muted-foreground">
          {presets.length} saved
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[220px] flex-1">
          <Label className="text-xs">Load preset</Label>
          <Select
            value={selectedId || "__none"}
            onValueChange={(v) => {
              if (v === "__none") {
                setSelectedId("");
                return;
              }
              setSelectedId(v);
              const p = presets.find((x) => x.id === v);
              if (p) {
                onLoad(p.payload);
                toast.success(`Loaded "${p.name}"`);
              }
            }}
          >
            <SelectTrigger className="h-9">
              <SelectValue
                placeholder={presetsQ.isLoading ? "Loading…" : "Select a preset"}
              />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none">— none —</SelectItem>
              {presets.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-[200px] flex-1">
          <Label className="text-xs">Save current as</Label>
          <Input
            className="h-9"
            placeholder={selected ? `${selected.name} (overwrite)` : "e.g. Launch week — paid heavy"}
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            maxLength={80}
          />
        </div>
        <Button
          size="sm"
          onClick={() => {
            const name = nameDraft.trim() || selected?.name;
            if (!name) {
              toast.error("Give the preset a name first");
              return;
            }
            saveM.mutate({ name });
          }}
          disabled={saveM.isPending}
        >
          {saveM.isPending ? "Saving…" : selected && !nameDraft.trim() ? "Update" : "Save"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!selected || deleteM.isPending}
          onClick={() => {
            if (!selected) return;
            if (!confirm(`Delete preset "${selected.name}"?`)) return;
            deleteM.mutate(selected.id);
          }}
        >
          Delete
        </Button>
      </div>
      {selected ? (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Loaded: <span className="text-foreground">{selected.name}</span> · updated{" "}
          {new Date(selected.updated_at).toLocaleString()}
        </p>
      ) : null}
    </div>
  );
}

function RotationSimulatorPanel({
  slots,
  initialMode,
  initialPaidWeight,
  initialFreeMinShare,
}: {
  slots: BannerSlot[];
  initialMode: RotationMode;
  initialPaidWeight: number;
  initialFreeMinShare: number;
}) {
  const [paidWeight, setPaidWeight] = useState(initialPaidWeight);
  const [freeMinShare, setFreeMinShare] = useState(initialFreeMinShare);
  const [maxLoops, setMaxLoops] = useState(12);
  // Seconds each slot dwells before rotating. Live banner uses 7s; admins can
  // adjust to preview slower/faster rotations without changing production.
  const [dwellSeconds, setDwellSeconds] = useState(7);

  // Date range window for the simulator. Defaults to "now" (a single-instant
  // window) so behaviour matches the live banner until an admin picks a range.
  const [range, setRange] = useState<DateRange | undefined>(undefined);
  const windowStart = range?.from ?? new Date();
  const windowEnd = range?.to ?? range?.from ?? new Date();

  // Timezone used for day-boundary math in the daily timeline and window label.
  // Defaults to the admin's browser tz so behaviour matches expectations out of
  // the box; changing it re-buckets the timeline without touching stored slots.
  const [timezone, setTimezone] = useState<string>(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  });
  // Resolve to a valid IANA zone; anything else (empty string, stale preset,
  // typo) transparently falls back to the browser's zone so the timeline math
  // and labels never break. `tzFallback` drives an inline warning chip.
  const { tz: effectiveTimezone, fallback: tzFallback } = useMemo(
    () => resolveTimezone(timezone),
    [timezone],
  );



  // --- Inclusion filters ---------------------------------------------------
  // Live rotation only ever considers status="active" slots whose window is
  // still open. Admins sometimes want to preview what would happen if they
  // resumed paused inventory, kept an expired slot alive, or restricted the
  // set to (or away from) specific advertiser domains before saving.
  const [includePaused, setIncludePaused] = useState(false);
  const [includeExpired, setIncludeExpired] = useState(false);
  const [domainFilterMode, setDomainFilterMode] = useState<"include" | "exclude">(
    "exclude",
  );
  const [domainFilterText, setDomainFilterText] = useState("");
  const domainTokens = domainFilterText
    .split(/[\s,]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  const allDomains = Array.from(new Set(slots.map((s) => s.domain))).sort();

  const activeSlots = slots.filter((s) => {
    // Status gate — mirrors live rules, widened by the include toggles.
    const statusOk =
      s.status === "active" ||
      (includePaused && s.status === "paused") ||
      (includeExpired && s.status === "expired");
    if (!statusOk) return false;
    // Window overlap gate — an "expired by date" slot is only kept when the
    // admin explicitly opts in via includeExpired.
    const start = new Date(s.starts_at).getTime();
    const end = new Date(s.ends_at).getTime();
    const nowMs = Date.now();
    if (end < nowMs && !includeExpired) return false;
    if (!(start <= windowEnd.getTime() && end >= windowStart.getTime())) return false;
    // Domain include/exclude filter — case-insensitive exact match on domain.
    if (domainTokens.length > 0) {
      const hit = domainTokens.includes(s.domain.toLowerCase());
      if (domainFilterMode === "include" && !hit) return false;
      if (domainFilterMode === "exclude" && hit) return false;
    }
    return true;
  });
  const paidCount = activeSlots.filter((s) => s.is_paid).length;
  const freeCount = activeSlots.length - paidCount;

  const columns = SIM_MODES.map((m) => {
    const settings = {
      style_variant: "ticker" as const,
      disabled_paths: [] as string[],
      rotation_mode: m.value,
      paid_weight: paidWeight,
      free_min_share: freeMinShare,
      auto_rotate: false, glow_intensity: 1,
    };
    const ordered = applyRotationRules(activeSlots, settings).slice(0, maxLoops);
    const fallback = describeRotationFallback(activeSlots, settings);
    const paidShare = ordered.length
      ? Math.round((ordered.filter((s) => s.is_paid).length / ordered.length) * 100)
      : 0;
    return { mode: m, ordered, paidShare, fallback };
  });

  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-lg">Rotation simulator</h2>
          <p className="text-xs text-muted-foreground">
            Preview which domains win under each mode before you save. Uses the
            same rules as the live banner — no changes are persisted here.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right text-xs text-muted-foreground">
            <div>
              <span className="text-foreground">{activeSlots.length}</span> active
              {" · "}
              <span className="text-foreground">{paidCount}</span> paid
              {" · "}
              <span className="text-foreground">{freeCount}</span> free
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={activeSlots.length === 0}
            onClick={() => {
              // Build a wide CSV: one row per rank position, one column per mode.
              // Each cell packs domain + paid/free + timestamp so admins can
              // diff Strict vs Paid first vs Best value side-by-side in Sheets.
              const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
              const header = [
                "rank",
                "offset_seconds",
                "timestamp",
                ...columns.map((c) => c.mode.label),
                ...columns.map((c) => `${c.mode.label} — paid?`),
              ];
              const rows: string[][] = [];
              for (let i = 0; i < maxLoops; i++) {
                const at = new Date(
                  windowStart.getTime() + i * dwellSeconds * 1000,
                );
                const row: string[] = [
                  String(i + 1),
                  String(i * dwellSeconds),
                  at.toISOString(),
                ];
                for (const c of columns) row.push(c.ordered[i]?.domain ?? "");
                for (const c of columns)
                  row.push(
                    c.ordered[i] ? (c.ordered[i].is_paid ? "paid" : "free") : "",
                  );
                rows.push(row);
              }
              const csv = [header, ...rows]
                .map((r) => r.map(esc).join(","))
                .join("\n");
              const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `rotation-simulator-${new Date()
                .toISOString()
                .slice(0, 19)
                .replace(/[:T]/g, "-")}.csv`;
              document.body.appendChild(a);
              a.click();
              a.remove();
              URL.revokeObjectURL(url);
              toast.success("Simulator CSV downloaded");
            }}
          >
            Export CSV
          </Button>
        </div>
      </div>

      <SimulatorPresetsBar
        current={{
          paidWeight,
          freeMinShare,
          maxLoops,
          dwellSeconds,
          rangeFrom: range?.from ? range.from.toISOString() : null,
          rangeTo: range?.to ? range.to.toISOString() : null,
          includePaused,
          includeExpired,
          domainFilterMode,
          domainFilterText,
        }}
        onLoad={(p) => {
          setPaidWeight(p.paidWeight);
          setFreeMinShare(p.freeMinShare);
          setMaxLoops(p.maxLoops);
          setDwellSeconds(p.dwellSeconds);
          setIncludePaused(p.includePaused);
          setIncludeExpired(p.includeExpired);
          setDomainFilterMode(p.domainFilterMode);
          setDomainFilterText(p.domainFilterText);
          const from = p.rangeFrom ? new Date(p.rangeFrom) : undefined;
          const to = p.rangeTo ? new Date(p.rangeTo) : undefined;
          setRange(from || to ? { from, to } : undefined);
        }}
      />

      {/* Scheduling guardrails derived from the current slot inventory */}
      <SimulatorGuardrails
        allSlots={slots}
        activeSlots={activeSlots}
        paidCount={paidCount}
        freeCount={freeCount}
      />

      {/* Date range window — filters eligible slots to those overlapping the
          chosen window. Empty range defaults to "now" so behaviour matches
          the live banner until an admin picks a specific preview window. */}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div>
          <Label className="text-xs">Preview window</Label>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "mt-1 h-9 w-[280px] justify-start text-left font-normal",
                  !range?.from && "text-muted-foreground",
                )}
              >
                <CalendarIcon className="mr-2 h-4 w-4" />
                {range?.from ? (
                  range.to ? (
                    <>
                      {format(range.from, "LLL d, y")} –{" "}
                      {format(range.to, "LLL d, y")}
                    </>
                  ) : (
                    format(range.from, "LLL d, y")
                  )
                ) : (
                  <span>Now (live snapshot)</span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="range"
                selected={range}
                onSelect={setRange}
                numberOfMonths={2}
                initialFocus
                className={cn("p-3 pointer-events-auto")}
              />
            </PopoverContent>
          </Popover>
        </div>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const from = new Date();
              const to = new Date();
              to.setDate(to.getDate() + 7);
              setRange({ from, to });
            }}
          >
            Next 7 days
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const from = new Date();
              const to = new Date();
              to.setDate(to.getDate() + 30);
              setRange({ from, to });
            }}
          >
            Next 30 days
          </Button>
        {range?.from ? (
            <Button variant="ghost" size="sm" onClick={() => setRange(undefined)}>
              Reset
            </Button>
          ) : null}
        </div>
        <div>
          <Label className="text-xs">Timezone</Label>
          <TimezoneSelect value={timezone} onChange={setTimezone} />
        </div>
        <div className="ml-auto text-[11px] text-muted-foreground">
          <div>
            Showing slots overlapping{" "}
            <span className="text-foreground">
              {formatInTz(windowStart, effectiveTimezone, "date")}
            </span>
            {windowEnd.getTime() !== windowStart.getTime() ? (
              <>
                {" – "}
                <span className="text-foreground">
                  {formatInTz(windowEnd, effectiveTimezone, "date")}
                </span>
              </>
            ) : null}
          </div>
          <div className="mt-1 flex items-center justify-end gap-1">
            <span className="opacity-70">Boundaries in</span>
            <span
              className="rounded border border-hairline bg-background/60 px-1.5 py-0.5 font-mono text-[10px] text-foreground"
              title="Active timezone used for date-range overlap and daily buckets"
            >
              {effectiveTimezone}
            </span>
            {tzFallback ? (
              <span
                className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300"
                title={`"${String(timezone)}" is not a valid IANA timezone — falling back to your browser zone.`}
              >
                fallback
              </span>
            ) : null}
          </div>
        </div>


      </div>


      {/* Inclusion filters — status toggles + advertiser-domain allow/deny.
          These only affect the simulator's eligible set, never live output. */}
      <div className="mb-4 rounded-md border border-dashed bg-background/40 p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium">Inclusion filters</span>
          <span className="text-[11px] text-muted-foreground">
            Preview-only — live rotation still uses status=active + open window.
          </span>
          {(includePaused ||
            includeExpired ||
            domainTokens.length > 0) ? (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto h-7 text-[11px]"
              onClick={() => {
                setIncludePaused(false);
                setIncludeExpired(false);
                setDomainFilterText("");
                setDomainFilterMode("exclude");
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex items-start gap-2 rounded border px-2 py-2 text-xs">
            <Switch checked={includePaused} onCheckedChange={setIncludePaused} />
            <span>
              <span className="block font-medium">Include paused</span>
              <span className="block text-[10px] text-muted-foreground">
                Preview slots currently held back by status=paused.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 rounded border px-2 py-2 text-xs">
            <Switch checked={includeExpired} onCheckedChange={setIncludeExpired} />
            <span>
              <span className="block font-medium">Include expired</span>
              <span className="block text-[10px] text-muted-foreground">
                Keep slots whose end date has passed or status=expired.
              </span>
            </span>
          </label>
          <div className="sm:col-span-2">
            <div className="mb-1 flex items-center justify-between">
              <Label className="text-xs">Advertiser domains</Label>
              <Select
                value={domainFilterMode}
                onValueChange={(v) => setDomainFilterMode(v as "include" | "exclude")}
              >
                <SelectTrigger className="h-7 w-[130px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="include">Only these</SelectItem>
                  <SelectItem value="exclude">Exclude these</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Input
              value={domainFilterText}
              onChange={(e) => setDomainFilterText(e.target.value)}
              placeholder="example.com, another.io"
              className="h-8 text-xs"
              list="rotation-sim-domains"
            />
            <datalist id="rotation-sim-domains">
              {allDomains.map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
            {domainTokens.length > 0 ? (
              <div className="mt-1 text-[10px] text-muted-foreground">
                {domainFilterMode === "include" ? "Only" : "Excluding"}{" "}
                <span className="font-mono text-foreground">
                  {domainTokens.join(", ")}
                </span>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">



        <div>
          <Label className="text-xs">Paid weight ({paidWeight}×)</Label>
          <input
            type="range"
            min={1}
            max={10}
            step={1}
            value={paidWeight}
            onChange={(e) => setPaidWeight(Number(e.target.value))}
            className="mt-2 w-full"
          />
        </div>
        <div>
          <Label className="text-xs">
            Free min share ({Math.round(freeMinShare * 100)}%)
          </Label>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={freeMinShare}
            onChange={(e) => setFreeMinShare(Number(e.target.value))}
            className="mt-2 w-full"
          />
        </div>
        <div>
          <Label className="text-xs">Preview length ({maxLoops})</Label>
          <input
            type="range"
            min={4}
            max={24}
            step={1}
            value={maxLoops}
            onChange={(e) => setMaxLoops(Number(e.target.value))}
            className="mt-2 w-full"
          />
        </div>
        <div>
          <Label className="text-xs">Dwell per slot ({dwellSeconds}s)</Label>
          <input
            type="range"
            min={2}
            max={30}
            step={1}
            value={dwellSeconds}
            onChange={(e) => setDwellSeconds(Number(e.target.value))}
            className="mt-2 w-full"
          />
          <div className="mt-1 text-[10px] text-muted-foreground">
            Full cycle ≈{" "}
            {(() => {
              const total = maxLoops * dwellSeconds;
              return total < 60
                ? `${total}s`
                : `${Math.floor(total / 60)}m ${total % 60}s`;
            })()}
          </div>
        </div>
      </div>

      {activeSlots.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No active slots to simulate. Add slots or adjust their start/end windows.
        </p>
      ) : (
        <>
          {/* Coverage breakdown — how many paid vs free slots each mode can
              actually surface inside the current preview window, with
              shortfalls flagged so admins spot starvation at a glance. */}
          <div className="mb-3 rounded-md border bg-background/40 p-3">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <div className="text-sm font-medium">Coverage breakdown</div>
              <div className="text-[11px] text-muted-foreground">
                Preview length {maxLoops} · {paidCount} paid / {freeCount} free available
              </div>
            </div>
            <div className="grid gap-2 md:grid-cols-3">
              {columns.map(({ mode, ordered }) => {
                const paidRanks = ordered.filter((s) => s.is_paid).length;
                const freeRanks = ordered.length - paidRanks;
                const uniquePaid = new Set(
                  ordered.filter((s) => s.is_paid).map((s) => s.id),
                ).size;
                const uniqueFree = new Set(
                  ordered.filter((s) => !s.is_paid).map((s) => s.id),
                ).size;
                const targetFree =
                  mode.value === "best_value"
                    ? Math.round(maxLoops * freeMinShare)
                    : 0;
                const shortfalls: string[] = [];
                if (paidCount > 0 && uniquePaid < paidCount)
                  shortfalls.push(
                    `${paidCount - uniquePaid} paid slot${
                      paidCount - uniquePaid === 1 ? "" : "s"
                    } never appear`,
                  );
                if (freeCount > 0 && uniqueFree < freeCount)
                  shortfalls.push(
                    `${freeCount - uniqueFree} free slot${
                      freeCount - uniqueFree === 1 ? "" : "s"
                    } never appear`,
                  );
                if (targetFree > 0 && freeRanks < targetFree)
                  shortfalls.push(
                    `free share ${freeRanks}/${targetFree} below ${Math.round(
                      freeMinShare * 100,
                    )}% target`,
                  );
                if (mode.value === "paid_first" && paidCount > maxLoops)
                  shortfalls.push(
                    `${paidCount - maxLoops} paid slot${
                      paidCount - maxLoops === 1 ? "" : "s"
                    } queued past preview length`,
                  );
                const hasShortfall = shortfalls.length > 0;
                return (
                  <div
                    key={mode.value}
                    className={cn(
                      "rounded-md border p-2 text-xs",
                      hasShortfall
                        ? "border-amber-500/60 bg-amber-500/5"
                        : "bg-background/60",
                    )}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-serif text-sm">{mode.label}</span>
                      {hasShortfall ? (
                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
                          Shortfall
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                          Balanced
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                          Paid ranks
                        </div>
                        <div className="text-foreground">
                          {paidRanks}/{ordered.length || maxLoops}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {uniquePaid}/{paidCount} unique
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                          Free ranks
                        </div>
                        <div className="text-foreground">
                          {freeRanks}/{ordered.length || maxLoops}
                          {targetFree > 0 ? (
                            <span className="ml-1 text-[10px] text-muted-foreground">
                              (target {targetFree})
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {uniqueFree}/{freeCount} unique
                        </div>
                      </div>
                    </div>
                    {hasShortfall ? (
                      <ul className="mt-2 space-y-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                        {shortfalls.map((s) => (
                          <li key={s}>• {s}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

        <div className="grid gap-3 md:grid-cols-3">

          {columns.map(({ mode, ordered, paidShare, fallback }) => (
            <div key={mode.value} className="rounded-md border bg-background/50 p-3">
              <div className="mb-2 flex items-baseline justify-between">
                <div>
                  <div className="font-serif text-sm">
                    {mode.label}
                    {fallback.applied && fallback.effective_mode !== mode.value ? (
                      <span className="ml-1 text-[10px] font-normal uppercase tracking-widest text-amber-600">
                        → {fallback.effective_mode.replace("_", " ")}
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-muted-foreground">{mode.hint}</div>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  <span className="font-mono text-foreground">{paidShare}%</span> paid
                </div>
              </div>
              {fallback.applied ? (
                <div className="mb-2 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                  Fallback: {fallback.message}
                </div>
              ) : null}
              <ol className="space-y-1">
                {ordered.map((s, i) => {
                  const at = new Date(windowStart.getTime() + i * dwellSeconds * 1000);
                  const totalSec = i * dwellSeconds;
                  const stamp =
                    totalSec < 3600
                      ? `+${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, "0")}`
                      : format(at, "MMM d HH:mm:ss");
                  const reasons = explainPick({
                    mode: mode.value,
                    slot: s,
                    index: i,
                    ordered,
                    eligible: activeSlots,
                    paidWeight,
                    freeMinShare,
                    fallback,
                  });
                  return (
                    <li key={`${mode.value}-${i}-${s.id}`}>
                      <details
                        className={cn(
                          "group rounded border px-2 py-1 text-xs",
                          s.is_paid
                            ? "border-amber-500/30 bg-amber-500/10"
                            : "border-hairline",
                        )}
                      >
                        <summary className="flex cursor-pointer list-none items-center gap-2">
                          <span className="w-5 text-right font-mono text-[10px] text-muted-foreground">
                            {i + 1}
                          </span>
                          <span
                            className="w-14 shrink-0 font-mono text-[10px] text-muted-foreground"
                            title={at.toLocaleString()}
                          >
                            {stamp}
                          </span>
                          <span className="truncate font-serif">{s.domain}</span>
                          <span className="ml-auto font-mono text-[9px] uppercase tracking-widest opacity-70">
                            {s.is_paid ? "paid" : "free"}
                          </span>
                          <span className="ml-1 text-[10px] text-muted-foreground transition group-open:rotate-90">
                            ▸
                          </span>
                        </summary>
                        <ul className="mt-1 space-y-0.5 pl-8 text-[10px] text-muted-foreground">
                          {reasons.map((r, ri) => (
                            <li key={ri}>• {r}</li>
                          ))}
                        </ul>
                      </details>
                    </li>
                  );
                })}
              </ol>

              {/* Skipped: eligible slots that never made it into the preview. */}
              {(() => {
                const orderedIds = new Set(ordered.map((s) => s.id));
                const skipped = activeSlots.filter((s) => !orderedIds.has(s.id));
                if (skipped.length === 0) return null;
                return (
                  <details className="mt-2 rounded border border-dashed px-2 py-1 text-xs">
                    <summary className="cursor-pointer text-[11px] text-muted-foreground">
                      Skipped in this preview ({skipped.length})
                    </summary>
                    <ul className="mt-1 space-y-0.5 pl-3 text-[10px] text-muted-foreground">
                      {skipped.map((s) => {
                        const reasons = explainSkip({
                          mode: mode.value,
                          slot: s,
                          eligible: activeSlots,
                          maxLoops,
                          paidWeight,
                          freeMinShare,
                        });
                        return (
                          <li key={s.id}>
                            <span className="font-serif text-foreground">
                              {s.domain}
                            </span>{" "}
                            <span className="opacity-70">
                              ({s.is_paid ? "paid" : "free"})
                            </span>
                            <ul className="pl-3">
                              {reasons.map((r, ri) => (
                                <li key={ri}>• {r}</li>
                              ))}
                            </ul>
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                );
              })()}

            </div>
          ))}
        </div>

        {/* Daily timeline — day-by-day winners across the selected window so
            admins can see how rotation shifts as slots start, end, or fall out
            of eligibility over time. */}
        <AdminErrorBoundary title="Daily timeline crashed">
          <DailyTimeline
            slots={slots}
            windowStart={windowStart}
            windowEnd={windowEnd}
            includePaused={includePaused}
            includeExpired={includeExpired}
            domainFilterMode={domainFilterMode}
            domainTokens={domainTokens}
            paidWeight={paidWeight}
            freeMinShare={freeMinShare}
            dwellSeconds={dwellSeconds}
            maxLoops={maxLoops}
            timezone={effectiveTimezone}
          />
        </AdminErrorBoundary>

        </>

      )}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Daily timeline — for each day in the selected preview window, re-run
// applyRotationRules against the slots eligible on that specific day and show
// the winning pick per mode. Caps at 60 days so the grid stays scannable; the
// slot-level preview above already covers sub-day granularity.
// -----------------------------------------------------------------------------
// Paid-slot urgency tiering. Drives the color-coded styling shown across the
// Daily timeline's paid cells, the "Paid slots on this window" chip strip, and
// the accompanying legend so admins can scan for slots about to expire.
type PaidUrgency = {
  key: "ended" | "critical" | "soon" | "week" | "healthy";
  label: string;
  wrap: string; // borders + backgrounds
  wrapHover: string;
  dot: string; // small legend swatch
  text: string; // urgency chip text
};
function paidUrgencyFor(daysRemaining: number): PaidUrgency {
  if (daysRemaining <= 0)
    return {
      key: "ended",
      label: "Ended",
      wrap: "border-slate-400/50 bg-slate-400/10",
      wrapHover: "hover:border-slate-400 hover:bg-slate-400/20",
      dot: "bg-slate-400",
      text: "text-slate-500 dark:text-slate-400",
    };
  if (daysRemaining <= 1)
    return {
      key: "critical",
      label: "≤1 day · critical",
      wrap: "border-rose-500/60 bg-rose-500/10 ring-1 ring-rose-500/40 animate-pulse",
      wrapHover: "hover:border-rose-500 hover:bg-rose-500/20",
      dot: "bg-rose-500",
      text: "text-rose-600 dark:text-rose-400",
    };
  if (daysRemaining <= 3)
    return {
      key: "soon",
      label: "≤3 days · expiring soon",
      wrap: "border-orange-500/50 bg-orange-500/10",
      wrapHover: "hover:border-orange-500 hover:bg-orange-500/20",
      dot: "bg-orange-500",
      text: "text-orange-600 dark:text-orange-400",
    };
  if (daysRemaining <= 7)
    return {
      key: "week",
      label: "≤7 days · ending this week",
      wrap: "border-amber-500/40 bg-amber-500/10",
      wrapHover: "hover:border-amber-500 hover:bg-amber-500/20",
      dot: "bg-amber-500",
      text: "text-amber-700 dark:text-amber-400",
    };
  return {
    key: "healthy",
    label: ">7 days · healthy",
    wrap: "border-emerald-500/40 bg-emerald-500/10",
    wrapHover: "hover:border-emerald-500 hover:bg-emerald-500/20",
    dot: "bg-emerald-500",
    text: "text-emerald-700 dark:text-emerald-400",
  };
}

const PAID_URGENCY_LEGEND: PaidUrgency[] = [
  paidUrgencyFor(0),
  paidUrgencyFor(1),
  paidUrgencyFor(3),
  paidUrgencyFor(7),
  paidUrgencyFor(999),
];

function PaidUrgencyLegend() {
  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-hairline bg-background/40 px-2.5 py-1.5 text-[10.5px]"
      role="note"
      aria-label="Paid slot color legend"
    >
      <span className="font-serif text-[11px] uppercase tracking-widest text-muted-foreground">
        Paid legend
      </span>
      {PAID_URGENCY_LEGEND.map((u) => (
        <span key={u.key} className="inline-flex items-center gap-1.5">
          <span className={`inline-block h-2 w-2 rounded-full ${u.dot}`} />
          <span className={u.text}>{u.label}</span>
        </span>
      ))}
    </div>
  );
}

function DailyTimeline({
  slots,
  windowStart,
  windowEnd,
  includePaused,
  includeExpired,
  domainFilterMode,
  domainTokens,
  paidWeight,
  freeMinShare,
  dwellSeconds,
  maxLoops,
  timezone,

}: {
  slots: BannerSlot[];
  windowStart: Date;
  windowEnd: Date;
  includePaused: boolean;
  includeExpired: boolean;
  domainFilterMode: "include" | "exclude";
  domainTokens: string[];
  paidWeight: number;
  freeMinShare: number;
  dwellSeconds: number;
  maxLoops: number;
  timezone: string;
}) {
  // Bucket the window into days in the admin's chosen timezone so the eligible
  // set for each row matches "what does day X look like in my clock", not the
  // server's UTC clock or the browser's local clock when they differ.
  const startDay = zonedDayStart(windowStart, timezone);
  const endDayStart = zonedDayStart(windowEnd, timezone);
  const spanMs = endDayStart.getTime() - startDay.getTime();
  const dayCount = Math.max(1, Math.min(60, Math.floor(spanMs / 86_400_000) + 1));

  const days = Array.from({ length: dayCount }, (_, i) => {
    const dayStart = zonedAddDays(startDay, i, timezone);
    const dayEnd = new Date(zonedAddDays(dayStart, 1, timezone).getTime() - 1);
    return { dayStart, dayEnd };
  });


  const eligibleFor = (dayStart: Date, dayEnd: Date) =>
    slots.filter((s) => {
      const statusOk =
        s.status === "active" ||
        (includePaused && s.status === "paused") ||
        (includeExpired && s.status === "expired");
      if (!statusOk) return false;
      const start = new Date(s.starts_at).getTime();
      const end = new Date(s.ends_at).getTime();
      if (end < dayStart.getTime() && !includeExpired) return false;
      if (!(start <= dayEnd.getTime() && end >= dayStart.getTime())) return false;
      if (domainTokens.length > 0) {
        const hit = domainTokens.includes(s.domain.toLowerCase());
        if (domainFilterMode === "include" && !hit) return false;
        if (domainFilterMode === "exclude" && hit) return false;
      }
      return true;
    });

  const rows = days.map(({ dayStart, dayEnd }) => {
    const dayEligible = eligibleFor(dayStart, dayEnd);
    const perMode = SIM_MODES.map((m) => {
      const settings = {
        style_variant: "ticker" as const,
        disabled_paths: [] as string[],
        rotation_mode: m.value,
        paid_weight: paidWeight,
        free_min_share: freeMinShare,
      auto_rotate: false, glow_intensity: 1,
      };
      const ordered = applyRotationRules(dayEligible, settings).slice(0, maxLoops);
      const winner = ordered[0] ?? null;
      const paidCount = ordered.filter((s) => s.is_paid).length;
      const paidShare = ordered.length
        ? Math.round((paidCount / ordered.length) * 100)
        : 0;
      return { mode: m, winner, paidShare, rotationLen: ordered.length };
    });
    return { dayStart, dayEnd, eligible: dayEligible, perMode };
  });

  const truncated = spanMs / 86_400_000 + 1 > 60;

  // Paid slots that appear anywhere in the visible window — surfaced above the
  // table so admins can see everything they're paying for at a glance and
  // click through to manage it.
  const paidInWindow = useMemo(() => {
    const seen = new Map<string, BannerSlot>();
    for (const { eligible } of rows) {
      for (const s of eligible) if (s.is_paid && !seen.has(s.id)) seen.set(s.id, s);
    }
    return Array.from(seen.values()).sort(
      (a, b) => new Date(a.ends_at).getTime() - new Date(b.ends_at).getTime(),
    );
  }, [rows]);

  const [managing, setManaging] = useState<BannerSlot | null>(null);
  const [paidSearch, setPaidSearch] = useState("");
  const paidQ = paidSearch.trim().toLowerCase();
  const filteredPaid = useMemo(
    () => (paidQ ? paidInWindow.filter((s) => s.domain.toLowerCase().includes(paidQ)) : paidInWindow),
    [paidInWindow, paidQ],
  );
  const paidIdFilter = useMemo(
    () => (paidQ ? new Set(filteredPaid.map((s) => s.id)) : null),
    [filteredPaid, paidQ],
  );

  return (
    <div className="mt-4 rounded-md border bg-background/50 p-3">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <div>
          <h3 className="font-serif text-sm">Daily timeline</h3>
          <p className="text-[11px] text-muted-foreground">
            Which slot wins first each day under each mode. Dwell {dwellSeconds}s,
            up to {maxLoops} slots per day considered.
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Day boundaries computed in{" "}
            <span
              className="rounded border border-hairline bg-background/60 px-1.5 py-0.5 font-mono text-[10px] text-foreground"
              title="Timezone used for day-boundary bucketing and column labels"
            >
              {timezone}
            </span>
          </p>
        </div>
        <div className="text-[11px] text-muted-foreground">
          <span className="font-mono text-foreground">{dayCount}</span> day
          {dayCount === 1 ? "" : "s"}
          {truncated ? " (capped at 60)" : ""}
        </div>
      </div>

      {paidInWindow.length > 0 && (
        <div className="mb-3 rounded-md border border-amber-500/30 bg-amber-500/5 p-2">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500" />
            <span className="font-serif text-xs">
              Paid slots on this timeline ({filteredPaid.length}
              {paidQ ? ` of ${paidInWindow.length}` : ""})
            </span>
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
              click to manage · color = days remaining
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              <Input
                value={paidSearch}
                onChange={(e) => setPaidSearch(e.target.value)}
                placeholder="Filter paid domains…"
                className="h-7 w-52 text-[11px]"
                aria-label="Search paid slots by domain"
              />
              {paidQ && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[10px]"
                  onClick={() => setPaidSearch("")}
                >
                  Clear
                </Button>
              )}
            </div>
          </div>
          {paidQ && filteredPaid.length === 0 && (
            <div className="mb-1.5 text-[11px] text-muted-foreground">
              No paid domain matches “{paidSearch}” in this window.
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">

            {filteredPaid.map((s) => {
              const remaining = Math.max(
                0,
                Math.ceil((new Date(s.ends_at).getTime() - Date.now()) / 86_400_000),
              );
              const u = paidUrgencyFor(remaining);
              const price =
                s.label_price != null
                  ? `${s.currency ?? "USD"} ${s.label_price.toLocaleString()}`
                  : "No price recorded";
              const tip = `${s.domain}\nPaid: ${price}\nStarts: ${formatInTz(new Date(s.starts_at), timezone, "day")}\nEnds: ${formatInTz(new Date(s.ends_at), timezone, "day")}\nDays remaining: ${remaining}\nStatus: ${u.label}`;
              const opening = managing?.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  data-paid-slot-id={s.id}
                  onClick={() => setManaging(s)}
                  aria-busy={opening}
                  className={`group flex items-center gap-1.5 rounded border px-2 py-1 text-left text-[11px] transition ${u.wrap} ${u.wrapHover} ${opening ? "ring-2 ring-offset-1 ring-amber-500/70" : ""}`}
                  title={tip}
                  aria-label={tip}
                >
                  {opening ? (
                    <Loader2 className="h-3 w-3 animate-spin text-amber-600" />
                  ) : (
                    <span className={`inline-block h-1.5 w-1.5 rounded-full ${u.dot}`} />
                  )}
                  <span className="font-serif">{s.domain}</span>
                  <span className={`font-mono text-[9px] uppercase tracking-widest ${u.text}`}>
                    {opening ? "opening…" : `${remaining}d left`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <PaidUrgencyLegend />


      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-xs">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-widest text-muted-foreground">
              <th className="py-1 pr-3 font-normal">Day ({timezone})</th>

              <th className="py-1 pr-3 font-normal">Eligible</th>
              {SIM_MODES.map((m) => (
                <th key={m.value} className="py-1 pr-3 font-normal">
                  {m.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ dayStart, eligible, perMode }, i) => {
              const activeDomain = managing?.domain.toLowerCase() ?? null;
              const rowHasActive =
                activeDomain !== null &&
                perMode.some((p) => p.winner?.domain.toLowerCase() === activeDomain);
              return (
              <tr
                key={i}
                className={`border-t border-hairline align-top transition-colors ${
                  rowHasActive ? "bg-amber-500/5" : ""
                }`}
              >
                <td className="py-1 pr-3 font-mono text-[11px] text-muted-foreground">
                  {formatInTz(dayStart, timezone, "day")}
                </td>
                <td className="py-1 pr-3 text-[11px] text-muted-foreground">
                  {eligible.length}
                </td>
                {perMode.map(({ mode, winner, paidShare, rotationLen }) => {
                  const isActiveDomain =
                    !!winner && activeDomain !== null && winner.domain.toLowerCase() === activeDomain;
                  return (
                  <td key={mode.value} className="py-1 pr-3">
                    {winner ? (
                      winner.is_paid ? (
                        (() => {
                          const remaining = Math.max(
                            0,
                            Math.ceil(
                              (new Date(winner.ends_at).getTime() - Date.now()) /
                                86_400_000,
                            ),
                          );
                          const price =
                            winner.label_price != null
                              ? `${winner.currency ?? "USD"} ${winner.label_price.toLocaleString()}`
                              : "No price recorded";
                          const u = paidUrgencyFor(remaining);
                          const dimmed = paidIdFilter !== null && !paidIdFilter.has(winner.id);
                          const tip = `${winner.domain} — PAID slot\nPaid: ${price}\nStarts: ${formatInTz(new Date(winner.starts_at), timezone, "day")}\nEnds: ${formatInTz(new Date(winner.ends_at), timezone, "day")}\nDays remaining: ${remaining} (${u.label})\n${rotationLen} slot${rotationLen === 1 ? "" : "s"} in rotation · ${paidShare}% paid\nClick to extend, shorten, or delete.${dimmed ? "\n(Hidden by current paid-domain filter)" : ""}${isActiveDomain ? "\n(Currently open in the drilldown)" : ""}`;
                          const opening = managing?.id === winner.id;
                          const activeRing = opening
                            ? "ring-2 ring-amber-500/70"
                            : isActiveDomain
                              ? "ring-2 ring-amber-500/50 ring-offset-1 ring-offset-background bg-amber-500/10"
                              : "";
                          return (
                            <button
                              type="button"
                              data-paid-slot-id={winner.id}
                              data-active-domain={isActiveDomain ? "1" : undefined}
                              aria-current={opening ? "true" : undefined}
                              onClick={() => setManaging(winner)}
                              aria-busy={opening}
                              className={`w-full rounded border px-1.5 py-0.5 text-left transition ${u.wrap} ${u.wrapHover} ${dimmed ? "opacity-25 grayscale" : ""} ${activeRing}`}
                              title={tip}
                              aria-label={tip}
                            >
                              <div className="flex items-center gap-1 truncate font-serif">
                                {opening ? (
                                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-amber-600" />
                                ) : (
                                  <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${u.dot}`} />
                                )}
                                <span className="truncate">{winner.domain}</span>
                                {isActiveDomain && !opening && (
                                  <span
                                    className="ml-auto rounded-sm bg-amber-500/20 px-1 font-mono text-[8px] uppercase tracking-widest text-amber-700 dark:text-amber-300"
                                    aria-hidden="true"
                                  >
                                    open
                                  </span>
                                )}
                              </div>
                              <div className={`font-mono text-[9px] uppercase tracking-widest ${u.text}`}>
                                {opening ? "opening manager…" : `paid · ${paidShare}% · ${remaining}d left`}
                              </div>
                            </button>
                          );
                        })()
                      ) : (
                        <div
                          className={`rounded border px-1.5 py-0.5 ${
                            isActiveDomain
                              ? "border-amber-500/50 bg-amber-500/10 ring-2 ring-amber-500/40"
                              : "border-hairline"
                          }`}
                          title={`${rotationLen} slot${rotationLen === 1 ? "" : "s"} in rotation · ${paidShare}% paid${isActiveDomain ? "\n(Currently open in the drilldown)" : ""}`}
                          data-active-domain={isActiveDomain ? "1" : undefined}
                        >
                          <div className="flex items-center gap-1 truncate font-serif">
                            <span className="truncate">{winner.domain}</span>
                            {isActiveDomain && (
                              <span
                                className="ml-auto rounded-sm bg-amber-500/20 px-1 font-mono text-[8px] uppercase tracking-widest text-amber-700 dark:text-amber-300"
                                aria-hidden="true"
                              >
                                open
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[9px] uppercase tracking-widest opacity-70">
                            free · {paidShare}%
                          </div>
                        </div>
                      )
                    ) : (
                      <span className="text-[10px] text-muted-foreground">—</span>
                    )}
                  </td>
                  );
                })}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <AdminErrorBoundary
        title="Paid slot manager crashed"
        onReset={() => setManaging(null)}
      >
        <PaidSlotManagerDialog
          slot={managing}
          allSlots={slots}
          timezone={timezone}
          onClose={() => setManaging(null)}
        />
      </AdminErrorBoundary>
    </div>
  );
}

// -----------------------------------------------------------------------------
// PaidSlotManagerDialog — extend, shorten, or delete a paid banner slot from
// the daily timeline. Deletion requires an explicit confirmation because the
// slot has been paid for and cutting it short forfeits the remaining airtime.
// -----------------------------------------------------------------------------
function PaidSlotManagerDialog(props: {
  slot: BannerSlot | null;
  allSlots: BannerSlot[];
  timezone: string;
  onClose: () => void;
}) {
  // Wrapper: guard the null case here (no hooks) so the inner component's
  // hook order stays stable across open/close transitions. Previously the
  // inner body called useState/useEffect AFTER `if (!slot) return null`,
  // which caused "Rendered more hooks than during the previous render"
  // when a domain in the Daily timeline was clicked — blanking the page.
  if (!props.slot) return null;
  return <PaidSlotManagerDialogInner {...props} slot={props.slot} />;
}

function PaidSlotManagerDialogInner({
  slot,
  allSlots,
  timezone,
  onClose,
}: {
  slot: BannerSlot;
  allSlots: BannerSlot[];
  timezone: string;
  onClose: () => void;
}) {

  const qc = useQueryClient();
  const [adjustDays, setAdjustDays] = useState<number>(7);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [overlapError, setOverlapError] = useState<string | null>(null);

  const open = slot !== null;

  const update = useMutation({
    mutationFn: (vars: { newEndsAt: string; daysChanged: number }) =>
      adminAdjustPaidSlotEnd({
        data: {
          id: slot!.id,
          new_ends_at: vars.newEndsAt,
          days_changed: vars.daysChanged,
        },
      }),
    onSuccess: (_r, vars) => {
      qc.invalidateQueries({ queryKey: ["admin", "banner", "slots"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["admin", "paid-slot-audit", slot!.id] });
      toast.success(
        `${vars.daysChanged >= 0 ? "Extended" : "Shortened"} by ${Math.abs(vars.daysChanged)}d — recorded in audit trail.`,
      );
      onClose();
    },
    onError: (e: Error) => toast.error(e.message || "Failed to update slot"),
  });

  const del = useMutation({
    mutationFn: () => adminDeletePaidSlotAudited({ data: { id: slot!.id } }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["admin", "banner", "slots"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["admin", "paid-slot-audit", slot!.id] });
      toast.success(
        `Paid slot deleted — ${r.forfeited_days}d forfeited, recorded in audit trail.`,
      );
      setConfirmDelete(false);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message || "Failed to delete slot"),
  });

  const auditQuery = useQuery({
    queryKey: ["admin", "paid-slot-audit", slot?.id ?? "none"],
    queryFn: () => adminListPaidSlotAudit({ data: { slot_id: slot!.id, limit: 20 } }),
    enabled: !!slot,
    staleTime: 15_000,
  });

  // (null-guarded by PaidSlotManagerDialog wrapper — slot is guaranteed non-null here)

  const now = Date.now();
  const startsAt = new Date(slot.starts_at);
  const endsAt = new Date(slot.ends_at);
  const daysRemaining = Math.max(0, Math.ceil((endsAt.getTime() - now) / 86_400_000));
  const totalDays = Math.max(
    1,
    Math.ceil((endsAt.getTime() - startsAt.getTime()) / 86_400_000),
  );
  const priceLabel =
    slot.label_price != null
      ? `${slot.currency ?? "USD"} ${slot.label_price.toLocaleString()}`
      : "—";

  // Find any OTHER paid slot for the same domain that would overlap with
  // the proposed [startsAt, proposedEnd] range. Two ranges [a1,a2] and
  // [b1,b2] overlap iff a1 <= b2 && b1 <= a2.
  const findOverlaps = (proposedEndMs: number): BannerSlot[] => {
    const aStart = startsAt.getTime();
    const aEnd = proposedEndMs;
    const domainKey = slot.domain.toLowerCase();
    const hits: BannerSlot[] = [];
    for (const other of allSlots) {
      if (other.id === slot.id) continue;
      if (!other.is_paid) continue;
      if (other.domain.toLowerCase() !== domainKey) continue;
      const bStart = new Date(other.starts_at).getTime();
      const bEnd = new Date(other.ends_at).getTime();
      if (aStart <= bEnd && bStart <= aEnd) hits.push(other);
    }
    return hits.sort(
      (a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
    );
  };

  const applyDelta = (deltaDays: number) => {
    setOverlapError(null);
    const base = Math.max(endsAt.getTime(), now);
    const next = new Date(base + deltaDays * 86_400_000);
    if (next.getTime() <= startsAt.getTime()) {
      toast.error("Cannot shorten past the slot's start time.");
      return;
    }
    const clashes = findOverlaps(next.getTime());
    if (clashes.length > 0) {
      const list = clashes
        .map(
          (c) =>
            `${formatInTz(new Date(c.starts_at), timezone, "day")} → ${formatInTz(new Date(c.ends_at), timezone, "day")}`,
        )
        .join("; ");
      setOverlapError(
        `Would overlap ${clashes.length} paid slot${clashes.length === 1 ? "" : "s"} for ${slot.domain}: ${list}. Adjust one of the slots so their date ranges don't collide.`,
      );
      toast.error(
        `Overlapping ${clashes.length} paid range${clashes.length === 1 ? "" : "s"} — change blocked.`,
      );
      return;
    }
    update.mutate({ newEndsAt: next.toISOString(), daysChanged: deltaDays });
  };

  // Live conflict preview for the currently selected adjustDays — recomputed
  // on every render so the pinned card + buttons reflect every clash pre-submit.
  const baseMs = Math.max(endsAt.getTime(), now);
  const extendPreviewMs = baseMs + adjustDays * 86_400_000;
  const shortenPreviewMs = baseMs - adjustDays * 86_400_000;
  const extendClashes = findOverlaps(extendPreviewMs);
  const shortenValid = shortenPreviewMs > startsAt.getTime();
  const shortenClashes = shortenValid ? findOverlaps(shortenPreviewMs) : [];
  const anyClash = extendClashes.length > 0 || shortenClashes.length > 0;
  // Largest safe ±days (1..90) that produces zero overlap. 0 = no safe value.
  const MAX_SUGGEST = 90;
  let maxSafeExtend = 0;
  for (let n = 1; n <= MAX_SUGGEST; n++) {
    if (findOverlaps(baseMs + n * 86_400_000).length === 0) maxSafeExtend = n;
    else break;
  }
  let maxSafeShorten = 0;
  for (let n = 1; n <= MAX_SUGGEST; n++) {
    const ms = baseMs - n * 86_400_000;
    if (ms <= startsAt.getTime()) break;
    if (findOverlaps(ms).length === 0) maxSafeShorten = n;
    else break;
  }
  const safeExtendEnd = maxSafeExtend > 0 ? new Date(baseMs + maxSafeExtend * 86_400_000) : null;
  const safeShortenEnd = maxSafeShorten > 0 ? new Date(baseMs - maxSafeShorten * 86_400_000) : null;
  // Nearest conflict-free alternative ±day values around the current adjustDays.
  const findNearestSafeDays = (dir: "extend" | "shorten", limit = 12): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    const isSafe = (n: number) => {
      if (n < 1 || n > MAX_SUGGEST) return false;
      const ms = dir === "extend" ? baseMs + n * 86_400_000 : baseMs - n * 86_400_000;
      if (dir === "shorten" && ms <= startsAt.getTime()) return false;
      return findOverlaps(ms).length === 0;
    };
    for (let step = 1; step <= MAX_SUGGEST && out.length < limit; step++) {
      for (const cand of [adjustDays - step, adjustDays + step]) {
        if (seen.has(cand)) continue;
        seen.add(cand);
        if (isSafe(cand)) {
          out.push(cand);
          if (out.length >= limit) break;
        }
      }
    }
    return out.sort((a, b) => a - b);
  };
  const extendAlternativesAll = extendClashes.length > 0 ? findNearestSafeDays("extend") : [];
  const shortenAlternativesAll = shortenClashes.length > 0 ? findNearestSafeDays("shorten") : [];
  const ALT_WINDOW = 3;
  const [extendCursor, setExtendCursor] = useState(0);
  const [shortenCursor, setShortenCursor] = useState(0);
  // Reset cursor when the alternatives list changes shape (e.g. new clashes).
  useEffect(() => {
    setExtendCursor(0);
  }, [extendAlternativesAll.length]);
  useEffect(() => {
    setShortenCursor(0);
  }, [shortenAlternativesAll.length]);
  const clampCursor = (c: number, len: number) =>
    len === 0 ? 0 : Math.max(0, Math.min(c, Math.max(0, len - ALT_WINDOW)));
  const extendStart = clampCursor(extendCursor, extendAlternativesAll.length);
  const shortenStart = clampCursor(shortenCursor, shortenAlternativesAll.length);
  const extendAlternatives = extendAlternativesAll.slice(extendStart, extendStart + ALT_WINDOW);
  const shortenAlternatives = shortenAlternativesAll.slice(shortenStart, shortenStart + ALT_WINDOW);
  const cycleAlternatives = (dir: "extend" | "shorten", delta: number) => {
    const all = dir === "extend" ? extendAlternativesAll : shortenAlternativesAll;
    if (all.length === 0) return;
    const curStart = dir === "extend" ? extendStart : shortenStart;
    const maxStart = Math.max(0, all.length - ALT_WINDOW);
    const nextStart = ((curStart + delta) % (maxStart + 1) + (maxStart + 1)) % (maxStart + 1);
    if (dir === "extend") setExtendCursor(nextStart);
    else setShortenCursor(nextStart);
    // Auto-update input to the first visible alternative in the new window.
    const nextVal = all[nextStart];
    if (typeof nextVal === "number") setAdjustDays(nextVal);
  };

  // Keyboard shortcuts while the manage-slot dialog is open:
  //   ← / →           cycle extend alternatives (falls back to shorten)
  //   Shift+← / Shift+→  cycle shorten alternatives explicitly
  // Skipped when focus is inside an editable field (except our own adjust-days
  // number input, which stays in sync via cycleAlternatives → setAdjustDays).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      const isAdjust = t?.getAttribute?.("data-adjust-days-input") === "1";
      if (!isAdjust && (tag === "INPUT" || tag === "TEXTAREA" || t?.isContentEditable)) return;
      const delta = e.key === "ArrowRight" ? 1 : -1;
      const wantShorten = e.shiftKey;
      const primary: "extend" | "shorten" = wantShorten ? "shorten" : "extend";
      const fallback: "extend" | "shorten" = wantShorten ? "extend" : "shorten";
      const primaryLen =
        primary === "extend" ? extendAlternativesAll.length : shortenAlternativesAll.length;
      const dir = primaryLen > 0 ? primary : fallback;
      const dirLen =
        dir === "extend" ? extendAlternativesAll.length : shortenAlternativesAll.length;
      if (dirLen === 0) return;
      e.preventDefault();
      cycleAlternatives(dir, delta);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, extendAlternativesAll.length, shortenAlternativesAll.length, extendStart, shortenStart, adjustDays]);

  const fmtClashRange = (s: BannerSlot) =>
    `${formatInTz(new Date(s.starts_at), timezone, "day")} → ${formatInTz(new Date(s.ends_at), timezone, "day")}`;
  const ownerLabel = (s: BannerSlot) => {
    if (s.created_by) return s.created_by.slice(0, 8);
    if (s.source && s.source !== "manual") return s.source;
    return "system";
  };
  // Since alternatives are known conflict-free for their direction, each one
  // clears every current clash in that direction. Return a compact label list.
  const explainAlternative = (dir: "extend" | "shorten"): BannerSlot[] =>
    dir === "extend" ? extendClashes : shortenClashes;
  // Close the dialog, scroll every timeline cell for `slotId` into view, and
  // pulse a highlight ring for ~2.5s so the conflicting range is unmistakable.
  const jumpToConflict = (clash: BannerSlot) => {
    if (typeof window === "undefined") return;
    const slotId = clash.id;
    // Keep the dialog mounted so alt-chip selections + inputs survive the jump;
    // just fade the modal chrome out of the way so the timeline underneath is
    // fully visible for ~2.5s while the highlight ring pulses.
    document.body.classList.add("banner-jump-peek");
    // Rich tooltip on highlighted cells: date range + owner/source + clash id
    // so admins can confirm the exact overlap at a glance without reopening
    // the dialog. Restored to the cell's original title after the pulse.
    const owner = clash.created_by
      ? `owner ${clash.created_by.slice(0, 8)}`
      : `source ${clash.source ?? "system"}`;
    const clashTip =
      `⚠ Conflict\n` +
      `${clash.domain}\n` +
      `Range: ${fmtClashRange(clash)}\n` +
      `${owner}\n` +
      `Clash ID: ${slotId}`;
    // Scrolls the matching clash row inside the still-mounted dialog into view
    // and pulses it, so clicking a highlighted cell returns focus to the exact
    // overlap entry without losing the current alternative selections.
    const focusClashRow = () => {
      document.body.classList.remove("banner-jump-peek");
      const row = document.querySelector(
        `[data-clash-row-id="${slotId}"]`,
      ) as HTMLElement | null;
      if (!row) return;
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      const rowClasses = ["ring-2", "ring-destructive", "ring-offset-2", "ring-offset-background"];
      row.classList.add(...rowClasses);
      // Make the clash row keyboard-focusable so it participates in tab order.
      const hadTi = row.getAttribute("tabindex");
      if (hadTi === null) row.setAttribute("tabindex", "-1");
      try { row.focus({ preventScroll: true }); } catch { /* ignore */ }
      window.setTimeout(() => {
        row.classList.remove(...rowClasses);
        if (hadTi === null) row.removeAttribute("tabindex");
      }, 1800);
    };

    requestAnimationFrame(() => {
      setTimeout(() => {
        const els = document.querySelectorAll(
          `[data-paid-slot-id="${slotId}"]`,
        );
        if (els.length === 0) {
          document.body.classList.remove("banner-jump-peek");
          return;
        }
        const first = els[0] as HTMLElement;
        first.scrollIntoView({ behavior: "smooth", block: "center" });
        // Remember where focus was BEFORE the jump so Esc can restore it.
        const preJumpFocus = document.activeElement as HTMLElement | null;

        const classes = [
          "ring-4",
          "ring-destructive",
          "ring-offset-2",
          "ring-offset-background",
          "animate-pulse",
        ];
        const prevTitles: Array<string | null> = [];
        const prevTabIndex: Array<string | null> = [];
        let lastFocusedCell: HTMLElement | null = null;
        const tooltipId = `paid-slot-tip-${slotId}`;

        // Shared visible tooltip element (role="tooltip") so keyboard users
        // see the same rich info sighted mouse users get from `title`.
        const tip = document.createElement("div");
        tip.id = tooltipId;
        tip.setAttribute("role", "tooltip");
        tip.className =
          "fixed z-[100] max-w-xs rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg opacity-0 transition-opacity";
        const tipText = document.createElement("div");
        tipText.className = "whitespace-pre-line";
        tipText.textContent = `${clashTip}\n\n(Enter or Space to jump to this clash row. Esc to dismiss.)`;
        // Focusable action inside the tooltip so keyboard users can open the
        // overlap dialog view of this clash without losing alt selections.
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className =
          "mt-2 inline-flex items-center rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium hover:bg-accent hover:text-accent-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
        openBtn.textContent = "Open overlap dialog";
        openBtn.setAttribute("aria-label", "Open the overlap dialog for this clash (keeps your alternative selections)");
        openBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          focusClashRow();
        });
        // When the button itself receives focus (via Tab from the last cell),
        // keep the tooltip anchored to the most recently focused cell.
        openBtn.addEventListener("focus", () => {
          const anchor = (lastFocusedCell || first) as HTMLElement;
          positionTip(anchor);
        });

        tip.appendChild(tipText);
        tip.appendChild(openBtn);
        document.body.appendChild(tip);
        const positionTip = (anchor: HTMLElement) => {
          const r = anchor.getBoundingClientRect();
          tip.style.opacity = "1";
          const th = tip.offsetHeight;
          const tw = tip.offsetWidth;
          let top = r.top - th - 8;
          if (top < 8) top = r.bottom + 8;
          let left = r.left + r.width / 2 - tw / 2;
          left = Math.max(8, Math.min(left, window.innerWidth - tw - 8));
          tip.style.top = `${top}px`;
          tip.style.left = `${left}px`;
        };
        const hideTip = () => {
          tip.style.opacity = "0";
        };
        // Capture-phase handlers swallow the cell's own onClick / key handlers
        // and instead ping the matching clash row — preserving alt selections.
        const onCellActivate = (ev: Event) => {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          focusClashRow();
        };
        const onCellKey = (ev: KeyboardEvent) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            focusClashRow();
          }
        };
        const onFocus = (ev: FocusEvent) => {
          const t = ev.currentTarget as HTMLElement;
          lastFocusedCell = t;
          positionTip(t);
        };
        const onEnter = (ev: Event) => positionTip(ev.currentTarget as HTMLElement);
        // Keep the tooltip visible when focus / hover moves into the tip itself
        // (e.g., Tab lands on the "Open overlap dialog" button).
        const onBlurOrLeave = (ev: FocusEvent | MouseEvent) => {
          const next = (ev as FocusEvent).relatedTarget as Node | null;
          if (next && tip.contains(next)) return;
          hideTip();
        };
        // Hide when focus/hover leaves the tooltip back out to unrelated space.
        tip.addEventListener("mouseenter", () => { tip.style.opacity = "1"; });
        tip.addEventListener("mouseleave", (ev) => {
          const next = ev.relatedTarget as Node | null;
          const active = document.activeElement as Node | null;
          const stillOnCell = active && Array.from(els).some((c) => c === active);
          if (next && (tip.contains(next))) return;
          if (stillOnCell) return;
          hideTip();
        });
        tip.addEventListener("focusout", (ev) => {
          const next = ev.relatedTarget as Node | null;
          const stillOnCell = next && Array.from(els).some((c) => c === next);
          if (next && (tip.contains(next) || stillOnCell)) return;
          hideTip();
        });

        els.forEach((el, i) => {
          const node = el as HTMLElement;
          node.classList.add(...classes);
          node.style.cursor = "zoom-in";
          prevTitles[i] = node.getAttribute("title");
          prevTabIndex[i] = node.getAttribute("tabindex");
          node.setAttribute("title", `${clashTip}\n\n(Enter/Space/click to jump to this clash row)`);
          node.setAttribute("aria-label", clashTip);
          node.setAttribute("aria-describedby", tooltipId);
          // Ensure the cell is keyboard-reachable even if it isn't a button/link.
          if (!(node instanceof HTMLButtonElement) && !(node instanceof HTMLAnchorElement)) {
            node.setAttribute("tabindex", "0");
            if (!node.getAttribute("role")) node.setAttribute("role", "button");
          }
          node.addEventListener("click", onCellActivate, { capture: true });
          node.addEventListener("keydown", onCellKey, { capture: true });
          node.addEventListener("focus", onFocus);
          node.addEventListener("blur", onBlurOrLeave);
          node.addEventListener("mouseenter", onEnter);
          node.addEventListener("mouseleave", onBlurOrLeave);
        });
        // ---- Skip links + focus trap --------------------------------------
        // Build two skip links so Tab / Shift+Tab move efficiently through
        // {skip-to-clash} → cell1 → cell2 → ... → cellN → {skip-back-to-first}
        // and wrap back to the start. Both links are visually hidden until
        // focused, matching standard "skip to content" a11y patterns.
        const linkClass =
          "fixed left-1/2 -translate-x-1/2 z-[101] rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sr-only focus:not-sr-only";
        const skipToClash = document.createElement("button");
        skipToClash.type = "button";
        skipToClash.className = linkClass + " top-2";
        skipToClash.textContent = "Skip to clash row details";
        skipToClash.addEventListener("click", (ev) => {
          ev.preventDefault();
          focusClashRow();
        });
        const skipToFirstCell = document.createElement("button");
        skipToFirstCell.type = "button";
        skipToFirstCell.className = linkClass + " bottom-2";
        skipToFirstCell.textContent = "Skip back to first highlighted cell";
        skipToFirstCell.addEventListener("click", (ev) => {
          ev.preventDefault();
          try { first.focus(); } catch { /* ignore */ }
        });
        document.body.appendChild(skipToClash);
        document.body.appendChild(skipToFirstCell);
        // Tab order group: [skipToClash, ...cells, openBtn, skipToFirstCell].
        // The tooltip's "Open overlap dialog" button sits after the cells so
        // Tab from the last cell reaches it without leaving the group.
        const order: HTMLElement[] = [
          skipToClash,
          ...(Array.from(els) as HTMLElement[]),
          openBtn,
          skipToFirstCell,
        ];
        // Cells-only cycle list — Left/Right/Home/End move between highlighted
        // cells; Tab/Shift+Tab uses the wider `order` (includes skip links + btn).
        const cellList = Array.from(els) as HTMLElement[];
        const onTrapKey = (ev: KeyboardEvent) => {
          const active = document.activeElement as HTMLElement | null;
          const idx = active ? order.indexOf(active) : -1;
          if (idx === -1) return; // outside our group — let native behavior run
          if (ev.key === "Tab") {
            ev.preventDefault();
            const nextIdx = ev.shiftKey
              ? (idx - 1 + order.length) % order.length
              : (idx + 1) % order.length;
            try { order[nextIdx].focus(); } catch { /* ignore */ }
            return;
          }
          // Arrow / Home / End cycling — only when focus is actually on a
          // highlighted cell (avoids collision with the alt-chip cycler).
          const cellIdx = active ? cellList.indexOf(active) : -1;
          if (cellIdx === -1) return;
          if (ev.key === "ArrowRight" || ev.key === "ArrowDown") {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            try { cellList[(cellIdx + 1) % cellList.length].focus(); } catch { /* ignore */ }
          } else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            try { cellList[(cellIdx - 1 + cellList.length) % cellList.length].focus(); } catch { /* ignore */ }
          } else if (ev.key === "Home") {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            try { cellList[0].focus(); } catch { /* ignore */ }
          } else if (ev.key === "End") {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            try { cellList[cellList.length - 1].focus(); } catch { /* ignore */ }
          }
        };
        window.addEventListener("keydown", onTrapKey, { capture: true });
        // Focus skip link first so Tab reveals the logical order to keyboard users.
        try { skipToClash.focus({ preventScroll: true }); } catch { /* ignore */ }
        // Esc dismisses the highlight and restores focus to the element that
        // was focused before the jump (typically the cell the user activated).
        const onEsc = (ev: KeyboardEvent) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            cleanup({ restoreFocus: true });
          }
        };
        window.addEventListener("keydown", onEsc, { capture: true });

        const cleanup = (opts?: { restoreFocus?: boolean }) => {
          els.forEach((el, i) => {
            const node = el as HTMLElement;
            node.classList.remove(...classes);
            node.style.cursor = "";
            const prev = prevTitles[i];
            if (prev === null) node.removeAttribute("title");
            else node.setAttribute("title", prev);
            if (prev !== null) node.setAttribute("aria-label", prev);
            node.removeAttribute("aria-describedby");
            const prevTi = prevTabIndex[i];
            if (prevTi === null) node.removeAttribute("tabindex");
            else node.setAttribute("tabindex", prevTi);
            node.removeEventListener("click", onCellActivate, { capture: true } as EventListenerOptions);
            node.removeEventListener("keydown", onCellKey, { capture: true } as EventListenerOptions);
            node.removeEventListener("focus", onFocus);
            node.removeEventListener("blur", onBlurOrLeave);
            node.removeEventListener("mouseenter", onEnter);
            node.removeEventListener("mouseleave", onBlurOrLeave);
          });
          window.removeEventListener("keydown", onEsc, { capture: true } as EventListenerOptions);
          window.removeEventListener("keydown", onTrapKey, { capture: true } as EventListenerOptions);
          skipToClash.remove();
          skipToFirstCell.remove();
          tip.remove();
          document.body.classList.remove("banner-jump-peek");
          // On Esc, return focus to whichever element the user was on before
          // the jump — usually the highlighted cell they activated. Fall back
          // to the last focused cell if the original element is no longer in
          // the document (e.g., dialog re-render).
          if (opts?.restoreFocus) {
            const target =
              (preJumpFocus && document.body.contains(preJumpFocus) && preJumpFocus) ||
              (lastFocusedCell && document.body.contains(lastFocusedCell) && lastFocusedCell) ||
              null;
            if (target) {
              try { (target as HTMLElement).focus(); } catch { /* ignore */ }
            }
          }
        };
        window.setTimeout(() => cleanup(), 2500);


      }, 60);
    });
  };


  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) {
          setConfirmDelete(false);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-serif">
            <span>Manage paid slot — {slot.domain}</span>
            {auditQuery.isLoading && (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
            )}
          </DialogTitle>
          <DialogDescription>
            This slot has been paid for. Changes take effect immediately across
            every page that renders the banner.
          </DialogDescription>
          <div role="status" aria-live="polite" className="sr-only">
            {auditQuery.isLoading
              ? `Loading history for ${slot.domain}…`
              : `Slot manager ready for ${slot.domain}.`}
          </div>
        </DialogHeader>

        {/* Pinned details — stays visible while extending/shortening below */}
        <div
          className={`sticky top-0 z-10 space-y-2 rounded-md border p-3 text-xs shadow-sm backdrop-blur transition-colors ${
            anyClash
              ? "border-destructive/60 bg-destructive/10 ring-2 ring-destructive/40"
              : "border-amber-500/40 bg-amber-500/10"
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`font-serif text-[11px] uppercase tracking-widest ${
                anyClash
                  ? "text-destructive"
                  : "text-amber-700 dark:text-amber-400"
              }`}
            >
              {anyClash ? "⚠ Paid slot details · conflict" : "📌 Paid slot details"}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest ${
                anyClash
                  ? "bg-destructive/20 text-destructive"
                  : "bg-amber-500/20 text-amber-800 dark:text-amber-300"
              }`}
            >
              {anyClash ? "overlap" : "pinned"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Paid amount</span>
            <span className="font-mono font-semibold">{priceLabel}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Starts</span>
            <span className="font-mono">
              {formatInTz(startsAt, timezone, "day")}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Ends</span>
            <span className="font-mono">{formatInTz(endsAt, timezone, "day")}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Days remaining</span>
            <span className="font-mono">
              {daysRemaining} of {totalDays}
            </span>
          </div>
          {(() => {
            const extendPreview = new Date(extendPreviewMs);
            const shortenPreview = new Date(shortenPreviewMs);
            const extendHas = extendClashes.length > 0;
            const shortenHas = shortenClashes.length > 0;
            const summarize = (arr: BannerSlot[]) =>
              arr.map((c) => `${fmtClashRange(c)} · ${ownerLabel(c)}`).join(" | ");
            return (
              <div
                className={`mt-1 space-y-1 border-t pt-2 text-[10.5px] ${
                  anyClash ? "border-destructive/30" : "border-amber-500/30"
                }`}
              >
                <div
                  className={`flex justify-between rounded px-1 py-0.5 ${
                    extendHas ? "bg-destructive/10 text-destructive" : ""
                  }`}
                  title={
                    extendHas
                      ? `Overlaps ${extendClashes.length} paid slot(s): ${summarize(extendClashes)}`
                      : undefined
                  }
                >
                  <span
                    className={
                      extendHas
                        ? "font-medium text-destructive"
                        : "text-emerald-700 dark:text-emerald-400"
                    }
                  >
                    Extend +{adjustDays}d →{" "}
                    {extendHas ? `⚠ ${extendClashes.length}` : ""}
                  </span>
                  <span className="font-mono">
                    {formatInTz(extendPreview, timezone, "day")}
                  </span>
                </div>
                <div
                  className={`flex justify-between rounded px-1 py-0.5 ${
                    shortenHas ? "bg-destructive/10 text-destructive" : ""
                  }`}
                  title={
                    shortenHas
                      ? `Overlaps ${shortenClashes.length} paid slot(s): ${summarize(shortenClashes)}`
                      : undefined
                  }
                >
                  <span
                    className={
                      shortenHas
                        ? "font-medium text-destructive"
                        : "text-amber-700 dark:text-amber-400"
                    }
                  >
                    Shorten −{adjustDays}d →{" "}
                    {shortenHas ? `⚠ ${shortenClashes.length}` : ""}
                  </span>
                  <span className="font-mono">
                    {shortenValid
                      ? formatInTz(shortenPreview, timezone, "day")
                      : "before start · blocked"}
                  </span>
                </div>
              </div>
            );
          })()}
          <div className="mt-1 flex flex-wrap items-center gap-1.5 rounded border border-sky-500/30 bg-sky-500/5 px-2 py-1.5 text-[10.5px]">
            <span className="font-mono text-[10px] uppercase tracking-widest text-sky-700 dark:text-sky-400">
              Auto-suggest
            </span>
            {maxSafeExtend > 0 ? (
              <button
                type="button"
                onClick={() => setAdjustDays(maxSafeExtend)}
                className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-400"
                title={`Sets days to ${maxSafeExtend}. Applying Extend lands end date on ${safeExtendEnd ? formatInTz(safeExtendEnd, timezone, "day") : ""}`}
              >
                Extend +{maxSafeExtend}d →{" "}
                {safeExtendEnd ? formatInTz(safeExtendEnd, timezone, "day") : ""}
              </button>
            ) : (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground">
                Extend: no safe day (adjacent slot)
              </span>
            )}
            {maxSafeShorten > 0 ? (
              <button
                type="button"
                onClick={() => setAdjustDays(maxSafeShorten)}
                className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-amber-700 hover:bg-amber-500/25 dark:text-amber-400"
                title={`Sets days to ${maxSafeShorten}. Applying Shorten lands end date on ${safeShortenEnd ? formatInTz(safeShortenEnd, timezone, "day") : ""}`}
              >
                Shorten −{maxSafeShorten}d →{" "}
                {safeShortenEnd ? formatInTz(safeShortenEnd, timezone, "day") : ""}
              </button>
            ) : (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground">
                Shorten: no safe day (at start)
              </span>
            )}
            <span className="ml-auto text-[10px] text-muted-foreground">
              Largest ±days (≤{MAX_SUGGEST}) without overlap · click to apply
            </span>
          </div>
          {anyClash && (
            <div
              role="alert"
              className="mt-1 space-y-1.5 rounded border border-destructive/40 bg-destructive/5 p-2 text-[10.5px] leading-snug text-destructive"
            >
              <div className="font-semibold">
                Overlap detected — submit is blocked (
                {extendClashes.length + shortenClashes.length} clash
                {extendClashes.length + shortenClashes.length === 1 ? "" : "es"})
              </div>
              {extendClashes.length > 0 && (
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-widest">
                    Extend +{adjustDays}d collides with:
                  </div>
                  <ul className="mt-0.5 space-y-0.5">
                    {extendClashes.map((c) => (
                      <li
                        key={c.id}
                        data-clash-row-id={c.id}
                        className="flex items-center justify-between gap-2 rounded bg-destructive/10 px-1.5 py-0.5 transition-colors"
                      >
                        <span className="font-mono">{fmtClashRange(c)}</span>
                        <div className="ml-2 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => jumpToConflict(c)}
                            className="rounded border border-destructive/40 bg-destructive/15 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-destructive hover:bg-destructive/25"
                            title="Close dialog and highlight this slot in the timeline"
                          >
                            Jump
                          </button>
                          <span
                            className="max-w-[120px] truncate font-mono text-[10px] text-destructive/80"
                            title={c.created_by ?? c.source ?? "unknown"}
                          >
                            {ownerLabel(c)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {extendAlternatives.length > 0 && (
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <span className="font-mono text-[10px] text-destructive/70">
                        Nearest safe extend:
                      </span>
                      <button
                        type="button"
                        onClick={() => cycleAlternatives("extend", -1)}
                        disabled={extendAlternativesAll.length <= ALT_WINDOW}
                        className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-400"
                        title="Previous alternatives"
                        aria-label="Previous extend alternatives"
                      >
                        ‹
                      </button>
                      {extendAlternatives.map((n) => (
                        <TooltipProvider key={`ext-${n}`} delayDuration={150}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() => setAdjustDays(n)}
                                className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-400"
                              >
                                +{n}d → {formatInTz(new Date(baseMs + n * 86_400_000), timezone, "day")}
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="max-w-[260px]">
                              <div className="space-y-1 text-[11px]">
                                <div className="font-mono uppercase tracking-widest text-emerald-500">
                                  Clears {explainAlternative("extend").length} overlap
                                  {explainAlternative("extend").length === 1 ? "" : "s"}:
                                </div>
                                <ul className="space-y-0.5">
                                  {explainAlternative("extend").map((c) => (
                                    <li key={c.id} className="font-mono">
                                      {ownerLabel(c)} — {fmtClashRange(c)}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      ))}

                      <button
                        type="button"
                        onClick={() => cycleAlternatives("extend", 1)}
                        disabled={extendAlternativesAll.length <= ALT_WINDOW}
                        className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-400"
                        title="Next alternatives"
                        aria-label="Next extend alternatives"
                      >
                        ›
                      </button>
                      {extendAlternativesAll.length > ALT_WINDOW && (
                        <span className="font-mono text-[10px] text-destructive/60">
                          {extendStart + 1}–{Math.min(extendStart + ALT_WINDOW, extendAlternativesAll.length)} / {extendAlternativesAll.length}
                        </span>
                      )}
                    </div>
                  )}

                </div>
              )}
              {shortenClashes.length > 0 && (
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-widest">
                    Shorten −{adjustDays}d collides with:
                  </div>
                  <ul className="mt-0.5 space-y-0.5">
                    {shortenClashes.map((c) => (
                      <li
                        key={c.id}
                        data-clash-row-id={c.id}
                        className="flex items-center justify-between gap-2 rounded bg-destructive/10 px-1.5 py-0.5 transition-colors"
                      >
                        <span className="font-mono">{fmtClashRange(c)}</span>
                        <div className="ml-2 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => jumpToConflict(c)}
                            className="rounded border border-destructive/40 bg-destructive/15 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-destructive hover:bg-destructive/25"
                            title="Close dialog and highlight this slot in the timeline"
                          >
                            Jump
                          </button>
                          <span
                            className="max-w-[120px] truncate font-mono text-[10px] text-destructive/80"
                            title={c.created_by ?? c.source ?? "unknown"}
                          >
                            {ownerLabel(c)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {shortenAlternatives.length > 0 && (
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <span className="font-mono text-[10px] text-destructive/70">
                        Nearest safe shorten:
                      </span>
                      <button
                        type="button"
                        onClick={() => cycleAlternatives("shorten", -1)}
                        disabled={shortenAlternativesAll.length <= ALT_WINDOW}
                        className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-700 hover:bg-amber-500/20 disabled:opacity-40 dark:text-amber-400"
                        title="Previous alternatives"
                        aria-label="Previous shorten alternatives"
                      >
                        ‹
                      </button>
                      {shortenAlternatives.map((n) => (
                        <TooltipProvider key={`shr-${n}`} delayDuration={150}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() => setAdjustDays(n)}
                                className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-700 hover:bg-amber-500/25 dark:text-amber-400"
                              >
                                −{n}d → {formatInTz(new Date(baseMs - n * 86_400_000), timezone, "day")}
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="max-w-[260px]">
                              <div className="space-y-1 text-[11px]">
                                <div className="font-mono uppercase tracking-widest text-amber-500">
                                  Clears {explainAlternative("shorten").length} overlap
                                  {explainAlternative("shorten").length === 1 ? "" : "s"}:
                                </div>
                                <ul className="space-y-0.5">
                                  {explainAlternative("shorten").map((c) => (
                                    <li key={c.id} className="font-mono">
                                      {ownerLabel(c)} — {fmtClashRange(c)}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      ))}

                      <button
                        type="button"
                        onClick={() => cycleAlternatives("shorten", 1)}
                        disabled={shortenAlternativesAll.length <= ALT_WINDOW}
                        className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-700 hover:bg-amber-500/20 disabled:opacity-40 dark:text-amber-400"
                        title="Next alternatives"
                        aria-label="Next shorten alternatives"
                      >
                        ›
                      </button>
                      {shortenAlternativesAll.length > ALT_WINDOW && (
                        <span className="font-mono text-[10px] text-destructive/60">
                          {shortenStart + 1}–{Math.min(shortenStart + ALT_WINDOW, shortenAlternativesAll.length)} / {shortenAlternativesAll.length}
                        </span>
                      )}
                    </div>
                  )}

                </div>
              )}
              <div className="text-[10px] text-destructive/80">
                Pick a smaller/larger day delta or edit one of the listed slots
                so ranges don't collide.
              </div>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Label className="text-xs">
            Adjust end date by (days)
            <span className="ml-2 font-mono text-[10px] font-normal text-muted-foreground">
              ← / → cycle alternatives · Shift+←/→ shorten
            </span>
          </Label>
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={1}
              max={90}
              value={adjustDays}
              data-adjust-days-input="1"
              onChange={(e) =>
                setAdjustDays(Math.max(1, Math.min(90, Number(e.target.value) || 1)))
              }
              className="w-24"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={update.isPending || extendClashes.length > 0}
              onClick={() => applyDelta(adjustDays)}
              title={
                extendClashes.length > 0
                  ? `Blocked — overlaps ${extendClashes.length} paid slot(s)`
                  : undefined
              }
            >
              Extend +{adjustDays}d
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                update.isPending || !shortenValid || shortenClashes.length > 0
              }
              onClick={() => applyDelta(-adjustDays)}
              title={
                shortenClashes.length > 0
                  ? `Blocked — overlaps ${shortenClashes.length} paid slot(s)`
                  : !shortenValid
                    ? "Would end before the slot's start"
                    : undefined
              }
            >
              Shorten −{adjustDays}d
            </Button>
          </div>
          <p className="text-[10px] text-muted-foreground">
            Shortening a paid slot forfeits remaining paid airtime and is not
            automatically refunded.
          </p>
          {overlapError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/5 p-2 text-[11px] text-destructive"
            >
              {overlapError}
            </div>
          )}
        </div>




        {confirmDelete && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs">
            <p className="font-serif text-destructive">
              ⚠ This slot has been paid for and still has {daysRemaining} day
              {daysRemaining === 1 ? "" : "s"} of paid airtime remaining
              {priceLabel !== "—" ? ` (${priceLabel})` : ""}.
            </p>
            <p className="mt-1 text-muted-foreground">
              Deleting removes it from every page immediately. This action
              cannot be undone and no automatic refund is issued. Are you sure
              you want to remove <span className="font-mono">{slot.domain}</span>?
            </p>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label className="text-xs">Audit trail</Label>
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
              last 20 changes
            </span>
          </div>
          <div className="max-h-40 overflow-y-auto rounded-md border bg-background/40 text-[11px]">
            {auditQuery.isLoading ? (
              <ul className="divide-y" aria-label="Loading audit trail" aria-busy="true">
                {Array.from({ length: 4 }).map((_, i) => (
                  <li key={i} className="flex items-center gap-2 p-2">
                    <Skeleton className="h-3 w-14 rounded" />
                    <Skeleton className="h-3 w-20 rounded" />
                    <Skeleton className="h-3 flex-1 rounded" />
                    <Skeleton className="h-3 w-10 rounded" />
                  </li>
                ))}
              </ul>
            ) : auditQuery.isError ? (
              <div
                role="alert"
                aria-live="polite"
                className="flex items-start gap-2 p-2 text-[11px] text-destructive"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <div className="flex-1 space-y-1">
                  <div className="font-medium">
                    Couldn’t load audit trail for {slot.domain}.
                  </div>
                  <div className="text-muted-foreground">
                    {(auditQuery.error as Error)?.message ?? "Unknown error"}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 shrink-0 gap-1 px-2 text-[10px]"
                  onClick={() => auditQuery.refetch()}
                  disabled={auditQuery.isFetching}
                >
                  {auditQuery.isFetching ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                  ) : (
                    <RefreshCw className="h-3 w-3" aria-hidden />
                  )}
                  Retry
                </Button>
              </div>
            ) : auditQuery.data && auditQuery.data.length > 0 ? (
              <ul className="divide-y">
                {auditQuery.data.map((e: PaidSlotAuditEntry) => {
                  const dChanged = e.days_changed ?? 0;
                  const sign = dChanged > 0 ? "+" : "";
                  const actionColor =
                    e.action === "delete"
                      ? "text-destructive"
                      : e.action === "extend"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-amber-600 dark:text-amber-400";
                  const fmtDay = (v: string | null) =>
                    v
                      ? new Date(v).toLocaleDateString(undefined, {
                          year: "2-digit",
                          month: "short",
                          day: "numeric",
                        })
                      : "—";
                  const fmtDateTime = (v: string | null) =>
                    v ? new Date(v).toLocaleString() : "—";
                  const prevEnd = e.previous_ends_at;
                  const newEnd = e.new_ends_at;
                  const startStr = fmtDay(e.starts_at);
                  const prevEndStr = fmtDay(prevEnd);
                  const newEndStr = e.action === "delete" ? "removed" : fmtDay(newEnd);
                  return (
                    <li key={e.id} className="flex flex-col gap-0.5 px-2 py-1.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono text-[10px] uppercase tracking-widest ${actionColor}`}
                        >
                          {e.action}
                        </span>
                        <span
                          className={`font-mono ${dChanged > 0 ? "text-emerald-600 dark:text-emerald-400" : dChanged < 0 ? "text-amber-600 dark:text-amber-400" : ""}`}
                        >
                          {sign}
                          {dChanged}d
                        </span>
                        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                          {new Date(e.created_at).toLocaleString()}
                        </span>
                        <span
                          className="max-w-[110px] truncate font-mono text-[10px] text-muted-foreground"
                          title={e.actor_id ?? "unknown"}
                        >
                          {e.actor_id ? e.actor_id.slice(0, 8) : "system"}
                        </span>
                      </div>
                      <div
                        className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-1 font-mono text-[10px] text-muted-foreground"
                        title={`starts ${fmtDateTime(e.starts_at)}\nprevious end ${fmtDateTime(prevEnd)}\nnew end ${e.action === "delete" ? "removed" : fmtDateTime(newEnd)}`}
                      >
                        <span>start {startStr}</span>
                        <span>·</span>
                        <span>end</span>
                        <span className="line-through opacity-70">{prevEndStr}</span>
                        <span aria-hidden>→</span>
                        <span
                          className={
                            e.action === "delete"
                              ? "text-destructive"
                              : "text-foreground"
                          }
                        >
                          {newEndStr}
                        </span>
                        {e.action !== "delete" && dChanged !== 0 ? (
                          <span className="opacity-70">
                            ({sign}
                            {dChanged}d)
                          </span>
                        ) : null}
                      </div>
                      {e.note ? (
                        <div className="pl-1 text-[10px] italic text-muted-foreground">
                          “{e.note}”
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="p-2 text-muted-foreground">
                No changes recorded for this slot yet.
              </div>
            )}
          </div>
        </div>


        <DialogFooter className="gap-2 sm:justify-between">
          {!confirmDelete ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete slot
            </Button>
          ) : (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={del.isPending}
                onClick={() => del.mutate()}
              >
                Yes, delete anyway
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </Button>
            </div>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}



// -----------------------------------------------------------------------------
// Explanation helpers — turn the deterministic applyRotationRules output into
// human-readable reasons per slot. Reasoning mirrors the logic in
// src/lib/homepage-banner.functions.ts::applyRotationRules so the explanations
// stay honest even if weights or fallbacks shift things around.
// -----------------------------------------------------------------------------
function explainPick(args: {
  mode: RotationMode;
  slot: BannerSlot;
  index: number;
  ordered: BannerSlot[];
  eligible: BannerSlot[];
  paidWeight: number;
  freeMinShare: number;
  fallback: { applied: boolean; effective_mode: RotationMode; message: string };
}): string[] {
  const { mode, slot, index, ordered, eligible, paidWeight, freeMinShare, fallback } =
    args;
  const out: string[] = [];
  const paidCount = eligible.filter((s) => s.is_paid).length;
  const freeCount = eligible.length - paidCount;
  const dbRank = eligible.findIndex((s) => s.id === slot.id) + 1;
  const appearances = ordered.filter((s) => s.id === slot.id).length;

  if (fallback.applied) {
    out.push(`Fallback active — ${fallback.message}`);
  }

  if (mode === "strict" || fallback.effective_mode === "strict") {
    out.push(
      `Strict order — appears at rank #${index + 1} because it is #${dbRank} in the DB (sort_order asc, paid ties broken first).`,
    );
  } else if (mode === "paid_first" || fallback.effective_mode === "paid_first") {
    if (slot.is_paid) {
      out.push(
        `Paid-first — placed in the promoted block (${paidCount} paid slot${paidCount === 1 ? "" : "s"} run before any free slot).`,
      );
    } else {
      out.push(
        `Paid-first — free slots run after all ${paidCount} paid slot${paidCount === 1 ? "" : "s"}.`,
      );
    }
  } else if (mode === "best_value") {
    const paidCopies = Math.max(1, Math.round(paidWeight));
    const freeCopies = Math.max(1, Math.round(paidWeight * freeMinShare));
    if (freeCount === 0) {
      out.push("No free slots eligible — best value rotates paid inventory in order.");
    } else if (slot.is_paid) {
      out.push(
        `Best value — each paid slot gets ${paidCopies}× airtime (paid weight ${paidWeight}×), so this domain appears ${appearances}× in ${ordered.length} rank${ordered.length === 1 ? "" : "s"}.`,
      );
    } else {
      out.push(
        `Best value — free slots reserve ${Math.round(freeMinShare * 100)}% share (${freeCopies}× per slot) between paid picks.`,
      );
    }
  }

  if (appearances > 1) {
    out.push(`Repeats ${appearances}× within the previewed ${ordered.length} slots.`);
  }
  if (index === 0) {
    out.push("First on screen when the banner loads.");
  }
  return out;
}

function explainSkip(args: {
  mode: RotationMode;
  slot: BannerSlot;
  eligible: BannerSlot[];
  maxLoops: number;
  paidWeight: number;
  freeMinShare: number;
}): string[] {
  const { mode, slot, eligible, maxLoops, paidWeight, freeMinShare } = args;
  const out: string[] = [];
  const paidCount = eligible.filter((s) => s.is_paid).length;
  const freeCount = eligible.length - paidCount;
  const dbRank = eligible.findIndex((s) => s.id === slot.id) + 1;

  if (mode === "strict") {
    out.push(
      `Sits at DB rank #${dbRank} — the preview only shows ${maxLoops} slots, so it never scrolls in. Raise "Preview length" or lower its sort_order to see it.`,
    );
  } else if (mode === "paid_first") {
    if (slot.is_paid) {
      out.push(
        `Paid rank #${dbRank} — pushed past the ${maxLoops}-slot preview length.`,
      );
    } else {
      out.push(
        `Free slots run after all ${paidCount} paid slot${paidCount === 1 ? "" : "s"}; the preview cuts off before free slots start.`,
      );
    }
  } else if (mode === "best_value") {
    if (slot.is_paid && freeCount === 0) {
      out.push("Best value rotates paid inventory only when no free slots exist.");
    } else if (slot.is_paid) {
      out.push(
        `Paid weight ${paidWeight}× spreads airtime across ${paidCount} paid slot${paidCount === 1 ? "" : "s"} — this domain's turn falls outside the ${maxLoops}-slot preview.`,
      );
    } else {
      out.push(
        `Free share ${Math.round(freeMinShare * 100)}% distributes ${freeCount} free slot${freeCount === 1 ? "" : "s"} between paid picks — increase free min share or preview length to surface it.`,
      );
    }
  }
  return out;
}



// -----------------------------------------------------------------------------
// RotationMetricsPanel — how many times each active slot is currently
// scheduled to appear in the live rotation window, split by paid vs free.
// Derived from applyRotationRules so it mirrors what users actually see.
// -----------------------------------------------------------------------------
function RotationMetricsPanel({
  slots,
  settings,
}: {
  slots: BannerSlot[];
  settings: {
    style_variant: "ticker" | "marquee" | "split" | "stack";
    disabled_paths: string[];
    rotation_mode: RotationMode;
    paid_weight: number;
    free_min_share: number;
    auto_rotate: boolean;
    glow_intensity: number;
  };
}) {
  const now = Date.now();
  const activeSlots = slots.filter(
    (s) =>
      s.status === "active" &&
      new Date(s.starts_at).getTime() <= now &&
      new Date(s.ends_at).getTime() >= now,
  );
  const rotation = applyRotationRules(activeSlots, settings);
  const counts = new Map<string, number>();
  for (const s of rotation) counts.set(s.id, (counts.get(s.id) ?? 0) + 1);

  const rows = activeSlots
    .map((s) => ({ slot: s, count: counts.get(s.id) ?? 0 }))
    .sort((a, b) => b.count - a.count);
  const paidTotal = rotation.filter((s) => s.is_paid).length;
  const freeTotal = rotation.length - paidTotal;
  const grand = rotation.length || 1;
  const paidPct = Math.round((paidTotal / grand) * 100);
  const freePct = 100 - paidPct;
  const nextResetIso = activeSlots.length
    ? new Date(
        Math.min(...activeSlots.map((s) => new Date(s.ends_at).getTime())),
      ).toISOString()
    : null;

  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="font-serif text-lg">Rotation metrics</h2>
          <p className="text-xs text-muted-foreground">
            Selection counts across the current rotation window under the saved
            rules ({settings.rotation_mode.replace("_", " ")}). Refreshes when
            slots are added, expire, or rules change.
          </p>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          {nextResetIso ? (
            <>
              Window ends{" "}
              <span className="text-foreground">
                {new Date(nextResetIso).toLocaleString()}
              </span>
            </>
          ) : (
            "No active window"
          )}
        </div>
      </div>

      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <div className="rounded-md border bg-amber-500/10 p-3">
          <div className="text-[11px] uppercase tracking-widest text-amber-700 dark:text-amber-300">
            Paid selections
          </div>
          <div className="font-serif text-xl">{paidTotal}</div>
          <div className="text-xs text-muted-foreground">
            {paidPct}% of {grand} rotation picks
          </div>
        </div>
        <div className="rounded-md border p-3">
          <div className="text-[11px] uppercase tracking-widest text-muted-foreground">
            Free selections
          </div>
          <div className="font-serif text-xl">{freeTotal}</div>
          <div className="text-xs text-muted-foreground">
            {freePct}% of {grand} rotation picks
          </div>
        </div>
        <div className="rounded-md border p-3">
          <div className="text-[11px] uppercase tracking-widest text-muted-foreground">
            Active slots
          </div>
          <div className="font-serif text-xl">{activeSlots.length}</div>
          <div className="text-xs text-muted-foreground">
            {activeSlots.filter((s) => s.is_paid).length} paid ·{" "}
            {activeSlots.filter((s) => !s.is_paid).length} free
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No active slots in the current window.
        </p>
      ) : (
        <div className="overflow-hidden rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-[11px] uppercase tracking-widest text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-normal">Domain</th>
                <th className="px-3 py-2 text-left font-normal">Type</th>
                <th className="px-3 py-2 text-right font-normal">Selections</th>
                <th className="px-3 py-2 text-right font-normal">Share</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ slot, count }) => {
                const pct = Math.round((count / grand) * 100);
                return (
                  <tr key={slot.id} className="border-t">
                    <td className="px-3 py-2 font-serif">{slot.domain}</td>
                    <td className="px-3 py-2">
                      <span
                        className={cn(
                          "rounded px-2 py-0.5 text-[10px] uppercase tracking-widest",
                          slot.is_paid
                            ? "border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "border border-hairline text-muted-foreground",
                        )}
                      >
                        {slot.is_paid ? "paid" : "free"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{count}</td>
                    <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                      {pct}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}



function SimulatorGuardrails({
  allSlots,
  activeSlots,
  paidCount,
  freeCount,
}: {
  allSlots: BannerSlot[];
  activeSlots: BannerSlot[];
  paidCount: number;
  freeCount: number;
}) {
  const items: { tone: "warn" | "info"; text: string }[] = [];
  const now = Date.now();

  const scheduled = allSlots.filter(
    (s) => s.status === "active" && new Date(s.starts_at).getTime() > now,
  );
  const expired = allSlots.filter(
    (s) => s.status !== "expired" && new Date(s.ends_at).getTime() < now,
  );

  if (activeSlots.length === 0) {
    items.push({
      tone: "warn",
      text: "No slots are currently in their start/end window — the banner will render nothing regardless of mode.",
    });
  }
  if (activeSlots.length > 0 && paidCount === 0) {
    items.push({
      tone: "info",
      text: "No active paid slots — Paid first and Best value will behave like Strict until a promoted slot goes live.",
    });
  }
  if (activeSlots.length > 0 && freeCount === 0) {
    items.push({
      tone: "info",
      text: "No active free slots — Free minimum share has no effect until a free slot is scheduled.",
    });
  }
  if (scheduled.length > 0) {
    const next = scheduled
      .slice()
      .sort((a, b) => +new Date(a.starts_at) - +new Date(b.starts_at))[0];
    items.push({
      tone: "info",
      text: `${scheduled.length} slot${scheduled.length === 1 ? "" : "s"} scheduled to start later — next: ${next.domain} at ${new Date(next.starts_at).toLocaleString()}.`,
    });
  }
  if (expired.length > 0) {
    items.push({
      tone: "warn",
      text: `${expired.length} slot${expired.length === 1 ? " has" : "s have"} an end date in the past — they will never appear. Extend their end time or mark them expired to keep the list tidy.`,
    });
  }

  if (items.length === 0) return null;
  return (
    <ul className="mb-4 space-y-1">
      {items.map((g, i) => (
        <li
          key={i}
          className={cn(
            "rounded-md border px-3 py-2 text-[11px]",
            g.tone === "warn"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
              : "border-hairline bg-muted/40 text-muted-foreground",
          )}
        >
          {g.tone === "warn" ? "⚠︎ " : "ℹ︎ "}
          {g.text}
        </li>
      ))}
    </ul>
  );
}

// -----------------------------------------------------------------------------
// RotationAuditPanel — history of rules changes + on-demand rotation snapshots.
// Each snapshot captures the mode, weights, eligible set, ordered rotation,
// and any fallback that applied, so admins can explain why a given domain was
// (or wasn't) selected. Rules changes record old vs new settings + actor.
// -----------------------------------------------------------------------------
function RotationAuditPanel({ slots }: { slots: BannerSlot[] }) {
  const qc = useQueryClient();
  const [kindFilter, setKindFilter] = useState<
    "all" | "rules_change" | "rotation_snapshot"
  >("all");
  const [note, setNote] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [domainFilter, setDomainFilter] = useState("");

  const history = useQuery({
    queryKey: ["admin", "banner-rotation-audit", kindFilter],
    queryFn: () => adminListRotationAudit({ data: { limit: 50, kind: kindFilter } }),
  });

  const snapshot = useMutation({
    mutationFn: () => adminSnapshotRotation({ data: { note: note.trim() || undefined } }),
    onSuccess: () => {
      toast.success("Rotation snapshot recorded");
      setNote("");
      qc.invalidateQueries({ queryKey: ["admin", "banner-rotation-audit"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Snapshot failed"),
  });

  const entries: BannerRotationAuditEntry[] = history.data ?? [];
  const filteredEntries = domainFilter.trim()
    ? entries.filter((e) => {
        const needle = domainFilter.trim().toLowerCase();
        const inRot = (e.rotation ?? []).some((s) =>
          s.domain?.toLowerCase().includes(needle),
        );
        const inElig = (e.eligible ?? []).some((s) =>
          s.domain?.toLowerCase().includes(needle),
        );
        return inRot || inElig;
      })
    : entries;

  const lastRulesChange = entries.find((e) => e.kind === "rules_change");
  const activeCount = slots.filter((s) => {
    const now = Date.now();
    return (
      s.status === "active" &&
      new Date(s.starts_at).getTime() <= now &&
      new Date(s.ends_at).getTime() >= now
    );
  }).length;

  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-serif text-lg">Rotation history</h2>
          <p className="text-xs text-muted-foreground">
            Why was a domain selected? Every rules change is logged
            automatically. Snapshot the current rotation on demand to capture
            the eligible set, ordered picks, and any fallback that applied.
          </p>
          {lastRulesChange ? (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Rules last changed{" "}
              <span className="text-foreground">
                {new Date(lastRulesChange.created_at).toLocaleString()}
              </span>
              {" · "}mode:{" "}
              <span className="text-foreground">
                {lastRulesChange.settings?.rotation_mode ?? "—"}
              </span>
            </p>
          ) : null}
        </div>
        <div className="flex items-end gap-2">
          <div className="min-w-[180px]">
            <Label className="text-xs">Note (optional)</Label>
            <Input
              className="h-8"
              placeholder="e.g. investigating XYZ.com"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <Button
            size="sm"
            onClick={() => snapshot.mutate()}
            disabled={snapshot.isPending || activeCount === 0}
          >
            {snapshot.isPending ? "Snapshotting…" : "Snapshot now"}
          </Button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Label className="text-xs">Filter</Label>
        <Select
          value={kindFilter}
          onValueChange={(v) => setKindFilter(v as typeof kindFilter)}
        >
          <SelectTrigger className="h-8 w-[200px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All entries</SelectItem>
            <SelectItem value="rules_change">Rules changes only</SelectItem>
            <SelectItem value="rotation_snapshot">Snapshots only</SelectItem>
          </SelectContent>
        </Select>
        <Input
          className="h-8 w-[220px]"
          placeholder="Explain a domain (e.g. myname.com)"
          value={domainFilter}
          onChange={(e) => setDomainFilter(e.target.value)}
        />
        {domainFilter.trim() ? (
          <span className="text-[11px] text-muted-foreground">
            {filteredEntries.length} of {entries.length} entries mention this domain
          </span>
        ) : null}
      </div>

      {history.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading history…</p>
      ) : filteredEntries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No audit entries yet. Change rules or take a snapshot to start the log.
        </p>
      ) : (
        <ul className="space-y-2">
          {filteredEntries.map((entry) => {
            const open = expanded === entry.id;
            const matchedInRotation = domainFilter.trim()
              ? (entry.rotation ?? []).find((s) =>
                  s.domain?.toLowerCase().includes(domainFilter.trim().toLowerCase()),
                )
              : null;
            return (
              <li key={entry.id} className="rounded-md border bg-background/50">
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : entry.id)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left"
                >
                  <div>
                    <div className="text-sm">
                      <span
                        className={cn(
                          "mr-2 rounded px-2 py-0.5 text-[10px] uppercase tracking-widest",
                          entry.kind === "rules_change"
                            ? "border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                            : "border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                        )}
                      >
                        {entry.kind === "rules_change" ? "rules" : "snapshot"}
                      </span>
                      <span className="font-serif">
                        mode: {entry.settings?.rotation_mode ?? "—"}
                      </span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        weight ×{entry.settings?.paid_weight ?? "?"} · free{" "}
                        {Math.round(((entry.settings?.free_min_share ?? 0) as number) * 100)}%
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {new Date(entry.created_at).toLocaleString()}
                      {entry.note ? ` · ${entry.note}` : ""}
                      {matchedInRotation ? (
                        <span className="ml-2 text-emerald-600 dark:text-emerald-400">
                          matched: {matchedInRotation.domain}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {open ? "hide" : "details"}
                  </span>
                </button>
                {open ? (
                  <div className="border-t px-3 py-3 text-xs">
                    {entry.kind === "rules_change" ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <div className="mb-1 font-medium">Previous</div>
                          <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-[11px]">
                            {JSON.stringify(entry.previous_settings, null, 2)}
                          </pre>
                        </div>
                        <div>
                          <div className="mb-1 font-medium">New</div>
                          <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-[11px]">
                            {JSON.stringify(entry.settings, null, 2)}
                          </pre>
                        </div>
                      </div>
                    ) : (
                      <div className="grid gap-3 md:grid-cols-2">
                        <div>
                          <div className="mb-1 font-medium">
                            Eligible ({(entry.eligible ?? []).length})
                          </div>
                          <ol className="max-h-56 space-y-0.5 overflow-auto rounded border p-2">
                            {(entry.eligible ?? []).map((s, i) => (
                              <li
                                key={`el-${entry.id}-${i}`}
                                className={cn(
                                  "flex items-center gap-2",
                                  domainFilter.trim() &&
                                    s.domain
                                      ?.toLowerCase()
                                      .includes(domainFilter.trim().toLowerCase())
                                    ? "rounded bg-emerald-500/10 px-1"
                                    : "",
                                )}
                              >
                                <span className="w-5 text-right font-mono text-[10px] text-muted-foreground">
                                  {i + 1}
                                </span>
                                <span className="font-serif">{s.domain}</span>
                                <span className="ml-auto text-[9px] uppercase tracking-widest opacity-70">
                                  {s.is_paid ? "paid" : "free"}
                                </span>
                              </li>
                            ))}
                          </ol>
                        </div>
                        <div>
                          <div className="mb-1 font-medium">
                            Rotation order ({(entry.rotation ?? []).length})
                          </div>
                          <ol className="max-h-56 space-y-0.5 overflow-auto rounded border p-2">
                            {(entry.rotation ?? []).map((s, i) => (
                              <li
                                key={`ro-${entry.id}-${i}`}
                                className={cn(
                                  "flex items-center gap-2",
                                  domainFilter.trim() &&
                                    s.domain
                                      ?.toLowerCase()
                                      .includes(domainFilter.trim().toLowerCase())
                                    ? "rounded bg-emerald-500/10 px-1"
                                    : "",
                                )}
                              >
                                <span className="w-5 text-right font-mono text-[10px] text-muted-foreground">
                                  {i + 1}
                                </span>
                                <span className="font-serif">{s.domain}</span>
                                <span className="ml-auto text-[9px] uppercase tracking-widest opacity-70">
                                  {s.is_paid ? "paid" : "free"}
                                </span>
                              </li>
                            ))}
                          </ol>
                          {entry.fallback?.applied ? (
                            <div className="mt-2 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                              Fallback: {entry.fallback.message}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Timezone helpers — compute day boundaries in an arbitrary IANA timezone so
// the daily-timeline row for "Mon Nov 3" reflects that calendar day in the
// admin's chosen zone, not the server's UTC clock or the browser's local one.
//
// All helpers accept unknown/invalid tz strings and transparently fall back
// to the browser's resolved timezone (then UTC as a last resort) so a stale
// preset or a stray "" never breaks the timeline math. Callers that need to
// know a fallback happened should use `resolveTimezone` directly.
// -----------------------------------------------------------------------------
export function resolveTimezone(tz: unknown): { tz: string; fallback: boolean } {
  if (typeof tz === "string" && tz.length > 0) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return { tz, fallback: false };
    } catch {
      /* fall through */
    }
  }
  let browser = "UTC";
  try {
    browser = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    browser = "UTC";
  }
  return { tz: browser, fallback: true };
}

function tzOffsetMinutes(d: Date, tz: string): number {
  const { tz: safe } = resolveTimezone(tz);
  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: safe,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const parts = dtf.formatToParts(d);
    const m: Record<string, string> = {};
    for (const p of parts) if (p.type !== "literal") m[p.type] = p.value;
    const asUTC = Date.UTC(
      +m.year,
      +m.month - 1,
      +m.day,
      +m.hour === 24 ? 0 : +m.hour,
      +m.minute,
      +m.second,
    );
    return (asUTC - d.getTime()) / 60000;
  } catch {
    return 0;
  }
}

function zonedDayStart(d: Date, tz: string): Date {
  const { tz: safe } = resolveTimezone(tz);
  const off = tzOffsetMinutes(d, safe);
  const local = new Date(d.getTime() + off * 60000);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const dd = local.getUTCDate();
  const candidate = Date.UTC(y, m, dd, 0, 0, 0);
  const off2 = tzOffsetMinutes(new Date(candidate), safe);
  return new Date(candidate - off2 * 60000);
}

function zonedAddDays(d: Date, days: number, tz: string): Date {
  // Adding 24h then re-anchoring to that day's midnight handles DST edges,
  // where a "day" in local time is 23 or 25 hours long.
  const { tz: safe } = resolveTimezone(tz);
  return zonedDayStart(new Date(d.getTime() + days * 86_400_000 + 3_600_000), safe);
}

function formatInTz(d: Date, tz: string, style: "date" | "day"): string {
  const { tz: safe } = resolveTimezone(tz);
  try {
    if (style === "day") {
      return new Intl.DateTimeFormat("en-US", {
        timeZone: safe,
        weekday: "short",
        month: "short",
        day: "numeric",
      }).format(d);
    }
    return new Intl.DateTimeFormat("en-US", {
      timeZone: safe,
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(d);
  } catch {
    return format(d, style === "day" ? "EEE MMM d" : "LLL d, y");
  }
}


// Curated timezone list — covers the major business regions without pulling
// the full IANA database (400+ zones). "Browser default" always maps to the
// resolved local zone so admins can snap back with one click.
const TIMEZONE_OPTIONS = [
  "UTC",
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Athens",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

function TimezoneSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const browserTz = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  })();
  const options = Array.from(new Set([browserTz, ...TIMEZONE_OPTIONS]));
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="mt-1 h-9 w-[220px]">
        <SelectValue placeholder="Timezone" />
      </SelectTrigger>
      <SelectContent className="max-h-[320px]">
        {options.map((tz) => (
          <SelectItem key={tz} value={tz}>
            {tz}
            {tz === browserTz ? " (browser)" : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// -----------------------------------------------------------------------------
// Drops takeover — one-click "replace all banner slots with top available drops"
// with a snapshot/restore round-trip so toggling it off puts everything back
// (including adverts, paid slots, and all IDs).
function DropsTakeoverToggle() {
  const qc = useQueryClient();
  const state = useQuery({
    queryKey: ["admin", "banner-drops-takeover"],
    queryFn: () => adminGetDropsTakeoverState(),
    refetchOnWindowFocus: false,
  });
  const [limit, setLimit] = useState(12);
  const [days, setDays] = useState(7);

  const activate = useMutation({
    mutationFn: () =>
      adminActivateDropsTakeover({ data: { limit, duration_days: days } }),
    onSuccess: ({ inserted, snapshot_count }) => {
      toast.success(
        `Drops takeover on — replaced ${snapshot_count} slot${
          snapshot_count === 1 ? "" : "s"
        } with ${inserted} top drop${inserted === 1 ? "" : "s"}.`,
      );
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-drops-takeover"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-slot-metrics"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-drops-takeover-log"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Activation failed"),
  });

  const deactivate = useMutation({
    mutationFn: () => adminDeactivateDropsTakeover(),
    onSuccess: ({ restored }) => {
      toast.success(
        `Drops takeover off — restored ${restored} previous slot${
          restored === 1 ? "" : "s"
        } (including adverts).`,
      );
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-drops-takeover"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-slot-metrics"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-drops-takeover-log"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Restore failed"),
  });

  const undo = useMutation({
    mutationFn: () => adminUndoDropsTakeover(),
    onSuccess: ({ restored }) => {
      toast.success(
        `Takeover undone — restored ${restored} previous slot${restored === 1 ? "" : "s"}.`,
      );
      qc.invalidateQueries({ queryKey: ["admin", "banner-slots"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-drops-takeover"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-slot-metrics"] });
      qc.invalidateQueries({ queryKey: ["admin", "banner-drops-takeover-log"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Undo failed"),
  });

  const active = state.data?.active ?? false;
  const pending = activate.isPending || deactivate.isPending || undo.isPending;

  // Live countdown for the undo window
  const [nowMs, setNowMs] = useState(() => Date.now());
  const undoUntilMs = state.data?.undo_until ? new Date(state.data.undo_until).getTime() : 0;
  const undoRemaining = Math.max(0, undoUntilMs - nowMs);
  const undoVisible = active && undoRemaining > 0;
  useEffect(() => {
    if (!undoVisible) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [undoVisible]);
  useEffect(() => {
    if (undoVisible) return;
    if (state.data?.undo_until && undoRemaining === 0) {
      qc.invalidateQueries({ queryKey: ["admin", "banner-drops-takeover"] });
    }
  }, [undoVisible, undoRemaining, state.data?.undo_until, qc]);
  const fmtRemaining = (ms: number) => {
    const s = Math.ceil(ms / 1000);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  };

  const [previewOpen, setPreviewOpen] = useState(false);
  const preview = useQuery({
    queryKey: ["admin", "banner-drops-takeover-preview", limit, days],
    queryFn: () => adminPreviewDropsTakeover({ data: { limit, duration_days: days } }),
    enabled: previewOpen && !active,
    refetchOnWindowFocus: false,
  });
  const log = useQuery({
    queryKey: ["admin", "banner-drops-takeover-log"],
    queryFn: () => adminListDropsTakeoverLog({ data: { limit: 25 } }),
    refetchOnWindowFocus: false,
  });

  const onToggle = () => {
    if (active) {
      if (!window.confirm(
        "Turn off drops takeover?\n\nThe drop slots will be removed and your previous slots " +
        "(including adverts and any paid slots) will be restored with their original IDs.",
      )) return;
      deactivate.mutate();
    } else {
      setPreviewOpen(true);
    }
  };

  const confirmActivate = () => {
    activate.mutate(undefined, {
      onSuccess: () => setPreviewOpen(false),
    });
  };

  const fmtWhen = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";

  return (
    <div className="mb-4 rounded-md border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-serif text-sm">Drops takeover</h3>
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] uppercase tracking-widest",
                active
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {active ? "On" : "Off"}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {active
              ? `Showing top drops. Toggle off to restore ${state.data?.snapshot_count ?? 0} snapshotted slot${
                  (state.data?.snapshot_count ?? 0) === 1 ? "" : "s"
                }${state.data?.snapshot_at ? ` (saved ${new Date(state.data.snapshot_at).toLocaleString()})` : ""}.`
              : "Snapshots your current slots (adverts, paid, etc.) and replaces them with the top-scored available drops. Toggle off to restore them exactly."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!active && (
            <>
              <label className="text-xs text-muted-foreground">Drops</label>
              <Select value={String(limit)} onValueChange={(v) => setLimit(Number(v))}>
                <SelectTrigger className="h-8 w-20"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[6, 8, 10, 12, 16, 20, 24].map((n) => (
                    <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <label className="text-xs text-muted-foreground">Days</label>
              <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
                <SelectTrigger className="h-8 w-20"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[1, 3, 7, 14, 30].map((n) => (
                    <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
          <Button
            size="sm"
            variant={active ? "outline" : "default"}
            onClick={onToggle}
            disabled={pending || state.isLoading}
          >
            {pending ? "Working…" : active ? "Turn off & restore" : "Preview & replace"}
          </Button>
          {undoVisible && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                if (!window.confirm("Undo the takeover and restore the previous slots?")) return;
                undo.mutate();
              }}
              disabled={pending}
              title="Restores the snapshot without needing to toggle off"
            >
              <RefreshCw className="mr-1 h-3 w-3" />
              Undo ({fmtRemaining(undoRemaining)})
            </Button>
          )}
        </div>
      </div>

      <Dialog open={previewOpen} onOpenChange={(o) => !activate.isPending && setPreviewOpen(o)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Preview drops takeover</DialogTitle>
            <DialogDescription>
              Review the slots that will be snapshotted and the drops that will replace them. Your
              current slots (including adverts and paid) are saved and can be restored with one click.
            </DialogDescription>
          </DialogHeader>

          {preview.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : preview.error ? (
            <div className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              <AlertCircle className="h-4 w-4" />
              <span className="flex-1">{(preview.error as Error).message}</span>
              <Button size="sm" variant="outline" onClick={() => preview.refetch()}>
                <RefreshCw className="mr-1 h-3 w-3" /> Retry
              </Button>
            </div>
          ) : preview.data ? (
            <div className="grid gap-4 md:grid-cols-2 max-h-[60vh] overflow-y-auto">
              <section>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Will be replaced ({preview.data.current.length})
                </h4>
                {preview.data.current.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No current slots — nothing to snapshot.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {preview.data.current.map((s) => (
                      <li key={s.id} className="flex items-center gap-2 rounded border bg-background p-2 text-xs">
                        {s.brand_color && (
                          <span
                            className="h-3 w-3 shrink-0 rounded-sm border"
                            style={{ background: s.brand_color }}
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate font-medium">{s.domain || "(no domain)"}</span>
                        {s.is_paid && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] uppercase tracking-widest text-amber-700 dark:text-amber-300">
                            paid
                          </span>
                        )}
                        {s.label_kind && (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-widest">
                            {s.label_kind}
                          </span>
                        )}
                        {s.source && s.source !== s.label_kind && (
                          <span className="text-[10px] text-muted-foreground">src:{s.source}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Will be inserted ({preview.data.incoming.length}) — ends {fmtWhen(preview.data.ends_at)}
                </h4>
                {preview.data.incoming.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No approved & available drops to insert. Import or approve drops first.
                  </p>
                ) : (
                  <ol className="space-y-1.5">
                    {preview.data.incoming.map((d, i) => (
                      <li key={d.domain} className="flex items-center gap-2 rounded border bg-background p-2 text-xs">
                        <span className="w-5 shrink-0 text-muted-foreground tabular-nums">{i + 1}.</span>
                        <span className="min-w-0 flex-1 truncate font-medium">{d.domain}</span>
                        {d.is_premium && (
                          <span className="rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] uppercase tracking-widest text-purple-700 dark:text-purple-300">
                            premium{d.premium_price_usd ? ` $${d.premium_price_usd}` : ""}
                          </span>
                        )}
                        {typeof d.score === "number" && (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">
                            score {d.score}
                          </span>
                        )}
                        {d.registrar && (
                          <span className="text-[10px] text-muted-foreground">{d.registrar}</span>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          ) : null}

          {state.data?.snapshot_count && state.data.snapshot_count > 0 ? (
            <div className="rounded border border-amber-500/30 bg-amber-500/5 p-2 text-xs text-amber-800 dark:text-amber-200">
              A previous snapshot already exists ({state.data.snapshot_count} slots, saved{" "}
              {fmtWhen(state.data.snapshot_at)}). Activating again will OVERWRITE it with the current slots.
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setPreviewOpen(false)} disabled={activate.isPending}>
              Cancel
            </Button>
            <Button
              onClick={confirmActivate}
              disabled={activate.isPending || preview.isLoading || !!preview.error || (preview.data?.incoming.length ?? 0) === 0}
            >
              {activate.isPending ? (
                <><Loader2 className="mr-1 h-3 w-3 animate-spin" /> Replacing…</>
              ) : (
                `Confirm — replace ${preview.data?.current.length ?? 0} with ${preview.data?.incoming.length ?? 0}`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TakeoverScheduleEditor />

      <TakeoverChangeLog
        entries={log.data ?? []}
        loading={log.isLoading}
        error={log.error as Error | null}
        onRetry={() => log.refetch()}
      />
    </div>
  );
}

function TakeoverScheduleEditor() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin", "banner-drops-takeover-schedule"],
    queryFn: () => adminGetDropsTakeoverSchedule(),
    refetchOnWindowFocus: false,
  });
  const [enabled, setEnabled] = useState(false);
  const [activateCron, setActivateCron] = useState("0 9 * * *");
  const [deactivateCron, setDeactivateCron] = useState("");
  const [limit, setLimit] = useState(12);
  const [days, setDays] = useState(7);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!q.data) return;
    setEnabled(q.data.enabled);
    setActivateCron(q.data.activate_cron || "0 9 * * *");
    setDeactivateCron(q.data.deactivate_cron ?? "");
    setLimit(q.data.limit || 12);
    setDays(q.data.duration_days || 7);
    setDirty(false);
  }, [q.data]);

  const mark = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setDirty(true);
  };

  const save = useMutation({
    mutationFn: () =>
      adminSetDropsTakeoverSchedule({
        data: {
          enabled,
          activate_cron: activateCron.trim(),
          deactivate_cron: deactivateCron.trim() ? deactivateCron.trim() : null,
          limit,
          duration_days: days,
        },
      }),
    onSuccess: () => {
      toast.success(enabled ? "Takeover schedule saved and armed." : "Takeover schedule disarmed.");
      setDirty(false);
      qc.invalidateQueries({ queryKey: ["admin", "banner-drops-takeover-schedule"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Failed to save schedule"),
  });

  const armed = q.data?.activate_active === true;

  return (
    <div className="mt-3 rounded-md border bg-background">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <div className="flex items-center gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Takeover schedule
          </h4>
          <span
            className={cn(
              "inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] uppercase tracking-widest",
              armed
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-muted text-muted-foreground",
            )}
          >
            {q.isLoading ? "…" : armed ? "Armed" : "Off"}
          </span>
        </div>
        <span className="text-[10px] text-muted-foreground">
          Runs via pg_cron → /api/public/hooks/drops-takeover
        </span>
      </div>

      {q.isLoading ? (
        <div className="space-y-2 p-3">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : (
        <div className="space-y-3 p-3 text-xs">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => mark(setEnabled)(e.target.checked)}
            />
            <span className="font-medium">Enable schedule</span>
            <span className="text-muted-foreground">
              (unticking removes the pg_cron jobs)
            </span>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 font-medium">Activate cron (required)</div>
              <input
                type="text"
                value={activateCron}
                onChange={(e) => mark(setActivateCron)(e.target.value)}
                placeholder="0 9 * * *"
                className="w-full rounded border bg-background px-2 py-1 font-mono"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                UTC. Example: <code>0 9 * * *</code> = 09:00 every day.
              </p>
            </div>
            <div>
              <div className="mb-1 font-medium">Restore cron (optional)</div>
              <input
                type="text"
                value={deactivateCron}
                onChange={(e) => mark(setDeactivateCron)(e.target.value)}
                placeholder="0 17 * * * (leave blank to restore manually)"
                className="w-full rounded border bg-background px-2 py-1 font-mono"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                Restores the snapshot the activation stored. Leave blank to restore manually.
              </p>
            </div>
            <div>
              <div className="mb-1 font-medium">Slots (limit)</div>
              <input
                type="number"
                min={1}
                max={24}
                value={limit}
                onChange={(e) => mark(setLimit)(Number(e.target.value) || 1)}
                className="w-24 rounded border bg-background px-2 py-1"
              />
            </div>
            <div>
              <div className="mb-1 font-medium">Duration (days)</div>
              <input
                type="number"
                min={1}
                max={30}
                value={days}
                onChange={(e) => mark(setDays)(Number(e.target.value) || 1)}
                className="w-24 rounded border bg-background px-2 py-1"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 border-t pt-3">
            <p className="text-[10px] text-muted-foreground">
              {armed
                ? `Currently armed — activate: ${q.data?.activate_cron}${
                    q.data?.deactivate_cron ? ` · restore: ${q.data?.deactivate_cron}` : ""
                  }`
                : "Not armed."}
            </p>
            <Button
              size="sm"
              onClick={() => save.mutate()}
              disabled={save.isPending || !dirty || !activateCron.trim()}
            >
              {save.isPending ? "Saving…" : enabled ? "Save & arm" : "Save & disarm"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}


function TakeoverChangeLog({
  entries,
  loading,
  error,
  onRetry,
}: {
  entries: Array<{
    id: string;
    created_at: string;
    action: "activate" | "deactivate";
    actor_id: string | null;
    actor_email: string | null;
    details: unknown;
  }>;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const asObj = (v: unknown): Record<string, unknown> =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

  return (
    <div className="mt-3 rounded-md border bg-background">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <h4 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Takeover change log
        </h4>
        <span className="text-[10px] text-muted-foreground">{entries.length} recent</span>
      </div>
      {loading ? (
        <div className="space-y-1 p-3">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-full" />
        </div>
      ) : error ? (
        <div className="flex items-center gap-2 p-3 text-xs text-destructive">
          <AlertCircle className="h-3 w-3" />
          <span className="flex-1">{error.message}</span>
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RefreshCw className="mr-1 h-3 w-3" /> Retry
          </Button>
        </div>
      ) : entries.length === 0 ? (
        <p className="p-3 text-xs text-muted-foreground">No takeover events recorded yet.</p>
      ) : (
        <ul className="divide-y">
          {entries.map((e) => {
            const d = asObj(e.details);
            const isActivate = e.action === "activate";
            const summary = isActivate
              ? `replaced ${Number(d.snapshot_count ?? 0)} → inserted ${Number(d.inserted ?? 0)}` +
                (d.duration_days ? ` · ${d.duration_days}d` : "")
              : `restored ${Number(d.restored ?? 0)} slot(s)`;
            return (
              <li key={e.id} className="text-xs">
                <button
                  type="button"
                  onClick={() => setExpanded(expanded === e.id ? null : e.id)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-muted/40"
                >
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] uppercase tracking-widest",
                      isActivate
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {isActivate ? "On" : "Off"}
                  </span>
                  <span className="tabular-nums text-muted-foreground">{fmt(e.created_at)}</span>
                  <span className="min-w-0 flex-1 truncate">{summary}</span>
                  <span className="truncate text-[10px] text-muted-foreground">
                    {e.actor_email ?? e.actor_id?.slice(0, 8) ?? "system"}
                  </span>
                </button>
                {expanded === e.id && (
                  <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t bg-muted/30 p-2 text-[10px] leading-relaxed">
                    {JSON.stringify(e.details, null, 2)}
                  </pre>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}


