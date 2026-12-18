/** Round 16: custom accent colours for the Midnight style. */
import { expect, test, type Page } from "@playwright/test";

const html = (page: Page) => page.locator("html");
const inlineVar = (page: Page, name: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);
/** Hue (0-360) of a computed rgb()/color() string, or -1 for greys. */
const hueOf = (css: string): number => {
  const m = css.match(/[\d.]+/g)?.map(Number) ?? [];
  let [r = 0, g = 0, b = 0] = m;
  if (css.startsWith("color(")) [r, g, b] = [r * 255, g * 255, b * 255];
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max - min < 12) return -1;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
const isViolet = (h: number) => h >= 245 && h <= 285;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("gt-style", "midnight");
      localStorage.removeItem("gt-accent");
    }
  });
});

const swatch = (page: Page, name: string) => page.getByRole("group", { name: "Accent colour" }).getByRole("button", { name, exact: true });

test("picking a preset changes the accent and survives a reload", async ({ page }) => {
  await page.goto("/settings?theme=dark");
  expect(await inlineVar(page, "--acc-fill")).toBe("");
  await swatch(page, "Teal").click();
  const fill = await inlineVar(page, "--acc-fill");
  expect(fill).toMatch(/^#[0-9A-F]{6}$/);
  await expect(swatch(page, "Teal")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gt-accent")!).accent)).toBe("#14B8A6");
  await page.reload();
  expect(await inlineVar(page, "--acc-fill")).toBe(fill);
  await expect(swatch(page, "Teal")).toHaveAttribute("aria-pressed", "true");
  // The light theme gets its own derived values from the same pick.
  const dark = await inlineVar(page, "--acc");
  await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Light" }).click();
  expect(await inlineVar(page, "--acc")).not.toBe(dark);
});

test("the stored accent is painted before the app loads (boot.js)", async ({ page }) => {
  await page.goto("/settings");
  await swatch(page, "Rose").click();
  const expected = await inlineVar(page, "--acc-fill");
  await page.route("**/assets/*.js", (r) => r.abort());
  await page.goto("/settings", { waitUntil: "commit" });
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--acc-fill") !== "");
  expect(await inlineVar(page, "--acc-fill")).toBe(expected);
});

test("custom hex, ?accent=, and reset", async ({ page }) => {
  await page.goto("/settings");
  const hex = page.getByLabel("Custom accent hex");
  await hex.fill("#e11d48");
  await expect(swatch(page, "Violet")).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gt-accent")!).accent)).toBe("#E11D48");
  await hex.fill("nope");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gt-accent")!).accent)).toBe("#E11D48");

  await page.goto("/settings?accent=22c55e");
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("gt-accent") || "{}").accent)).toBe("#22C55E");
  expect(await inlineVar(page, "--acc-fill")).not.toBe("");

  await page.getByRole("button", { name: "Reset all to Midnight defaults" }).click();
  expect(await page.evaluate(() => localStorage.getItem("gt-accent"))).toBeNull();
  expect(await inlineVar(page, "--acc-fill")).toBe("");
  await expect(swatch(page, "Violet")).toHaveAttribute("aria-pressed", "true");
});

test("advanced overrides apply and reset one by one", async ({ page }) => {
  await page.goto("/settings?theme=dark");
  await page.getByText("Advanced colours").click();
  await page.getByLabel("Completed and success hex").fill("#ff00aa");
  expect(await inlineVar(page, "--h-done")).not.toBe("");
  await page.getByRole("button", { name: "Reset completed and success" }).click();
  expect(await inlineVar(page, "--h-done")).toBe("");
  await page.getByLabel("Surface tint hex").fill("#202040");
  expect(await inlineVar(page, "--panel")).not.toBe("");
});

test("Classic hides the accent controls and keeps its own colours", async ({ page }) => {
  await page.goto("/settings");
  await swatch(page, "Blue").click();
  await page.getByRole("group", { name: "Style" }).getByRole("button", { name: "Classic" }).click();
  await expect(page.getByText("Accent colours are part of the Midnight style", { exact: false })).toBeVisible();
  expect(await inlineVar(page, "--acc-fill")).toBe("");
  await page.getByRole("group", { name: "Style" }).getByRole("button", { name: "Midnight" }).click();
  expect(await inlineVar(page, "--acc-fill")).not.toBe("");
});

for (const theme of ["dark", "light"]) {
  test(`no violet is left after picking amber (${theme})`, async ({ page }) => {
    await page.goto(`/settings?theme=${theme}`);
    await swatch(page, "Orange").click();
    await page.goto(`/?theme=${theme}`);
    const nav = page.locator('.nv[aria-current="page"] > svg.i').first();
    await expect(nav).toBeVisible();
    expect(isViolet(hueOf(await nav.evaluate((e) => getComputedStyle(e).color)))).toBe(false);
    const prim = page.locator(".hc-acts .btn.primary, .btn.accent, .btn.play").first();
    if (await prim.count()) expect(isViolet(hueOf(await prim.evaluate((e) => getComputedStyle(e).backgroundColor)))).toBe(false);
    await page.goto(`/calendar?theme=${theme}`);
    await expect(page.locator(".cal-page")).toBeVisible();
    const step4 = await page.locator(".cal-page").evaluate((e) => {
      const d = document.createElement("i");
      d.style.color = getComputedStyle(e).getPropertyValue("--cal-l4");
      e.appendChild(d);
      const c = getComputedStyle(d).color;
      d.remove();
      return c;
    });
    expect(isViolet(hueOf(step4))).toBe(false);
    expect(hueOf(step4)).toBeGreaterThan(10);
    expect(hueOf(step4)).toBeLessThan(40);
  });
}
