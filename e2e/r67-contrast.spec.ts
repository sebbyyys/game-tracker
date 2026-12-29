/**
 * Round 67: every Classic accent as it is drawn, on the Dashboard and Now playing, dark, light and high contrast.
 * Text, the label on a hovered button, and at 3:1 the filled buttons (fill or edge), the current page's icon and the
 * focus ring. Makes its own games and removes them.
 */
import { expect, test, type Page } from "@playwright/test";
import { contrast } from "../apps/web/src/lib/accent.ts";
import { CLASSIC_PRESETS } from "../apps/web/src/lib/lookColours.ts";
import { lowContrast } from "./contrast-helpers.ts";

const H = { "x-gt-client": "e2e" };
const stamp = `Zz e2e accent ${Date.now() % 1_000_000}`;
/** Original (nothing stored), the presets, and three colours nobody would pick. */
const ACCENTS = [null, ...CLASSIC_PRESETS.map((p) => p.hex), "#FFFF00", "#101010", "#FFFFFF"];
const made: number[] = [];

test.beforeAll(async ({ request }) => {
  for (const status of ["playing", "backlog"]) {
    const res = await request.post("api/games", { headers: H, data: { title: `${stamp} ${status}`, status, platform: "PC", owned: true } });
    expect(res.ok(), await res.text()).toBe(true);
    made.push((await res.json()).result.id as number);
  }
  const run = (await (await request.get(`api/games/${made[0]}`)).json()).playthroughs[0].id as number;
  expect((await request.post(`api/playthroughs/${run}/sessions`, { headers: H, data: { duration: 90 } })).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
  for (const id of made) await request.delete(`api/games/${id}`, { headers: H });
});

/** What is drawn for the accent apart from text, as [what, its colour, the colour it sits on]. */
function marks(page: Page) {
  return page.evaluate(() => {
    type C = number[];
    const parse = (s: string): C | null => {
      const m = /(?:rgba?\(|color\(srgb )([^)]+)\)/.exec(s);
      if (!m) return null;
      const p = m[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
      const k = s.includes("srgb") ? 255 : 1;
      return [p[0]! * k, p[1]! * k, p[2]! * k, p[3] ?? 1];
    };
    const over = (t: C, b: C): C => [0, 1, 2].map((i) => t[i]! * t[3]! + b[i]! * (1 - t[3]!)).concat(1);
    const hex = (c: C) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
    const behind = (el: Element | null): C => {
      const layers: C[] = [];
      for (let e = el; e && layers.at(-1)?.[3] !== 1; e = e.parentElement) {
        const bg = parse(getComputedStyle(e).backgroundColor);
        if (bg && bg[3]! > 0) layers.push(bg);
      }
      return layers.reduceRight<C>((under, top) => over(top, under), parse(getComputedStyle(document.body).backgroundColor)!);
    };
    const out: [string, string, string][] = [];
    const add = (what: string, colour: C | null, under: C) => colour && colour[3]! > 0 && out.push([what, hex(over(colour, under)), hex(under)]);
    const shown = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 2);
    for (const el of shown(".btn.primary:not(:disabled), .tb-add svg.i")) {
      const cs = getComputedStyle(el);
      const under = behind(el.parentElement);
      // A 1px ring round the button is its edge; without one, the fill is.
      const ring = parse(/0px 0px 0px 1px/.test(cs.boxShadow) ? cs.boxShadow : "");
      add("filled button", ring && ring[3]! > 0 ? ring : parse(cs.backgroundColor), under);
    }
    for (const el of shown(".nv[aria-current='page'] > svg.i, .tb[aria-current='page'] svg.i")) add("current page icon", parse(getComputedStyle(el).color), behind(el));
    const button = shown(".btn.primary:not(:disabled)")[0];
    if (button) {
      button.focus({ focusVisible: true } as FocusOptions);
      const cs = getComputedStyle(button);
      if (cs.outlineStyle !== "none") add("focus ring", parse(cs.outlineColor), behind(button.parentElement));
      button.blur();
    }
    return out;
  });
}

for (const theme of ["dark", "light"] as const)
  test(`Classic's accents can be seen and read, ${theme} and high contrast`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript((theme) => {
      localStorage.setItem("gt-style", "classic");
      localStorage.setItem("gt-theme", theme);
    }, theme);
    await page.emulateMedia({ reducedMotion: "reduce", contrast: "no-preference" });
    await page.goto("./");
    await expect(page.locator("main h1").first()).toBeAttached();
    await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });

    for (const [path, shown] of [["/", ".btn.primary"], ["/playing", `text=${stamp} playing`]] as const) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.evaluate((u) => {
        history.pushState({}, "", u);
        dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      }, path);
      await expect(page.locator(shown).filter({ visible: true }).first()).toBeVisible();
      for (const hex of ACCENTS) {
        await page.evaluate((hex) => (hex ? localStorage.setItem("gt-accent.classic", JSON.stringify({ accent: hex })) : localStorage.removeItem("gt-accent.classic")), hex);
        // The device's contrast setting repaints the app, so it also picks up the accent just stored.
        for (const high of [true, false]) {
          await page.emulateMedia({ contrast: high ? "more" : "no-preference" });
          await expect(page.locator(`html${hex ? "[data-accent]" : ":not([data-accent])"}${high ? "[data-contrast]" : ":not([data-contrast])"}`)).toBeAttached();
          for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 900 });
            const tag = `${path} ${hex ?? "Original"} ${high ? "high " : ""}at ${width}`;
            const [text, large] = high ? [7, 7] : [4.5, 3];
            expect.soft(await lowContrast(page, text, "body", large), `${tag}: text`).toEqual([]);
            const drawn = await marks(page);
            expect.soft([...new Set(drawn.map(([what]) => what))].sort(), `${tag}: all three were there to look at`).toEqual(["current page icon", "filled button", "focus ring"]);
            expect.soft(drawn.filter(([, a, b]) => contrast(a, b) < 3), `${tag}: marks under 3:1`).toEqual([]);
            const button = page.locator(".btn.primary:not(:disabled)").filter({ visible: true }).first();
            await button.hover();
            expect.soft(await lowContrast(page, text, ".btn.primary:hover", large), `${tag}: hovered button`).toEqual([]);
            await page.mouse.move(0, 0);
          }
        }
      }
    }
  });
