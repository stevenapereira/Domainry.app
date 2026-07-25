import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { isValidAuctionStart, AUCTION_SCHEDULE_ERROR } from "@/lib/auction-schedule";
import { formatInTz as sharedFormatInTz, buildAllowedRangeLabel } from "@/lib/auction-tooltip";
import { AuctionAllowedRangeHint } from "@/components/auction/AuctionAllowedRangeHint";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Check, Loader2, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { DomainCard } from "@/components/site/cards";
import {
  DomainCardSkeleton,
  DomainCardGridEmpty,
  DomainCardGridError,
} from "@/components/site/DomainCardSkeleton";
import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { formatPrice } from "@/lib/format";
import { createListing } from "@/lib/marketplace.functions";
import { StevieHeading } from "@/components/site/StevieHeading";

const RTO_TERMS = [3, 6, 12] as const;
type RtoTerm = (typeof RTO_TERMS)[number];

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Same as toLocalInput but expresses the wall-clock in an arbitrary IANA timezone.
function toLocalInputInTz(d: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
    .formatToParts(d)
    .reduce<Record<string, string>>((a, p) => {
      if (p.type !== "literal") a[p.type] = p.value;
      return a;
    }, {});
  const hh = parts.hour === "24" ? "00" : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hh}:${parts.minute}`;
}


// Get the offset (in minutes) between a given IANA timezone and UTC at a specific instant.
// Positive when the zone is ahead of UTC (e.g. +60 for Europe/London in BST).
function getTzOffsetMinutes(tz: string, at: Date): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(at).reduce<Record<string, string>>((a, p) => {
    if (p.type !== "literal") a[p.type] = p.value;
    return a;
  }, {});
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour === "24" ? "0" : parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return (asUtc - at.getTime()) / 60_000;
}

// Convert a naive datetime-local string ("YYYY-MM-DDTHH:mm") interpreted in `tz`
// to a UTC ISO string. Returns null if the input isn't parseable.
function zonedInputToUtcISO(local: string, tz: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const guessUtc = Date.UTC(+y, +mo - 1, +d, +h, +mi);
  const offset = getTzOffsetMinutes(tz, new Date(guessUtc));
  const utcMs = guessUtc - offset * 60_000;
  if (!Number.isFinite(utcMs)) return null;
  return new Date(utcMs).toISOString();
}

const formatInTz = sharedFormatInTz;

const TIMEZONE_OPTIONS: string[] = (() => {
  const curated = [
    "UTC",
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
    "Asia/Shanghai",
    "Asia/Tokyo",
    "Australia/Sydney",
    "Pacific/Auckland",
  ];
  const detected =
    typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
  const set = new Set<string>([detected || "UTC", ...curated]);
  return Array.from(set);
})();

const DEFAULT_TZ: string =
  typeof Intl !== "undefined"
    ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    : "UTC";

import { clientListingInput as schema } from "@/lib/listing-form-schema";

type FormValues = z.infer<typeof schema>;

const RENT_TERMS = [3, 6, 12, 24] as const;
type RentTerm = (typeof RENT_TERMS)[number];

type ListingKind = "buy" | "rent" | "auction";
const KIND_VALUES: ReadonlyArray<ListingKind> = ["buy", "rent", "auction"];

export const Route = createFileRoute("/_authenticated/listings/new")({
  validateSearch: (raw: Record<string, unknown>) => {
    const t = typeof raw.type === "string" ? raw.type.toLowerCase() : "";
    const type = (KIND_VALUES as readonly string[]).includes(t) ? (t as ListingKind) : undefined;
    return { type } as { type?: ListingKind };
  },
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: AdvertiseYourDomain,
});

type Step = "details" | "review";

function AdvertiseYourDomain() {
  const createFn = useServerFn(createListing);
  const navigate = useNavigate();
  const { type: initialType } = Route.useSearch();

  const [step, setStep] = useState<Step>("details");
  const [type, setType] = useState<ListingKind>(initialType ?? "buy");
  const [domain, setDomain] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [buyPrice, setBuyPrice] = useState("");
  const [reservePrice, setReservePrice] = useState("");
  const [startingBid, setStartingBid] = useState("");
  const [days, setDays] = useState<3 | 7 | 14>(7);
  const [startMode, setStartMode] = useState<"now" | "scheduled">("now");
  const [scheduledStart, setScheduledStart] = useState("");
  const [scheduledTz, setScheduledTz] = useState<string>(DEFAULT_TZ);
  const [allowOffers, setAllowOffers] = useState(true);
  const [offerRto, setOfferRto] = useState(false); // sell + rent-to-buy
  const [rtoTerm, setRtoTerm] = useState<RtoTerm>(12);
  const [monthlyPrice, setMonthlyPrice] = useState("");
  const [rentTerm, setRentTerm] = useState<RentTerm>(3);
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [draftHydrated, setDraftHydrated] = useState(false);

  // Draft persistence — survives an accidental refresh after a transient
  // failure on the review step. Cleared on successful submit.
  const DRAFT_KEY = "listings.new.draft.v1";
  // Idempotency key: persisted with the draft so retries after a transient
  // 429/504 (or a full page refresh) reuse the same key and cannot create
  // duplicate rows on the backend. Regenerated after a successful submit.
  const [idempotencyKey, setIdempotencyKey] = useState<string>("");
  useEffect(() => {
    if (typeof window === "undefined") return;
    const KEY = "listings.new.idem.v1";
    let k = window.sessionStorage.getItem(KEY);
    if (!k) {
      k = (window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
      window.sessionStorage.setItem(KEY, k);
    }
    setIdempotencyKey(k);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.sessionStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw) as Record<string, unknown>;
        if (typeof d.type === "string") setType(d.type as ListingKind);
        if (typeof d.domain === "string") setDomain(d.domain);
        if (typeof d.description === "string") setDescription(d.description);
        if (typeof d.category === "string") setCategory(d.category);
        if (typeof d.buyPrice === "string") setBuyPrice(d.buyPrice);
        if (typeof d.reservePrice === "string") setReservePrice(d.reservePrice);
        if (typeof d.startingBid === "string") setStartingBid(d.startingBid);
        if (d.days === 3 || d.days === 7 || d.days === 14) setDays(d.days);
        if (d.startMode === "now" || d.startMode === "scheduled")
          setStartMode(d.startMode);
        if (typeof d.scheduledStart === "string")
          setScheduledStart(d.scheduledStart);
        if (typeof d.scheduledTz === "string") setScheduledTz(d.scheduledTz);
        if (typeof d.allowOffers === "boolean") setAllowOffers(d.allowOffers);
        if (typeof d.offerRto === "boolean") setOfferRto(d.offerRto);
        if (d.rtoTerm === 3 || d.rtoTerm === 6 || d.rtoTerm === 12)
          setRtoTerm(d.rtoTerm as RtoTerm);
        if (typeof d.monthlyPrice === "string") setMonthlyPrice(d.monthlyPrice);
        if (d.rentTerm === 3 || d.rentTerm === 6 || d.rentTerm === 12)
          setRentTerm(d.rentTerm as RentTerm);
      }
    } catch {
      /* ignore malformed draft */
    }
    setDraftHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!draftHydrated || typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          type,
          domain,
          description,
          category,
          buyPrice,
          reservePrice,
          startingBid,
          days,
          startMode,
          scheduledStart,
          scheduledTz,
          allowOffers,
          offerRto,
          rtoTerm,
          monthlyPrice,
          rentTerm,
        }),
      );
    } catch {
      /* quota — non-fatal */
    }
  }, [
    draftHydrated,
    type,
    domain,
    description,
    category,
    buyPrice,
    reservePrice,
    startingBid,
    days,
    startMode,
    scheduledStart,
    scheduledTz,
    allowOffers,
    offerRto,
    rtoTerm,
    monthlyPrice,
    rentTerm,
  ]);

  const buyPriceNum = Number(buyPrice) || 0;
  const derivedMonthly =
    offerRto && buyPriceNum > 0 ? Math.round((buyPriceNum / rtoTerm) * 100) / 100 : 0;

  const validateAuctionStart = (): string | null => {
    if (type !== "auction" || startMode !== "scheduled") return null;
    if (!scheduledStart) {
      return "Pick an auction start time within the next 5 days.";
    }
    const iso = zonedInputToUtcISO(scheduledStart, scheduledTz);
    if (!iso || !isValidAuctionStart(iso)) {
      return AUCTION_SCHEDULE_ERROR;
    }
    return null;
  };

  const buildValues = (): FormValues | null => {
    const num = (s: string) => (s.trim() === "" ? undefined : Number(s));
    const startErr = validateAuctionStart();
    if (startErr) {
      setErrors((prev) => ({ ...prev, auction_starts_at: startErr }));
      return null;
    }
    try {
      const parsed = schema.parse({
        domain: domain.trim().toLowerCase(),
        listing_type: type,
        description: description || undefined,
        category: category || undefined,
        buy_price: type === "buy" ? num(buyPrice) : undefined,
        monthly_price:
          type === "rent"
            ? num(monthlyPrice)
            : type === "buy" && offerRto
              ? derivedMonthly
              : undefined,
        min_rental_months:
          type === "rent" ? rentTerm : type === "buy" && offerRto ? rtoTerm : undefined,
        reserve_price: type === "auction" && reservePrice ? Number(reservePrice) : undefined,
        starting_bid: type === "auction" ? Number(startingBid || 100) : undefined,
        auction_days: type === "auction" ? days : undefined,
        auction_starts_at:
          type === "auction" && startMode === "scheduled" && scheduledStart
            ? (zonedInputToUtcISO(scheduledStart, scheduledTz) ?? undefined)
            : undefined,
        currency: "USD",
        allow_offers: allowOffers,
      });
      setErrors({});
      return parsed;
    } catch (e) {
      if (e instanceof z.ZodError) {
        const map: Record<string, string> = {};
        for (const issue of e.issues) map[issue.path.join(".")] = issue.message;
        setErrors(map);
      }
      return null;
    }
  };

  const goReview = () => {
    const startErr = validateAuctionStart();
    if (startErr) {
      setErrors((prev) => ({ ...prev, auction_starts_at: startErr }));
      toast.error(startErr);
      return;
    }
    const v = buildValues();
    if (!v) {
      toast.error("Please fix the highlighted fields.");
      return;
    }
    setConfirmed(false);
    setStep("review");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const mut = useMutation({
    mutationFn: async () => {
      const startErr = validateAuctionStart();
      if (startErr) {
        setErrors((prev) => ({ ...prev, auction_starts_at: startErr }));
        throw new Error(startErr);
      }
      const v = buildValues();
      if (!v) throw new Error("Please fix the highlighted fields.");
      return createFn({ data: { ...v, idempotency_key: idempotencyKey || undefined } });
    },
    onSuccess: (res) => {
      try {
        if (typeof window !== "undefined") {
          window.sessionStorage.removeItem(DRAFT_KEY);
          window.sessionStorage.removeItem("listings.new.idem.v1");
        }
      } catch {
        /* ignore */
      }
      toast.success("Ad drafted. Verify DNS to publish it publicly.");
      navigate({ to: "/listings/$id/edit", params: { id: res.listing.id } });
    },
    onError: (e: Error) => {
      const msg = e?.message ?? "";
      // Map server-side scheduling failures to the same inline error the client shows.
      if (
        /auction[_ ]?starts?[_ ]?at|auction start|start time|within the next 5 days|schedule/i.test(
          msg,
        )
      ) {
        const unified = "Start time must be within the next 5 days (and not in the past).";
        setErrors((prev) => ({ ...prev, auction_starts_at: unified }));
        toast.error(unified);
        return;
      }
      toast.error(msg || "Something went wrong.");
    },
  });

  const preview = useMemo(() => {
    const dom = domain.trim().toLowerCase() || "yourdomain.com";
    const tld = dom.includes(".") ? dom.split(".").slice(1).join(".") : "com";
    const buy = Number(buyPrice) || null;
    const rentMonthly = Number(monthlyPrice) || null;
    return {
      id: "preview",
      slug: "preview",
      domain: dom,
      tld,
      listing_type: type as "buy" | "rent" | "auction",
      buy_price: type === "buy" ? buy : null,
      monthly_price:
        type === "rent"
          ? rentMonthly
          : type === "buy" && offerRto && derivedMonthly > 0
            ? derivedMonthly
            : null,
      min_rental_months:
        type === "rent" ? rentTerm : type === "buy" && offerRto ? rtoTerm : null,
      reserve_price: type === "auction" && reservePrice ? Number(reservePrice) : null,
      currency: "USD",
      description: description || null,
      category: category || null,
      featured: false,
    };
  }, [domain, type, buyPrice, monthlyPrice, rentTerm, offerRto, rtoTerm, derivedMonthly, reservePrice, description, category]);

  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-3xl px-4 py-14 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Consign</p>
        <StevieHeading as="h1" title="Advertise your domain" className="mt-3 text-4xl md:text-5xl" />
        <p className="mt-3 text-muted-foreground">
          Fill in the details, review the preview, then publish once you verify DNS ownership.
        </p>

        <Stepper step={step} />

        {step === "details" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              goReview();
            }}
            className="mt-8 space-y-8 rounded-lg border border-hairline bg-surface p-8"
          >
            <Field label="Domain" error={errors["domain"]}>
              <Input
                value={domain}
                onChange={(e) => setDomain(e.target.value.toLowerCase())}
                placeholder="example.com"
                className="mt-1.5 font-mono text-lg"
                required
              />
            </Field>

            <div>
              <Label className="mb-3 block">How do you want to list it?</Label>
              <RadioGroup
                value={type}
                onValueChange={(v) => setType(v as typeof type)}
                className="grid gap-3 md:grid-cols-3"
              >
                {[
                  { v: "buy", label: "Sell", body: "Set a purchase price. Optionally offer rent-to-buy." },
                  { v: "rent", label: "Rent monthly", body: "Rent out your domain with a monthly fee and minimum term." },
                  { v: "auction", label: "Auction", body: "Bids until close." },
                ].map((o) => (
                  <label
                    key={o.v}
                    className={`cta-tap cursor-pointer rounded-lg border p-4 ${type === o.v ? "border-brass bg-brass/5" : "border-hairline"}`}
                  >
                    <RadioGroupItem value={o.v} className="sr-only" />
                    <p className="font-serif text-lg">{o.label}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{o.body}</p>
                  </label>
                ))}
              </RadioGroup>
            </div>

            {type === "buy" && (
              <div className="space-y-4">
                <Field label="Purchase price (USD)" error={errors["buy_price"]}>
                  <Input
                    inputMode="numeric"
                    value={buyPrice}
                    onChange={(e) => setBuyPrice(e.target.value.replace(/[^0-9.]/g, ""))}
                    placeholder="5000"
                    className="mt-1.5"
                    required
                  />
                </Field>
                <label className="flex items-start gap-3 rounded-md border border-hairline p-3 text-sm">
                  <Checkbox
                    checked={offerRto}
                    onCheckedChange={(v) => setOfferRto(v === true)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">Also offer rent-to-buy</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Buyers pay monthly over a fixed term. Monthly = purchase price ÷ term.
                    </span>
                  </span>
                </label>
                {offerRto && (
                  <div className="space-y-3 rounded-md border border-hairline bg-surface/50 p-4">
                    <Label className="block">Rent-to-buy term</Label>
                    <div className="grid grid-cols-3 gap-2">
                      {RTO_TERMS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setRtoTerm(m)}
                          className={`cta-tap rounded-md border px-3 py-2 text-sm ${rtoTerm === m ? "border-brass bg-brass/10 font-medium" : "border-hairline"}`}
                        >
                          {m} months
                        </button>
                      ))}
                    </div>
                    <p className="text-sm">
                      Monthly payment:{" "}
                      <span className="font-mono font-medium">
                        {derivedMonthly > 0
                          ? formatPrice(derivedMonthly, "USD") + " / mo"
                          : "— enter a purchase price"}
                      </span>
                    </p>
                  </div>
                )}
              </div>
            )}

            {type === "rent" && (
              <div className="space-y-4">
                <Field label="Monthly rent (USD)" error={errors["monthly_price"]}>
                  <Input
                    inputMode="numeric"
                    value={monthlyPrice}
                    onChange={(e) => setMonthlyPrice(e.target.value.replace(/[^0-9.]/g, ""))}
                    placeholder="250"
                    className="mt-1.5"
                    required
                  />
                </Field>
                <div>
                  <Label className="mb-2 block">Minimum rental term</Label>
                  <div className="grid grid-cols-4 gap-2">
                    {RENT_TERMS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setRentTerm(m)}
                        className={`cta-tap rounded-md border px-3 py-2 text-sm ${rentTerm === m ? "border-brass bg-brass/10 font-medium" : "border-hairline"}`}
                      >
                        {m} months
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Renters must commit to at least this many months before they can cancel.
                  </p>
                </div>
              </div>
            )}


            {type === "auction" && (
              <div className="space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Starting bid (USD)" error={errors["starting_bid"]}>
                    <Input
                      inputMode="numeric"
                      value={startingBid}
                      onChange={(e) => setStartingBid(e.target.value.replace(/[^0-9.]/g, ""))}
                      placeholder="100"
                      className="mt-1.5"
                      required
                    />
                  </Field>
                  <Field label="Reserve price (optional)" error={errors["reserve_price"]}>
                    <Input
                      inputMode="numeric"
                      value={reservePrice}
                      onChange={(e) => setReservePrice(e.target.value.replace(/[^0-9.]/g, ""))}
                      placeholder="1000"
                      className="mt-1.5"
                    />
                  </Field>
                </div>

                <div>
                  <Label className="mb-2 block">Duration</Label>
                  <div className="grid grid-cols-3 gap-2">
                    {([3, 7, 14] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDays(d)}
                        className={`cta-tap rounded-md border px-3 py-2 text-sm ${days === d ? "border-brass bg-brass/10 font-medium" : "border-hairline"}`}
                      >
                        {d} days
                      </button>
                    ))}
                  </div>
                  {errors["auction_days"] && (
                    <p className="mt-1 text-xs text-red-500">{errors["auction_days"]}</p>
                  )}
                </div>

                <div>
                  <Label className="mb-2 block">When does it start?</Label>
                  <RadioGroup
                    value={startMode}
                    onValueChange={(v) => setStartMode(v as typeof startMode)}
                    className="grid gap-2 md:grid-cols-2"
                  >
                    {[
                      { v: "now", label: "Start immediately" },
                      { v: "scheduled", label: "Schedule within 5 days" },
                    ].map((o) => (
                      <label
                        key={o.v}
                        className={`cta-tap cursor-pointer rounded-md border p-3 text-sm ${startMode === o.v ? "border-brass bg-brass/5" : "border-hairline"}`}
                      >
                        <RadioGroupItem value={o.v} className="sr-only" />
                        {o.label}
                      </label>
                    ))}
                  </RadioGroup>
                  {startMode === "scheduled" && (() => {
                    const nowMs = Date.now();
                    const minMs = nowMs + 60_000;
                    const maxMs = nowMs + 5 * 86_400_000;
                    const pickedIso = scheduledStart
                      ? zonedInputToUtcISO(scheduledStart, scheduledTz)
                      : null;
                    const pickedMs = pickedIso ? new Date(pickedIso).getTime() : NaN;
                    const outOfRange =
                       scheduledStart !== "" &&
                       (Number.isNaN(pickedMs) || pickedMs < nowMs - 60_000 || pickedMs > maxMs);
                    const rangeLabel = buildAllowedRangeLabel(nowMs, maxMs, scheduledTz);
                    const baseError = outOfRange
                      ? "Start time must be within the next 5 days (and not in the past)."
                      : errors["auction_starts_at"];
                    const liveError = baseError
                      ? `${baseError} Allowed: ${rangeLabel}.`
                      : undefined;
                     const validatePicked = (v: string, tz: string) => {
                       if (!v) {
                         setErrors((prev) => {
                           const { auction_starts_at: _drop, ...rest } = prev;
                           return rest;
                         });
                         return;
                       }
                       const iso = zonedInputToUtcISO(v, tz);
                       const ts = iso ? new Date(iso).getTime() : NaN;
                       if (
                         Number.isNaN(ts) ||
                         ts < Date.now() - 60_000 ||
                         ts > Date.now() + 5 * 86_400_000
                       ) {
                         setErrors((prev) => ({
                           ...prev,
                           auction_starts_at:
                             "Start time must be within the next 5 days (and not in the past).",
                         }));
                       } else {
                         setErrors((prev) => {
                           const { auction_starts_at: _drop, ...rest } = prev;
                           return rest;
                         });
                       }
                     };
                     return (
                       <div className="mt-3 grid gap-2 md:grid-cols-[1fr,minmax(0,14rem)]">
                         <div>
                           <Input
                             type="datetime-local"
                             value={scheduledStart}
                             min={toLocalInputInTz(new Date(minMs), scheduledTz)}
                             max={toLocalInputInTz(new Date(maxMs), scheduledTz)}
                             aria-invalid={Boolean(liveError)}
                             aria-describedby="auction-allowed-range"
                             title={`Allowed start: ${rangeLabel}`}
                             onChange={(e) => {
                               const v = e.target.value;
                               setScheduledStart(v);
                               validatePicked(v, scheduledTz);
                             }}
                             className={`mt-1.5 ${liveError ? "border-red-500 focus-visible:ring-red-500" : ""}`}
                           />
                         </div>
                         <div>
                           <Label htmlFor="scheduled-tz" className="sr-only">
                             Timezone
                           </Label>
                           <select
                             id="scheduled-tz"
                             value={scheduledTz}
                             onChange={(e) => {
                               const tz = e.target.value;
                               setScheduledTz(tz);
                               validatePicked(scheduledStart, tz);
                             }}
                             className="mt-1.5 h-9 w-full rounded-md border border-hairline bg-background px-2 text-sm"
                           >
                             {TIMEZONE_OPTIONS.map((tz) => (
                               <option key={tz} value={tz}>
                                 {tz}
                               </option>
                             ))}
                           </select>
                         </div>
                          <AuctionAllowedRangeHint
                            nowMs={nowMs}
                            maxMs={maxMs}
                            tz={scheduledTz}
                            error={liveError}
                          />
                        <p className="col-span-full mt-1 text-xs text-muted-foreground">
                          Interpreted in <span className="font-medium">{scheduledTz}</span>. Times
                          are saved in UTC so end times are consistent for every visitor. Auction
                          ends {days} days after the start.
                        </p>
                      </div>
                    );
                  })()}
                </div>

                <AuctionTimelinePreview
                  startMode={startMode}
                  scheduledStart={scheduledStart}
                  scheduledTz={scheduledTz}
                  days={days}
                />

                <ScheduleSummary
                  startMode={startMode}
                  scheduledStart={scheduledStart}
                  scheduledTz={scheduledTz}
                  days={days}
                />
              </div>
            )}

            <Field label="Category (optional)">
              <Input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Short · Brandable · AI"
                className="mt-1.5"
              />
            </Field>

            <Field label="Description" error={errors["description"]}>
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={2000}
                rows={5}
                placeholder="Tell buyers why this domain is exceptional."
                className="mt-1.5"
              />
              <p className="mt-1 text-right text-[11px] text-muted-foreground">
                {description.length}/2000
              </p>
            </Field>

            <label className="flex items-start gap-3 text-sm">
              <Checkbox
                checked={allowOffers}
                onCheckedChange={(v) => setAllowOffers(v === true)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">Allow buyers to send offers</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Interested buyers can propose a price even outside your listed terms.
                </span>
              </span>
            </label>

            <div className="flex justify-end gap-2 border-t border-hairline pt-6">
              <Button
                type="button"
                variant="ghost"
                onClick={() => navigate({ to: "/listings" })}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="cta-tap"
                disabled={validateAuctionStart() !== null}
                title={validateAuctionStart() ?? undefined}
              >
                Continue to review <ArrowRight className="ml-1.5 h-4 w-4" />
              </Button>
            </div>
          </form>
        ) : (
          <ReviewStep
            preview={preview}
            allowOffers={allowOffers}
            confirmed={confirmed}
            setConfirmed={setConfirmed}
            onBack={() => setStep("details")}
            onSubmit={() => mut.mutate()}
            pending={mut.isPending}
          />
        )}
      </div>
      <SiteFooter />
    </div>
  );
}

function AuctionTimelinePreview({
  startMode,
  scheduledStart,
  scheduledTz,
  days,
}: {
  startMode: "now" | "scheduled";
  scheduledStart: string;
  scheduledTz: string;
  days: 3 | 7 | 14;
}) {
  const [nowTs, setNowTs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const now = new Date(nowTs);
  const startIso =
    startMode === "scheduled" && scheduledStart
      ? zonedInputToUtcISO(scheduledStart, scheduledTz)
      : null;
  const start =
    startMode === "scheduled" && scheduledStart
      ? startIso
        ? new Date(startIso)
        : new Date(NaN)
      : now;
  const validStart = !isNaN(start.getTime());
  const end = validStart ? new Date(start.getTime() + days * 86400_000) : null;

  const fmt = (d: Date) => formatInTz(d, scheduledTz);

  const startLabel =
    startMode === "scheduled" && !scheduledStart
      ? "Pick a start time"
      : validStart
        ? fmt(start)
        : "Invalid start";
  const endLabel = end ? fmt(end) : "—";

  const startsInMs = validStart ? start.getTime() - nowTs : 0;
  const endsInMs = end ? end.getTime() - nowTs : 0;
  const hasStarted = validStart && startsInMs <= 0;
  const hasEnded = end != null && endsInMs <= 0;

  const startCountdown =
    startMode === "now" || (validStart && startsInMs <= 0)
      ? "Live now"
      : validStart
        ? `Starts in ${formatCountdown(startsInMs)}`
        : "—";
  const endCountdown = !end
    ? "—"
    : hasEnded
      ? "Ended"
      : `Ends in ${formatCountdown(endsInMs)}`;

  // Progress bar fill: 0 before start, 1 after end, linear during auction.
  const totalMs = days * 86400_000;
  const elapsed = validStart ? Math.max(0, nowTs - start.getTime()) : 0;
  const progress = validStart ? Math.min(1, elapsed / totalMs) : 0;

  return (
    <div className="rounded-md border border-hairline bg-surface/50 p-4">
      <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
        Auction timeline
      </p>
      <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Start</p>
          <p className="mt-1 font-medium">{startLabel}</p>
          <p
            className="mt-1 font-mono text-[11px] tabular-nums text-brass"
            aria-live="polite"
          >
            {startCountdown}
          </p>
        </div>
        <div className="text-center">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Runs for</p>
          <p className="mt-1 font-medium">{days} days</p>
        </div>
        <div className="text-right">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Ends</p>
          <p className="mt-1 font-medium">{endLabel}</p>
          <p
            className="mt-1 font-mono text-[11px] tabular-nums text-brass"
            aria-live="polite"
          >
            {endCountdown}
          </p>
        </div>
      </div>
      <div className="relative mt-4 h-1.5 rounded-full bg-hairline/60">
        <span
          className="absolute left-0 top-0 h-full rounded-full bg-brass/70 transition-[width] duration-500 ease-linear"
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
        <span className="absolute left-0 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full bg-brass" />
        <span className="absolute right-0 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full bg-brass" />
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        {hasEnded
          ? "Auction has ended."
          : hasStarted
            ? "Auction is live — counting down to close."
            : startMode === "now"
              ? "Starts immediately on publish."
              : "Counting down to the scheduled start."}
      </p>
    </div>
  );
}

function formatCountdown(ms: number): string {
  if (ms <= 0) return "0s";
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  if (days > 0) return `${days}d ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function ScheduleSummary({
  startMode,
  scheduledStart,
  scheduledTz,
  days,
}: {
  startMode: "now" | "scheduled";
  scheduledStart: string;
  scheduledTz: string;
  days: 3 | 7 | 14;
}) {
  const startIso =
    startMode === "scheduled" && scheduledStart
      ? zonedInputToUtcISO(scheduledStart, scheduledTz)
      : null;
  const start =
    startMode === "scheduled"
      ? startIso
        ? new Date(startIso)
        : null
      : new Date();
  const validStart = start != null && !isNaN(start.getTime());
  const end = validStart ? new Date(start!.getTime() + days * 86400_000) : null;

  if (startMode === "scheduled" && !scheduledStart) {
    return (
      <p className="text-xs text-muted-foreground">
        <span className="font-mono uppercase tracking-widest text-brass">Schedule summary:</span>{" "}
        Pick a start time to see when this {days}-day auction will end.
      </p>
    );
  }
  if (!validStart || !end) {
    return (
      <p className="text-xs text-red-500">
        <span className="font-mono uppercase tracking-widest">Schedule summary:</span>{" "}
        Invalid start time — please choose a valid slot within the next 5 days.
      </p>
    );
  }
  const startPhrase =
    startMode === "now" ? "immediately on publish" : `on ${formatInTz(start!, scheduledTz)}`;
  const endPhrase = formatInTz(end, scheduledTz);
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-mono uppercase tracking-widest text-brass">Schedule summary:</span>{" "}
      Auction starts {startPhrase}, runs for {days} days, and ends on{" "}
      <span className="font-medium text-foreground">{endPhrase}</span>.
    </p>
  );
}

function Field({
  label,
  children,
  error,
}: {
  label: string;
  children: React.ReactNode;
  error?: string;
}) {
  return (
    <div>
      <Label>{label}</Label>
      {children}
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
}

function Stepper({ step }: { step: Step }) {
  const items: { key: Step; label: string }[] = [
    { key: "details", label: "1. Details" },
    { key: "review", label: "2. Review & publish" },
  ];
  return (
    <ol className="mt-6 flex items-center gap-2 text-xs font-mono uppercase tracking-widest">
      {items.map((it, i) => {
        const active = it.key === step;
        const done = i === 0 && step === "review";
        return (
          <li key={it.key} className="flex items-center gap-2">
            <span
              className={`inline-flex h-6 items-center rounded-full border px-2.5 ${
                active
                  ? "border-brass bg-brass/10 text-brass"
                  : done
                    ? "border-brass/40 text-brass"
                    : "border-hairline text-muted-foreground"
              }`}
            >
              {done ? <Check className="mr-1 h-3 w-3" /> : null}
              {it.label}
            </span>
            {i < items.length - 1 && (
              <span className="h-px w-6 bg-hairline" aria-hidden />
            )}
          </li>
        );
      })}
    </ol>
  );
}

class PreviewErrorBoundary extends Component<
  { children: ReactNode; onReset: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    console.error("Listing preview render failed", err);
  }
  render() {
    if (this.state.hasError) {
      return (
        <DomainCardGridError
          error={new Error("Preview couldn't render with the current details.")}
          onRetry={() => {
            this.setState({ hasError: false });
            this.props.onReset();
          }}
        />
      );
    }
    return this.props.children;
  }
}

function PreviewCard({
  listing,
}: {
  listing: React.ComponentProps<typeof DomainCard>["listing"];
}) {
  const hasDomain =
    typeof listing.domain === "string" &&
    listing.domain.trim().length > 0 &&
    listing.domain !== "yourdomain.com";

  if (!hasDomain) {
    return (
      <div className="space-y-3">
        <DomainCardSkeleton />
        <DomainCardGridEmpty
          title="Preview appears here"
          description="Enter a domain and pricing to see the live card buyers will see."
        />
      </div>
    );
  }

  return (
    <PreviewErrorBoundary onReset={() => undefined}>
      <DomainCard listing={listing} />
    </PreviewErrorBoundary>
  );
}


function ReviewStep({
  preview,
  allowOffers,
  confirmed,
  setConfirmed,
  onBack,
  onSubmit,
  pending,
}: {
  preview: React.ComponentProps<typeof DomainCard>["listing"];
  allowOffers: boolean;
  confirmed: boolean;
  setConfirmed: (v: boolean) => void;
  onBack: () => void;
  onSubmit: () => void;
  pending: boolean;
}) {
  return (
    <div className="mt-8 space-y-6">
      <div className="rounded-lg border border-hairline bg-surface p-6">
        <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          How buyers will see your listing
        </p>
        <div className="mt-4 max-w-md pointer-events-none">
          <PreviewCard listing={preview} />
        </div>
      </div>

      <div className="rounded-lg border border-hairline bg-surface p-6">
        <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          Terms summary
        </p>
        <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <SummaryRow label="Domain" value={preview.domain} />
          <SummaryRow label="Listing type" value={typeLabel(preview.listing_type)} />
          {preview.buy_price != null && (
            <SummaryRow
              label="Buy price"
              value={formatPrice(preview.buy_price, preview.currency)}
            />
          )}
          {preview.monthly_price != null && (
            <SummaryRow
              label="Monthly rent"
              value={`${formatPrice(preview.monthly_price, preview.currency)}/mo`}
            />
          )}
          {preview.reserve_price != null && (
            <SummaryRow
              label="Reserve"
              value={formatPrice(preview.reserve_price, preview.currency)}
            />
          )}
          <SummaryRow label="Offers" value={allowOffers ? "Accepting offers" : "No offers"} />
          {preview.category && <SummaryRow label="Category" value={preview.category} />}
        </dl>
        {preview.description && (
          <div className="mt-4">
            <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
              Description
            </p>
            <p className="mt-1.5 whitespace-pre-wrap text-sm text-foreground">
              {preview.description}
            </p>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-brass/30 bg-brass/5 p-4 text-sm">
        <div className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brass" />
          <p className="text-muted-foreground">
            Your ad will be saved as a <span className="text-foreground">draft</span>. You must
            verify DNS ownership before it becomes visible on the marketplace.
          </p>
        </div>
      </div>

      <label className="flex items-start gap-3 text-sm">
        <Checkbox
          checked={confirmed}
          onCheckedChange={(v) => setConfirmed(v === true)}
          className="mt-0.5"
        />
        <span>
          I confirm the details above are accurate and I have the right to sell or rent this
          domain.
        </span>
      </label>

      <div className="flex flex-col-reverse gap-2 border-t border-hairline pt-6 sm:flex-row sm:justify-between">
        <Button type="button" variant="ghost" onClick={onBack} disabled={pending}>
          <ArrowLeft className="mr-1.5 h-4 w-4" /> Back to edit
        </Button>
        <Button
          type="button"
          className="cta-tap"
          onClick={onSubmit}
          disabled={!confirmed || pending}
          data-loading={pending ? "true" : undefined}
          aria-busy={pending}
          aria-live="polite"
        >
          {pending ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Saving draft…
            </>
          ) : (
            <>Submit and continue to DNS verification</>
          )}
        </Button>
      </div>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-hairline/60 pb-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-mono text-sm text-foreground">{value}</dd>
    </div>
  );
}

function typeLabel(t: "buy" | "rent" | "auction") {
  return t === "buy" ? "Buy now" : t === "rent" ? "Rent monthly" : "Live auction";
}
