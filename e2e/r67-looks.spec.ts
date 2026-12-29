/**
 * Round 67, looks: Classic's own accent, the look that changes with the time of day (on a faked clock) and the pictures
 * of your own dashboard on the four look cards. Makes its own games through the API and deletes them afterwards.
 * Needs AUTH_MODE=none.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { LOOKS, type Style } from "../apps/web/src/lib/looks.ts";
import { openSettings } from "./settings-helpers.ts";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const IDS = LOOKS.map((l) => l.id);
const label = (id: Style) => LOOKS.find((l) => l.id === id)!.label;
type Theme = "dark" | "light";
const THEMES: Theme[] = ["dark", "light"];

let made: number[] = [];
let count = 0;

/** A game of this spec's own, started and played today, so it is the one last played. */
async function game(page: Page) {
  const title = `Zz e2e Look ${STAMP}-${++count}`;
  const res = await page.request.post("api/games", { headers: HEADERS, data: { title } });
  expect(res.ok(), `add: ${res.status()}`).toBeTruthy();
  const id = (await res.json()).result.id as number;
  made.push(id);
  const started = await page.request.post(`api/games/${id}/start`, { headers: HEADERS, data: { target: "Main" } });
  expect(started.ok()).toBeTruthy();
  const run = (await started.json()).result.playthrough.id as number;
  expect((await page.request.post(`api/playthroughs/${run}/sessions`, { headers: HEADERS, data: { minutes: 45 } })).ok()).toBeTruthy();
  return { id, title };
}

test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
});

/** What this browser has stored, set once, so a reload keeps what the page changed. */
async function seed(page: Page, store: Record<string, string>) {
  await page.addInitScript((values) => {
    if (sessionStorage.getItem("r67")) return;
    sessionStorage.setItem("r67", "1");
    for (const [k, v] of Object.entries(values)) localStorage.setItem(k, v);
  }, store);
}

/** Only public/boot.js runs: the app itself never loads, so what shows is the first paint. */
const blockApp = (page: Page) => page.route("**/*", (r) => (r.request().resourceType() === "script" && !r.request().url().endsWith("/boot.js") ? r.abort() : r.fallback()));

const html = (page: Page) => page.locator("html");
async function shows(page: Page, style: Style, theme: Theme) {
  await expect(html(page)).toHaveAttribute("data-style", style);
  await expect(html(page)).toHaveAttribute("data-theme", theme);
}
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
const inlineVar = (page: Page, name: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);
const css = (of: Locator, prop: string) => of.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p).trim(), prop);

const styleRadio = (page: Page, id: Style) => page.getByRole("radiogroup", { name: "Style" }).getByRole("radio", { name: label(id), exact: true });
const themeButton = (page: Page, name: "Dark" | "Light") => page.getByRole("group", { name: "Theme", exact: true }).getByRole("button", { name, exact: true });
const swatch = (page: Page, group: string, name: string) => page.getByRole("group", { name: group, exact: true }).getByRole("button", { name, exact: true });
const resetColours = (page: Page) => page.getByRole("button", { name: "Reset colours for this look" });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/* ── Classic's accent ─────────────────────────────────────────────────────────────────────────────────────────── */

const STATUS = ["--h-backlog", "--h-play", "--h-done", "--h-goal", "--h-lookup", "--h-warn", "--h-wish", "--warn", "--err"];
const statusColours = (page: Page) => page.evaluate((names) => names.map((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()), STATUS);
const clVars = async (page: Page) => [await inlineVar(page, "--cl-acc"), await inlineVar(page, "--cl-fill"), await inlineVar(page, "--cl-on")];
/** The tick on the chosen card is filled like a main button. */
const tick = (page: Page) => page.locator(".lp-card:has(input:checked) .lp-on");

for (const theme of THEMES) {
  test(`Classic accent (${theme}): Original stores nothing; a swatch and a typed hex apply, stay, and reset goes back`, async ({ page }) => {
    await seed(page, { "gt-style": "classic", "gt-theme": theme });
    await openSettings(page, "appearance");
    const pressed = (name: string) => expect(swatch(page, "Accent colour", name)).toHaveAttribute("aria-pressed", "true");
    const hex = page.getByLabel("Custom accent hex");

    await pressed("Original");
    await swatch(page, "Accent colour", "Original").click();
    expect(await stored(page, "gt-accent.classic")).toBeNull();
    await expect(html(page)).not.toHaveAttribute("data-accent", /.*/);
    expect(await clVars(page)).toEqual(["", "", ""]);
    await expect(resetColours(page)).toBeDisabled();
    const original = await css(tick(page), "background-color");
    const status = await statusColours(page);
    expect(status.every(Boolean)).toBe(true);

    await swatch(page, "Accent colour", "Teal").click();
    await pressed("Teal");
    await expect(html(page)).toHaveAttribute("data-accent", "on");
    await expect(tick(page)).not.toHaveCSS("background-color", original);
    const teal = await clVars(page);
    for (const v of teal) expect(v).toMatch(/^#[0-9A-F]{6}$/i);
    expect(JSON.parse((await stored(page, "gt-accent.classic"))!).accent).toBe("#14B8A6");
    expect(await statusColours(page)).toEqual(status);

    await page.reload();
    await pressed("Teal");
    expect(await clVars(page)).toEqual(teal);

    await hex.fill("#c2410c");
    await expect.poll(async () => JSON.parse((await stored(page, "gt-accent.classic"))!).accent).toBe("#C2410C");
    await expect(page.getByRole("group", { name: "Accent colour" }).locator("[aria-pressed='true']")).toHaveCount(0);
    const typed = await clVars(page);
    expect(typed).not.toEqual(teal);
    // Half a colour changes nothing.
    await hex.fill("#12");
    expect(await clVars(page)).toEqual(typed);
    await page.reload();
    await expect(hex).toHaveValue("#C2410C");
    expect(await clVars(page)).toEqual(typed);
    expect(await statusColours(page)).toEqual(status);

    await resetColours(page).click();
    await pressed("Original");
    expect(await stored(page, "gt-accent.classic")).toBeNull();
    await expect(html(page)).not.toHaveAttribute("data-accent", /.*/);
    expect(await clVars(page)).toEqual(["", "", ""]);
    await expect(tick(page)).toHaveCSS("background-color", original);
    await page.reload();
    await pressed("Original");
    expect(await stored(page, "gt-accent.classic")).toBeNull();
  });
}

test("Classic's accent is painted before the app loads", async ({ page }) => {
  await seed(page, { "gt-style": "classic" });
  await openSettings(page, "appearance");
  await swatch(page, "Accent colour", "Rose").click();
  const rose = await clVars(page);
  await blockApp(page);
  await page.reload();
  await expect(html(page)).toHaveAttribute("data-accent", "on");
  expect(await clVars(page)).toEqual(rose);
});

test("each look keeps its own colours: Classic's accent stays in Classic and theirs stay out of it", async ({ page }) => {
  await seed(page, { "gt-style": "classic", "gt-theme": "dark" });
  await openSettings(page, "appearance");
  await swatch(page, "Accent colour", "Teal").click();
  const classic = await clVars(page);
  const whole = await html(page).getAttribute("style");

  const theirs: [Style, string, () => Promise<void>, string][] = [
    ["midnight", "--acc-fill", () => swatch(page, "Accent colour", "Rose").click(), "gt-accent"],
    ["lamplight", "--lamp", async () => {
      await page.getByRole("button", { name: "My own colour" }).click();
      await swatch(page, "Lamp colour", "Blue").click();
    }, "gt-accent.lamplight"],
    ["handheld", "--coral", () => swatch(page, "Button colour", "Leaf").click(), "gt-accent.handheld"],
  ];
  for (const [id, variable, pick, key] of theirs) {
    await styleRadio(page, id).check();
    await expect(html(page)).not.toHaveAttribute("data-accent", /.*/);
    expect(await clVars(page), id).toEqual(["", "", ""]);
    // Lamplight lights its room from the game even with nothing picked; the others start with no variables at all.
    if (id !== "lamplight") expect((await html(page).getAttribute("style")) ?? "", id).toBe("");
    await pick();
    await expect.poll(() => inlineVar(page, variable), { message: id }).not.toBe("");
    expect(await stored(page, key), id).not.toBeNull();
    expect(await clVars(page), id).toEqual(["", "", ""]);
  }

  await styleRadio(page, "classic").check();
  await expect(html(page)).toHaveAttribute("data-accent", "on");
  expect(await clVars(page)).toEqual(classic);
  expect(await html(page).getAttribute("style")).toBe(whole);
  await expect(swatch(page, "Accent colour", "Teal")).toHaveAttribute("aria-pressed", "true");
  // Resetting Classic leaves the other three picks where they are.
  await resetColours(page).click();
  expect(await stored(page, "gt-accent.classic")).toBeNull();
  for (const [id, variable, , key] of theirs) {
    expect(await stored(page, key), id).not.toBeNull();
    await styleRadio(page, id).check();
    await expect.poll(() => inlineVar(page, variable), { message: id }).not.toBe("");
  }
});

/* ── Change with the time of day ──────────────────────────────────────────────────────────────────────────────── */

test.describe("the automatic look", () => {
  test.use({ timezoneId: "UTC" });

  const at = (time: string) => new Date(`2026-12-29T${time}:00Z`);
  const slot = (time: string, style: Style, theme: Theme) => ({ at: time, style, theme });
  const plan = (day: ReturnType<typeof slot>, evening: ReturnType<typeof slot>) => JSON.stringify({ on: true, day, evening });
  const toggle = (page: Page) => page.getByRole("switch", { name: "Change it for me" });
  const sentence = (page: Page) => page.locator(".al-now");

  for (const id of IDS) {
    test(`${id}: off until switched on, then this style, light at 08:00 and dark at 18:00`, async ({ page }) => {
      const name = label(id);
      await page.clock.install({ time: at("12:00") });
      await seed(page, { "gt-style": id, "gt-theme": "dark" });
      await openSettings(page, "appearance");
      await expect(toggle(page)).not.toBeChecked();
      await expect(page.locator(".al")).toHaveCount(0);
      await page.clock.fastForward("07:00:00");
      await shows(page, id, "dark");
      expect(await stored(page, "gt-auto-look")).toBeNull();

      await page.clock.setSystemTime(at("12:00"));
      await toggle(page).check();
      await shows(page, id, "light");
      for (const [when, time, theme] of [["Day", "08:00", "Light"], ["Evening", "18:00", "Dark"]] as const) {
        await expect(page.getByLabel(`${when} starts at`)).toHaveValue(time);
        await expect(page.getByRole("combobox", { name: `${when} style` })).toHaveText(name);
        await expect(page.getByRole("group", { name: `${when} theme` }).getByRole("button", { name: theme })).toHaveAttribute("aria-pressed", "true");
      }
      await expect(sentence(page)).toHaveText(`Now: ${name}, light. Changes to ${name}, dark at 18:00.`);
      await page.clock.fastForward("06:00:30");
      await shows(page, id, "dark");
      await expect(sentence(page)).toHaveText(`Now: ${name}, dark. Changes to ${name}, light at 08:00.`);
    });
  }

  test("right at first paint, by day, in the evening and after midnight", async ({ page }) => {
    await blockApp(page);
    await page.clock.install({ time: at("12:00") });
    await seed(page, { "gt-style": "classic", "gt-theme": "dark", "gt-auto-look": plan(slot("08:00", "midnight", "light"), slot("18:00", "handheld", "dark")) });
    await page.goto("./");
    await shows(page, "midnight", "light");
    for (const [time, style, theme] of [["17:59", "midnight", "light"], ["18:00", "handheld", "dark"], ["23:59", "handheld", "dark"], ["00:30", "handheld", "dark"], ["07:59", "handheld", "dark"], ["08:00", "midnight", "light"]] as const) {
      await page.clock.setSystemTime(at(time));
      await page.reload();
      await shows(page, style, theme);
    }
    // The other two looks, with the day running over midnight.
    await page.evaluate((cfg) => localStorage.setItem("gt-auto-look", cfg), plan(slot("22:00", "lamplight", "light"), slot("06:30", "classic", "dark")));
    for (const [time, style, theme] of [["23:00", "lamplight", "light"], ["00:30", "lamplight", "light"], ["06:29", "lamplight", "light"], ["06:30", "classic", "dark"], ["21:59", "classic", "dark"]] as const) {
      await page.clock.setSystemTime(at(time));
      await page.reload();
      await shows(page, style, theme);
    }
    // The address still wins for the load that has it.
    await page.goto("./?style=midnight&theme=light");
    await shows(page, "midnight", "light");
  });

  for (const [first, second] of [["classic", "lamplight"], ["lamplight", "midnight"], ["midnight", "handheld"], ["handheld", "classic"]] as const) {
    test(`${first} by day, ${second} in the evening: switches when the time comes and stays over midnight`, async ({ page }) => {
      const day = `${label(first)}, light`;
      const evening = `${label(second)}, dark`;
      await page.clock.install({ time: at("17:50") });
      await seed(page, { "gt-auto-look": plan(slot("08:00", first, "light"), slot("18:00", second, "dark")) });
      await openSettings(page, "appearance");
      await shows(page, first, "light");
      await expect(sentence(page)).toHaveText(`Now: ${day}. Changes to ${evening} at 18:00.`);
      await page.clock.fastForward("10:30");
      await shows(page, second, "dark");
      await expect(styleRadio(page, second)).toBeChecked();
      await expect(sentence(page)).toHaveText(`Now: ${evening}. Changes to ${day} at 08:00.`);
      await page.clock.fastForward("05:59:00"); // 23:59
      await page.clock.fastForward("02:00"); // 00:01
      await shows(page, second, "dark");
      await page.clock.fastForward("08:00:00"); // 08:01
      await shows(page, first, "light");
      await expect(sentence(page)).toHaveText(`Now: ${day}. Changes to ${evening} at 18:00.`);
    });
  }

  for (const id of IDS) {
    test(`${id}: waits while a field, dialog, menu or game is in use, and switches afterwards`, async ({ page }) => {
      const mine = await game(page);
      await page.clock.install({ time: at("17:50") });
      await seed(page, { "gt-auto-look": plan(slot("08:00", id, "light"), slot("18:00", id, "dark")) });
      await openSettings(page, "appearance");
      /** Past 18:00 with something open: the retries run and it stays light. */
      const waits = async (ahead: string) => {
        await page.clock.fastForward(ahead);
        await page.clock.runFor(3_000);
        await shows(page, id, "light");
      };
      // The next minute is half a minute off, so a switch within the few seconds of a poll is the retry's.
      const switches = () => shows(page, id, "dark");
      const nextMorning = async () => {
        await page.clock.fastForward("14:00:00");
        await shows(page, id, "light");
      };

      const field = page.getByRole("searchbox", { name: "Search settings" });
      await field.focus();
      await waits("10:30");
      await field.blur();
      await switches();

      await nextMorning();
      await page.keyboard.press("?");
      const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
      await expect(dialog).toBeVisible();
      await waits("10:00:00");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await switches();

      await nextMorning();
      await page.getByRole("combobox", { name: "Day style" }).click();
      await expect(page.getByRole("listbox")).toBeVisible();
      await waits("10:00:00");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("listbox")).toBeHidden();
      await switches();

      await page.clock.setSystemTime(at("17:50"));
      await page.goto(`./?game=${mine.id}`);
      const drawer = page.locator(".dw-root:not(.dw-ghost)").getByRole("dialog");
      await expect(drawer.getByRole("heading", { name: mine.title })).toBeVisible();
      await shows(page, id, "light");
      await waits("10:30");
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await switches();
    });
  }

  for (const [chosen, other] of [["midnight", "classic"], ["classic", "lamplight"], ["handheld", "midnight"], ["lamplight", "handheld"]] as const) {
    test(`${chosen} picked by hand holds until the next change, then lets go`, async ({ page }) => {
      // Neither time of day uses the look picked by hand, or its theme with its style.
      const dayStyle = other;
      const eveningStyle = IDS.find((i) => i !== chosen && i !== other)!;
      await page.clock.install({ time: at("12:00") });
      await seed(page, { "gt-auto-look": plan(slot("08:00", dayStyle, "light"), slot("18:00", eveningStyle, "dark")) });
      await openSettings(page, "appearance");
      await shows(page, dayStyle, "light");

      await styleRadio(page, chosen).check();
      await shows(page, chosen, "light");
      await expect(sentence(page)).toHaveText(`You picked ${label(chosen)}. Changes to ${label(eveningStyle)}, dark at 18:00.`);
      expect(JSON.parse((await stored(page, "gt-auto-look"))!).until).toBe(at("18:00").getTime());
      await page.clock.fastForward("05:00:00");
      await shows(page, chosen, "light");
      await page.reload();
      await shows(page, chosen, "light");

      await page.clock.fastForward("01:00:30");
      await shows(page, eveningStyle, "dark");
      await expect(sentence(page)).toHaveText(`Now: ${label(eveningStyle)}, dark. Changes to ${label(dayStyle)}, light at 08:00.`);

      // Just the theme, then on to the morning.
      await themeButton(page, "Light").click();
      await expect(sentence(page)).toHaveText(`You picked the light theme. Changes to ${label(dayStyle)}, light at 08:00.`);
      await page.clock.fastForward("14:00:00");
      await shows(page, dayStyle, "light");
      await expect(sentence(page)).toHaveText(`Now: ${label(dayStyle)}, light. Changes to ${label(eveningStyle)}, dark at 18:00.`);
    });
  }

  test("the line says plainly what was picked when the next one is the same style", async ({ page }) => {
    await page.clock.install({ time: at("12:00") });
    await seed(page, { "gt-auto-look": plan(slot("08:00", "classic", "light"), slot("18:00", "classic", "dark")) });
    await openSettings(page, "appearance");
    await themeButton(page, "Dark").click();
    await expect(sentence(page)).toHaveText("You picked Classic, dark. It is due at 18:00 anyway.");

    await page.evaluate((cfg) => localStorage.setItem("gt-auto-look", cfg), plan(slot("08:00", "classic", "light"), slot("18:00", "lamplight", "dark")));
    await page.clock.setSystemTime(at("20:00"));
    await page.reload();
    await shows(page, "lamplight", "dark");
    await styleRadio(page, "classic").check();
    await expect(sentence(page)).toHaveText("You picked Classic, dark. Changes to Classic, light at 08:00.");
    await themeButton(page, "Light").click();
    await expect(sentence(page)).toHaveText("You picked Classic, light. It is due at 08:00 anyway.");
  });

  test("two equal times say so and keep the first; switched off, nothing changes any more", async ({ page }) => {
    await page.clock.install({ time: at("20:00") });
    await seed(page, { "gt-auto-look": plan(slot("08:00", "handheld", "light"), slot("18:00", "handheld", "dark")) });
    await openSettings(page, "appearance");
    await shows(page, "handheld", "dark");
    const evening = page.getByLabel("Evening starts at");
    await evening.fill("08:00");
    await expect(sentence(page)).toHaveText("Both times are the same, so it stays on the first: Handheld, light.");
    // The time field is still in use.
    await page.clock.runFor(3_000);
    await shows(page, "handheld", "dark");
    await evening.blur();
    await shows(page, "handheld", "light");

    await evening.fill("18:00");
    await evening.blur();
    await page.clock.setSystemTime(at("12:00"));
    await toggle(page).uncheck();
    await expect(page.locator(".al")).toHaveCount(0);
    await page.clock.fastForward("08:00:00");
    await shows(page, "handheld", "light");
    await page.reload();
    await expect(toggle(page)).not.toBeChecked();
    await shows(page, "handheld", "light");
  });
});

/* ── The pictures on the look cards ───────────────────────────────────────────────────────────────────────────── */

const card = (page: Page, id: Style) => page.locator(".lp-card", { has: page.locator(`input[value="${id}"]`) });
const picture = (page: Page, id: Style) => card(page, id).locator(`.lv-${id}`);

for (const theme of THEMES) {
  test(`every card carries a picture of your own dashboard, and its radio works as before (${theme})`, async ({ page }) => {
    const mine = await game(page);
    await seed(page, { "gt-theme": theme });
    await openSettings(page, "appearance");
    await expect(page.locator(".lp .lv")).toHaveCount(4);
    for (const id of IDS) {
      await expect(card(page, id).locator(".lv-shot")).toHaveAttribute("aria-hidden", "true");
      await expect(picture(page, id).locator(".lv-title")).toHaveText(mine.title);
      await expect(picture(page, id)).toBeVisible();
      // Nothing in a picture can be reached or pressed.
      await expect(card(page, id).locator(".lv-shot :is(a, button, input, [tabindex])")).toHaveCount(0);
      await expect(styleRadio(page, id)).toHaveAccessibleName(label(id));
      await expect(styleRadio(page, id)).toHaveAccessibleDescription(LOOKS.find((l) => l.id === id)!.description);
    }
    await styleRadio(page, IDS[0]!).focus();
    for (const id of [...IDS.slice(1), IDS[0]!]) {
      await page.keyboard.press("ArrowRight");
      await expect(styleRadio(page, id)).toBeChecked();
      await expect(styleRadio(page, id)).toBeFocused();
      await shows(page, id, theme);
    }
    await page.keyboard.press("ArrowLeft");
    await shows(page, IDS.at(-1)!, theme);
    // Each picture follows the theme.
    const before = await Promise.all(IDS.map((id) => css(picture(page, id), "color")));
    await themeButton(page, theme === "dark" ? "Light" : "Dark").click();
    for (const [i, id] of IDS.entries()) await expect(picture(page, id), id).not.toHaveCSS("color", before[i]!);
  });
}

for (const theme of THEMES) {
  test(`a picture follows its own look's colours and no other's (${theme})`, async ({ page }) => {
    await game(page);
    await seed(page, { "gt-theme": theme });
    await openSettings(page, "appearance");
    await expect(page.locator(".lp .lv")).toHaveCount(4);
    /** One coloured part of each picture. */
    const parts: Record<Style, [Locator, string]> = {
      classic: [picture(page, "classic").locator(".lv-c-key").first(), "background-color"],
      midnight: [picture(page, "midnight").locator(".lv-m-pin"), "background-color"],
      lamplight: [picture(page, "lamplight").locator(".lv-l-tonight > span.on"), "box-shadow"],
      handheld: [picture(page, "handheld").locator(".lv-h-key"), "background-color"],
    };
    const colours = () => Promise.all(IDS.map((id) => css(...parts[id])));
    const picks: Record<Style, () => Promise<void>> = {
      classic: () => swatch(page, "Accent colour", "Teal").click(),
      midnight: () => swatch(page, "Accent colour", "Rose").click(),
      lamplight: async () => {
        await page.getByRole("button", { name: "My own colour" }).click();
        await swatch(page, "Lamp colour", "Violet").click();
      },
      handheld: () => swatch(page, "Button colour", "Leaf").click(),
    };
    for (const id of IDS) {
      await styleRadio(page, id).check();
      const before = await colours();
      await picks[id]();
      await expect(parts[id][0], id).not.toHaveCSS(parts[id][1], before[IDS.indexOf(id)]!);
      const after = await colours();
      for (const [i, other] of IDS.entries()) if (other !== id) expect(after[i], `${id} changed ${other}`).toBe(before[i]);
    }
    // The shell too, and reset puts Classic's picture back.
    const shell = await css(picture(page, "handheld"), "background-color");
    await styleRadio(page, "handheld").check();
    await swatch(page, "Shell colour", "Plum").click();
    await expect(picture(page, "handheld")).not.toHaveCSS("background-color", shell);
    await styleRadio(page, "classic").check();
    const teal = await css(...parts.classic);
    await resetColours(page).click();
    await expect(parts.classic[0]).not.toHaveCSS("background-color", teal);
  });
}

for (const [i, id] of IDS.entries()) {
  test(`${id} on a phone: the cards are one row you swipe, with the chosen one in view`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const theme = THEMES[i % 2]!;
    await game(page);
    await seed(page, { "gt-style": id, "gt-theme": theme });
    await openSettings(page, "appearance");
    const row = page.getByRole("radiogroup", { name: "Style" });
    await expect(row.locator(".lv")).toHaveCount(4);
    const inView = (of: Style) =>
      expect
        .poll(async () => {
          const [r, c] = [(await row.boundingBox())!, (await card(page, of).boundingBox())!];
          return c.x >= r.x - 1 && c.x + c.width <= r.x + r.width + 1;
        }, { message: of })
        .toBe(true);
    await inView(id);
    // A neighbour peeks in from the side.
    const next = IDS[i === IDS.length - 1 ? i - 1 : i + 1]!;
    const [r, n] = [(await row.boundingBox())!, (await card(page, next).boundingBox())!];
    expect(Math.min(r.x + r.width, n.x + n.width) - Math.max(r.x, n.x)).toBeGreaterThan(4);
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    // A finger moves the row, never the page.
    const left = () => row.evaluate((e) => e.scrollLeft);
    const start = await left();
    const cdp = await context.newCDPSession(page);
    const towards = i === IDS.length - 1 ? 1 : -1;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: { x: number; y: number }[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    // Settings may still be scrolling to the section, so the row is measured again for each try.
    await expect(async () => {
      await row.scrollIntoViewIfNeeded();
      const b = (await row.boundingBox())!;
      const [x, y] = [b.x + (towards < 0 ? b.width - 30 : 30), b.y + b.height / 3];
      await touch("touchStart", { x, y });
      for (let step = 1; step <= 10; step++) await touch("touchMove", { x: x + towards * step * 25, y });
      await touch("touchEnd");
      await expect.poll(async () => Math.abs((await left()) - start), { timeout: 2_000 }).toBeGreaterThan(100);
    }).toPass({ timeout: 15_000 });
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    // Another one chosen is brought into view.
    const far = IDS[(i + 2) % IDS.length]!;
    await styleRadio(page, far).check();
    await shows(page, far, theme);
    await inView(far);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await context.close();
  });
}

/** An answer from the server with some of it emptied. */
const emptied = (page: Page, path: string, change: (body: any) => unknown) =>
  page.route(
    (url) => url.pathname.endsWith(path),
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: change(await response.json()) });
    },
  );

for (const theme of THEMES) {
  test(`plain cards while loading, and no made-up games with an empty library (${theme})`, async ({ page }) => {
    let answer = () => {};
    const held = new Promise<void>((done) => (answer = done));
    await emptied(page, "/api/stats", (s) => ({ ...s, upNext: [], goal: { ...s.goal, done: 0 } }));
    await emptied(page, "/api/sessions", () => []);
    await emptied(page, "/api/games/index", () => []);
    await page.route(
      (url) => url.pathname.endsWith("/api/views/playing"),
      async (route) => {
        await held;
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), rows: [] } });
      },
    );
    await seed(page, { "gt-theme": theme });
    await openSettings(page, "appearance");
    await expect(page.locator(".lp .lp-pv")).toHaveCount(4);
    await expect(page.locator(".lp .lv")).toHaveCount(0);
    answer();
    await expect(page.locator(".lp .lv")).toHaveCount(4);
    await expect(page.locator(".lp .lp-pv")).toHaveCount(0);
    for (const id of IDS) {
      await expect(picture(page, id).locator(".lv-title"), id).toHaveText("Nothing on the go");
      await expect(picture(page, id).locator(".gart, .lv-cell, .lv-h-cart"), id).toHaveCount(0);
      await styleRadio(page, id).check();
      await shows(page, id, theme);
    }
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
}
