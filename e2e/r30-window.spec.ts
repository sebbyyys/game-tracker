/** "Open games": the window in the middle or the panel at the side, its cover animation, and logging time from both it and search. */
import { expect, test, type Page } from "@playwright/test";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
let made: number[] = [];
let pinnedBefore: number | null = null;

async function signIn(page: Page) {
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
}

const post = async (page: Page, url: string, data: object) => {
  const res = await page.request.post(url, { headers: HEADERS, data });
  expect(res.ok(), `${url}: ${res.status()}`).toBeTruthy();
  return (await res.json()).result;
};

/** A game on the go with time logged today and a cover of its own, pinned so the dashboard shows it. */
async function onTheGo(page: Page, name: string) {
  const title = `AAA ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title })).id as number;
  made.push(id);
  const pt = (await post(page, `api/games/${id}/start`, { target: "Main" })).playthrough.id as number;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: 30 });
  const png = await page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 920, height: 430 });
    const x = c.getContext("2d")!;
    const g = x.createLinearGradient(0, 0, 920, 430);
    g.addColorStop(0, "#ffd34d");
    g.addColorStop(1, "#c0267a");
    x.fillStyle = g;
    x.fillRect(0, 0, 920, 430);
    return c.toDataURL("image/png").split(",")[1]!;
  });
  const art = await page.request.post(`api/games/${id}/art/custom`, { headers: HEADERS, multipart: { file: { name: "cover.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") } } });
  expect(art.ok(), `art: ${art.status()}`).toBeTruthy();
  await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: id } } });
  return { id, title };
}

async function openIn(page: Page, style: string, path = "./") {
  await page.goto(path.includes("?") ? `${path}&style=${style}` : `${path}?style=${style}`);
  await expect(page.locator("html")).toHaveAttribute("data-style", style);
}

const panel = (page: Page) => page.locator(".dw-root:not(.dw-ghost)").getByRole("dialog");
const windowed = (page: Page) => page.locator(".dw-root.dw-mid:not(.dw-ghost)");
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
/** The cover button of this game's row on Now playing. */
const cover = (page: Page, id: number) => page.locator(`main [data-game-id="${id}"] button:has(img)`).first();
const columns = (page: Page) => page.locator(".dw-col").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));

test.beforeEach(async ({ page }) => {
  await signIn(page);
  pinnedBefore = (await (await page.request.get("api/settings")).json()).playing.pinnedGameId;
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
  await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: pinnedBefore } } });
});

test("each look starts where it should and remembers its own choice", async ({ page }) => {
  const g = await onTheGo(page, "Defaults");
  for (const [style, mid] of [["classic", false], ["midnight", false], ["lamplight", true], ["handheld", true]] as const) {
    await openIn(page, style, `./?game=${g.id}`);
    await expect(panel(page).getByRole("heading", { name: g.title })).toBeVisible();
    await expect(windowed(page)).toHaveCount(mid ? 1 : 0);
  }

  await openIn(page, "classic", "./settings");
  const choice = page.getByRole("group", { name: "Open games" });
  await expect(choice.getByRole("button", { name: "At the side" })).toHaveAttribute("aria-pressed", "true");
  await choice.getByRole("button", { name: "In the middle" }).click();
  await openIn(page, "classic", `./?game=${g.id}`);
  await expect(windowed(page)).toHaveCount(1);
  await openIn(page, "midnight", `./?game=${g.id}`);
  await expect(panel(page)).toBeVisible();
  await expect(windowed(page)).toHaveCount(0);
});

test("the window is two columns when wide, one when narrow, a bottom sheet on phones", async ({ page }) => {
  const g = await onTheGo(page, "Sizes");
  for (const [width, mid, cols] of [[1440, true, 2], [1024, true, 2], [761, true, 1], [390, false, 1], [360, false, 1]] as const) {
    await page.setViewportSize({ width, height: 800 });
    await openIn(page, "lamplight", `./?game=${g.id}`);
    await expect(panel(page).getByRole("heading", { name: "How long to beat" })).toBeVisible();
    await expect(windowed(page)).toHaveCount(mid ? 1 : 0);
    await noSideways(page);
    if (mid) {
      const [left, right] = await columns(page);
      expect(right! > left!, `two columns at ${width}`).toBe(cols === 2);
      await expect(panel(page).getByRole("heading", { name: "Recent play history" })).toBeVisible();
      const box = (await panel(page).boundingBox())!;
      expect(box.width).toBeLessThanOrEqual(1040);
      expect(Math.abs(box.x - (width - box.x - box.width))).toBeLessThanOrEqual(1);
      expect(box.height).toBeLessThanOrEqual(800 * 0.9 + 1);
    } else {
      await expect(panel(page).getByRole("button", { name: /^Open (at the side|in the middle)$/ })).toHaveCount(0);
    }
  }
});

test("switching on the spot keeps the tab and what you had typed", async ({ page }) => {
  const g = await onTheGo(page, "Swap");
  await openIn(page, "classic", `./?game=${g.id}`);
  await panel(page).getByRole("tab", { name: "Edit" }).click();
  const title = panel(page).getByLabel("Title", { exact: true });
  await title.fill("Half typed");

  const swap = panel(page).getByRole("button", { name: "Open in the middle" });
  await expect(swap).toHaveAttribute("title", "Open in the middle");
  await swap.click();
  await expect(windowed(page)).toHaveCount(1);
  await expect(title).toHaveValue("Half typed");
  await expect(panel(page).getByRole("tab", { name: "Edit" })).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByRole("button", { name: "Open at the side" })).toBeFocused();

  await page.reload();
  await expect(windowed(page)).toHaveCount(1);
  await panel(page).getByRole("button", { name: "Open at the side" }).click();
  await expect(windowed(page)).toHaveCount(0);
});

/** Focus is in the window. A control that goes while it loads leaves focus on nothing: the next press has to bring it back. */
async function staysInside(page: Page, key: string) {
  if (await page.evaluate(() => document.activeElement === document.body)) await page.keyboard.press(key);
  expect(await page.evaluate(() => !!document.activeElement?.closest(".dw"))).toBe(true);
}

for (const style of ["lamplight", "classic"]) {
  test(`Esc, Back, the backdrop, focus and the keyboard trap (${style})`, async ({ page }) => {
    const g = await onTheGo(page, "Closing");
    await openIn(page, style, "./playing");
    const opener = cover(page, g.id);

    await opener.click();
    await expect(panel(page)).toBeFocused();
    for (let i = 0; i < 30; i++) await page.keyboard.press("Tab");
    await staysInside(page, "Tab");
    for (let i = 0; i < 8; i++) await page.keyboard.press("Shift+Tab");
    await staysInside(page, "Shift+Tab");
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.locator(".dw-ghost")).toHaveCount(0);

    await opener.click();
    await expect(panel(page)).toBeVisible();
    await page.goBack();
    await expect(panel(page)).toHaveCount(0);
    await page.goForward();
    await expect(panel(page)).toBeVisible();
    await page.locator(".dw-root:not(.dw-ghost) .drawer-back").click({ position: { x: 8, y: 8 } });
    await expect(panel(page)).toHaveCount(0);

    await page.goto(`./playing?game=${g.id}`);
    await expect(panel(page).getByRole("heading", { name: g.title })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(page).not.toHaveURL(/game=/);
    // Nothing is left behind by the animation.
    await expect(page.locator("html")).not.toHaveClass(/dw-/);
    expect(await page.locator("[style*='view-transition-name']").count()).toBe(0);
  });
}

/** Records which layers each view transition animated. */
const watchTransitions = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { layers: string[] };
    w.layers = [];
    const start = document.startViewTransition?.bind(document);
    if (!start) return;
    document.startViewTransition = ((arg: ViewTransitionUpdateCallback) => {
      const t = start(arg);
      t.ready.then(() => document.getAnimations().forEach((a) => w.layers.push((a.effect as KeyframeEffect).pseudoElement ?? "")), () => {});
      return t;
    }) as typeof document.startViewTransition;
  });
const takeLayers = (page: Page) => page.evaluate(() => (window as unknown as { layers: string[] }).layers.splice(0));

test("the clicked cover grows into the window and shrinks back", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const g = await onTheGo(page, "Morph");
  await watchTransitions(page);
  await openIn(page, "lamplight", "./playing");
  const opener = cover(page, g.id);
  await expect(opener).toBeVisible();
  await takeLayers(page);

  const morph = "::view-transition-group(dw-cover)";
  await opener.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { layers: string[] }).layers)).toContain(morph);
  await expect(page.locator("html")).not.toHaveClass(/dw-/);
  await takeLayers(page);
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => (window as unknown as { layers: string[] }).layers)).toContain(morph);
  await expect(page.locator("html")).not.toHaveClass(/dw-/);

  // Reduced motion: it opens and closes all the same, with nothing travelling.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await takeLayers(page);
  await opener.click();
  await expect(panel(page).getByRole("heading", { name: g.title })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  expect(await takeLayers(page)).not.toContain(morph);
  expect(errors).toEqual([]);
});

test("the panel's quick-add buttons stay in Classic and give way to Log time in the others", async ({ page }) => {
  const g = await onTheGo(page, "Buttons");
  await openIn(page, "classic", `./?game=${g.id}`);
  await expect(panel(page).getByRole("button", { name: `Add 30m to ${g.title}` })).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Start timer" })).toBeVisible();
  for (const style of ["lamplight", "handheld"]) {
    await openIn(page, style, `./?game=${g.id}`);
    await expect(panel(page).getByRole("button", { name: "Log time" })).toHaveCount(1);
    await expect(panel(page).getByRole("button", { name: /^(\+|Add )(15m|30m|1h|2h)/ })).toHaveCount(0);
    await expect(panel(page).getByRole("button", { name: "Start timer" })).toHaveCount(0);
    await panel(page).getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Start timer" })).toBeVisible();
    await page.keyboard.press("Escape");
    await panel(page).getByRole("button", { name: "Log time" }).click();
    await expect(page.getByRole("dialog", { name: "Log time" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Log time" })).toHaveCount(0);
    await expect(panel(page)).toBeVisible();
  }
});

test("typing a time in search logs it, with undo", async ({ page }) => {
  const g = await onTheGo(page, "Typed");
  await openIn(page, "classic");
  const search = page.getByRole("combobox", { name: "Search" });
  const logLines = page.getByRole("option", { name: /^Log \d+h \d\dm to / });
  const played = async () => {
    const detail = await (await page.request.get(`api/games/${g.id}`)).json();
    return detail.playthroughs.flatMap((p: { sessions: { minutes: number }[] }) => p.sessions).reduce((n: number, s: { minutes: number }) => n + s.minutes, 0);
  };
  const open = async (text: string) => {
    await page.keyboard.press("Control+k");
    await search.fill(text);
  };

  await open("45m");
  await expect(page.getByRole("option", { name: `Log 0h 45m to ${g.title}` })).toBeVisible();
  await page.keyboard.press("Escape");

  await open(`${g.title} 1h 20`);
  await expect(logLines).toHaveCount(1);
  await expect(page.getByRole("option", { name: `Log 1h 20m to ${g.title}` })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByText(`Added 1h 20m to ${g.title}.`)).toBeVisible();
  await expect.poll(played).toBe(110);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(played).toBe(30);

  // Numbers that belong to titles are never turned into time.
  for (const text of ["2077", "portal 2", g.title]) {
    await open(text);
    await expect(page.getByRole("option").first()).toBeVisible();
    await expect(logLines).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
});
