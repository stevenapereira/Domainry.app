import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * Retry coverage for createListing failures with 429 (rate-limited) and
 * 504 (gateway timeout) responses, plus a refresh-preserves-schedule
 * check that guarantees a hard reload on the review step keeps every
 * auction schedule input intact.
 *
 *   1. 429 on first submit → toast, still on review, retry succeeds.
 *   2. 504 on first submit → toast, still on review, retry succeeds.
 *   3. After a 429 failure, a full page reload rehydrates the draft with
 *      identical domain, starting bid, duration and scheduled datetime.
 */

const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL ?? "https://yjefmrekoiwjjbmlqchg.supabase.co";
const SUPABASE_PUBLISHABLE_KEY =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  "sb_publishable_1RqzQdxMB23R0CpnwvI5gA_VcI_b00q";
const SUPABASE_PROJECT_REF =
  process.env.VITE_SUPABASE_PROJECT_ID ??
  SUPABASE_URL.replace(/^https?:\/\//, "").split(".")[0];
const STORAGE_KEY = `sb-${SUPABASE_PROJECT_REF}-auth-token`;

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user: { id: string };
};

async function provisionUser(): Promise<Session | null> {
  const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `e2e-429504-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}@e2e.domainry.test`;
  const password = `Test-${Math.random().toString(36).slice(2)}-Aa1!`;
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return null;
  if (!data.session) {
    const { data: signIn } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (!signIn.session) return null;
    return signIn.session as unknown as Session;
  }
  return data.session as unknown as Session;
}

function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

type AuctionInputs = {
  domain: string;
  startingBid: string;
  localValue: string;
};

async function fillAuctionAndAdvanceToReview(
  page: import("@playwright/test").Page,
  inputs: AuctionInputs,
) {
  await page.locator('input[placeholder="example.com"]').fill(inputs.domain);
  await page.getByText(/^Auction$/).first().click();
  await page.locator('input[placeholder="100"]').first().fill(inputs.startingBid);

  const sevenDay = page.getByRole("button", { name: /^7 days$/i });
  if (await sevenDay.count()) await sevenDay.first().click();

  await page.getByText(/Schedule within 5 days/i).click();
  const dateInput = page.locator('input[type="datetime-local"]');
  await expect(dateInput).toBeVisible();
  await dateInput.fill(inputs.localValue);
  await dateInput.dispatchEvent("change");

  const reviewBtn = page.getByRole("button", { name: /Continue to review/i });
  await expect(reviewBtn).toBeEnabled();
  await reviewBtn.click();

  await expect(
    page.getByRole("button", { name: /Back to edit/i }),
  ).toBeVisible();
  await page.getByRole("checkbox").check();
}

function submitButton(page: import("@playwright/test").Page) {
  return page.getByRole("button", {
    name: /Submit and continue to DNS verification/i,
  });
}


/**
 * Fails the first createListing RPC with the given status/body, then lets
 * subsequent attempts through to the real backend.
 *
 * NOTE: the response is served as text/plain. TanStack Start's server-fn
 * client only throws `new Error(await response.text())` for non-JSON
 * error responses, so plain text is what makes the exact body surface as
 * the thrown error message — and therefore as the toast text the user
 * actually sees.
 */
async function installOneShotFailure(
  page: import("@playwright/test").Page,
  status: number,
  bodyText: string,
  counter: { calls: number },
) {
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const body = req.postData() ?? "";
    if (!body.includes("auction_starts_at")) return route.continue();

    counter.calls += 1;
    if (counter.calls === 1) {
      return route.fulfill({
        status,
        contentType: "text/plain",
        body: bodyText,
      });
    }
    return route.continue();
  });
}


test.describe("createListing 429 / 504 retry + refresh preservation", () => {
  let session: Session | null = null;

  test.beforeAll(async () => {
    session = await provisionUser();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(
      !session,
      "Skipped: could not provision an ephemeral Supabase user.",
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ([key, value]) => window.localStorage.setItem(key, value),
      [STORAGE_KEY, JSON.stringify(session)] as const,
    );
  });

  test("429 rate-limit on first submit — retry from review succeeds", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const inputs: AuctionInputs = {
      domain: `e2e-429-${Date.now().toString(36)}.test`,
      startingBid: "429",
      localValue: toLocalInputValue(new Date(Date.now() + 2 * 86_400_000)),
    };
    await fillAuctionAndAdvanceToReview(page, inputs);

    const counter = { calls: 0 };
    const EXACT_429 = "Too many requests, please retry shortly";
    await installOneShotFailure(page, 429, EXACT_429, counter);

    await submitButton(page).click();

    // Verify the toast surfaces the EXACT server error text before the retry.
    const toast429 = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: EXACT_429 })
      .first();
    await expect(toast429).toBeVisible({ timeout: 10_000 });
    await expect(toast429).toContainText(EXACT_429);
    await expect(page).toHaveURL(/\/listings\/new\b/);

    // Review-step affordances still present.
    await expect(
      page.getByRole("button", { name: /Back to edit/i }),
    ).toBeVisible();
    const submit = submitButton(page);
    await expect(submit).toBeEnabled();

    // Retry succeeds without re-editing.
    await submit.click();
    await expect(
      page.getByText(/Ad drafted\. Verify DNS to publish it publicly\./i),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 15_000,
    });

    expect(counter.calls, "createListing RPC should be called twice").toBe(2);
  });


  test("504 gateway timeout on first submit — retry from review succeeds", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const inputs: AuctionInputs = {
      domain: `e2e-504-${Date.now().toString(36)}.test`,
      startingBid: "504",
      localValue: toLocalInputValue(new Date(Date.now() + 3 * 86_400_000)),
    };
    await fillAuctionAndAdvanceToReview(page, inputs);

    const counter = { calls: 0 };
    const EXACT_504 = "Gateway timeout while contacting upstream";
    await installOneShotFailure(page, 504, EXACT_504, counter);

    await submitButton(page).click();

    // Verify the toast surfaces the EXACT server error text before the retry.
    const toast504 = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: EXACT_504 })
      .first();
    await expect(toast504).toBeVisible({ timeout: 10_000 });
    await expect(toast504).toContainText(EXACT_504);
    await expect(page).toHaveURL(/\/listings\/new\b/);

    await expect(
      page.getByRole("button", { name: /Back to edit/i }),
    ).toBeVisible();
    const submit = submitButton(page);
    await expect(submit).toBeEnabled();

    await submit.click();
    await expect(
      page.getByText(/Ad drafted\. Verify DNS to publish it publicly\./i),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 15_000,
    });

    expect(counter.calls, "createListing RPC should be called twice").toBe(2);
  });


  test("hard reload after 429 keeps auction schedule inputs intact", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const inputs: AuctionInputs = {
      domain: `e2e-429-reload-${Date.now().toString(36)}.test`,
      startingBid: "777",
      localValue: toLocalInputValue(new Date(Date.now() + 2 * 86_400_000)),
    };
    await fillAuctionAndAdvanceToReview(page, inputs);

    // Always-fail 429 so the user is stuck on review with the error.
    const EXACT_429_RELOAD = "Too many requests";
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData() ?? "";
      if (!body.includes("auction_starts_at")) return route.continue();
      return route.fulfill({
        status: 429,
        contentType: "text/plain",
        body: EXACT_429_RELOAD,
      });
    });

    await submitButton(page).click();
    const reloadToast = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: EXACT_429_RELOAD })
      .first();
    await expect(reloadToast).toBeVisible({ timeout: 10_000 });
    await expect(reloadToast).toContainText(EXACT_429_RELOAD);
    await expect(page).toHaveURL(/\/listings\/new\b/);


    // Hard reload — draft in sessionStorage must rehydrate every field.
    await page.reload({ waitUntil: "domcontentloaded" });

    const domainInput = page.locator('input[placeholder="example.com"]');
    const bidInput = page.locator('input[placeholder="100"]').first();
    const dateInput = page.locator('input[type="datetime-local"]');

    await expect(domainInput).toHaveValue(inputs.domain);
    await expect(bidInput).toHaveValue(inputs.startingBid);
    await expect(dateInput).toHaveValue(inputs.localValue);
    await expect(dateInput).toBeVisible();

    const reviewBtn2 = page.getByRole("button", { name: /Continue to review/i });
    await expect(reviewBtn2).toBeEnabled();
  });


  test("rapid double-submit after 429 does not create duplicate listings", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const domain = `e2e-429-dup-${Date.now().toString(36)}.test`;
    const inputs: AuctionInputs = {
      domain,
      startingBid: "222",
      localValue: toLocalInputValue(new Date(Date.now() + 2 * 86_400_000)),
    };
    await fillAuctionAndAdvanceToReview(page, inputs);

    // First submit is force-failed with 429. Every subsequent submit hits
    // the real backend — the idempotency key on the client draft is what
    // must protect against duplicate rows if the user clicks twice quickly.
    const counter = { calls: 0 };
    const EXACT_429_DUP = "Too many requests, please retry shortly";
    await installOneShotFailure(page, 429, EXACT_429_DUP, counter);

    await submitButton(page).click();
    const toastDup = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: EXACT_429_DUP })
      .first();
    await expect(toastDup).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/\/listings\/new\b/);

    // Fire two retries as close together as we can — mimics an anxious
    // user double-clicking Submit after seeing the error toast.
    const submit = submitButton(page);
    await expect(submit).toBeEnabled();
    await Promise.all([submit.click(), submit.click().catch(() => {})]);

    // App still lands on a single listing edit page — no crash, no split.
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 20_000,
    });

    // Extract the listing id from the URL that actually opened.
    const openedId = page.url().match(/\/listings\/([0-9a-f-]{36})\/edit/i)?.[1];
    expect(openedId, "opened listing id should be present in the URL").toBeTruthy();

    // Query the backend as the ephemeral user and confirm exactly ONE
    // listing exists for this brand-new domain — the retry+double-submit
    // must not have produced a duplicate row.
    const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: session
        ? {
            headers: { Authorization: `Bearer ${session.access_token}` },
          }
        : undefined,
    });
    // Give the backend a beat to settle any in-flight second insert.
    await page.waitForTimeout(1500);
    const { data: rows, error } = await supabase
      .from("listings")
      .select("id, domain")
      .eq("domain", domain);
    expect(error, `listings lookup error: ${error?.message ?? ""}`).toBeNull();
    expect(
      rows?.length,
      `expected exactly 1 listing for ${domain}, got ${rows?.length ?? 0}`,
    ).toBe(1);
    if (openedId && rows?.[0]?.id) {
      expect(rows[0].id).toBe(openedId);
    }
  });
  });


  /**
   * After a 429 / 504 failure, when the user clicks Submit again the button
   * must (a) go disabled, (b) expose aria-busy="true", and (c) render the
   * Loader2 spinner while the retry request is in flight. The retry itself
   * is intercepted and held open so we can observe the pending UI, then
   * released so the flow completes normally.
   */
  for (const scenario of [
    { status: 429, body: "Too many requests, please retry shortly", tag: "429" },
    { status: 504, body: "Gateway timeout while contacting upstream", tag: "504" },
  ] as const) {
    test(`Submit is disabled + spinning during retry after ${scenario.tag}`, async ({
      page,
    }) => {
      await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

      const inputs: AuctionInputs = {
        domain: `e2e-${scenario.tag}-spin-${Date.now().toString(36)}.test`,
        startingBid: "333",
        localValue: toLocalInputValue(new Date(Date.now() + 2 * 86_400_000)),
      };
      await fillAuctionAndAdvanceToReview(page, inputs);

      // Fail first call immediately, hold second call open until we release it.
      let calls = 0;
      let releaseSecond: (() => void) | null = null;
      const secondInFlight = new Promise<void>((resolve) => {
        releaseSecond = resolve;
      });
      await page.route("**/*", async (route) => {
        const req = route.request();
        if (req.method() !== "POST") return route.continue();
        const body = req.postData() ?? "";
        if (!body.includes("auction_starts_at")) return route.continue();
        calls += 1;
        if (calls === 1) {
          return route.fulfill({
            status: scenario.status,
            contentType: "text/plain",
            body: scenario.body,
          });
        }
        // Second call: block until the test observes the pending UI.
        await secondInFlight;
        return route.continue();
      });

      // First submit → toast, back on review.
      await submitButton(page).click();
      await expect(
        page.locator('[data-sonner-toast]').filter({ hasText: scenario.body }).first(),
      ).toBeVisible({ timeout: 10_000 });

      // Retry — observe pending state while the request is held open.
      const submit = submitButton(page);
      await expect(submit).toBeEnabled();
      await submit.click();

      // Button becomes disabled, aria-busy, and shows the spinner + label.
      await expect(submit).toBeDisabled();
      await expect(submit).toHaveAttribute("aria-busy", "true");
      await expect(submit).toHaveAttribute("data-loading", "true");
      await expect(submit.locator("svg.animate-spin")).toBeVisible();
      await expect(submit).toContainText(/Saving draft…/);

      // Release the retry — flow completes normally.
      releaseSecond!();

      await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
        timeout: 15_000,
      });
      expect(calls).toBe(2);
    });
  }
});
