import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * After submitting a drafted listing via
 * "Submit and continue to DNS verification", assert the DNS verification
 * page loads and shows the expected instructions for the drafted listing:
 *   - Step 1 heading ("Verify DNS ownership")
 *   - The drafted domain name is referenced in the copy
 *   - A verification TXT token is displayed
 *   - The numbered instructions to add a TXT record are visible
 *   - The "Verify now" action is present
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
  const email = `e2e-dns-verify-${Date.now()}-${Math.random()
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

test.describe("DNS verification page loads after submit", () => {
  let session: Session | null = null;

  test.beforeAll(async () => {
    session = await provisionUser();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(
      !session,
      "Skipped: could not provision an ephemeral Supabase user (email confirmation likely enabled).",
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ([key, value]) => window.localStorage.setItem(key, value),
      [STORAGE_KEY, JSON.stringify(session)] as const,
    );
  });

  test("shows DNS verification instructions for the drafted listing", async ({
    page,
  }) => {
    await page.goto("/listings/new", { waitUntil: "domcontentloaded" });

    const domain = `e2e-dns-${Date.now().toString(36)}.test`;
    await page.locator('input[placeholder="example.com"]').fill(domain);

    // Auction path (fastest valid path to submission).
    await page.getByText(/^Auction$/).first().click();
    await page.locator('input[placeholder="100"]').first().fill("250");

    await page.getByText(/Schedule within 5 days/i).click();
    const dateInput = page.locator('input[type="datetime-local"]');
    await expect(dateInput).toBeVisible();
    const inWindow = new Date(Date.now() + 2 * 86_400_000);
    await dateInput.fill(toLocalInputValue(inWindow));
    await dateInput.dispatchEvent("change");

    const review = page.getByRole("button", { name: /Continue to review/i });
    await expect(review).toBeEnabled();
    await review.click();

    await page
      .getByLabel(/I confirm the details above are accurate/i)
      .check();

    const submit = page.getByRole("button", {
      name: /Submit and continue to DNS verification/i,
    });
    await expect(submit).toBeEnabled();
    await submit.click();

    // Landed on the DNS verification (edit) page for the new listing.
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]{36}\/edit\b/i, {
      timeout: 15_000,
    });

    // Section heading rendered by the edit page.
    await expect(
      page.getByRole("heading", { name: /Verify DNS ownership/i }),
    ).toBeVisible();

    // Copy references the drafted domain.
    await expect(page.getByText(domain, { exact: false }).first()).toBeVisible();

    // TXT record instructions are shown.
    await expect(
      page.getByText(/Add a .*TXT.* record/i).first(),
    ).toBeVisible();
    await expect(
      page.getByText(/Wait a minute or two for DNS to propagate/i),
    ).toBeVisible();

    // A verification token is displayed (non-empty, monospace token block).
    const tokenEl = page.locator("span.font-mono, code.font-mono").first();
    await expect(tokenEl).toBeVisible();
    const tokenText = (await tokenEl.textContent())?.trim() ?? "";
    expect(tokenText.length).toBeGreaterThan(8);

    // Primary DNS action available.
    await expect(
      page.getByRole("button", { name: /Verify now/i }),
    ).toBeVisible();
  });
});
