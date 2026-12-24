/** Round 45: your own lists and the best-of ranking. Makes its own games and lists and removes them. */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

test.use({ viewport: { width: 1280, height: 900 } });
test.describe.configure({ mode: "serial" });

const H = { "x-gt-client": "e2e" };
const STAMP = Date.now();
const YEAR = 2003;
const GENRE = `Zz Genre ${STAMP}`;
const LIST = `Zz e2e list ${STAMP}`;
const SECOND = `Zz e2e second ${STAMP}`;
const BEST = `Best ${GENRE} games of ${YEAR}`;
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;

const NAMES = ["amber", "basil", "cedar", "dune"] as const;
type Name = (typeof NAMES)[number];
const title = (n: Name) => `Zz e2e lists ${n} ${STAMP}`;
const id = {} as Record<Name, number>;
let listId = 0;

async function post(request: APIRequestContext, path: string, data: object) {
  const res = await request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return res.json();
}
type List = { id: number; name: string; numbered: boolean; gameIds: number[] };
const lists = async (request: APIRequestContext) => (await (await request.get("api/lists")).json()) as List[];
const named = async (request: APIRequestContext, name: string) => (await lists(request)).find((l) => l.name === name);
const orderOf = async (request: APIRequestContext) => (await named(request, LIST))!.gameIds.map((g) => NAMES.find((n) => id[n] === g));

const toast = (page: Page, text: string) => page.locator(".toasts .toast").filter({ hasText: text });
const rows = (page: Page, list = LIST) => page.getByRole("list", { name: list }).getByRole("listitem");
const titles = (page: Page) => rows(page).locator(".lst-title").allInnerTexts();
const grip = (page: Page, n: Name) => page.getByRole("button", { name: new RegExp(`^Move ${title(n)},`) });

// The lists themselves, as cards on the overview.
const cards = (page: Page) => page.getByRole("list", { name: "Your lists" }).getByRole("listitem");
const cardNames = (page: Page) => cards(page).locator(".lst-name").allInnerTexts();
const savedNames = async (request: APIRequestContext) => (await lists(request)).map((l) => l.name);
const listGrip = (page: Page, list: string) => page.getByRole("button", { name: new RegExp(`^Move ${list},`) });
const movedTo = (names: string[], name: string, to: number) => {
  const next = names.filter((n) => n !== name);
  next.splice(to, 0, name);
  return next;
};

test.beforeAll(async ({ request }) => {
  for (const n of NAMES) id[n] = (await post(request, "api/games", { title: title(n), ...(n === "dune" ? {} : { genre: GENRE }) })).result.id as number;
  await post(request, `api/games/${id.amber}/complete`, { startedOn: null, completedOn: `${YEAR}-03-01`, score: 9 });
  await post(request, `api/games/${id.basil}/complete`, { startedOn: null, completedOn: `${YEAR}-04-01`, score: 7 });
  await post(request, `api/games/${id.cedar}/complete`, { startedOn: null, completedOn: `${YEAR}-05-01` });
});

test.afterAll(async ({ request }) => {
  for (const l of await lists(request)) if (l.name.includes(String(STAMP))) await request.delete(`api/lists/${l.id}`, { headers: H });
  for (const n of NAMES) if (id[n]) await request.delete(`api/games/${id[n]}`, { headers: H });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("gt-e2e-style")) localStorage.setItem("gt-style", "classic");
  });
});

test("make a list, add games by search, number it and edit its note", async ({ page, request }) => {
  await page.goto("./");
  await page.getByRole("navigation").getByRole("link", { name: /^Lists/ }).first().click();
  await expect(page.getByRole("heading", { name: "Lists", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "New list" }).click();
  const dlg = page.getByRole("dialog", { name: "New list" });
  await expect(dlg.getByRole("button", { name: "Make list" })).toBeDisabled();
  await dlg.getByLabel("Name").fill(LIST);
  await dlg.getByLabel("Note (optional)").fill("Made up for a test.");
  await dlg.getByRole("button", { name: "Make list" }).click();
  await expect(page.getByRole("heading", { name: LIST, level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/lists\?list=\d+/);
  listId = Number(new URL(page.url()).searchParams.get("list"));
  await expect(page.getByText("Nothing on this list yet")).toBeVisible();

  const search = page.getByRole("combobox", { name: "Add a game" });
  for (const n of ["amber", "basil", "cedar"] as const) {
    await search.fill(title(n));
    await page.getByRole("option", { name: title(n) }).click();
    await expect(rows(page).filter({ hasText: title(n) })).toBeVisible();
  }
  expect(await titles(page)).toEqual([title("amber"), title("basil"), title("cedar")]);
  // A game already on the list is not offered again.
  await search.fill(title("amber"));
  await expect(page.getByRole("option")).toHaveCount(0);
  await search.press("Escape");
  await expect(rows(page).first()).toContainText("9/10");
  await expect(rows(page).last()).toContainText("Not scored");

  await expect(page.locator(".lst-items .lst-num")).toHaveCount(0);
  await page.getByRole("switch", { name: "Numbered" }).check();
  await expect(page.locator(".lst-items .lst-num")).toHaveText(["1", "2", "3"]);
  await expect.poll(async () => (await named(request, LIST))!.numbered).toBe(true);

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit list" });
  await edit.getByLabel("Note (optional)").fill("A better note.");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("A better note.")).toBeVisible();

  // Clicking a game opens the usual details.
  await rows(page).first().locator(".lst-open").click();
  await expect(page.locator("aside.drawer")).toContainText(title("amber"));
});

test("add from the right-click menu, and from a game's details", async ({ page, request }) => {
  await page.goto("backlog");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(title("dune"));
  const row = page.locator(`tbody tr[data-game-id="${id.dune}"]`);
  await row.click({ button: "right", position: { x: 40, y: 12 } });
  await page.getByRole("menu", { name: /^Actions for / }).getByRole("menuitem", { name: "Add to list…" }).click();
  let dlg = page.getByRole("dialog", { name: "Add to list" });
  const box = dlg.getByRole("checkbox", { name: LIST });
  await expect(box).not.toBeChecked();
  await box.check();
  await expect.poll(() => orderOf(request)).toEqual(["amber", "basil", "cedar", "dune"]);
  await expect(box).toBeChecked();
  // A new list made here starts with the game on it.
  await dlg.getByLabel("New list").fill(SECOND);
  await dlg.getByLabel("New list").press("Enter");
  await expect(dlg.getByRole("checkbox", { name: SECOND })).toBeChecked();
  await dlg.getByRole("button", { name: "Done" }).click();
  await expect(dlg).toBeHidden();
  expect((await named(request, SECOND))!.gameIds).toEqual([id.dune]);

  await page.goto(`backlog?game=${id.dune}`);
  const drawer = page.getByRole("dialog").filter({ hasText: title("dune") });
  await drawer.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Add to list" }).click();
  dlg = page.getByRole("dialog", { name: "Add to list" });
  await expect(dlg.getByRole("checkbox", { name: LIST })).toBeChecked();
  const two = dlg.getByRole("checkbox", { name: SECOND });
  await two.uncheck();
  await expect.poll(async () => (await named(request, SECOND))!.gameIds).toEqual([]);
  await two.check();
  await expect.poll(async () => (await named(request, SECOND))!.gameIds).toEqual([id.dune]);
  // Esc closes the dialog and leaves the details open.
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await expect(drawer).toBeVisible();
});

test("reorder with the keyboard and by dragging, remove and undo", async ({ page, request }) => {
  await page.goto(`lists?list=${listId}`);
  await expect(rows(page)).toHaveCount(4);

  await grip(page, "dune").focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => orderOf(request)).toEqual(["amber", "dune", "basil", "cedar"]);
  await expect(grip(page, "dune")).toBeFocused();
  await page.keyboard.press("Home");
  await expect.poll(() => orderOf(request)).toEqual(["dune", "amber", "basil", "cedar"]);
  await expect(grip(page, "dune")).toBeFocused();
  await page.reload();
  await expect(rows(page).first()).toContainText(title("dune"));

  // Hovering waits until the grip really is under the pointer (the page is still fading in after the reload).
  await grip(page, "dune").hover();
  const from = (await grip(page, "dune").boundingBox())!;
  const to = (await rows(page).last().boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height - 4, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => orderOf(request)).toEqual(["amber", "basil", "cedar", "dune"]);
  await expect.poll(() => titles(page)).toEqual(NAMES.map(title));

  await page.getByRole("button", { name: `Remove ${title("basil")} from this list` }).click();
  await expect(rows(page)).toHaveCount(3);
  await toast(page, "Removed").getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect.poll(() => orderOf(request)).toEqual(["amber", "basil", "cedar", "dune"]);
});

test("best of: by year and genre, saved as a list, then deleted and brought back", async ({ page, request }) => {
  await page.goto("lists");
  await page.getByRole("combobox", { name: "Year" }).click();
  await page.getByRole("option", { name: String(YEAR), exact: true }).click();
  await page.getByRole("combobox", { name: "Genre" }).click();
  await page.getByRole("option", { name: GENRE, exact: true }).click();
  const ranks = page.getByRole("list", { name: BEST }).getByRole("listitem");
  await expect(ranks).toHaveCount(2); // the unscored one is left out
  await expect(ranks.first()).toContainText(title("amber"));
  await expect(ranks.first()).toContainText("9/10");
  await expect(ranks.last()).toContainText(title("basil"));

  await page.getByRole("button", { name: "Save as a list" }).click();
  await expect(page.getByRole("heading", { name: BEST, level: 1 })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Numbered" })).toBeChecked();
  await expect(rows(page, BEST)).toHaveCount(2);
  expect((await named(request, BEST))!.gameIds).toEqual([id.amber, id.basil]);

  await page.getByRole("button", { name: "Delete list" }).click();
  const dlg = page.getByRole("dialog", { name: `Delete ${BEST}?` });
  await expect(dlg).toContainText("games stay in the tracker");
  await dlg.getByRole("button", { name: "Delete list" }).click();
  await expect(page).toHaveURL(/\/lists$/);
  const card = page.getByRole("link", { name: new RegExp(`^${BEST}`) });
  await expect(card).toHaveCount(0);
  await toast(page, "Deleted the list").getByRole("button", { name: "Undo" }).click();
  await expect(card).toBeVisible();
  await expect(card).toContainText("2 games");

  // Undoing the change that made a list, while looking at it, says so instead of showing the old copy.
  await page.getByRole("button", { name: "New list" }).click();
  const make = page.getByRole("dialog", { name: "New list" });
  await make.getByLabel("Name").fill(`Zz e2e undone ${STAMP}`);
  await make.getByRole("button", { name: "Make list" }).click();
  await expect(page.getByRole("heading", { name: `Zz e2e undone ${STAMP}`, level: 1 })).toBeVisible();
  await toast(page, "Made the list").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("This list is gone")).toBeVisible();
});

test("Lists fits every look on desktop and phone", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("gt-e2e-style", "1"));
  for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    for (const look of LOOKS) {
      for (const path of ["lists", `lists?list=${listId}`]) {
        await page.goto(path);
        await page.evaluate((l) => localStorage.setItem("gt-style", l), look);
        await page.reload();
        await expect(page.locator(path === "lists" ? ".lst-cards" : ".lst-items")).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-style", look);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${look} ${path} at ${size.width}`).toBeLessThanOrEqual(size.width);
      }
    }
  }
});

test("reorder the lists themselves: keyboard, Undo, reload and Add to list", async ({ page, request }) => {
  for (const x of ["one", "two", "three"]) await post(request, "api/lists", { name: `Zz e2e grid ${x} ${STAMP}` });
  const start = await savedNames(request);
  const n = start.length;
  expect(n).toBeGreaterThanOrEqual(6); // enough to wrap onto a second row
  const last = start[n - 1]!;
  await page.goto("lists");
  await expect(cards(page)).toHaveCount(n);
  expect(await cardNames(page)).toEqual(start);

  // The same keys as for the games inside a list: the arrows move one place, Home and End go to the ends.
  await listGrip(page, last).focus();
  for (const [key, to] of [["ArrowLeft", n - 2], ["ArrowUp", n - 3], ["ArrowRight", n - 2], ["ArrowDown", n - 1], ["ArrowUp", n - 2], ["End", n - 1], ["Home", 0]] as const) {
    await page.keyboard.press(key);
    await expect.poll(() => savedNames(request), key).toEqual(movedTo(start, last, to));
    await expect(listGrip(page, last)).toBeFocused();
    await expect(page.locator(".lst-page [role=status]").filter({ hasText: "moved to" })).toHaveText(`${last} moved to position ${to + 1} of ${n}.`);
  }
  expect(await cardNames(page)).toEqual(movedTo(start, last, 0));

  // Only one move went to number 1, so this is the newest toast: undoing an older move is refused.
  await toast(page, `Moved ${last} to number 1.`).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => savedNames(request)).toEqual(start); // the move before it was End
  await expect.poll(() => cardNames(page)).toEqual(start);

  await listGrip(page, last).focus();
  await page.keyboard.press("Home");
  await expect.poll(() => savedNames(request)).toEqual(movedTo(start, last, 0));
  await page.reload();
  await expect(cards(page).first()).toContainText(last);
  expect(await cardNames(page)).toEqual(movedTo(start, last, 0));

  // "Add to list" offers them in the same order.
  await page.goto("backlog");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(title("dune"));
  await page.locator(`tbody tr[data-game-id="${id.dune}"]`).click({ button: "right", position: { x: 40, y: 12 } });
  await page.getByRole("menu", { name: /^Actions for / }).getByRole("menuitem", { name: "Add to list…" }).click();
  await expect(page.getByRole("dialog", { name: "Add to list" }).locator(".lst-ticks .check span")).toHaveText(movedTo(start, last, 0));
});

test("drag a list across the grid with the mouse; a failed save puts it back; a click still opens it", async ({ page, request }) => {
  await page.goto("lists");
  const start = await savedNames(request);
  await expect(cards(page)).toHaveCount(start.length);

  /** Holds the grip of `name` over the middle of the card in place `to`, without letting go. */
  const carry = async (name: string, to: number) => {
    await listGrip(page, name).hover(); // waits until the page has stopped moving
    const box = (await cards(page).nth(to).boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  };
  const places = await cards(page).evaluateAll((els) => els.map((e) => ({ x: e.getBoundingClientRect().x, y: e.getBoundingClientRect().y })));
  const far = places.findIndex((b) => b.y > places[0]!.y + 20 && b.x > places[0]!.x + 20); // second row, not the first column
  expect(far).toBeGreaterThan(0);

  await carry(start[0]!, far);
  await expect(cards(page).nth(far)).toHaveClass(/drop-after/);
  await page.mouse.up();
  const there = movedTo(start, start[0]!, far);
  await expect.poll(() => savedNames(request)).toEqual(there);
  await expect.poll(() => cardNames(page)).toEqual(there);
  await expect(page).toHaveURL(/\/lists$/);

  await carry(start[0]!, 1);
  await expect(cards(page).nth(1)).toHaveClass(/drop-before/);
  await page.mouse.up();
  await expect.poll(() => savedNames(request)).toEqual(movedTo(there, start[0]!, 1));
  const before = movedTo(there, start[0]!, 1);
  await expect.poll(() => cardNames(page)).toEqual(before);

  // The empty rest of the last row means the end.
  await listGrip(page, before[0]!).hover();
  const end = (await cards(page).last().boundingBox())!;
  const wide = (await page.locator(".lst-cards").boundingBox())!;
  expect(wide.x + wide.width - (end.x + end.width), "there is room after the last card").toBeGreaterThan(40);
  await page.mouse.down();
  await page.mouse.move(wide.x + wide.width - 10, end.y + end.height / 2, { steps: 12 });
  await page.mouse.up();
  const ended = movedTo(before, before[0]!, before.length - 1);
  await expect.poll(() => savedNames(request)).toEqual(ended);

  // The new order shows at once, and goes back when saving fails.
  let fail = () => {};
  const held = new Promise<void>((resolve) => (fail = resolve));
  await page.route("**/api/lists/order", async (route) => {
    await held;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { message: "Could not save the order.", code: "internal" } }) });
  });
  await listGrip(page, ended[0]!).focus();
  await page.keyboard.press("End");
  await expect.poll(() => cardNames(page)).toEqual(movedTo(ended, ended[0]!, ended.length - 1));
  fail();
  await expect(page.locator(".toasts .toast.error")).toContainText("Could not save the order.");
  await expect.poll(() => cardNames(page)).toEqual(ended);
  expect(await savedNames(request)).toEqual(ended);

  await page.getByRole("link", { name: new RegExp(`^${LIST}`) }).click();
  await expect(page.getByRole("heading", { name: LIST, level: 1 })).toBeVisible();
});

test("with one list there is no grip", async ({ page }) => {
  await page.route("**/api/lists", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: ((await res.json()) as List[]).slice(0, 1) });
  });
  await page.goto("lists");
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator(".lst-cards .lst-grip")).toHaveCount(0);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("Lists is under More, and the targets are big enough to tap", async ({ page }) => {
    await page.goto("./");
    const bar = page.getByRole("navigation", { name: "Sections" });
    await bar.getByRole("button", { name: "More", exact: true }).tap();
    await page.getByRole("menu", { name: "More sections" }).getByRole("menuitem", { name: "Lists" }).tap();
    await expect(page.getByRole("heading", { name: "Lists", level: 1 })).toBeVisible();
    await page.getByRole("link", { name: new RegExp(`^${LIST}`) }).tap();
    await expect(rows(page)).toHaveCount(4);
    for (const target of [grip(page, "amber"), rows(page).first().locator(".lst-open")]) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.getByRole("combobox", { name: "Add a game" }).evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
  });

  test("list cards: grips are big enough to tap, and a finger can drag one", async ({ page, request, browserName }) => {
    await page.goto("lists");
    const start = await savedNames(request);
    const grips = page.locator(".lst-cards .lst-grip");
    await expect(grips).toHaveCount(start.length);
    for (const g of [grips.first(), grips.last()]) {
      const box = (await g.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    test.skip(browserName !== "chromium", "a finger drag is sent through the Chrome protocol");

    await grips.first().hover(); // waits until the page has stopped fading in, or the finger would miss the grip
    const from = (await grips.first().boundingBox())!;
    const to = (await cards(page).nth(1).boundingBox())!;
    const a = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
    const b = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [a] });
    for (let i = 1; i <= 10; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 }] });
    await expect(cards(page).nth(1)).toHaveClass(/drop-after/);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => savedNames(request)).toEqual(movedTo(start, start[0]!, 1));
    await expect(page).toHaveURL(/\/lists$/);
  });
});
