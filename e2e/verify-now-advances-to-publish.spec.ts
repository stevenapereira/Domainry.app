import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * Clicks "Verify now" on a drafted listing and asserts the page updates
 * to the correct next step once the listing is marked verified.
 *
 * Strategy:
 *   1. Create a real drafted auction listing via the /listings/new flow.
 *   2. As the listing owner, update `verification` to 'verified' directly
 *      in the DB (the real DNS check can't succeed for a test domain).
 *   3. Intercept the outgoing verifyDomainOwnership server-fn POST and
 *      fulfill it with { verified: true } — server-fn fetcher without the
 *      `x-tss-serialized` header returns the JSON body as-is to the client.
 *   4. Click "Verify now". Assert the UI advances to the next step:
 *        - "DNS verified" success toast
 *        - "Verified" indicator visible in Step 1
 *        - Step 2 · Publish section reachable and the Publish button
 *          becomes ENABLED (it is disabled until verification === 'verified').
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

async function provisionUser(): Promise<{
  session: Session;
  email: string;
  password: string;
} | null> {
  const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `e2e-verify-now-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}@e2e.domainry.test`;
  const password = `Test-${Math.random().toString(36).slice(2)}-Aa1!`;
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return null;
  let session: Session | null = data.session as unknown as Session | null;
  if (!session) {
    const { data: signIn } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (!signIn.session) return null;
    session = signIn.session as unknown as Session;
  }
  return { session, email, password };
}

function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

test.describe('"Verify now" advances the drafted listing to the next step', () => {
  let creds: Awaited<ReturnType<typeof provisionUser>> = null;

  test.beforeAll(async () => {
    creds = await provisionUser();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(
      !creds,
      "Skipped: could not provision an ephemeral Supabase user.",
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ([key, value]) => window.localStorage.setItem(key, value),
      [STORAGE_KEY, JSON.stringify(creds!.session)] as const,
    );
  });

  test("clicking Verify now marks the listing verified and enables Publish", async ({
    page,
  }) => {
    // ---- Draft a listing via the real flow. ----
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const domain = `e2e-verify-${Date.now().toString(36)}.test`;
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

    // ---- Land on the DNS verification page. ----
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 15_000,
    });
    const url = new URL(page.url());
    const listingId = url.pathname.match(/\/listings\/([0-9a-f-]{36})\/edit/i)?.[1];
    expect(listingId).toBeTruthy();

    // Pre-condition: Publish button is disabled while verification is pending.
    const publishBtn = page.getByRole("button", { name: /Publish listing/i });
    await expect(publishBtn).toBeVisible();
    await expect(publishBtn).toBeDisabled();

    // ---- Flip the DB row to 'verified' as the owner (bypasses real DNS). ----
    const flipResult = await page.evaluate(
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
            body: JSON.stringify({ verification: "verified" }),
          },
        );
        return { status: res.status, body: await res.text() };
      },
      {
        url: SUPABASE_URL,
        key: SUPABASE_PUBLISHABLE_KEY,
        id: listingId!,
        token: creds!.session.access_token,
      },
    );
    expect(
      flipResult.status,
      `Failed to mark listing verified in DB: ${flipResult.body}`,
    ).toBeGreaterThanOrEqual(200);
    expect(flipResult.status).toBeLessThan(300);
    expect(flipResult.body).toContain('"verification":"verified"');

    // ---- Intercept the verifyDomainOwnership RPC and return a success payload. ----
    // The client's server-fn fetcher, when no `x-tss-serialized` header is
    // set, returns the JSON body as-is to the caller.
    let verifyCalls = 0;
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const body = req.postData() ?? "";
      // verifyDomainOwnership sends `{ data: { id } }` with no pricing fields.
      const isVerifyShape =
        body.includes(`"${listingId}"`) &&
        !body.includes("buy_price") &&
        !body.includes("monthly_price") &&
        !body.includes("auction_starts_at");
      if (!isVerifyShape) return route.continue();
      verifyCalls += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ verified: true, records: ["mocked"] }),
      });
    });

    // ---- Click Verify now. ----
    await page.getByRole("button", { name: /Verify now/i }).click();

    // Success toast from the mutation's onSuccess branch.
    await expect(
      page
        .locator('[data-sonner-toast], [role="status"], [role="alert"]')
        .filter({ hasText: /DNS verified/i })
        .first(),
    ).toBeVisible({ timeout: 10_000 });

    // "Verified" indicator appears in Step 1 after query invalidation refetches
    // the listing (now verification === 'verified' in the DB).
    await expect(page.getByText(/^Verified$/).first()).toBeVisible({
      timeout: 10_000,
    });

    // Next step is Step 2 · Publish, and its button becomes enabled.
    await expect(
      page.getByRole("heading", { name: /Step 2 · Publish/i }),
    ).toBeVisible();
    await expect(publishBtn).toBeEnabled({ timeout: 10_000 });

    // The interceptor MUST have fired — otherwise the assertions would pass
    // solely because of the DB pre-flip, not because "Verify now" worked.
    expect(verifyCalls, "verifyDomainOwnership RPC was never intercepted").toBe(
      1,
    );
  });
});
