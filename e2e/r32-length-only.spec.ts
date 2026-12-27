/**
 * "Progress towards game length": off (the default) shows the time played, when you last played and how long the game is,
 * never % done, time left or an estimated finish; on brings them back. Dashboard, Now playing and the game panel in all
 * four looks. Makes its own games, pins one, and removes everything again.
 */
import { expect, test, type Page } from "@playwright/test";
import { setProgress } from "./progress-helpers.ts";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const TITLE = `AAA r32 length ${STAMP}`;
const DONE = `AAA r32 done ${STAMP}`;

/** Wording that only progress towards a game's length produces. Yearly and weekly goals keep their own "to go". */
const PROGRESS = /\d+[hm] left\b|left between|from done|from the end|to the end of|estimated finish|% of (the|your)\b|% done|time left|hours left|target time|past its|past the|no target(?!s)|done around|show pace|pace vs|your time:/i;
/** Inside one game's own card, row or panel nothing is left, to go or a percentage ("100%" is the name of a length). */
const IN_GAME = /\bleft\b(?! off)|\bto go\b(?! for)|(?<!\d)(?!100\s?%)\d+\s?%/i;

const LOOKS = [
  { look: "classic", hero: [".dh-hero", ".pband", ".hc"], views: ["list", "panes", "cards"] },
  { look: "midnight", hero: [".mh-card", ".mh-sw", ".mh-say", ".hc"], views: ["list", "panes", "cards"] },
  { look: "lamplight", hero: [".ll-hero", ".ll-verdict", ".hc"], views: ["list", "panes", "cards"] },
  { look: "handheld", hero: [".hh-now", ".hh-sentence", ".hc"], views: ["screens", "list", "panes", "cards"] },
] as const;

let ids: { playing: number; done: number };
let before: { showProgress: boolean; pinnedGameId: number | null };

const post = async (page: Page, url: string, data: object) => {
  const res = await page.request.post(url, { headers: HEADERS, data });
  expect(res.ok(), `${url}: ${res.status()}`).toBeTruthy();
  return (await res.json()).result;
};
const settings = async (page: Page) => (await (await page.request.get("api/settings")).json()) as { playing: { showProgress: boolean; pinnedGameId: number | null } };
const putPlaying = async (page: Page, playing: object) => {
  const res = await page.request.put("api/settings", { headers: HEADERS, data: { playing } });
  expect(res.ok(), `api/settings: ${res.status()}`).toBeTruthy();
};
const today = async (page: Page) => ((await (await page.request.get("api/views/playing")).json()) as { today: string }).today;
const ago = (from: string, days: number) => new Date(Date.parse(`${from}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
  before = (await settings(page)).playing;
  const day = await today(page);
  const times = { hltbMain: "10h", hltbExtra: "15h", hltb100: "20h" };

  const playing = (await post(page, "api/games", { title: TITLE, ...times })).id as number;
  const pt = (await post(page, `api/games/${playing}/start`, { target: "Main", startedOn: ago(day, 14) })).playthrough.id as number;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: "2h", playedOn: ago(day, 7) });
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: "1h", playedOn: day });

  const done = (await post(page, "api/games", { title: DONE, ...times })).id as number;
  const pt2 = (await post(page, `api/games/${done}/start`, { target: "Main", startedOn: ago(day, 30) })).playthrough.id as number;
  await post(page, `api/playthroughs/${pt2}/sessions`, { duration: "12h", playedOn: ago(day, 20) });
  await post(page, `api/games/${done}/complete`, { score: 8 });

  ids = { playing, done };
  await putPlaying(page, { showProgress: false, pinnedGameId: playing });
});

test.afterEach(async ({ page }) => {
  for (const id of [ids.playing, ids.done]) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
  await putPlaying(page, before);
});

/** Picks the look, shows every dashboard panel that holds a game, and the Now playing view. */
async function wear(page: Page, look: string, view = "list") {
  await page.evaluate(
    ([look, view]) => {
      localStorage.setItem("gt-style", look!);
      const key = look === "classic" ? "gt.dashboard.layout" : `gt.dashboard.layout.${look}`;
      localStorage.setItem(key, JSON.stringify({ vis: { nowplaying: true, continue: true } }));
      // Handheld starts on its own Screens until a layout is picked.
      if (view === "screens") localStorage.removeItem("gt.playing.view");
      else localStorage.setItem("gt.playing.view", view!);
      if (view === "screens") localStorage.removeItem("gt.playing.screens");
      else localStorage.setItem("gt.playing.screens", "0");
    },
    [look, view],
  );
}

/** Everything a sighted or a screen-reader user is told: the text, plus labels, tooltips and value texts. */
async function told(page: Page, selector: string): Promise<string> {
  return page.locator(selector).evaluateAll((els) =>
    els
      .flatMap((el) => [
        (el as HTMLElement).innerText,
        ...[el, ...el.querySelectorAll("[aria-label], [title], [aria-valuetext]")].flatMap((n) => ["aria-label", "title", "aria-valuetext"].map((a) => n.getAttribute(a) ?? "")),
      ])
      .join("\n"),
  );
}
const gameBars = (page: Page) => page.getByRole("progressbar", { name: /^Progress\b(?!.*yearly)/ });

async function dashboard(page: Page, heroes: readonly string[]) {
  await page.goto("./");
  await expect(page.locator(heroes[0]!).first()).toContainText(TITLE);
  await expect(page.locator(".hc")).toContainText(TITLE);
}

async function nowPlaying(page: Page) {
  await page.goto("playing");
  await expect(page.locator("main").getByText(TITLE).first()).toBeVisible();
  await expect(page.locator("main [aria-busy='true']")).toHaveCount(0);
}

const sheet = (page: Page) => page.locator(".dw-root:not(.dw-ghost) .drawer.dw");
async function panel(page: Page, id: number) {
  await page.goto(`playing?game=${id}`);
  await expect(sheet(page).locator(".dw-tabs")).toBeVisible();
  await expect(sheet(page).getByText("How long to beat")).toBeVisible();
}

for (const { look, hero, views } of LOOKS) {
  test(`${look}: with progress off, only time played, last played and the length`, async ({ page }) => {
    await wear(page, look);
    await dashboard(page, hero);
    for (const selector of hero) await expect(page.locator(selector).first()).toBeVisible();
    expect(await told(page, "main")).not.toMatch(PROGRESS);
    for (const selector of hero.filter((s) => s !== ".mh-say" && s !== ".ll-verdict" && s !== ".hh-sentence")) expect(await told(page, selector), selector).not.toMatch(IN_GAME);
    await expect(gameBars(page)).toHaveCount(0);
    // The heading sentence names the game last played instead of the one closest to its end.
    const say = hero.find((s) => s === ".mh-say" || s === ".ll-verdict" || s === ".hh-sentence");
    if (say) expect(await told(page, say)).not.toMatch(/closest|\bto go\b|nearly/i);

    for (const view of views) {
      await wear(page, look, view);
      await nowPlaying(page);
      expect(await told(page, "main"), view).not.toMatch(PROGRESS);
      expect(await told(page, "main"), view).not.toMatch(IN_GAME);
      await expect(gameBars(page), view).toHaveCount(0);
      await expect(page.locator(".pbar"), view).toHaveCount(0);
      await expect(page.locator("main").getByText(/3h(?: 00m)?/).first(), view).toBeVisible();
    }

    await panel(page, ids.playing);
    expect(await told(page, ".dw-root:not(.dw-ghost) .drawer.dw")).not.toMatch(PROGRESS);
    expect(await told(page, ".dw-root:not(.dw-ghost) .drawer.dw")).not.toMatch(IN_GAME);
    await expect(sheet(page)).toContainText("To beat");
    await expect(sheet(page)).toContainText("10h 00m");
    // The lengths are written, not drawn: a half-full track beside your play time reads as progress.
    await expect(sheet(page).locator(".hb-track")).toHaveCount(0);
    await sheet(page).getByRole("tab", { name: "Runs" }).click();
    await expect(sheet(page).getByRole("heading", { name: "Run 1" })).toBeVisible();
    await expect(sheet(page).getByRole("button", { name: /pace/i })).toHaveCount(0);
    expect(await told(page, ".dw-root:not(.dw-ghost) .drawer.dw")).not.toMatch(PROGRESS);
    expect(await told(page, ".dw-root:not(.dw-ghost) .drawer.dw")).not.toMatch(IN_GAME);

    await panel(page, ids.done);
    await expect(sheet(page)).not.toContainText(/Pace vs|Your time/);
  });

  test(`${look}: with progress on, the figures are back`, async ({ page }) => {
    await setProgress(page, true);
    await wear(page, look);
    await dashboard(page, hero);
    await expect(page.locator(hero[0]!).first()).toContainText(look === "lamplight" ? /to the end of the main story/ : look === "classic" ? /30%/ : /7h(?: 00m)? left|Left/i);
    await expect(gameBars(page).first()).toBeAttached();
    expect(await told(page, ".hc")).toMatch(/7h 00m left/);

    for (const view of views) {
      await wear(page, look, view);
      await nowPlaying(page);
      await expect.poll(() => told(page, "main"), view).toMatch(/\bleft\b/);
      expect(await told(page, "main"), view).toMatch(/\d\s?%|of 10h/);
    }

    await panel(page, ids.playing);
    await expect(sheet(page)).toContainText("Estimated finish");
    await expect(sheet(page).locator(".hb-track")).toHaveCount(3);
    await expect(sheet(page)).toContainText("Hours left");
    await expect(sheet(page)).toContainText("30%");
    await sheet(page).getByRole("tab", { name: "Runs" }).click();
    await expect(sheet(page).getByRole("img", { name: /30% of the 10h 00m target/ })).toBeVisible();
    await panel(page, ids.done);
    await expect(sheet(page)).toContainText("Pace vs HLTB");
  });
}

test("the setting is in Settings under Goals and pace, and switches it all on and off", async ({ page }) => {
  await wear(page, "classic");
  await page.goto("settings#goals");
  const toggle = page.getByRole("switch", { name: "Progress towards game length" });
  await expect(toggle).not.toBeChecked();
  await expect(page.locator("section#goals")).toContainText("Shows % done, time left and an estimated finish, worked out from How Long to Beat.");
  await toggle.check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(async () => (await settings(page)).playing.showProgress).toBe(true);
  // The pin is not lost by saving the switch.
  expect((await settings(page)).playing.pinnedGameId).toBe(ids.playing);

  await nowPlaying(page);
  await expect(page.locator(".page-head p")).toContainText("left between them");
  const view = page.getByRole("button", { name: "View", exact: true });
  const timeLeft = page.getByRole("menuitemcheckbox", { name: "Show time left" });
  await view.click();
  await timeLeft.click();
  await expect.poll(async () => (await settings(page)).playing.showProgress).toBe(false);
  await expect(page.locator(".page-head p")).not.toContainText("left between them");
  await view.click();
  await expect(page.getByRole("menuitemradio", { name: "List", exact: true })).toBeVisible();
  await expect(timeLeft).toHaveCount(0);
});

test("sorting, search, Pick for tonight and the Completed table follow the setting", async ({ page }) => {
  await wear(page, "classic");
  // A saved "least time left" order reads as recently played while progress is off, and is not overwritten.
  await page.evaluate(() => sessionStorage.setItem("gt-play-sort", "left"));
  await nowPlaying(page);
  await page.getByRole("button", { name: "View", exact: true }).click();
  const menu = page.getByRole("menu", { name: "View" });
  await expect(menu.getByRole("menuitemradio", { name: "Recently played", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(menu.getByRole("menuitemradio")).toHaveText(["List", "Two panes", "Cards", "Recently played", "Title"]);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => sessionStorage.getItem("gt-play-sort"))).toBe("left");

  await page.keyboard.press("Control+k");
  await page.keyboard.type(`log 1h ${TITLE}`);
  const offer = page.getByRole("option", { name: new RegExp(TITLE) }).first();
  await expect(offer).toContainText("3h 00m played");
  await expect(offer).not.toContainText("left");
  await page.keyboard.press("Escape");

  await page.goto("./?pick=1");
  const pick = page.getByRole("dialog");
  await expect(pick.locator(".pk-card").first()).toBeVisible();
  expect(await pick.innerText()).not.toMatch(/to go|finish it tonight|\d+[hm] left|% done/i);

  await page.goto("completed");
  await expect(page.getByRole("columnheader", { name: /^Score/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /Pace vs HLTB/ })).toHaveCount(0);

  await setProgress(page, true);
  await page.goto("completed");
  await expect(page.getByRole("columnheader", { name: /Pace vs HLTB/ })).toBeVisible();
  await nowPlaying(page);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(menu.getByRole("menuitemradio", { name: "Least time left", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.keyboard.type(`log 1h ${TITLE}`);
  await expect(page.getByRole("option", { name: new RegExp(TITLE) }).first()).toContainText("7h 00m left now");
});
