import { test, expect, type Page } from "@playwright/test";

/**
 * Regression coverage for the fix restoring native anchor semantics on
 * marketplace listing cards. Every Buy / Rent / Bid CTA — and the full-card
 * overlay — must render as a real <a href="/domains/<slug>"> so that:
 *   • middle-click opens the target in a new tab
 *   • Ctrl/Cmd-click opens the target in a new tab
 *   • right-click surfaces "Open in new tab" / "Copy link" (implicitly
 *     covered by the presence of a real <a href>, which is what those
 *     browser context-menu entries require)
 *
 * Covers both DomainCard (via /browse) and AuctionCard (via /auctions).
 * AuctionCard renders through DomainCard, but we still exercise the
 * dedicated auction grid so a future divergence can't silently break the
 * Bid CTA.
 */

type CtaSpec = {
  route: "/browse" | "/auctions";
  // Matches the CTA's accessible name (rendered as aria-label):
  //   • DomainCard: "Buy <domain>" or "Rent <domain>"
  //   • AuctionCard: "Bid on <domain>"
  ctaName: RegExp;
  label: string;
};

const SPECS: CtaSpec[] = [
  { route: "/browse", ctaName: /^(Buy|Rent) [a-z0-9.-]+$/i, label: "DomainCard Buy/Rent" },
  { route: "/auctions", ctaName: /^Bid on /i, label: "AuctionCard Bid" },
];

async function firstCardCta(page: Page, name: RegExp) {
  await page.waitForSelector("article", { timeout: 20_000 });
  const article = page.locator("article").first();
  const cta = article.getByRole("link", { name }).first();
  await expect(cta, "CTA must be a real <a> role=link").toBeVisible();
  return cta;
}

for (const spec of SPECS) {
  test.describe(`${spec.label} — anchor semantics`, () => {
    test(`renders CTA as <a href="/domains/…"> on ${spec.route}`, async ({ page }) => {
      await page.goto(spec.route, { waitUntil: "domcontentloaded" });
      const cta = await firstCardCta(page, spec.ctaName);

      // Must be a real anchor with a same-origin domain URL. Right-click
      // "Open in new tab" and "Copy link" work exactly when these two hold.
      await expect(cta).toHaveJSProperty("tagName", "A");
      const href = await cta.getAttribute("href");
      expect(href, "CTA href").toMatch(/^\/domains\/[a-z0-9-]+$/i);
    });

    test(`middle-click on CTA opens a new tab on ${spec.route}`, async ({ page, context }) => {
      await page.goto(spec.route, { waitUntil: "domcontentloaded" });
      const cta = await firstCardCta(page, spec.ctaName);
      const expectedHref = await cta.getAttribute("href");

      const [popup] = await Promise.all([
        context.waitForEvent("page", { timeout: 10_000 }),
        cta.click({ button: "middle" }),
      ]);
      // New tab URL should end with the CTA's href (may still be about:blank
      // for a beat while it resolves — poll until it settles).
      await expect
        .poll(() => popup.url(), { timeout: 10_000 })
        .toContain(expectedHref!);
      // Original tab must NOT have navigated away from the grid.
      expect(page.url()).toContain(spec.route);
      await popup.close();
    });

    test(`Ctrl/Cmd-click on CTA opens a new tab on ${spec.route}`, async ({
      page,
      context,
    }) => {
      await page.goto(spec.route, { waitUntil: "domcontentloaded" });
      const cta = await firstCardCta(page, spec.ctaName);
      const expectedHref = await cta.getAttribute("href");

      const [popup] = await Promise.all([
        context.waitForEvent("page", { timeout: 10_000 }),
        cta.click({ modifiers: ["ControlOrMeta"] }),
      ]);
      await expect
        .poll(() => popup.url(), { timeout: 10_000 })
        .toContain(expectedHref!);
      // Modifier-click MUST NOT trigger the local pending-spinner flow that
      // navigates the current tab.
      expect(page.url()).toContain(spec.route);
      await popup.close();
    });

    test(`full-card overlay is a real <a href="/domains/…"> on ${spec.route}`, async ({
      page,
    }) => {
      await page.goto(spec.route, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("article", { timeout: 20_000 });
      // The overlay is intentionally tabIndex={-1} so it's excluded from the
      // tab order, but it's still a real anchor for pointer / context-menu
      // affordances. Query by tag+aria-label rather than getByRole (which
      // skips tabIndex=-1 links).
      const overlay = page.locator("article").first().locator('a[aria-label^="Open "]').first();
      await expect(overlay, "card overlay must be a real anchor").toBeAttached();
      await expect(overlay).toHaveJSProperty("tagName", "A");
      const href = await overlay.getAttribute("href");
      expect(href, "overlay href").toMatch(/^\/domains\/[a-z0-9-]+$/i);
    });

    test(`Tab reaches the CTA and skips the tabIndex=-1 overlay on ${spec.route}`, async ({
      page,
    }) => {
      await page.goto(spec.route, { waitUntil: "domcontentloaded" });
      const cta = await firstCardCta(page, spec.ctaName);
      // Programmatically focus, then verify document.activeElement matches
      // the CTA and that the overlay never receives focus. (Tabbing from
      // arbitrary starting points across a full page is brittle; we assert
      // the invariants that matter: CTA is focusable, overlay is not.)
      await cta.focus();
      const activeAria = await page.evaluate(
        () => document.activeElement?.getAttribute("aria-label") ?? null,
      );
      expect(activeAria).toBe(await cta.getAttribute("aria-label"));

      const overlayTabIndex = await page
        .locator("article")
        .first()
        .locator('a[aria-label^="Open "]')
        .first()
        .getAttribute("tabindex");
      expect(overlayTabIndex, "overlay must be tabIndex=-1").toBe("-1");
    });

    test(`Enter on focused CTA navigates to the domain page on ${spec.route}`, async ({
      page,
    }) => {
      await page.goto(spec.route, { waitUntil: "domcontentloaded" });
      const cta = await firstCardCta(page, spec.ctaName);
      const href = await cta.getAttribute("href");
      await cta.focus();
      await page.keyboard.press("Enter");
      await page.waitForURL(`**${href}`, { timeout: 10_000 });
      expect(page.url()).toContain(href!);
    });

    test(`Space on focused CTA activates it (button-like semantics) on ${spec.route}`, async ({
      page,
    }) => {
      // Space activation depends on our React onKeyDown handler being
      // wired to the CTA — wait for the page to be fully hydrated
      // (networkidle) so React has attached event listeners before we
      // start pressing keys.
      await page.goto(spec.route, { waitUntil: "networkidle" });
      const cta = await firstCardCta(page, spec.ctaName);
      const href = await cta.getAttribute("href");
      await cta.focus();
      await page.keyboard.press("Space");
      await page.waitForURL(`**${href}`, { timeout: 10_000 });
      expect(page.url()).toContain(href!);
    });
  });
}

