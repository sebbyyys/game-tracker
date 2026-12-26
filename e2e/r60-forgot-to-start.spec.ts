/**
 * Round 60: "You played X. Add it to Now playing?" — the small card for play time on a game that isn't in Now playing,
 * on a computer and a phone. Makes its own games and time sources and removes them. Games that aren't tracked need Steam,
 * so for those the server's answers are made up here (its rules are tested in apps/server/test/untracked.test.ts).
 */
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const made: number[] = [];
const sources: string[] = [];
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
  for (const name of sources.splice(0)) {
    const all = ((await (await page.request.get("api/time/sources")).json()) as { sources: { id: number; name: string }[] }).sources;
    for (const s of all.filter((x) => x.name === name)) await page.request.delete(`api/time/sources/${s.id}`, { headers: H });
  }
});

async function addGame(page: Page, name: string) {
  const title = `Zz e2e r60 ${name} ${Date.now()}`;
  const res = await page.request.post("api/games", { headers: H, data: { title, owned: true } });
  expect(res.ok()).toBeTruthy();
  const id = ((await res.json()) as { result: { id: number } }).result.id;
  made.push(id);
  return { id, title };
}

/** Noon, `n` days ago. */
const ago = (n: number) => `${new Date(Date.now() - n * 86_400_000).toLocaleDateString("sv")}T12:00:00.000Z`;

/** A tracker sees 2h and then 1h of play on the game. `more(total)` reports a later total. */
async function seedWaiting(page: Page, game: { id: number }) {
  const source = `E2E r60 ${Date.now()}`;
  sources.push(source);
  const report = async (totalMin: number, at: string) => {
    const res = await page.request.post("api/time/report", { headers: H, data: { source, kind: "prism", key: "k", totalMin, at } });
    expect(res.ok()).toBeTruthy();
  };
  await report(100, ago(3));
  const links = ((await (await page.request.get("api/time/sources")).json()) as { links: { id: number; sourceName: string }[] }).links;
  const link = links.find((l) => l.sourceName === source)!;
  expect((await page.request.patch(`api/time/links/${link.id}`, { headers: H, data: { gameId: game.id } })).ok()).toBeTruthy();
  await report(220, ago(2));
  await report(280, ago(1));
  return { more: (totalMin: number) => report(totalMin, new Date().toISOString()) };
}

const status = async (page: Page, id: number) => ((await (await page.request.get(`api/games/${id}`)).json()) as { game: { status: string } }).game.status;
const card = (page: Page) => page.locator(".ph-card");
/** The dot on Now playing, in whichever navigation is showing. */
const dot = (page: Page) => page.getByRole("link", { name: /Play time to add/ }).filter({ visible: true });

/** Two made-up Steam games that aren't tracked; `pressed` collects what was pressed on them. */
async function untracked(page: Page) {
  const days = [{ date: ago(1).slice(0, 10), minutes: 80 }];
  const items = [
    { appId: 999001, name: "Zz Copper Lantern", minutes: 80, days },
    { appId: 999002, name: "Zz Map Editor", minutes: 80, days },
  ];
  const pressed: string[] = [];
  let ruledOut: typeof items = [];
  await page.route("**/api/steam/untracked", (route) => route.fulfill({ json: { items } }));
  await page.route("**/api/steam/untracked/*/*", (route) => {
    const [appId, what] = new URL(route.request().url()).pathname.split("/").slice(-2);
    pressed.push(`${what} ${appId}`);
    const gone = items.splice(items.findIndex((i) => i.appId === Number(appId)), 1);
    if (what === "add") return route.fulfill({ json: { result: {}, activityId: null } });
    if (what === "dismiss") return route.fulfill({ status: 204 });
    ruledOut = gone;
    return route.fulfill({ json: { result: { appId: Number(appId) }, activityId: 999900 } });
  });
  await page.route("**/api/activity/999900/undo", (route) => {
    pressed.push("undo");
    items.push(...ruledOut);
    return route.fulfill({ json: { result: { undoneActivityId: 999900, action: "game.neverOffer", summary: "Stopped offering" }, activityId: 999901 } });
  });
  return pressed;
}

/** A quiet button that starts a line on the card has its words flush with the buttons above it, not indented. */
async function flushQuiet(page: Page) {
  const indents = await card(page)
    .locator(".ph-actions")
    .evaluate((row) => {
      const left = row.getBoundingClientRect().left;
      const all = [...row.querySelectorAll("button")];
      const first = all.filter((b) => b.classList.contains("ghost") && !all.some((o) => o !== b && o.offsetTop === b.offsetTop && o.offsetLeft < b.offsetLeft));
      return first.map((b) => {
        const words = document.createRange();
        words.selectNodeContents(b);
        return Math.abs(words.getBoundingClientRect().left - left);
      });
    });
  expect(indents.length).toBeGreaterThan(0);
  for (const dx of indents) expect(dx).toBeLessThanOrEqual(1.5);
}

test.describe("computer", () => {
  test.use({ viewport: DESK });

  test("the card says what was played, and Close hides it until more is", async ({ page }) => {
    const game = await addGame(page, "close");
    const time = await seedWaiting(page, game);
    await page.goto("backlog");
    await expect(card(page)).toContainText(new RegExp(`You played 3h 00m of ${game.title} on Prism since \\w+\\. Add it to Now playing\\?`));
    await expect(card(page)).toContainText(/2h 00m on .+, 1h 00m on .+/);
    await expect(page.getByRole("status").filter({ has: card(page) })).toHaveCount(1);
    await expect(dot(page)).toHaveCount(1);
    // It doesn't take focus, and Tab reaches it.
    await expect(card(page).locator(":focus")).toHaveCount(0);

    await card(page).getByRole("button", { name: "Close" }).click();
    await expect(card(page)).toHaveCount(0);
    await page.reload();
    await expect(dot(page)).toHaveCount(1);
    await expect(card(page)).toHaveCount(0);

    await time.more(300); // 20 more minutes: still closed
    await page.reload();
    await expect(dot(page)).toHaveCount(1);
    await expect(card(page)).toHaveCount(0);
    await time.more(315); // 35 more: it is back
    await page.reload();
    await expect(card(page)).toContainText("You played 3h 35m of");
  });

  test("Add it starts the game with the time, and Undo takes it back", async ({ page }) => {
    const game = await addGame(page, "add");
    await seedWaiting(page, game);
    await page.goto("backlog");
    await card(page).getByRole("button", { name: "Add it" }).click();
    const toast = page.locator(".toast", { hasText: `Started ${game.title}` });
    await expect(toast).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await expect(dot(page)).toHaveCount(0);
    expect(await status(page, game.id)).toBe("playing");
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.locator(".toast", { hasText: /Undone[.:]/ })).toBeVisible();
    await expect.poll(() => status(page, game.id)).toBe("backlog");
    await expect(card(page)).toContainText(game.title);
  });

  test("it is on Now playing and the game's page instead of the card, and Not now ends it", async ({ page }) => {
    const game = await addGame(page, "pages");
    await seedWaiting(page, game);
    await page.goto("");
    const onDashboard = page.getByRole("region", { name: "From Steam" });
    await expect(onDashboard).toContainText(game.title);
    await expect(card(page)).toHaveCount(0);

    await page.goto("playing");
    await expect(page.getByRole("region", { name: "From Steam" })).toContainText(game.title);
    await expect(card(page)).toHaveCount(0);

    await page.goto("backlog");
    await expect(card(page)).toBeVisible();
    await page.goto(`backlog?game=${game.id}`);
    const drawer = page.getByRole("dialog");
    await expect(drawer.locator(".ph-inline")).toContainText(/You played 3h 00m on Prism since \w+\. Add it to Now playing\?/);
    await expect(card(page)).toHaveCount(0);
    await drawer.locator(".ph-inline").getByRole("button", { name: "Not now" }).click();
    await expect(drawer.locator(".ph-inline")).toHaveCount(0);
    await page.goto("backlog");
    await expect(dot(page)).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
  });

  test("a finished game offers to continue it or start a new run", async ({ page }) => {
    const game = await addGame(page, "runs");
    expect((await page.request.post(`api/games/${game.id}/start`, { headers: H, data: { target: "Main" } })).ok()).toBeTruthy();
    expect((await page.request.post(`api/games/${game.id}/complete`, { headers: H, data: { playedMin: 100 } })).ok()).toBeTruthy();
    await seedWaiting(page, game);
    await page.goto("backlog");
    await expect(card(page).getByRole("button", { name: /^Continue / })).toBeVisible();
    await card(page).getByRole("button", { name: "Start a new run" }).click();
    await expect(page.locator(".toast", { hasText: `Started ${game.title}` })).toBeVisible();
    expect(await status(page, game.id)).toBe("playing");
  });

  test("a game that isn't tracked can be added, put off or never offered", async ({ page }) => {
    const pressed = await untracked(page);
    await page.goto("backlog");
    await expect(card(page)).toContainText("You played 1h 20m of Zz Copper Lantern on Steam. It isn't in your tracker yet.");
    await expect(card(page)).toContainText("and 1 more");
    await expect(dot(page)).toHaveCount(1);
    await flushQuiet(page);
    await card(page).getByRole("button", { name: "Add it" }).click();
    await expect(page.locator(".toast", { hasText: "Started Zz Copper Lantern" })).toBeVisible();
    await expect(card(page)).toContainText("Zz Map Editor");

    await page.goto("");
    const section = page.getByRole("region", { name: "From Steam" });
    await expect(section).toContainText("Zz Map Editor");
    await expect(card(page)).toHaveCount(0);
    await section.getByRole("button", { name: "Never for this game" }).click();
    const toast = page.locator(".toast", { hasText: "Zz Map Editor won't be offered again" });
    await expect(toast).toBeVisible();
    await expect(section).toHaveCount(0);
    await expect(dot(page)).toHaveCount(0);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(section).toContainText("Zz Map Editor");
    expect(pressed).toEqual(["add 999001", "ignore 999002", "undo"]);
  });

  test("Not now on a game that isn't tracked", async ({ page }) => {
    const pressed = await untracked(page);
    await page.goto("backlog");
    await card(page).getByRole("button", { name: "Not now" }).click();
    await expect(card(page)).toContainText("Zz Map Editor");
    expect(pressed).toEqual(["dismiss 999001"]);
  });

  test("Steam play time switched off means no hint", async ({ page }) => {
    const game = await addGame(page, "off");
    await seedWaiting(page, game);
    const steam = ((await (await page.request.get("api/settings")).json()) as { steam: { playtimeSync: string; wishlistSync: string } }).steam;
    const set = (playtimeSync: string) => page.request.put("api/settings", { headers: H, data: { steam: { ...steam, playtimeSync } } });
    expect((await set("off")).ok()).toBeTruthy();
    try {
      await page.goto("backlog");
      await expect(page.getByRole("searchbox", { name: "Search backlog titles" })).toBeVisible();
      await expect(dot(page)).toHaveCount(0);
      await expect(card(page)).toHaveCount(0);
    } finally {
      expect((await set(steam.playtimeSync)).ok()).toBeTruthy();
    }
  });
});

test.describe("phone", () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test("the card sits above the tab bar with targets big enough for a thumb", async ({ page }) => {
    const game = await addGame(page, "phone");
    await seedWaiting(page, game);
    await page.goto("backlog");
    await expect(card(page)).toContainText(game.title);
    await expect(dot(page)).toHaveCount(1);
    const box = (await card(page).boundingBox())!;
    const tabs = (await page.locator(".tabbar").boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(tabs.y);
    for (const b of await card(page).getByRole("button").all()) {
      const size = (await b.boundingBox())!;
      expect(size.height, (await b.textContent()) || "Close").toBeGreaterThanOrEqual(44);
    }
    // A dialog or the game window takes the card off the screen.
    await page.goto(`backlog?game=${game.id}`);
    await expect(page.getByRole("dialog").locator(".ph-inline")).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  test("the card for a game that isn't tracked keeps its three buttons thumb sized", async ({ page }) => {
    await untracked(page);
    await page.goto("backlog");
    await expect(card(page)).toContainText("It isn't in your tracker yet.");
    await flushQuiet(page);
    for (const name of ["Add it", "Not now", "Never for this game", "Close"]) {
      expect((await card(page).getByRole("button", { name }).boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
    }
    const box = (await card(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
    expect(box.y + box.height).toBeLessThanOrEqual((await page.locator(".tabbar").boundingBox())!.y);
  });

  test("a toast's Undo stays in reach above the card", async ({ page }) => {
    const first = await addGame(page, "toast first");
    const second = await addGame(page, "toast second");
    await seedWaiting(page, first);
    await seedWaiting(page, second);
    await page.goto("backlog");
    await expect(card(page)).toContainText("and 1 more");
    await card(page).getByRole("button", { name: "Add it" }).click();
    const toast = page.locator(".toast").filter({ visible: true });
    await expect(toast).toContainText(`Started ${second.title}`);
    await expect(card(page)).toContainText(first.title);
    await expect
      .poll(async () => {
        const [c, t] = [await card(page).boundingBox(), await toast.boundingBox()];
        return !!c && !!t && c.y + c.height <= t.y;
      })
      .toBe(true);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => status(page, second.id)).toBe("backlog");
  });
});
