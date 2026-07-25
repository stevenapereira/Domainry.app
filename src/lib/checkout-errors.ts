// Convert any thrown error (Stripe SDK, our own validations, network) into a
// safe, user-friendly payload while logging the raw error server-side for
// operator debugging. Never leak raw Stripe internals (requestId is safe to
// surface as a support reference; secret keys / stack traces are not).

export type CheckoutError = {
  error: string;
  code?: string;
  requestId?: string;
};

type MaybeStripe = {
  message?: string;
  type?: string;
  code?: string;
  decline_code?: string;
  param?: string;
  requestId?: string;
  statusCode?: number;
  raw?: MaybeStripe;
};

// Known Stripe error types/codes → friendly copy. Keep short and actionable.
function friendlyFromStripe(err: MaybeStripe): string | null {
  const type = err.raw?.type ?? err.type;
  const code = err.raw?.code ?? err.code;
  const decline = err.raw?.decline_code ?? err.decline_code;

  if (type === "StripeCardError" || code === "card_declined") {
    if (decline === "insufficient_funds") return "Your card was declined for insufficient funds. Try another card.";
    if (decline === "expired_card") return "Your card has expired. Try another card.";
    if (decline === "incorrect_cvc") return "The card security code was incorrect. Please re-enter it.";
    return "Your card was declined. Try another card or contact your bank.";
  }
  if (code === "expired_card") return "Your card has expired. Try another card.";
  if (code === "incorrect_cvc") return "The card security code was incorrect.";
  if (code === "processing_error") return "The payment processor had a temporary error. Please try again.";
  if (type === "StripeRateLimitError") return "Too many attempts right now. Please wait a moment and try again.";
  if (type === "StripeConnectionError") return "We couldn't reach the payment processor. Check your connection and try again.";
  if (type === "StripeAuthenticationError") return "Payments are misconfigured on this site. Please contact support.";
  if (type === "StripeAPIError") return "The payment processor is having trouble. Please try again shortly.";
  if (type === "StripeInvalidRequestError") return "We couldn't start this checkout. Please refresh and try again.";
  return null;
}

export function toCheckoutError(error: unknown, fallback = "Checkout could not be started. Please try again."): CheckoutError {
  // Always log raw for the operator, but keep it out of the response.
  console.error("[checkout] error:", error);

  // Our own Error("...") throws — treat message as already user-safe (we author them).
  if (error instanceof Error && !(error as unknown as MaybeStripe).type) {
    // Strip anything that looks like a stack fragment.
    const msg = error.message.split("\n")[0].slice(0, 300);
    return { error: msg || fallback };
  }

  const e = (error ?? {}) as MaybeStripe;
  const friendly = friendlyFromStripe(e);
  const requestId = e.raw?.requestId ?? e.requestId;
  const code = e.raw?.code ?? e.code ?? e.raw?.type ?? e.type;

  return {
    error: friendly ?? fallback,
    ...(code ? { code } : {}),
    ...(requestId ? { requestId } : {}),
  };
}
