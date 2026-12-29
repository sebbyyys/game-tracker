/**
 * Round 52: small fixes. The session list in a game's editor, Midnight's buttons on a phone, Handheld's icons in light
 * mode, a typed future date, a start date for a game added as Completed, and the sync before several games are completed
 * (Steam is stood in for with page.route). Makes its own games and removes them. SHOTS=<folder> also saves screenshots.
 */
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
const stamp = `Zzpolish ${Date.now() % 1_000_000}`;
let n = 0;

type G = { id: number; title: string };
const mine = async (page: Page) => (await (await page.request.get("api/games", { params: { q: stamp } })).json()) as G[];
const full = async (page: Page, id: number) =>
  (await (await page.request.get(`api/games/${id}`)).json()) as { game: { status: string }; playthroughs: { id: number; startedOn: string | null }[]; completions: { startedOn: string | null; completedOn: string }[] };

test.afterEach(async ({ page }) => {
  for (const g of await mine(page)) await page.request.delete(`api/games/${g.id}`, { headers: H });
});

/** Desktop: picking several games is in the header's View menu. */
async function selectGames(page: Page) {
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Select several games" }).click();
}

async function playing(page: Page, data: object = {}) {
  const title = `${stamp} ${++n}`;
  const res = await page.request.post("api/games", { headers: H, data: { title, status: "playing", platform: "PC", owned: true, ...data } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const id = (await res.json()).result.id as number;
  return { id, title };
}

const look = (page: Page, style: string, theme = "dark") =>
  page.addInitScript(([s, t]) => {
    localStorage.setItem("gt-style", s!);
    localStorage.setItem("gt-theme", t!);
  }, [style, theme]);

async function shot(page: Page, name: string) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: "disabled" });
}

test("the session list in a game's editor is styled, wherever the drawer is opened from", async ({ page }) => {
  const game = await playing(page);
  const run = (await full(page, game.id)).playthroughs[0]!;
  expect((await page.request.post(`api/playthroughs/${run.id}/sessions`, { headers: H, data: { minutes: 45 } })).ok()).toBeTruthy();
  // Never through Now playing, whose styles these used to be.
  await page.goto(`backlog?game=${game.id}`);
  await page.getByRole("tab", { name: "Edit" }).click();
  const list = page.getByRole("list", { name: `Sessions for ${game.title}` });
  await expect(list).toHaveCSS("list-style-type", "none");
  await expect(list.locator("li").first()).toHaveCSS("display", "grid");
});

for (const [width, small] of [[390, "36px"], [1280, "30px"]] as const)
  test(`Midnight's small buttons are ${small} high at ${width}px`, async ({ page }) => {
    await look(page, "midnight");
    await page.setViewportSize({ width, height: 844 });
    await page.goto("settings");
    await page.getByRole("heading", { name: "Settings", level: 1 }).waitFor();
    const height = await page.evaluate(() => {
      const b = document.body.appendChild(Object.assign(document.createElement("button"), { className: "btn sm", textContent: "Probe" }));
      return getComputedStyle(b).height;
    });
    expect(height).toBe(small);
  });

test("Handheld in light mode: the accent parts of the navigation icons reach 3:1", async ({ page }) => {
  await look(page, "handheld", "light");
  await page.goto("./");
  await page.locator(".nv svg.own").first().waitFor();
  const low = await page.evaluate(() => {
    const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const lum = (css: string) => {
      c.clearRect(0, 0, 1, 1);
      c.fillStyle = css;
      c.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const out: string[] = [];
    let seen = 0;
    for (const svg of document.querySelectorAll(".nv svg.own")) {
      const body = lum(getComputedStyle(svg).color);
      for (const part of svg.querySelectorAll("path.b, path.e")) {
        const s = getComputedStyle(part);
        const accent = lum(s.fill !== "none" ? s.fill : s.stroke);
        const ratio = (Math.max(accent, body) + 0.05) / (Math.min(accent, body) + 0.05);
        seen++;
        if (ratio < 3) out.push(`${svg.parentElement?.textContent}: ${ratio.toFixed(2)}`);
      }
    }
    return seen ? out : ["no accent parts found"];
  });
  expect(low).toEqual([]);
});

test("a game added from the licences page as Completed can have a start date", async ({ page }) => {
  const title = `${stamp} Alder`;
  await page.goto("settings#steam");
  await page.locator("#steam").getByRole("button", { name: "Get purchase dates" }).click();
  const dlg = page.getByRole("dialog", { name: "Purchase dates from Steam" });
  await dlg.getByRole("button", { name: "From the licences page" }).click();
  await dlg.getByLabel("The copied page").fill(`Date\tItem\tSteamDB\tAcquisition Method\n1 Feb, 2024\t${title}\tSearch\tSteam Store`);
  await dlg.getByRole("button", { name: "Preview" }).click();
  const row = dlg.getByRole("list", { name: "Not matched" }).getByRole("listitem").filter({ hasText: title });
  await row.getByRole("combobox", { name: /^Add to/ }).click();
  await page.getByRole("option", { name: "Completed", exact: true }).click();
  const started = row.getByLabel("Started on (optional)");
  await row.getByLabel("Finished on").fill("2024-03-04");
  await started.fill("2030-01-01");
  await expect(row).toContainText("Pick today or an earlier day.");
  // On a phone the footer's message has a line of its own, all of it in view.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dlg.getByText("1 game to add needs a fix")).toBeInViewport({ ratio: 1 });
  await shot(page, "licence-needs-fix-390");
  await page.setViewportSize(size);
  await started.fill("2024-05-01");
  await expect(row).toContainText("Start on or before the day you finished.");
  await started.fill("2024-02-10");
  await shot(page, "licence-completed-start");
  await dlg.getByRole("button", { name: /^Add 1 game/ }).click();
  await expect(dlg).toBeHidden();
  const added = (await mine(page)).find((g) => g.title === title)!;
  const now = await full(page, added.id);
  expect(now.completions).toMatchObject([{ startedOn: "2024-02-10", completedOn: "2024-03-04" }]);
});

/** Two Steam games on Now playing, picked, with the finish window open. The first sync fails, the second is held back. */
async function finishTwo(page: Page) {
  const app = 900_000_000 + (Date.now() % 1_000_000) * 10;
  const games = [await playing(page, { steamAppId: app + 1 }), await playing(page, { steamAppId: app + 2 })];
  const asked: number[] = [];
  let open!: () => void;
  const held = new Promise<void>((done) => (open = done));
  await page.route("**/api/achievements/sync/status", (r) =>
    r.fulfill({ json: { configured: true, enabled: true, running: false, lastRunAt: null, lastRun: null, nextRunAt: null, tracked: 2 } }),
  );
  await page.route("**/api/games/*/steam-sync", async (r) => {
    asked.push(Number(/games\/(\d+)\//.exec(r.request().url())![1]));
    if (asked.length > 1) await held;
    await r.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Steam is busy. Try again later." } } });
  });
  await page.goto("playing");
  await selectGames(page);
  for (const g of games) await page.locator(".pl-head").filter({ hasText: g.title }).click();
  await page.getByRole("region", { name: "Edit selected games" }).getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark 2 games complete" });
  return { games, asked, dlg, release: () => open() };
}

const statuses = (page: Page, games: G[]) => Promise.all(games.map(async (g) => (await full(page, g.id)).game.status));

test("completing several games syncs them first, and can finish without waiting", async ({ page }) => {
  const { games, asked, dlg, release } = await finishTwo(page);
  // A typed future date is refused before anything is asked of Steam.
  await dlg.getByLabel("Finished on").fill("2030-01-01");
  await expect(dlg.getByRole("alert")).toHaveText("Pick today or an earlier day.");
  await expect(dlg.getByRole("button", { name: "Mark complete" })).toBeDisabled();
  await dlg.getByLabel("Finished on").fill(new Date().toLocaleDateString("sv"));
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect(dlg.getByRole("status")).toHaveText("Syncing 2 of 2");
  await expect.poll(() => asked.length).toBe(2);
  expect(await statuses(page, games)).toEqual(["playing", "playing"]);
  await shot(page, "bulk-syncing");
  await dlg.getByRole("button", { name: "Finish without waiting" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator(".toast").filter({ hasText: "Completed 2 games. Couldn't sync 1 of them with Steam." })).toBeVisible();
  expect(await statuses(page, games)).toEqual(["completed", "completed"]);
  release();
});

test("cancelling during the sync completes nothing", async ({ page }) => {
  const { games, dlg, release } = await finishTwo(page);
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect(dlg.getByRole("status")).toHaveText("Syncing 2 of 2");
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toBeHidden();
  release();
  await page.waitForTimeout(500);
  expect(await statuses(page, games)).toEqual(["playing", "playing"]);
});

test("two toasts dismissed one right after the other both go", async ({ page }) => {
  const games = [await playing(page, { status: "backlog" }), await playing(page, { status: "backlog" })];
  await page.goto("backlog");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(stamp);
  for (const g of games) {
    await page.locator(`[data-game-id="${g.id}"]`).first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Copy title" }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.waitForTimeout(800); // a second right-click sooner than this is taken for the same long press
  }
  const toasts = page.locator(".toasts .toast");
  await expect(toasts).toHaveCount(2);
  // The second goes while the first is still fading out.
  await page.evaluate(async () => {
    const ok = document.querySelectorAll<HTMLElement>(".toasts .toast [aria-label='Dismiss']");
    ok[0]!.click();
    await new Promise((done) => setTimeout(done, 80));
    ok[1]!.click();
  });
  await expect(toasts).toHaveCount(0, { timeout: 2_000 });
});

for (const key of ["Tab", "Shift+Tab"])
  test(`${key} stays in the game's window when the focused control has gone`, async ({ page }) => {
    const game = await playing(page);
    await page.goto(`playing?game=${game.id}`);
    const inside = () => page.evaluate(() => !!document.activeElement?.closest(".dw"));
    await expect.poll(inside).toBe(true);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    expect(await inside()).toBe(false);
    await page.keyboard.press(key);
    expect(await inside()).toBe(true);
    for (let i = 0; i < 3; i++) await page.keyboard.press(key);
    expect(await inside()).toBe(true);
  });

// The bad timing, forced: a control of the loading window has focus when that window is replaced.
for (const [what, held] of [
  ["the window's code", /\/DrawerPanel(\.tsx|-[\w-]+\.js)/],
  ["the game", /\/api\/games\/\d+$/],
] as const)
  test(`Shift+Tab reaches the last control after ${what} arrives and replaces the focused one`, async ({ page }) => {
    const game = await playing(page);
    let arrive!: () => void;
    const gate = new Promise<void>((done) => (arrive = done));
    await page.route(held, async (route) => {
      await gate;
      await route.continue();
    });
    const asked = page.waitForRequest(held);
    await page.goto(`playing?game=${game.id}`);
    await asked;
    const drawer = page.locator(".drawer.dw");
    const close = drawer.getByRole("button", { name: "Close game details" });
    await close.focus();
    arrive();
    await expect(drawer.getByRole("tablist")).toBeVisible();
    await expect.soft(drawer).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(close).toBeFocused(); // the last control
  });
