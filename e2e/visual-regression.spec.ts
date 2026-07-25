import { test, expect } from "@playwright/test";

/**
 * Quick visual regression checks to catch layout/padding shifts on the
 * marketplace DomainCard and the /drops page. Baselines live alongside
 * this file (Playwright creates them on first run). To refresh after an
 * intentional change: `bun run test:e2e -- --update-snapshots`.
 *
 * We mask time-sensitive / async bits (countdowns, live availability
 * badges, Humbleworth valuation, and trace-glow animation) so the
 * comparison stays deterministic.
 */

const MASK_SELECTORS = [
  '[data-testid="countdown"]',
  '[aria-label*="availability" i]',
  '[data-testid="valuation-line"]',
  ".btn-trace-glow", // animated border trace
  // Heart favorite button hit-target — a 56×56 square anchored to the
  // card corner. Only the small heart glyph inside the diagonal clip is
  // visible, but the transparent square would otherwise register as an
  // "overlap" against adjacent badges. Masking the whole button keeps
  // the diff focused on visible glyphs and badges.
  '[aria-label="Save to favorites"]',
  '[aria-label="Remove from favorites"]',
];


async function stabilise(page: import("@playwright/test").Page) {
  // Disable animations & transitions for stable pixels.
  await page.addStyleTag({
    content: `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}`,
  });
  // Wait for fonts + a tick so serif faces don't reflow after snapshot.
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
  });
}

test.describe("visual regression: cards & drops", () => {
  test.describe.configure({ mode: "serial" });

  /**
   * Cross-viewport snapshots for the marketplace DomainCard and the top
   * of /drops. Runs at mobile / tablet / desktop widths so any future
   * badge-overlap or padding regression (score × heart, reg-year × premium
   * ribbon, wrapping in the badge row) trips a snapshot diff.
   *
   * Clip widths are matched to each viewport so the drops top snapshot
   * stays deterministic when the grid reflows.
   */
  const VIEWPORTS = [
    // `narrow` (320) and `xnarrow` (360) exercise the widths where the
    // reg-year / score / premium badge row is forced to wrap onto a
    // second line — that's where clipping and overlap regressions land
    // first. Keep them ahead of the wider viewports so a failure points
    // straight at the wrap breakpoint.
    { name: "narrow", width: 320, height: 1600, dropClipHeight: 1400 },
    { name: "xnarrow", width: 360, height: 1600, dropClipHeight: 1400 },
    { name: "mobile", width: 390, height: 1600, dropClipHeight: 1400 },
    { name: "tablet", width: 820, height: 1600, dropClipHeight: 1400 },
    { name: "desktop", width: 1280, height: 1800, dropClipHeight: 1200 },
  ] as const;


  for (const vp of VIEWPORTS) {
    test.describe(`viewport: ${vp.name} (${vp.width}×${vp.height})`, () => {
      test.use({ viewport: { width: vp.width, height: vp.height } });

      test(`browse: first DomainCard renders stable @${vp.name}`, async ({ page }) => {
        await page.goto("/browse", { waitUntil: "networkidle" });
        await stabilise(page);

        const card = page.locator("article[role='link']").first();
        await expect(card).toBeVisible({ timeout: 20_000 });
        // Nudge into view so lazy content / images settle before capture.
        await card.scrollIntoViewIfNeeded();

        expect(
          await card.screenshot({
            mask: MASK_SELECTORS.map((s) => page.locator(s)),
            animations: "disabled",
          }),
        ).toMatchSnapshot(`domain-card-${vp.name}.png`, { maxDiffPixelRatio: 0.02 });
      });

      test(`drops page grid renders stable @${vp.name}`, async ({ page }) => {
        await page.goto("/drops", { waitUntil: "networkidle" });
        await stabilise(page);

        const grid = page.locator("main").first();
        await expect(grid).toBeVisible({ timeout: 20_000 });

        expect(
          await page.screenshot({
            clip: { x: 0, y: 0, width: vp.width, height: vp.dropClipHeight },
            mask: MASK_SELECTORS.map((s) => page.locator(s)),
            animations: "disabled",
          }),
        ).toMatchSnapshot(`drops-top-${vp.name}.png`, { maxDiffPixelRatio: 0.02 });
      });
    });
  }


  /**
   * Logged-in drop-card heart states.
   *
   * These tests need a real Supabase session so `DropFavoriteButton` can
   * write to `drop_favorites`. Provide credentials via env
   * (`E2E_USER_EMAIL` / `E2E_USER_PASSWORD`) — CI wires them from
   * secrets, and locally you can point them at a throwaway demo user.
   * When the env vars are missing we skip cleanly so the suite still
   * runs in unauthenticated environments.
   *
   * Each test isolates the first DropCard and snapshots ONLY the heart
   * corner region (top-left 96×96) so unrelated card churn — domain
   * name, valuation, countdown — never invalidates the baseline.
   */
  test.describe("drop card heart (logged-in)", () => {
    const email = process.env.E2E_USER_EMAIL;
    const password = process.env.E2E_USER_PASSWORD;
    const HEART_CLIP = { x: 0, y: 0, width: 96, height: 96 } as const;

    test.skip(
      !email || !password,
      "Set E2E_USER_EMAIL and E2E_USER_PASSWORD to run logged-in heart snapshots.",
    );

    async function signIn(page: import("@playwright/test").Page) {
      await page.goto("/auth", { waitUntil: "networkidle" });
      await page.getByLabel(/email/i).first().fill(email!);
      await page.getByLabel(/password/i).first().fill(password!);
      await page.getByRole("button", { name: /sign in|log in/i }).first().click();
      await page.waitForURL((u) => !u.pathname.startsWith("/auth"), { timeout: 20_000 });
    }

    async function firstDropCard(page: import("@playwright/test").Page) {
      await page.goto("/drops", { waitUntil: "networkidle" });
      await stabilise(page);
      const card = page.locator("[data-drop-card-index='0']");
      await expect(card).toBeVisible({ timeout: 20_000 });
      return card;
    }

    async function heartPressed(card: import("@playwright/test").Locator) {
      const btn = card.getByRole("button", { name: /favorite|save/i }).first();
      const pressed = await btn.getAttribute("aria-pressed");
      return pressed === "true";
    }

    test("empty heart — drop not saved", async ({ page }) => {
      await signIn(page);
      const card = await firstDropCard(page);

      // Ensure a clean "unsaved" starting state.
      if (await heartPressed(card)) {
        await card.getByRole("button", { name: /favorite|save/i }).first().click();
        await expect
          .poll(() => heartPressed(card), { timeout: 5_000 })
          .toBe(false);
      }

      expect(
        await card.screenshot({ clip: HEART_CLIP, animations: "disabled" }),
      ).toMatchSnapshot("drop-card-heart-empty.png", { maxDiffPixelRatio: 0.02 });
    });

    test("filled heart — drop saved", async ({ page }) => {
      await signIn(page);
      const card = await firstDropCard(page);

      if (!(await heartPressed(card))) {
        await card.getByRole("button", { name: /favorite|save/i }).first().click();
        await expect
          .poll(() => heartPressed(card), { timeout: 5_000 })
          .toBe(true);
      }

      expect(
        await card.screenshot({ clip: HEART_CLIP, animations: "disabled" }),
      ).toMatchSnapshot("drop-card-heart-filled.png", { maxDiffPixelRatio: 0.02 });

      // Clean up so the next run starts from the empty state.
      await card.getByRole("button", { name: /favorite|save/i }).first().click();
    });
  });

  /**
   * Logged-out drop-card heart states — per viewport.
   *
   * Signed-out visitors can never actually save a drop favorite — clicks
   * fire the "Sign in to save favorites" toast and redirect to /auth —
   * so the "with saved" snapshot for this persona is the visual state
   * AFTER a click attempt: the heart must remain unpressed, no filled
   * fill leaks in, and layout around it stays intact. The "without" case
   * is the resting baseline any anonymous visitor sees on first load.
   *
   * We run both cases across every entry in `VIEWPORTS` so responsive
   * regressions (heart size, corner clip-path, badge overlap at wrapped
   * widths) trip per-breakpoint diffs instead of hiding behind one
   * desktop baseline. Tests never sign in; they rely on the default
   * anonymous session so they always run in CI (no env gating).
   */
  for (const vp of VIEWPORTS) {
    test.describe(`drop card heart logged-out @${vp.name}`, () => {
      test.use({ viewport: { width: vp.width, height: vp.height } });

      // Heart lives in the top-left corner of the drop card. 96×96 is
      // large enough to include the full diagonal clip + any focus ring
      // halo at every viewport, small enough to stay tight to the glyph.
      const HEART_CLIP = { x: 0, y: 0, width: 96, height: 96 } as const;

      async function firstDropCardAnon(page: import("@playwright/test").Page) {
        // Belt-and-braces: ensure no session leaks in from a previous
        // test in the same worker.
        await page.context().clearCookies();
        await page.addInitScript(() => {
          try {
            window.localStorage.clear();
            window.sessionStorage.clear();
          } catch {
            /* storage may be unavailable in some contexts */
          }
        });
        await page.goto("/drops", { waitUntil: "networkidle" });
        await stabilise(page);
        const card = page.locator("[data-drop-card-index='0']");
        await expect(card).toBeVisible({ timeout: 20_000 });
        await card.scrollIntoViewIfNeeded();
        return card;
      }

      test(`without saved heart — anonymous baseline @${vp.name}`, async ({ page }) => {
        const card = await firstDropCardAnon(page);
        const heart = card.getByRole("button", { name: /favorite|save/i }).first();
        await expect(heart).toHaveAttribute("aria-pressed", "false");

        expect(
          await card.screenshot({ clip: HEART_CLIP, animations: "disabled" }),
        ).toMatchSnapshot(`drop-card-heart-logged-out-empty-${vp.name}.png`, {
          maxDiffPixelRatio: 0.02,
        });
      });

      test(`with saved heart attempt — anonymous post-click stays empty @${vp.name}`, async ({ page }) => {
        const card = await firstDropCardAnon(page);
        const heart = card.getByRole("button", { name: /favorite|save/i }).first();

        // Click the heart. The app should show a sign-in toast and NOT
        // flip aria-pressed to true. Swallow any navigation to /auth so
        // we can re-snapshot the same drops card in its still-unsaved
        // state.
        await Promise.race([
          heart.click({ noWaitAfter: true }),
          page.waitForTimeout(150),
        ]);

        if (!page.url().includes("/drops")) {
          await page.goto("/drops", { waitUntil: "networkidle" });
          await stabilise(page);
        }
        const cardAfter = page.locator("[data-drop-card-index='0']");
        await expect(cardAfter).toBeVisible({ timeout: 20_000 });
        await cardAfter.scrollIntoViewIfNeeded();
        const heartAfter = cardAfter.getByRole("button", { name: /favorite|save/i }).first();
        await expect(heartAfter).toHaveAttribute("aria-pressed", "false");

        expect(
          await cardAfter.screenshot({ clip: HEART_CLIP, animations: "disabled" }),
        ).toMatchSnapshot(`drop-card-heart-logged-out-after-click-${vp.name}.png`, {
          maxDiffPixelRatio: 0.02,
        });
      });
    });
  }



  /**
   * Interaction-state coverage for the heart + badge row.
   *
   * Overlap regressions can sneak in only when the heart is hovered,
   * pressed, or keyboard-focused (focus ring, hover scale, active
   * translate). These snapshots capture the top-left corner region of
   * the first browse DomainCard in each of those states so a future
   * CSS change that pushes the heart into the score / reg-age /
   * premium-ribbon badges trips a diff.
   *
   * We keep animations disabled (via `stabilise`) but pseudo-class
   * styles (:hover / :focus-visible / :active) still apply, which is
   * exactly what we want to snapshot.
   */
  test.describe("interaction states: heart & badges", () => {
    test.use({ viewport: { width: 1280, height: 1800 } });
    const CORNER_CLIP = { x: 0, y: 0, width: 220, height: 120 } as const;

    async function firstBrowseCard(page: import("@playwright/test").Page) {
      await page.goto("/browse", { waitUntil: "networkidle" });
      await stabilise(page);
      const card = page.locator("article[role='link']").first();
      await expect(card).toBeVisible({ timeout: 20_000 });
      await card.scrollIntoViewIfNeeded();
      return card;
    }

    test("resting state — heart & badges baseline", async ({ page }) => {
      const card = await firstBrowseCard(page);
      // Park the mouse well away from the card so no :hover leaks in.
      await page.mouse.move(0, 0);
      expect(
        await card.screenshot({ clip: CORNER_CLIP, animations: "disabled" }),
      ).toMatchSnapshot("interaction-heart-rest.png", { maxDiffPixelRatio: 0.02 });
    });

    test("hover state — heart hovered", async ({ page }) => {
      const card = await firstBrowseCard(page);
      const heart = card.getByRole("button", { name: /favorite|save/i }).first();
      await heart.hover();
      expect(
        await card.screenshot({ clip: CORNER_CLIP, animations: "disabled" }),
      ).toMatchSnapshot("interaction-heart-hover.png", { maxDiffPixelRatio: 0.02 });
    });

    test("active state — heart pressed", async ({ page }) => {
      const card = await firstBrowseCard(page);
      const heart = card.getByRole("button", { name: /favorite|save/i }).first();
      const box = await heart.boundingBox();
      if (!box) throw new Error("Heart button has no bounding box");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      try {
        expect(
          await card.screenshot({ clip: CORNER_CLIP, animations: "disabled" }),
        ).toMatchSnapshot("interaction-heart-active.png", { maxDiffPixelRatio: 0.02 });
      } finally {
        await page.mouse.up();
      }
    });

    test("keyboard focus — heart focus-visible", async ({ page }) => {
      const card = await firstBrowseCard(page);
      const heart = card.getByRole("button", { name: /favorite|save/i }).first();
      // Programmatic .focus() doesn't trigger :focus-visible in Chromium;
      // dispatch a keyboard focus by tabbing from the element itself.
      await heart.evaluate((el: HTMLElement) => el.focus());
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      expect(
        await card.screenshot({ clip: CORNER_CLIP, animations: "disabled" }),
      ).toMatchSnapshot("interaction-heart-focus.png", { maxDiffPixelRatio: 0.02 });
  });

  /**
   * Non-pixel badge-clipping check.
   *
   * At the widths where the badge row wraps (360 / 390) we need a
   * regression signal that survives intentional visual tweaks — pixel
   * snapshots would churn on any restyle. This test asserts, per card,
   * that the score / reg-year / premium badge rects are fully contained
   * within the card's own bounding box AND within the viewport, i.e.
   * nothing is clipped by `overflow: hidden`, pushed past the card edge,
   * or off-screen.
   *
   * We check the first few cards so a wrap regression on just one badge
   * variant (e.g. only cards with `is_premium=true`) is still caught.
   */
  test.describe("badge visibility on narrow widths", () => {
    const NARROW_VIEWPORTS = [
      { name: "xnarrow", width: 360, height: 1600 },
      { name: "mobile", width: 390, height: 1600 },
    ] as const;

    // aria-label patterns rendered by DomainCard for each badge kind.
    const BADGE_LABELS = [
      { kind: "score", re: /^Quality score \d+ out of 100$/ },
      { kind: "reg-year", re: /^Registered \d+ years? ago$/ },
      { kind: "premium", re: /^Official premium domain$/ },
    ] as const;

    for (const vp of NARROW_VIEWPORTS) {
      test(`badges are fully visible on browse cards @${vp.name} (${vp.width}px)`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto("/browse", { waitUntil: "networkidle" });
        await stabilise(page);

        const cards = page.locator("article[role='link']");
        await expect(cards.first()).toBeVisible({ timeout: 20_000 });
        const cardCount = Math.min(await cards.count(), 6);
        expect(cardCount).toBeGreaterThan(0);

        const failures: string[] = [];

        for (let i = 0; i < cardCount; i++) {
          const card = cards.nth(i);
          await card.scrollIntoViewIfNeeded();
          const cardBox = await card.boundingBox();
          if (!cardBox) {
            failures.push(`card #${i}: no bounding box`);
            continue;
          }

          for (const { kind, re } of BADGE_LABELS) {
            const badge = card.locator(`[aria-label]`).filter({
              has: page.locator(":scope"),
            });
            // Scope by aria-label via getByLabel on the card.
            const el = card.getByLabel(re).first();
            const count = await el.count();
            if (count === 0) continue; // premium may legitimately be absent

            const box = await el.boundingBox();
            if (!box) {
              failures.push(`card #${i} ${kind}: element present but no box`);
              continue;
            }

            // 1px tolerance for sub-pixel rounding.
            const T = 1;
            const clippedByCard =
              box.x < cardBox.x - T ||
              box.y < cardBox.y - T ||
              box.x + box.width > cardBox.x + cardBox.width + T ||
              box.y + box.height > cardBox.y + cardBox.height + T;
            const clippedByViewport =
              box.x < -T ||
              box.x + box.width > vp.width + T ||
              box.width <= 0 ||
              box.height <= 0;

            if (clippedByCard) {
              failures.push(
                `card #${i} ${kind}: badge ${JSON.stringify(box)} escapes card ${JSON.stringify(cardBox)}`,
              );
            }
            if (clippedByViewport) {
              failures.push(
                `card #${i} ${kind}: badge ${JSON.stringify(box)} escapes viewport width ${vp.width}`,
              );
            }

            // Also assert the element itself reports as visible (not
            // display:none / visibility:hidden / zero-size).
            await expect(el, `card #${i} ${kind} should be visible`).toBeVisible();
            void badge; // keep the unused local from tripping lint
          }
        }

        expect(failures, failures.join("\n")).toEqual([]);
      });
    }
  });
});


});


