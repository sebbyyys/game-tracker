/**
 * Round 39b: the details tab lists every genre the store gave; with one or none it reads as before. Lookups are off on a
 * test instance, so the store's list is put into the game's answer. Makes its own games and removes them.
 */
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "1" };
let made: number[] = [];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gt-style", "classic"));
  await page.goto("./");
});

test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
});

/** Opens a new backlog game's details; `genres` undefined leaves the server's answer as it is. */
async function open(page: Page, genre: string | null, genres?: string[]) {
  const res = await page.request.post("api/games", { headers: H, data: { title: `Zz e2e genres ${made.length} ${Date.now().toString(36)}`, genre } });
  const id = (await res.json()).result.id as number;
  made.push(id);
  if (genres) {
    await page.route(new RegExp(`/api/games/${id}$`), async (route) => {
      const real = await route.fetch();
      const body = await real.json();
      await route.fulfill({ response: real, json: { ...body, game: { ...body.game, genres } } });
    });
  }
  await page.goto(`backlog?game=${id}`);
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("tab", { name: "Overview" })).toBeVisible();
  return drawer;
}

test("several store genres are listed, yours first when the store doesn't have it", async ({ page }) => {
  const drawer = await open(page, "Cozy", ["Action", "Adventure", "RPG"]);
  await expect(drawer.getByText("Genres: Cozy, Action, Adventure, RPG", { exact: true })).toBeVisible();
});

test("your genre is not repeated when the store lists it too", async ({ page }) => {
  const drawer = await open(page, "adventure", ["Action", "Adventure"]);
  await expect(drawer.getByText("Genres: Action, Adventure", { exact: true })).toBeVisible();
});

test("with one store genre, or none looked up, the line reads as before", async ({ page }) => {
  const one = await open(page, "Cozy", ["Action"]);
  await expect(one.getByText("Genre: Cozy", { exact: true })).toBeVisible();
  const none = await open(page, "Puzzle");
  await expect(none.getByText("Genre: Puzzle", { exact: true })).toBeVisible();
  await expect(none.getByText(/^Genres:/)).toHaveCount(0);
});
