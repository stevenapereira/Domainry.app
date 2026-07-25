import { EmbeddedCheckoutProvider, EmbeddedCheckout } from "@stripe/react-stripe-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, RefreshCw, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getStripe, getStripeEnvironment } from "@/lib/stripe";
import { buyListingCheckout, rentListingCheckout } from "@/lib/payments.functions";

export type CheckoutKind = "buy" | "rent";

const BASE_BACKOFF_MS = 1000; // 1s, then 2s, 4s, 8s, 16s, capped at 30s
const MAX_BACKOFF_MS = 30_000;

function backoffDelay(retryCount: number): number {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** retryCount);
}

export function StripeEmbeddedCheckoutView({
  listing_id,
  kind,
  returnUrl,
  onCancel,
  onError,
}: {
  listing_id: string;
  kind: CheckoutKind;
  returnUrl: string;
  onCancel?: () => void;
  /**
   * Fired once per failure to open a Stripe checkout session so the caller
   * can surface a toast and re-enable its trigger button. When provided,
   * the caller is expected to close the checkout surface; the inline
   * retry UI below is suppressed so we don't stack two error affordances.
   */
  onError?: (message: string, meta?: { code?: string | null; requestId?: string | null }) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [retryCount, setRetryCount] = useState(0);
  const [cooldownMs, setCooldownMs] = useState(0);
  const cooldownTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const reportedErrorRef = useRef<string | null>(null);

  // Preserve the original selection across retries — these props are the
  // source of truth and never mutate mid-flow.
  const selection = { listing_id, kind, returnUrl };
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  useEffect(() => {
    return () => {
      if (cooldownTimer.current) clearInterval(cooldownTimer.current);
    };
  }, []);

  const reportError = useCallback(
    (msg: string, code: string | null, reqId: string | null) => {
      setError(msg);
      setErrorCode(code);
      setRequestId(reqId);
      const alreadyReported = reportedErrorRef.current === msg;
      reportedErrorRef.current = msg;
      if (onError && !alreadyReported) {
        onError(msg, { code, requestId: reqId });
      }
    },
    [onError],
  );

  const fetchClientSecret = useCallback(async () => {
    try {
      const { listing_id, kind, returnUrl } = selectionRef.current;
      const fn = kind === "buy" ? buyListingCheckout : rentListingCheckout;
      const result = await fn({
        data: { listing_id, environment: getStripeEnvironment(), returnUrl },
      });
      if ("error" in result) {
        const code = ("code" in result && result.code) ? String(result.code) : null;
        const reqId = ("requestId" in result && result.requestId) ? String(result.requestId) : null;
        reportError(result.error, code, reqId);
        throw new Error(result.error);
      }
      if (!result.clientSecret) {
        reportError("Checkout could not be started. Please try again.", null, null);
        throw new Error("Checkout could not be started. Please try again.");
      }
      setError(null);
      setErrorCode(null);
      setRequestId(null);
      setRetryCount(0);
      reportedErrorRef.current = null;
      return result.clientSecret;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to start checkout";
      // Cover the sync-throw path (e.g. getStripeEnvironment() with no token)
      // that skips reportError above.
      if (reportedErrorRef.current !== msg) reportError(msg, null, null);
      throw e;
    }
    // Re-run on retry attempts; selection is read from ref so it stays stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, reportError]);

  const startRetry = useCallback(() => {
    const nextRetry = retryCount + 1;
    const delay = backoffDelay(retryCount);
    setRetryCount(nextRetry);
    setCooldownMs(delay);
    if (cooldownTimer.current) clearInterval(cooldownTimer.current);
    const startedAt = Date.now();
    cooldownTimer.current = setInterval(() => {
      const remaining = Math.max(0, delay - (Date.now() - startedAt));
      setCooldownMs(remaining);
      if (remaining <= 0) {
        if (cooldownTimer.current) clearInterval(cooldownTimer.current);
        cooldownTimer.current = null;
        setError(null);
        setAttempt((n) => n + 1);
      }
    }, 200);
  }, [retryCount]);

  if (error && !onError) {
    const waiting = cooldownMs > 0;
    const seconds = Math.ceil(cooldownMs / 1000);
    return (
      <div className="rounded-lg border border-hairline bg-surface p-6">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 text-destructive" />
          <div className="flex-1">
            <p className="font-serif text-lg">Checkout couldn't start</p>
            <p className="mt-1 text-sm text-muted-foreground">{error}</p>
            {(errorCode || requestId) && (
              <p className="mt-2 font-mono text-[11px] text-muted-foreground/80">
                {errorCode && <span>{`code: ${errorCode}`}</span>}
                {errorCode && requestId && <span> · </span>}
                {requestId && <span>{`ref: ${requestId}`}</span>}
              </p>
            )}
            {retryCount > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                Attempt {retryCount + 1} · your {kind === "buy" ? "purchase" : "lease"} selection is preserved.
              </p>
            )}
            {waiting && (
              <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" />
                Retrying automatically in {seconds}s…
              </p>
            )}
          </div>
        </div>
        <div className="mt-5 flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={startRetry}
            disabled={waiting}
          >
            <RefreshCw className={`mr-2 h-3.5 w-3.5 ${waiting ? "animate-spin" : ""}`} />
            {waiting ? `Retrying in ${seconds}s` : "Try again"}
          </Button>
          {onCancel && (
            <Button variant="ghost" size="sm" onClick={onCancel}>
              Close
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div id="checkout" key={attempt}>
      <EmbeddedCheckoutProvider stripe={getStripe()} options={{ fetchClientSecret }}>
        <EmbeddedCheckout />
      </EmbeddedCheckoutProvider>
      {onCancel && (
        <div className="mt-3 flex justify-end">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel checkout
          </Button>
        </div>
      )}
    </div>
  );
}
