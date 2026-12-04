import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Every public route, dark and light, desktop and phone: no console errors,
 * no failed requests, no horizontal scroll, and a screenshot for the PR.
 * Uses the header toggle's storage key so light mode is applied before paint.
 */
const ROUTES = ["/", "/?view=yesterday", "/?view=week", "/?view=progress", "/?view=today&all=sleep", "/members/demo-0", "/about", "/connect", "/connect?invite=demo123", "/connect?error=code_first", "/apple?invite=demo123", "/privacy"];
const THEMES = ["dark", "light"] as const;
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } } as const;

async function collectProblems(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("requestfailed", (r) => {
    // Next cancels speculative prefetch streams for dynamic routes. Clicked
    // navigation and asset failures must still fail this check.
    if (r.headers()["next-router-prefetch"] === "1" && r.failure()?.errorText === "net::ERR_ABORTED") return;
    problems.push(`request failed: ${r.url()} (${r.failure()?.errorText})`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`);
  });
  return problems;
}

for (const theme of THEMES) {
  for (const [name, viewport] of Object.entries(VIEWPORTS)) {
    test.describe(`${theme} · ${name}`, () => {
      test.use({ viewport });

      for (const route of ROUTES) {
        test(route, async ({ page }) => {
          const problems = await collectProblems(page);
          if (theme === "light") {
            await page.addInitScript(() => localStorage.setItem("fl-theme", "light"));
          }
          await page.goto(route);
          await page.evaluate(() => document.fonts.ready);
          await expect(page.locator("h1").first()).toBeVisible();

          const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
          expect(scrollWidth, "no horizontal scroll").toBeLessThanOrEqual(viewport.width);
          expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "dark")).toBe(theme);

          await page.screenshot({
            path: `test-results/${route.replace(/[^a-z0-9]+/gi, "_") || "home"}-${theme}-${name}.png`,
            fullPage: true,
          });
          expect(problems).toEqual([]);
        });
      }
    });
  }
}

/** The TV frame's canvas, and the CODE logo's colour in the footer. */
const frameColours = (page: Page) =>
  page.evaluate(() => ({
    canvas: getComputedStyle(document.querySelector(".tv-shell")!).backgroundColor,
    logo: getComputedStyle(document.querySelector(".tv-brand svg")!).color,
  }));
const WHITE = "rgb(255, 255, 255)";
const BLACK = "rgb(0, 0, 0)";

/** The headline says its whole sentence: no line cut by its clamp. */
async function headlineWhole(slide: Locator) {
  const cut = await slide.locator(".tv-headline").evaluate((headline) =>
    // A clamp hides whole lines; the half line allows for glyphs reaching below the last line box.
    headline.scrollHeight - headline.clientHeight > parseFloat(getComputedStyle(headline).lineHeight) / 2);
  expect(cut, "headline cut by its clamp").toBe(false);
}

/** The slides' titles in rotation order, from their accessible names. */
const slideTitles = (page: Page) =>
  page.locator(".tv-slide").evaluateAll((sections) => sections.map((section) => section.getAttribute("aria-label")));

test.describe("tv", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("shows clean TV slides and supports keyboard navigation", async ({ page }) => {
    const problems = await collectProblems(page);
    await page.goto("/tv?interval=60");
    await page.evaluate(() => document.fonts.ready);

    await page.keyboard.press("Space");
    const shell = page.locator(".tv-shell");
    await expect(shell).toHaveAttribute("data-paused", "true");
    await expect(page.locator(".tv-footer button, .tv-footer a")).toHaveCount(0);
    await expect(page.locator(".tv-footer")).not.toContainText(/Updated|Public scores|Private health|\d+\s*\/\s*\d+/);
    const slides = page.locator(".tv-slide");
    const count = await slides.count();
    expect(count).toBeGreaterThanOrEqual(2);
    // One pip per slide, and the rotation ends on the long-term board.
    await expect(page.locator(".tv-pips > span")).toHaveCount(count);
    const titles = await slideTitles(page);
    expect(titles.at(-1)).toBe("Fitness");
    await expect(slides.last().locator(".tv-standings")).toHaveCount(1);

    for (let i = 0; i < count; i++) {
      await expect(slides.nth(i)).toHaveAttribute("aria-hidden", "false");
      await expect(page.locator(".tv-pips > span").nth(i)).toHaveAttribute("data-active", "");
      // Every slide offers the same sign-up, on the same frame.
      await expect(page.locator(".tv-footer .tv-qr")).toHaveCount(1);
      await expect(page.locator(".tv-footer")).toContainText("Scan to join");
      await page.waitForTimeout(800); // crossfade
      expect(await frameColours(page)).toEqual({ canvas: BLACK, logo: WHITE });
      await page.screenshot({ path: `test-results/tv-slide-${i + 1}.png` });
      await page.keyboard.press("ArrowRight");
      await expect(slides.nth(i)).toHaveAttribute("aria-hidden", "true");
    }
    // Past the last slide the rotation wraps to the first.
    await expect(slides.first()).toHaveAttribute("aria-hidden", "false");
    await page.keyboard.press("Space");
    await expect(shell).not.toHaveAttribute("data-paused", "true");
    expect(problems).toEqual([]);
  });

  test("applies ?theme=light to the frame", async ({ page }) => {
    const problems = await collectProblems(page);
    await page.goto("/tv?interval=60&theme=light");
    await page.keyboard.press("Space");
    await expect.poll(() => frameColours(page)).toEqual({ canvas: "rgb(242, 242, 247)", logo: BLACK });
    expect(problems).toEqual([]);
  });

  for (const size of [{ width: 390, height: 844 }, { width: 1080, height: 1080 }]) {
    test(`keeps the last slide whole when it stacks, at ${size.width}×${size.height}`, async ({ page }) => {
      const problems = await collectProblems(page);
      await page.setViewportSize(size);
      await page.goto("/tv?interval=60");
      await page.evaluate(() => document.fonts.ready);
      await page.keyboard.press("Space");
      await page.keyboard.press("ArrowLeft");
      const slide = page.locator(".tv-slide.tv-active");
      await expect(slide).toHaveAttribute("aria-label", "Fitness");
      const inside = await slide.evaluate((section) => {
        const header = section.querySelector(".tv-header")!;
        return { header: header.scrollWidth <= header.clientWidth, slide: section.scrollWidth <= section.clientWidth };
      });
      expect(inside).toEqual({ header: true, slide: true });
      await headlineWhole(slide);
      await page.screenshot({ path: `test-results/tv-last-${size.width}x${size.height}.png` });
      expect(problems).toEqual([]);
    });
  }
});
