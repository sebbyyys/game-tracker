/**
 * Round 14: one game editor. "Add game" is the same button on Backlog, Wishlist, Now playing and Completed and lands the game in the
 * right section; Edit on Now playing opens the editor at Play; editing from the drawer saves with an Undo.
 * Everything created or changed is undone through the toast, so dev counts end where they began. No dev game ids are assumed.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });

const H = { "x-gt-client": "1" };
type G = { id: number; title: string; status: string; owned: boolean; genre: string | null };
const games = async (page: Page, q: string) => (await (await page.request.get("api/games", { params: { q } })).json()) as G[];
const counts = async (page: Page) => (await (await page.request.get("api/counts")).json()) as Record<string, number>;
const stamp = Date.now().toString(36);
const createdIds: number[] = [];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gt-style", "classic"));
  await page.goto("./");
});

test.afterEach(async ({ page }) => {
  // Safety net: if a test failed before its Undo, delete what it made.
  for (const id of createdIds.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
});

const sheet = (page: Page) => page.getByRole("dialog", { name: "Add game" });

for (const [path, status, pressed, where, check] of [
  ["backlog", "backlog", "Backlog", "your backlog", (g: G) => g.status === "backlog" && g.owned],
  ["wishlist", "wishlist", "Wishlist", "your wishlist", (g: G) => g.status === "backlog" && !g.owned],
  ["playing", "playing", "Now playing", "now playing", (g: G) => g.status === "playing"],
  ["completed", "completed", "Completed", "completed", (g: G) => g.status === "completed"],
] as const) {
  test(`Add game on ${path} opens the editor on ${pressed}, adds to the right place, and one Undo removes it`, async ({ page }) => {
    const before = await counts(page);
    const title = `Zz R14 ${status} ${stamp}`;
    await page.goto(path);
    await page.getByRole("button", { name: "Add game", exact: true }).first().click();
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page).getByRole("button", { name: pressed, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(sheet(page).getByText(`It goes to ${where}.`)).toBeVisible();
    await sheet(page).getByRole("button", { name: "Enter details by hand" }).click();
    await sheet(page).getByLabel("Title", { exact: true }).fill(title);
    await sheet(page).getByRole("button", { name: "Add game" }).click();
    await expect(page.getByText(new RegExp(`${title} added to`))).toBeVisible();
    await expect(sheet(page)).toBeHidden();

    const made = (await games(page, title)).find((g) => g.title === title);
    expect(made, "the game was created").toBeTruthy();
    createdIds.push(made!.id);
    expect(check(made!)).toBe(true);
    if (status === "playing") expect((await counts(page)).playing).toBe(before.playing! + 1);
    if (status === "completed") expect((await counts(page)).completed).toBe(before.completed! + 1);

    await page.getByRole("button", { name: "Undo" }).first().click();
    await expect.poll(async () => (await games(page, title)).filter((g) => g.title === title).length).toBe(0);
    createdIds.length = 0;
    expect(await counts(page)).toEqual(before);
  });
}

test("the status picker is free: Add game from Backlog can add to Completed with a score, and the command palette offers Add game", async ({ page }) => {
  const before = await counts(page);
  const title = `Zz R14 palette ${stamp}`;
  await page.goto("backlog");
  await expect(page.getByRole("heading", { name: "Backlog", level: 1 })).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search" }).fill(title);
  // No game by that name: the palette offers to add it with the title filled in.
  await page.getByRole("option", { name: new RegExp(`Add .${title}. as a new game`) }).click();
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByRole("button", { name: "Backlog", exact: true })).toHaveAttribute("aria-pressed", "true");
  await sheet(page).getByRole("button", { name: "Completed", exact: true }).click();
  await sheet(page).getByRole("button", { name: "Enter details by hand" }).first().click();
  await sheet(page).getByLabel("Title", { exact: true }).fill(title);
  await sheet(page).getByRole("group", { name: "Score" }).getByRole("button", { name: "8", exact: true }).click();
  await sheet(page).getByRole("button", { name: "Add game" }).click();
  await expect(page.getByText(new RegExp(`${title} added to Completed`))).toBeVisible();
  const made = (await games(page, title)).find((g) => g.title === title);
  expect(made?.status).toBe("completed");
  createdIds.push(made!.id);
  const detail = await (await page.request.get(`api/games/${made!.id}`)).json();
  expect(detail.completions[0].score).toBe(8);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => (await games(page, title)).filter((g) => g.title === title).length).toBe(0);
  createdIds.length = 0;
  expect(await counts(page)).toEqual(before);
});

test("Edit on Now playing opens the editor at the Play section", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("gt.playing.view", "list"));
  await page.goto("playing");
  const first = page.locator("article").first();
  await first.getByRole("button", { name: /^Quick edit / }).click();
  await page.getByRole("button", { name: "Edit all details" }).click();
  const drawer = page.getByRole("dialog").last();
  await expect(drawer.getByRole("tab", { name: "Edit" })).toHaveAttribute("aria-selected", "true");
  await expect(drawer.getByRole("heading", { name: "Play", level: 3 })).toBeFocused();
  await expect(drawer.locator("#ed-sec-play")).toBeInViewport();
  // Same sections, same order, everywhere: Game before Play, Achievements last.
  const heads = await drawer.locator(".ed-sec > h3").allTextContents();
  expect(heads[0]).toBe("Game");
  expect(heads[1]).toBe("Play");
  expect(heads.at(-1)).toBe("Achievements");
  // The Achievements section links to the tab.
  await drawer.getByRole("button", { name: "Open achievements" }).click();
  await expect(drawer.getByRole("tab", { name: "Achievements" })).toHaveAttribute("aria-selected", "true");
});

test("editing a game in the drawer saves and Undo puts it back", async ({ page }) => {
  const list = (await (await page.request.get("api/games", { params: { status: "backlog" } })).json()) as G[];
  const g = list.find((x) => x.owned)!;
  await page.goto(`backlog?game=${g.id}`);
  await page.getByRole("tab", { name: "Edit" }).click();
  const genre = page.getByLabel("Genre", { exact: true });
  await genre.fill(`R14 genre ${stamp}`);
  await genre.press("Enter");
  await expect(page.getByText(/Genre of .* updated\./)).toBeVisible();
  expect(((await (await page.request.get(`api/games/${g.id}`)).json()).game as G).genre).toBe(`R14 genre ${stamp}`);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => ((await (await page.request.get(`api/games/${g.id}`)).json()).game as G).genre).toBe(g.genre);
});
