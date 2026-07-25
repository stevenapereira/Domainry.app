/**
 * Shared banner slot status vocabulary.
 * Imported by BOTH the client UI (bulk actions, badges) and the server
 * validator in src/lib/homepage-banner.functions.ts so the two can't drift.
 */
import { z } from "zod";

export const BANNER_STATUSES = ["active", "paused", "expired"] as const;
export type BannerStatus = (typeof BANNER_STATUSES)[number];

/** Aliases the server will coerce to a canonical status. */
const STATUS_ALIASES: Record<string, BannerStatus> = {
  active: "active",
  live: "active",
  on: "active",
  enabled: "active",
  published: "active",
  paused: "paused",
  pause: "paused",
  inactive: "paused",
  disabled: "paused",
  off: "paused",
  draft: "paused",
  hidden: "paused",
  expired: "expired",
  ended: "expired",
  archived: "expired",
  deleted: "expired",
};

export function coerceBannerStatus(v: unknown): BannerStatus | null {
  if (v == null || v === "") return "active";
  if (typeof v !== "string") return null;
  return STATUS_ALIASES[v.trim().toLowerCase()] ?? null;
}

export const bannerStatusSchema = z
  .preprocess(
    (v) => coerceBannerStatus(v) ?? v,
    z.enum(BANNER_STATUSES, {
      errorMap: () => ({
        message: `Invalid banner status. Expected one of: ${BANNER_STATUSES.join(", ")}.`,
      }),
    }),
  )
  .default("active");
