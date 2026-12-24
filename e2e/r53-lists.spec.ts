/** Round 53: several games added to lists at once, and the views of a list. Makes its own games and lists and removes them. */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });
test.describe.configure({ mode: "serial" });

const H = { "x-gt-client": "e2e" };
const STAMP = Date.now();
const LIST = `Zz r53 main ${STAMP}`;
const PART = `Zz r53 part ${STAMP}`;
const MADE = `Zz r53 made ${STAMP}`;

const NAMES = ["amber", "basil", "cedar", "dune"] as const;
// Three plain backlog games to select in the backlog.
const PICKS = ["elm", "fern", "gorse"] as const;
type Name = (typeof NAMES)[number];
type Pick = (typeof PICKS)[number];
const title = (n: Name | Pick) => `Zz r53 ${n} ${STAMP}`;
const id = {} as Record<Name | Pick, number>;
let listId = 0;

async function post(request: APIRequestContext, path: string, data: object) {
  const res = await request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return res.json();
}
type List = { id: number; name: string; gameIds: number[] };
const lists = async (request: APIRequestContext) => (await (await request.get("api/lists")).json()) as List[];
const orderOf = async (request: APIRequestContext, name: string) => (await lists(request)).find((l) => l.name === name)!.gameIds.map((g) => [...NAMES, ...PICKS].find((n) => id[n] === g));

const toast = (page: Page, text: string) => page.locator(".toasts .toast").filter({ hasText: text });
const items = (page: Page) => page.getByRole("list", { name: LIST }).getByRole("listitem");
const titles = (page: Page) => items(page).locator(".lst-title, .cw-cap").allInnerTexts();
const names = (...n: Name[]) => n.map(title);
const view = (page: Page, v: string) => page.getByRole("group", { name: "View" }).getByRole("button", { name: `${v} view` });
const grip = (page: Page, n: Name) => page.getByRole("button", { name: new RegExp(`^Move ${title(n)},`) });
const row = (page: Page, n: Pick) => page.locator(`tbody tr[data-game-id="${id[n]}"]`);
const findPicks = async (page: Page) => {
  await page.goto("backlog");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(String(STAMP));
  for (const n of PICKS) await expect(row(page, n)).toBeVisible();
};

test.beforeAll(async ({ request }) => {
  // amber is finished, basil is being played, cedar is in the backlog, dune is on the wishlist.
  for (const n of [...NAMES, ...PICKS]) id[n] = (await post(request, "api/games", { title: title(n), platform: "PC", ...(n === "dune" ? { owned: false } : {}) })).result.id as number;
  await post(request, `api/games/${id.amber}/complete`, { startedOn: null, completedOn: "2003-03-01", score: 9 });
  await post(request, `api/games/${id.basil}/start`, { target: "Main" });
  listId = (await post(request, "api/lists", { name: LIST, gameIds: [id.amber, id.basil, id.cedar, id.dune] })).result.id as number;
  await post(request, "api/lists", { name: PART, gameIds: [id.elm] });
});

test.afterAll(async ({ request }) => {
  for (const l of await lists(request)) if (l.name.includes(String(STAMP))) await request.delete(`api/lists/${l.id}`, { headers: H });
  for (const n of [...NAMES, ...PICKS]) if (id[n]) await request.delete(`api/games/${id[n]}`, { headers: H });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("gt-e2e-style")) localStorage.setItem("gt-style", "classic");
  });
});

test("a wishlist game says Wishlist on a list", async ({ page }) => {
  await page.goto(`lists?list=${listId}`);
  await expect(items(page)).toHaveCount(4);
  const dune = items(page).filter({ hasText: title("dune") });
  await expect(dune).toContainText("Wishlist");
  await expect(dune).not.toContainText("Backlog");
  await expect(items(page).filter({ hasText: title("cedar") })).toContainText("Backlog");
});

test("add several games from the selection bar: half ticks, one change each way, a new list", async ({ page, request }) => {
  await findPicks(page);
  for (const n of PICKS) await row(page, n).getByRole("checkbox").check();
  const bar = page.getByRole("region", { name: "Edit selected rows" });
  await bar.getByRole("button", { name: "Add to list" }).click();
  const dlg = page.getByRole("dialog", { name: "Add to list" });
  await expect(dlg).toContainText("3 games");
  const part = dlg.getByRole("checkbox", { name: PART });
  await expect(part).not.toBeChecked();
  await expect(part).toBeChecked({ indeterminate: true });
  await expect(part).toHaveAccessibleDescription("1 of 3 on it");
  await expect(dlg.getByRole("checkbox", { name: LIST })).not.toBeChecked();

  await part.click();
  await expect(toast(page, `Added 2 games to ${PART}.`)).toBeVisible();
  await expect.poll(async () => (await orderOf(request, PART)).join()).toBe("elm,fern,gorse");

  await part.click(); // all three are on it now, so this takes them off
  const removed = toast(page, `Removed 3 games from ${PART}.`);
  await expect(removed).toBeVisible();
  await expect.poll(async () => (await orderOf(request, PART)).length).toBe(0);
  await dlg.getByRole("button", { name: "Done" }).click();
  await removed.getByRole("button", { name: "Undo" }).click(); // one undo brings all three back
  await expect.poll(async () => (await orderOf(request, PART)).join()).toBe("elm,fern,gorse");

  await bar.getByRole("button", { name: "Add to list" }).click();
  await expect(part).toBeChecked();
  await dlg.getByLabel("New list").fill(MADE);
  await dlg.getByRole("button", { name: "Make list" }).click();
  await expect.poll(async () => (await lists(request)).find((l) => l.name === MADE)?.gameIds.length).toBe(3);

  await dlg.getByRole("button", { name: "Done" }).click();
  await expect(dlg).toBeHidden();
  await expect(bar).toContainText("3 selected"); // the selection stays
  await expect(bar.getByRole("button", { name: "Add to list" })).toBeFocused();
});

test("right-click: the selection from a selected row, one game from any other", async ({ page }) => {
  await findPicks(page);
  await row(page, "elm").getByRole("checkbox").check();
  await row(page, "fern").getByRole("checkbox").check();
  const menu = page.getByRole("menu", { name: /^Actions for / });
  await row(page, "elm").click({ button: "right", position: { x: 80, y: 12 } });
  await menu.getByRole("menuitem", { name: "Add 2 games to list…" }).click();
  const dlg = page.getByRole("dialog", { name: "Add to list" });
  await expect(dlg).toContainText("2 games");
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await page.waitForTimeout(900); // a second menu within 0.8s is taken for the same long press
  await row(page, "gorse").click({ button: "right", position: { x: 80, y: 12 } });
  await expect(menu.getByRole("menuitem", { name: "Add to list…" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^Add \d+ games/ })).toHaveCount(0);
});

test("views of a list: covers and details, sorting, filtering and moving", async ({ page, request }) => {
  await page.goto(`lists?list=${listId}`);
  await expect(page.getByText("1 of 4 finished")).toBeVisible();

  await view(page, "Covers").click();
  await expect(view(page, "Covers")).toHaveAttribute("aria-pressed", "true");
  await expect(items(page)).toHaveCount(4);
  expect(await titles(page)).toEqual(names("amber", "basil", "cedar", "dune"));
  await expect(page.getByRole("button", { name: `${title("amber")}, Completed, scored 9 out of 10` })).toBeVisible();

  // The arrow keys move a game, and the number badges follow.
  await page.getByRole("switch", { name: "Numbered" }).click();
  await grip(page, "dune").focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await orderOf(request, LIST)).join()).toBe("amber,basil,dune,cedar");
  await expect(grip(page, "dune")).toBeFocused();
  await expect(items(page).locator(".lst-cnum")).toHaveText(["1", "2", "3", "4"]);

  await view(page, "Details").click();
  await expect(items(page)).toHaveCount(4);
  await expect(items(page).nth(2)).toContainText("Wishlist");
  await grip(page, "dune").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await orderOf(request, LIST)).join()).toBe("amber,basil,cedar,dune");

  // Sorted or filtered, nothing can be moved, and each game keeps its number.
  const sort = page.getByRole("combobox", { name: "Sort" });
  await pickOption(page, sort, "Score");
  expect((await titles(page))[0]).toBe(title("amber"));
  await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);
  await expect(page.getByText("To move games, sort by Your order and show all statuses.")).toBeVisible();
  await pickOption(page, sort, "Title");
  expect(await titles(page)).toEqual(names("amber", "basil", "cedar", "dune"));
  await pickOption(page, sort, "Your order");
  await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(4);

  const status = page.getByRole("combobox", { name: "Status" });
  await pickOption(page, status, "Wishlist");
  expect(await titles(page)).toEqual(names("dune"));
  await expect(items(page).locator(".lst-num")).toHaveText(["4"]);
  await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);
  await expect(page.getByText("1 of 4 finished")).toBeVisible();
  await pickOption(page, status, "Now playing");
  expect(await titles(page)).toEqual(names("basil"));
  await pickOption(page, status, "All statuses");

  // Opening a game and removing it work here too.
  await items(page).first().locator(".lst-open").click();
  await expect(page).toHaveURL(new RegExp(`game=${id.amber}`));
  await page.getByRole("button", { name: "Close game details" }).click();
  await expect(page).not.toHaveURL(/game=/);
  await view(page, "Covers").click();
  await page.reload();
  await expect(view(page, "Covers")).toHaveAttribute("aria-pressed", "true"); // remembered
  await items(page).filter({ hasText: title("cedar") }).hover();
  await page.getByRole("button", { name: `Remove ${title("cedar")} from this list` }).click();
  await expect(items(page)).toHaveCount(3);
  await toast(page, `Removed ${title("cedar")} from the list.`).getByRole("button", { name: "Undo" }).click();
  await expect(items(page)).toHaveCount(4);
  await view(page, "List").click();
});

test("dragging a cover changes your order", async ({ page, request }) => {
  await page.goto(`lists?list=${listId}`);
  await view(page, "Covers").click();
  await expect(items(page).locator(".cw-art")).toHaveCount(4);
  await items(page).first().hover();
  const from = (await grip(page, "amber").boundingBox())!;
  const to = (await items(page).nth(2).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width * 0.75, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await orderOf(request, LIST)).join()).toBe("basil,cedar,amber,dune");
});

test("the lists themselves can be rows", async ({ page }) => {
  await page.goto("lists");
  const all = page.getByRole("list", { name: "Your lists" });
  await view(page, "Rows").click();
  await expect(all).toHaveClass(/lst-rows/);
  await expect(all.getByRole("link", { name: new RegExp(LIST) })).toBeVisible();
  await page.reload();
  await expect(view(page, "Rows")).toHaveAttribute("aria-pressed", "true");
  await view(page, "Cards").click();
  await expect(all).toHaveClass(/lst-cards/);
});

test("phone width: every view fits, and the controls can be reached", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`lists?list=${listId}`);
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  for (const v of ["List", "Covers", "Details"]) {
    await view(page, v).click();
    await expect(items(page)).toHaveCount(4);
    await fits();
    await expect(page.getByRole("button", { name: `Remove ${title("basil")} from this list` })).toBeVisible();
  }
  await page.goto("lists");
  await view(page, "Rows").click();
  await fits();
});
