/**
 * Screenshot matrix: every section × dark/light × desktop (1440) / phone (390), full page, into screenshots/app/.
 * Each shot also asserts no console errors and no requests leaving the app's origin.
 *
 *   SCREENSHOTS=1 E2E_BASE_URL=http://127.0.0.1:5173 pnpm exec playwright test screenshots
 */
import { expect, test, type Page } from "@playwright/test";

const SECTIONS = [
  ["dashboard", ""],
  ["playing", "playing"],
  ["backlog", "backlog"],
  ["wishlist", "wishlist"],
  ["completed", "completed"],
  ["achievements", "achievements"],
  ["lookup", "lookup"],
  ["settings", "settings"],
  ["wrapped", "wrapped"],
  ["activity", "activity"],
  ["pick", "?pick=1"],
] as const;
const THEMES = ["dark", "light"] as const;
const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
} as const;

/** Per-page waits so animated content has settled before the full-page shot. */
const SETTLE: Record<string, (page: Page) => Promise<void>> = {
  // Wrapped: sections reveal on scroll-into-view or after a 1200 ms fallback; then 500 ms transition + 150 ms stagger.
  wrapped: async (page) => {
    await page.waitForFunction(() => [...document.querySelectorAll(".wr-rv")].every((e) => e.hasAttribute("data-in")), null, { timeout: 5000 });
    await page.waitForTimeout(800);
  },
  // Dashboard: CountUp tweens 500 ms, off-screen ones start after a 1200 ms fallback.
  dashboard: (page) => page.waitForTimeout(1800),
};

test.skip(!process.env.SCREENSHOTS, "Set SCREENSHOTS=1 to run the screenshot matrix");

for (const [device, opts] of Object.entries(DEVICES)) {
  test.describe(device, () => {
    test.use(opts);
    for (const theme of THEMES) {
      for (const [name, path] of SECTIONS) {
        test(`${name} ${theme}`, async ({ page, baseURL }) => {
          const origin = new URL(baseURL!).origin;
          const problems: string[] = [];
          page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
          page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
          page.on("request", (r) => {
            const u = r.url();
            if (!u.startsWith(origin) && !u.startsWith("data:") && !u.startsWith("blob:")) problems.push(`external: ${u}`);
          });

          await page.goto(`${path}${path.includes("?") ? "&" : "?"}theme=${theme}`);
          await page.waitForLoadState("networkidle");
          await expect(page.locator(".skel")).toHaveCount(0, { timeout: 10_000 });
          await page.evaluate(() => document.fonts.ready);
          await SETTLE[name]?.(page);
          await page.screenshot({ path: `screenshots/app/${name}-${theme}-${device}.png`, fullPage: true });
          expect(problems).toEqual([]);
        });
      }
    }
  });
}
