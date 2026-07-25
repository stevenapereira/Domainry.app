import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Mock Stripe React components — we don't want to load Stripe.js in tests.
vi.mock("@stripe/react-stripe-js", () => ({
  EmbeddedCheckoutProvider: ({ children, options }: { children: React.ReactNode; options: { fetchClientSecret: () => Promise<string> } }) => {
    // Kick off the fetch so error-state paths run.
    options.fetchClientSecret().catch(() => {});
    return <div data-testid="embedded-provider">{children}</div>;
  },
  EmbeddedCheckout: () => <div data-testid="embedded-checkout" />,
}));

vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(() => Promise.resolve(null)),
  getStripeEnvironment: vi.fn(() => "sandbox"),
}));

const buyMock = vi.fn();
const rentMock = vi.fn();
vi.mock("@/lib/payments.functions", () => ({
  buyListingCheckout: (args: unknown) => buyMock(args),
  rentListingCheckout: (args: unknown) => rentMock(args),
}));

import { StripeEmbeddedCheckoutView } from "@/components/StripeEmbeddedCheckout";

function renderView(props?: Partial<React.ComponentProps<typeof StripeEmbeddedCheckoutView>>) {
  return render(
    <StripeEmbeddedCheckoutView
      listing_id="listing_1"
      kind="buy"
      returnUrl="https://example.test/return"
      {...props}
    />,
  );
}

describe("StripeEmbeddedCheckoutView error rendering", () => {
  beforeEach(() => {
    buyMock.mockReset();
    rentMock.mockReset();
  });

  it("renders the friendly error message when the server function returns { error }", async () => {
    buyMock.mockResolvedValue({ error: "Your card was declined. Try another card or contact your bank." });
    renderView();
    expect(await screen.findByText(/Checkout couldn't start/i)).toBeInTheDocument();
    expect(screen.getByText(/Your card was declined/i)).toBeInTheDocument();
    // No code/ref line when not returned.
    expect(screen.queryByText(/code:/)).toBeNull();
    expect(screen.queryByText(/ref:/)).toBeNull();
  });

  it("shows the code and requestId as a support reference when provided", async () => {
    buyMock.mockResolvedValue({
      error: "The payment processor had a temporary error. Please try again.",
      code: "processing_error",
      requestId: "req_abc123",
    });
    renderView();
    await screen.findByText(/Checkout couldn't start/i);
    expect(screen.getByText(/code: processing_error/)).toBeInTheDocument();
    expect(screen.getByText(/ref: req_abc123/)).toBeInTheDocument();
  });

  it("renders only the code when requestId is missing", async () => {
    buyMock.mockResolvedValue({ error: "Card expired.", code: "expired_card" });
    renderView();
    await screen.findByText(/Checkout couldn't start/i);
    expect(screen.getByText(/code: expired_card/)).toBeInTheDocument();
    expect(screen.queryByText(/ref:/)).toBeNull();
  });

  it("renders only the ref when code is missing", async () => {
    buyMock.mockResolvedValue({ error: "Something went wrong.", requestId: "req_xyz" });
    renderView();
    await screen.findByText(/Checkout couldn't start/i);
    expect(screen.getByText(/ref: req_xyz/)).toBeInTheDocument();
    expect(screen.queryByText(/code:/)).toBeNull();
  });

  it("falls back to a generic message when no clientSecret is returned", async () => {
    buyMock.mockResolvedValue({ clientSecret: "" });
    renderView();
    expect(
      await screen.findByText(/Checkout could not be started\. Please try again\./i),
    ).toBeInTheDocument();
  });

  it("uses the rent server function and rent-flavored copy when kind='rent'", async () => {
    rentMock.mockResolvedValue({ error: "Rate limited." });
    renderView({ kind: "rent" });
    await screen.findByText(/Checkout couldn't start/i);
    expect(rentMock).toHaveBeenCalledTimes(1);
    expect(buyMock).not.toHaveBeenCalled();
  });

  it("shows attempt counter with preserved lease selection after clicking Try again", async () => {
    rentMock.mockResolvedValue({ error: "Temporary error." });
    renderView({ kind: "rent" });
    await screen.findByText(/Checkout couldn't start/i);

    const button = screen.getByRole("button", { name: /Try again/i });
    await userEvent.click(button);

    // Cooldown message appears and button is disabled.
    await waitFor(() =>
      expect(screen.getByText(/your lease selection is preserved/i)).toBeInTheDocument(),
    );
    expect(screen.getByText(/Retrying automatically in/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retrying in/i })).toBeDisabled();
  });

  it("renders a Close button that fires onCancel", async () => {
    buyMock.mockResolvedValue({ error: "Nope." });
    const onCancel = vi.fn();
    renderView({ onCancel });
    await screen.findByText(/Checkout couldn't start/i);
    await userEvent.click(screen.getByRole("button", { name: /Close/i }));
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
