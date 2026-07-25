import { formatInTz } from "@/lib/auction-tooltip";

/**
 * Accessible "allowed start range" hint for the auction scheduling input.
 *
 * ARIA contract (locked by unit tests in
 * src/components/auction/__tests__/AuctionAllowedRangeHint.test.tsx):
 * - The hint <p> has a stable id so the scheduling <input> can point to it
 *   via `aria-describedby={id}`.
 * - When an error is present it renders as a sibling with `role="alert"` so
 *   assistive tech announces it immediately on focus/change.
 * - The timezone identifier is always readable (visible + within the
 *   accessible name), never conveyed by color alone.
 */
export function AuctionAllowedRangeHint({
  id = "auction-allowed-range",
  nowMs,
  maxMs,
  tz,
  error,
}: {
  id?: string;
  nowMs: number;
  maxMs: number;
  tz: string;
  error?: string;
}) {
  return (
    <>
      {error && (
        <p className="col-span-full mt-1 text-xs text-red-500" role="alert">
          {error}
        </p>
      )}
      <p id={id} className="col-span-full mt-1 text-xs text-muted-foreground">
        Allowed range:{" "}
        <span className="font-mono tabular-nums text-foreground">
          {formatInTz(new Date(nowMs), tz)}
        </span>{" "}
        →{" "}
        <span className="font-mono tabular-nums text-foreground">
          {formatInTz(new Date(maxMs), tz)}
        </span>{" "}
        <span className="text-muted-foreground/80">({tz})</span>
      </p>
    </>
  );
}
