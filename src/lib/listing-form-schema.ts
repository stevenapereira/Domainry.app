/**
 * Client-side Zod schema for the "advertise your domain" form.
 *
 * Kept in a shared module (rather than inline in the route file) so tests
 * can snapshot it side-by-side with the server-side `listingInput` schema
 * and prove the two surfaces agree on `AUCTION_SCHEDULE_ERROR` and shape.
 */
import { z } from "zod";
import { isValidAuctionStart, AUCTION_SCHEDULE_ERROR } from "./auction-schedule";
import { timezoneSchema } from "./timezone-schema";


export const clientListingInput = z
  .object({
    domain: z
      .string()
      .min(3)
      .regex(/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i, "Enter a valid domain like example.com"),
    listing_type: z.enum(["buy", "rent", "auction"]),
    description: z.string().max(2000).optional(),
    category: z.string().max(50).optional(),
    buy_price: z.number().positive().nullable().optional(),
    monthly_price: z.number().positive().nullable().optional(),
    min_rental_months: z.number().int().min(3).max(60).optional(),
    reserve_price: z.number().positive().nullable().optional(),
    starting_bid: z.number().positive().optional(),
    auction_days: z.union([z.literal(3), z.literal(7), z.literal(14)]).optional(),
    auction_starts_at: z
      .string()
      .datetime()
      .optional()
      .refine((v) => (v ? isValidAuctionStart(v) : true), {
        message: AUCTION_SCHEDULE_ERROR,
      }),
    auction_timezone: timezoneSchema.optional(),
    currency: z.string().length(3).default("USD"),
    allow_offers: z.boolean().default(true),
    idempotency_key: z.string().uuid().optional(),

  })
  .superRefine((v, ctx) => {
    if (v.listing_type !== "auction") return;
    if (v.starting_bid == null || !(v.starting_bid > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["starting_bid"],
        message: "Starting bid must be a positive number.",
      });
    }
    if (v.reserve_price != null) {
      if (!(v.reserve_price > 0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["reserve_price"],
          message: "Reserve price must be a positive number.",
        });
      } else if (v.starting_bid != null && v.reserve_price < v.starting_bid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["reserve_price"],
          message: "Reserve price cannot be lower than the starting bid.",
        });
      }
    }
  });

export type ClientListingInput = z.infer<typeof clientListingInput>;
