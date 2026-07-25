/**
 * Shared IANA timezone validator.
 *
 * Rejects non-string, empty, or unrecognized timezone identifiers with a
 * stable Zod error message so client and server surfaces produce the same
 * shape when a caller passes garbage like "Not/AZone" or "".
 */
import { z } from "zod";

export const INVALID_TIMEZONE_ERROR =
  "Invalid timezone. Use a valid IANA timezone identifier like 'UTC' or 'America/New_York'.";

/**
 * Returns true when `tz` is a string that Intl recognizes as a valid IANA
 * timezone. Uses `Intl.DateTimeFormat` because `supportedValuesOf` is not
 * available in every runtime.
 */
export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const timezoneSchema = z
  .string({ message: INVALID_TIMEZONE_ERROR })
  .min(1, { message: INVALID_TIMEZONE_ERROR })
  .refine(isValidTimezone, { message: INVALID_TIMEZONE_ERROR });
