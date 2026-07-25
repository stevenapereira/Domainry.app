import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuctionAllowedRangeHint } from "@/components/auction/AuctionAllowedRangeHint";
import { buildAllowedRangeLabel } from "@/lib/auction-tooltip";

const NOW_MS = Date.UTC(2026, 6, 17, 12, 0, 0);
const MAX_MS = NOW_MS + 5 * 24 * 60 * 60 * 1000;

/**
 * Renders the hint next to a scheduling input the same way listings.new.tsx
 * wires it, so we can exercise the real ARIA contract: aria-describedby →
 * hint id, aria-invalid on error, role="alert" for the inline error, and
 * an sr-only label for the timezone <select>.
 */
function Fixture({ error }: { error?: string }) {
  return (
    <div>
      <label htmlFor="auction-start">Auction start</label>
      <input
        id="auction-start"
        type="datetime-local"
        aria-invalid={Boolean(error)}
        aria-describedby="auction-allowed-range"
      />
      <label htmlFor="scheduled-tz" className="sr-only">
        Timezone
      </label>
      <select id="scheduled-tz" defaultValue="UTC" aria-label="Timezone">
        <option value="UTC">UTC</option>
        <option value="America/New_York">America/New_York</option>
      </select>
      <AuctionAllowedRangeHint
        nowMs={NOW_MS}
        maxMs={MAX_MS}
        tz="UTC"
        error={error}
      />
    </div>
  );
}

describe("AuctionAllowedRangeHint — accessibility", () => {
  it("exposes the allowed range via aria-describedby on the scheduling input", () => {
    render(<Fixture />);
    const input = screen.getByLabelText("Auction start");
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBe("auction-allowed-range");

    // The described element must exist and contain the full range label.
    const hint = document.getElementById(describedBy!);
    expect(hint).not.toBeNull();
    expect(hint!.textContent).toContain(buildAllowedRangeLabel(NOW_MS, MAX_MS, "UTC"));
  });

  it("names the timezone identifier in text (never color-only)", () => {
    render(<Fixture />);
    // The tz identifier appears verbatim inside the hint text.
    expect(
      screen.getByText((_, el) =>
        !!el && el.tagName === "P" && el.textContent!.includes("(UTC)"),
      ),
    ).toBeInTheDocument();
  });

  it("marks the input aria-invalid and surfaces the error via role=alert when out of range", () => {
    render(<Fixture error="Start time must be within the next 5 days (and not in the past)." />);
    const input = screen.getByLabelText("Auction start");
    expect(input).toHaveAttribute("aria-invalid", "true");

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/within the next 5 days/i);
  });

  it("does not render role=alert when there is no error", () => {
    render(<Fixture />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keyboard focus reaches the input, timezone select, in DOM order via Tab", async () => {
    const user = userEvent.setup();
    render(<Fixture />);
    const input = screen.getByLabelText("Auction start");
    const tz = screen.getByLabelText("Timezone");

    input.focus();
    expect(document.activeElement).toBe(input);

    await user.tab();
    expect(document.activeElement).toBe(tz);
  });

  it("the timezone select has an accessible name even when the label is visually hidden (sr-only)", () => {
    render(<Fixture />);
    const tz = screen.getByLabelText("Timezone");
    expect(tz.tagName).toBe("SELECT");
    // Screen readers must still receive the "Timezone" name.
    expect(tz).toHaveAccessibleName("Timezone");
  });

  it("hint text is a paragraph (not a tooltip role) so it is always announced with the field", () => {
    render(<Fixture />);
    const hint = document.getElementById("auction-allowed-range")!;
    expect(hint.tagName).toBe("P");
    // Must NOT be role=tooltip (which requires hover/focus to be discoverable).
    expect(hint.getAttribute("role")).toBeNull();
  });
});
