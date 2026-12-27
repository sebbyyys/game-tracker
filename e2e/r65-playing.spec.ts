/**
 * Round 65, Now playing: each game once. In the List layout one game is big at the top and the others are rows under it;
 * two panes, cards and Handheld's screens show every game with no big card. The games are made here and deleted
 * afterwards; the page is cut down to them by filtering its own answer from the server.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });

const H = { "x-gt-client": "1", "content-type": "application/json" };
const STAMP = Date.now().toString(36);
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString("sv");

interface G { id: number; title: string; pt: number }
let made: number[] = [];
let pinnedBefore: number | null = null;
let count = 0;

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return (await res.json()).result;
}

/** A game on the go, last played `daysAgo`. */
async function game(page: Page, name: string, daysAgo: number, { onHold = false } = {}): Promise<G> {
  const title = `Zz e2e ${name} ${STAMP}-${++count}`;
  const id = (await post(page, "api/games", { title, genre: "Puzzle", platform: "PC", owned: true })).id as number;
  made.push(id);
  const pt = (await post(page, `api/games/${id}/start`, { target: "Main", startedOn: iso(20) })).playthrough.id as number;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: 30, playedOn: iso(daysAgo) });
  if (onHold) expect((await page.request.patch(`api/playthroughs/${pt}`, { headers: H, data: { onHold: true } })).ok()).toBe(true);
  return { id, title, pt };
}

/** Now playing shows these games and no others, some of them marked as ongoing or as Steam's. */
async function only(page: Page, games: G[], { ongoing, steam }: { ongoing?: G; steam?: G } = {}) {
  const ids = new Set(games.map((g) => g.id));
  await page.unroute("**/api/views/playing");
  await page.route("**/api/views/playing", async (route) => {
    const res = await route.fetch();
    const j = await res.json();
    j.rows = j.rows.filter((r: { game: { id: number } }) => ids.has(r.game.id));
    for (const r of j.rows) {
      if (r.game.id === ongoing?.id) r.game.ongoing = true;
      if (r.game.id === steam?.id) r.game.steamAppId = 620;
    }
    await route.fulfill({ response: res, json: j });
  });
}

const pin = async (page: Page, id: number | null) => expect((await page.request.put("api/settings", { headers: H, data: { playing: { pinnedGameId: id } } })).ok()).toBe(true);

/** Opens Now playing in a layout and look. */
async function playing(page: Page, view: "list" | "panes" | "cards" | null = "list", style = "classic") {
  await page.evaluate(
    ([view, style]) => {
      localStorage.setItem("gt-style", style!);
      localStorage.removeItem("gt.playing.kind");
      localStorage.removeItem("gt.playing.screens");
      if (view) localStorage.setItem("gt.playing.view", view);
      else localStorage.removeItem("gt.playing.view");
      sessionStorage.setItem("gt-play-sort", "recent");
    },
    [view, style],
  );
  await page.goto("playing");
  await expect(page.locator("html")).toHaveAttribute("data-style", style);
  await expect(page.getByRole("heading", { name: "Now playing", level: 1 })).toBeVisible();
}

const hero = (page: Page) => page.locator("section.hero");
const slide = (page: Page) => page.locator(".hero-slide");
const rows = (page: Page) => page.locator(".pl-item");
const row = (page: Page, g: G) => page.locator(`.pl-item[data-game-id="${g.id}"]`);
const more = (page: Page, scope = ".hero") => page.locator(scope).getByRole("button", { name: "More", exact: true });
const menuItems = (page: Page) => page.getByRole("menu", { name: /^More for / }).locator(".opt");
const editor = (page: Page, g: G) => page.getByRole("group", { name: `Edit ${g.title}`, exact: true });
const view = (page: Page) => page.getByRole("button", { name: "View", exact: true });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** In the List layout: every one of these games is on the page exactly once, on top or in a row. */
async function onceEach(page: Page, games: G[]) {
  for (const g of games) await expect(page.locator(`main .hero-slide[data-game-id="${g.id}"], main .pl-item[data-game-id="${g.id}"]`)).toHaveCount(1);
}

async function selectGames(page: Page) {
  await view(page).click();
  await page.getByRole("menuitem", { name: "Select several games" }).click();
}

test.beforeEach(async ({ page }) => {
  made = [];
  await page.goto("./");
  pinnedBefore = (await (await page.request.get("api/settings")).json()).playing.pinnedGameId ?? null;
  await pin(page, null);
});

test.afterEach(async ({ page }) => {
  await page.unroute("**/api/views/playing");
  for (const id of made) await page.request.delete(`api/games/${id}`, { headers: H });
  await pin(page, pinnedBefore);
});

test("nothing on the go: no top card, no list and no View menu", async ({ page }) => {
  await only(page, []);
  await playing(page);
  await expect(page.getByText("Nothing on the go.")).toBeVisible();
  await expect(hero(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);
  await expect(view(page)).toHaveCount(0);
});

test("one game: shown once, on top, with every button and its quick editor", async ({ page }) => {
  const a = await game(page, "Solo", 1);
  await only(page, [a]);
  await playing(page);
  await expect(slide(page)).toHaveAttribute("data-game-id", String(a.id));
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Also playing" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Previous game" })).toHaveCount(0);
  // Not a Steam game: no Play on Steam and no Steam page.
  await expect(page.locator(".hero-act > *")).toHaveText([/Log time/, /Start timer/, /Mark complete/, /More/]);
  await more(page).click();
  await expect(menuItems(page)).toHaveText(["Quick edit", "Edit", "Details", "Story finished…", "Pin to top", "Shelve", "Drop", "Back to backlog", "Backloggd", "HowLongToBeat"]);
  await page.keyboard.press("Escape");
  await expect(more(page)).toBeFocused();

  await more(page).click();
  await page.getByRole("menuitem", { name: "Quick edit" }).click();
  await expect(editor(page, a).getByRole("switch", { name: "On hold" })).toBeVisible();
  await expect(editor(page, a).getByLabel("Started on")).toHaveValue(iso(20));
  await expect(page).toHaveURL(new RegExp(`open=${a.pt}`));
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(editor(page, a)).toHaveCount(0);
  await expect(more(page)).toBeFocused();

  // The title opens the game's details.
  await slide(page).locator(".hero-title button").click();
  await expect(page.getByRole("dialog", { name: a.title })).toBeVisible();
});

test("two games, one of them ongoing and on Steam: both stay reachable through the filters", async ({ page }) => {
  const a = await game(page, "Online", 1);
  const b = await game(page, "Story", 5);
  await only(page, [a, b], { ongoing: a, steam: a });
  await playing(page);
  await expect(slide(page)).toHaveAttribute("data-game-id", String(a.id));
  await expect(page.locator(".hero-count")).toHaveText("1 of 2");
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Also playing" })).toBeVisible();
  await expect(slide(page).locator(".pl-tag.ongoing")).toHaveText("Ongoing");
  await expect(slide(page).locator(".hs-prog")).toHaveCount(0);
  await expect(page.locator(".hero-act > *")).toHaveText([/Log time/, /Start timer/, /Play on Steam/, /Mark complete/, /More/]);
  await expect(page.getByRole("link", { name: "Play on Steam" })).toHaveAttribute("href", "steam://run/620");
  await more(page).click();
  await expect(page.getByRole("menuitem", { name: `Steam page for ${a.title}` })).toHaveAttribute("href", "https://store.steampowered.com/app/620");
  await page.keyboard.press("Escape");

  const kind = page.getByRole("group", { name: "Show finishable or ongoing games" });
  await kind.getByRole("button", { name: "Finishable" }).click();
  await expect(slide(page)).toHaveAttribute("data-game-id", String(b.id));
  await expect(rows(page)).toHaveCount(0);
  await kind.getByRole("button", { name: "Ongoing" }).click();
  await expect(slide(page)).toHaveAttribute("data-game-id", String(a.id));
  await expect(rows(page)).toHaveCount(0);
  await kind.getByRole("button", { name: "All" }).click();
  await onceEach(page, [a, b]);
});

async function five(page: Page) {
  const games = [await game(page, "One", 1), await game(page, "Two", 2), await game(page, "Held", 3, { onHold: true }), await game(page, "Four", 4), await game(page, "Pinned", 9)];
  await pin(page, games[4]!.id);
  await only(page, games);
  return games as [G, G, G, G, G];
}

test("five games, one on hold and one pinned: each once, whichever is on top, and all can be picked", async ({ page }) => {
  const games = await five(page);
  const [, , held, four, pinned] = games;
  await playing(page);
  await expect(slide(page)).toHaveAttribute("data-game-id", String(pinned.id));
  await expect(page.locator(".hero-kicker")).toHaveText("Pinned game");
  await expect(rows(page)).toHaveCount(4);
  await expect(page.getByRole("heading", { name: "On hold", level: 2 })).toBeVisible();
  await onceEach(page, games);

  // A row's click shows that game on top; the pinned one takes a row and says it is pinned.
  await row(page, held).locator(".pl-head").click();
  await expect(slide(page)).toHaveAttribute("data-game-id", String(held.id));
  await expect(slide(page).locator(".pl-tag")).toHaveText("On hold");
  await expect(slide(page).locator(".hero-title button")).toBeFocused();
  await expect(row(page, pinned).locator(".pl-title .pl-tag")).toHaveText("Pinned");
  await onceEach(page, games);

  // The arrows go through all five.
  const seen = new Set<string>();
  for (let i = 0; i < 5; i++) {
    seen.add((await slide(page).getAttribute("data-game-id"))!);
    await page.getByRole("button", { name: "Next game" }).click();
  }
  expect(seen.size).toBe(5);

  // A row keeps its editor in place and its menu; Escape returns to the chevron.
  await row(page, pinned).locator(".pl-head").click();
  const chevron = page.getByRole("button", { name: `Quick edit ${four.title}` });
  await chevron.click();
  await expect(row(page, four).getByRole("group", { name: `Edit ${four.title}` })).toBeVisible();
  await expect(slide(page)).toHaveAttribute("data-game-id", String(pinned.id));
  await page.keyboard.press("Escape");
  await expect(editor(page, four)).toHaveCount(0);
  await expect(chevron).toBeFocused();
  await page.getByRole("button", { name: `More actions for ${four.title}` }).click();
  for (const name of [/^Open details/, /^Mark complete/, /^Pin to top/, /^Story finished/]) await expect(page.getByRole("menuitem", { name })).toBeVisible();
  await page.keyboard.press("Escape");

  // Picking several: no top card, so every game has a row to tick.
  await selectGames(page);
  await expect(hero(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(5);
  await expect(page.getByRole("heading", { name: "Also playing" })).toHaveCount(0);
  for (const g of games) await row(page, g).locator(".pl-head").click();
  await expect(page.getByRole("region", { name: "Edit selected games" })).toContainText("5 selected");
  await page.getByRole("button", { name: "Done selecting" }).click();
  await expect(hero(page)).toBeVisible();
  await onceEach(page, games);
});

test("a game on top that is filtered out gives the top to another", async ({ page }) => {
  const a = await game(page, "Filtered", 1);
  const b = await game(page, "Stays", 2);
  const c = await game(page, "Also", 3);
  await only(page, [a, b, c], { ongoing: b });
  await playing(page);
  await row(page, c).locator(".pl-head").click();
  await expect(slide(page)).toHaveAttribute("data-game-id", String(c.id));
  await page.getByRole("group", { name: "Show finishable or ongoing games" }).getByRole("button", { name: "Ongoing" }).click();
  await expect(slide(page)).toHaveAttribute("data-game-id", String(b.id));
});

test("two panes and cards: no top card, every game once, pinned first, with the top card's actions", async ({ page }) => {
  const games = await five(page);
  const [, , , , pinned] = games;
  for (const [layout, item] of [["panes", ".pp-item"], ["cards", ".pc"]] as const) {
    await playing(page, layout);
    await expect(hero(page)).toHaveCount(0);
    await expect(page.locator(item)).toHaveCount(5);
    for (const g of games) await expect(page.locator(`${item}[data-game-id="${g.id}"]`)).toHaveCount(1);
    await expect(page.locator(item).first()).toHaveAttribute("data-game-id", String(pinned.id));
    await expect(page.locator(item).first().locator(".pl-tag", { hasText: "Pinned" }).first()).toBeAttached();

    if (layout === "panes") await page.locator(item).first().click();
    else await page.getByRole("button", { name: `Edit ${pinned.title}`, exact: true }).click();
    const box = page.locator(layout === "panes" ? ".pp-main" : ".pc.flipped");
    await expect(box.getByRole("group", { name: `Edit ${pinned.title}` })).toBeVisible();
    // The top card's buttons sit above the editor, which already has Mark complete and the rest.
    await expect(box.locator(".pl-quick > *")).toHaveText([/Log time/, /Start timer/, /More/]);
    await expect(box.getByRole("button", { name: "Mark complete", exact: true })).toBeVisible();
    await expect(box.getByTestId("targets-preview")).toBeVisible();
    await box.locator(".pl-quick").getByRole("button", { name: "More", exact: true }).click();
    await expect(menuItems(page)).toHaveText(["Details", "Pin to top", "Backloggd", "HowLongToBeat"]);
    await expect(page.getByRole("menuitemcheckbox", { name: "Pin to top" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await box.getByRole("button", { name: pinned.title, exact: true }).click();
    await expect(page.getByRole("dialog", { name: pinned.title })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: pinned.title })).toHaveCount(0);

    await selectGames(page);
    for (const g of games) {
      const pick = layout === "panes" ? page.locator(`.pp-item[data-game-id="${g.id}"]`) : page.locator(`.pc[data-game-id="${g.id}"] .pc-face`);
      await pick.click();
    }
    await expect(page.getByRole("region", { name: "Edit selected games" })).toContainText("5 selected");
    await page.getByRole("button", { name: "Done selecting" }).click();
  }
});

test("Handheld's screens: every game once, pinned first, and the View menu moves between it and the list", async ({ page }) => {
  const games = await five(page);
  const [, , , , pinned] = games;
  await playing(page, null, "handheld");
  await expect(hero(page)).toHaveCount(0);
  await expect(page.locator(".hh-play")).toHaveCount(5);
  for (const g of games) await expect(page.locator(`.hh-play[data-game-id="${g.id}"]`)).toHaveCount(1);
  await expect(page.locator(".hh-play").first()).toHaveAttribute("data-game-id", String(pinned.id));
  await view(page).click();
  await expect(page.getByRole("menuitemradio", { name: "Screens" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "List", exact: true }).click();
  await expect(slide(page)).toHaveAttribute("data-game-id", String(pinned.id));
  await onceEach(page, games);
  await view(page).click();
  await page.getByRole("menuitemradio", { name: "Screens" }).click();
  await expect(page.locator(".hh-play")).toHaveCount(5);
});

for (const style of ["classic", "midnight", "lamplight", "handheld"])
  test(`${style} on a phone: no sideways scroll, big enough buttons, and View holds the rest`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const games = await five(page);
    await playing(page, "list", style);
    await onceEach(page, games);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    for (const b of await page.locator(".hero-act > *, .pl-acts > *").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await view(page).click();
    const sheet = page.getByRole("dialog", { name: "View" });
    await expect(sheet.getByRole("group", { name: "Show finishable or ongoing games" })).toBeVisible();
    await expect(sheet.getByRole("group", { name: "Layout" })).toBeVisible();
    await expect(sheet.getByRole("combobox", { name: "Sort" })).toBeVisible();
    await sheet.getByRole("button", { name: "Select", exact: true }).click();
    await expect(rows(page)).toHaveCount(5);
    for (const layout of ["panes", "cards"] as const) {
      await playing(page, layout, style);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    }
  });
