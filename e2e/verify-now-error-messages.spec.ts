import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * Verifies the DNS verification page surfaces a clear error when the
 * verification token is invalid (TXT record does not contain it) or
 * missing (no token stored on the listing).
 *
 * Two scenarios:
 *  A. Invalid token — server responds `{ verified: false }`. UI must show
 *     the "TXT record not found" toast and the inline "Not found — check
 *     the record and try again." message once the row is 'failed'.
 *  B. Missing token — server throws "No verification token". Client's
 *     onError shows a toast containing that exact error message.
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
  const email = `e2e-verify-err-${Date.now()}-${Math.random()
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

async function draftAuctionListing(page: import("@playwright/test").Page) {
  await page.goto("/listings/new", { waitUntil: "domcontentloaded" });
  const domain = `e2e-verify-err-${Date.now().toString(36)}.test`;
  await page.locator('input[placeholder="example.com"]').fill(domain);
  await page.getByText(/^Auction$/).first().click();
  await page.locator('input[placeholder="100"]').first().fill("250");
  await page.getByText(/Schedule within 5 days/i).click();
  const dateInput = page.locator('input[type="datetime-local"]');
  await expect(dateInput).toBeVisible();
  await dateInput.fill(toLocalInputValue(new Date(Date.now() + 2 * 86_400_000)));
  await dateInput.dispatchEvent("change");
  await page.getByRole("button", { name: /Continue to review/i }).click();
  await page.getByLabel(/I confirm the details above are accurate/i).check();
  await page
    .getByRole("button", { name: /Submit and continue to DNS verification/i })
    .click();
  await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
    timeout: 15_000,
  });
  const id = new URL(page.url()).pathname.match(
    /\/listings\/([0-9a-f-]{36})\/edit/i,
  )?.[1];
  expect(id).toBeTruthy();
  return { id: id!, domain };
}

test.describe("DNS verification errors are surfaced clearly", () => {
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

  test("invalid token — TXT record does not contain the token", async ({
    page,
  }) => {
    const { id } = await draftAuctionListing(page);

    // Publish is disabled while verification is pending — sanity check.
    await expect(
      page.getByRole("button", { name: /Publish listing/i }),
    ).toBeDisabled();

    // Reflect the server's "failed" outcome in the DB so the inline
    // "Not found" message renders after query invalidation.
    const patch = await page.evaluate(
      async ({ url, key, id, token }) => {
        const res = await fetch(
          `${url}/rest/v1/listings?id=eq.${id}&select=id,verification`,
          {
            method: "PATCH",
            headers: {
              apikey: key,
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              Prefer: "return=representation",
            },
            body: JSON.stringify({ verification: "failed" }),
          },
        );
        return { status: res.status, body: await res.text() };
      },
      {
        url: SUPABASE_URL,
        key: SUPABASE_PUBLISHABLE_KEY,
        id,
        token: session!.access_token,
      },
    );
    expect(patch.status).toBeGreaterThanOrEqual(200);
    expect(patch.status).toBeLessThan(300);

    // Intercept verifyDomainOwnership and return `{ verified: false }`.
    let calls = 0;
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData() ?? "";
      const isVerifyShape =
        body.includes(`"${id}"`) &&
        !body.includes("buy_price") &&
        !body.includes("monthly_price") &&
        !body.includes("auction_starts_at");
      if (!isVerifyShape) return route.continue();
      calls += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ verified: false, records: [] }),
      });
    });

    await page.getByRole("button", { name: /Verify now/i }).click();

    // Toast from the mutation's onSuccess "else" branch.
    await expect(
      page
        .locator('[data-sonner-toast], [role="status"], [role="alert"]')
        .filter({
          hasText:
            /TXT record not found yet\. DNS propagation can take a few minutes\./i,
        })
        .first(),
    ).toBeVisible({ timeout: 10_000 });

    // Inline error copy shown when the listing row's verification === 'failed'.
    await expect(
      page.getByText(/Not found — check the record and try again\./i),
    ).toBeVisible({ timeout: 10_000 });

    // Publish still gated.
    await expect(
      page.getByRole("button", { name: /Publish listing/i }),
    ).toBeDisabled();

    expect(calls, "verifyDomainOwnership RPC was never intercepted").toBe(1);
  });

  test("missing token — server throws 'No verification token'", async ({
    page,
  }) => {
    const { id } = await draftAuctionListing(page);

    // Simulate the server-side "No verification token" throw by fulfilling
    // the RPC with a non-2xx JSON error. The client's fetcher throws
    // `new Error(await response.text())` on non-ok non-serialized JSON,
    // which the mutation's onError shows verbatim in a toast.
    let calls = 0;
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData() ?? "";
      const isVerifyShape =
        body.includes(`"${id}"`) &&
        !body.includes("buy_price") &&
        !body.includes("monthly_price") &&
        !body.includes("auction_starts_at");
      if (!isVerifyShape) return route.continue();
      calls += 1;
      return route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "No verification token",
      });
    });

    await page.getByRole("button", { name: /Verify now/i }).click();

    await expect(
      page
        .locator('[data-sonner-toast], [role="status"], [role="alert"]')
        .filter({ hasText: /No verification token/i })
        .first(),
    ).toBeVisible({ timeout: 10_000 });

    // Publish remains disabled — no state advancement on error.
    await expect(
      page.getByRole("button", { name: /Publish listing/i }),
    ).toBeDisabled();

    expect(calls, "verifyDomainOwnership RPC was never intercepted").toBe(1);
  });
});
