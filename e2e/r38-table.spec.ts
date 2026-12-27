/**
 * Tables: the start button and row menu always inside the view (the actions column is pinned), and columns you can resize by
 * dragging, by double-click and from the keyboard. Makes its own "Zz e2e" games and removes them. Needs AUTH_MODE=none, or
 * E2E_PASSWORD.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openView } from "./backlog-helpers.ts";

test.use({ viewport: { width: 1440, height: 1200 }, serviceWorkers: "block" });

const WRITE = { "x-gt-client": "e2e" };
const STAMP = Date.now() % 1_000_000;
const NAME = `Zz e2e table ${STAMP}`;
const LENGTHS = [["Short", 120], ["Medium", 900], ["Long", 1800], ["Epic", 5400], ["Ongoing", null]] as const;
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
const WIDTHS = [1024, 1280, 1440, 1920];
let made: number[] = [];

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

async function add(page: Page, data: object) {
  const res = await page.request.post("api/games", { headers: WRITE, data });
  expect(res.ok(), await res.text()).toBeTruthy();
  const id = ((await res.json()) as { result: { id: number } }).result.id;
  made.push(id);
  return id;
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: WRITE });
});

const rows = (page: Page) => page.locator("table.sheet tbody tr[data-id]");

/**
 * One backlog game of every length, alone in the table view of the given look. `all` shows every column (Released,
 * Priority, Length, Pick and the others are off until chosen), for the tests that resize them.
 */
async function backlog(page: Page, look: (typeof LOOKS)[number] = "classic", density: "comfortable" | "compact" = "comfortable", all = false) {
  if (!made.length) for (const [name, min] of LENGTHS) await add(page, { title: `${NAME} ${name}`, owned: true, priority: "High", platform: "Linux", ...(min ? { hltbMainMin: min } : { ongoing: true }) });
  await page.evaluate(
    ([l, d, a]) => {
      localStorage.setItem("gt-style", l);
      localStorage.setItem("gt.backlog.view", "table");
      localStorage.setItem("gt.backlog.shelf", "0");
      localStorage.setItem("gt.backlog.density", d);
      localStorage.removeItem("gt.backlog.columns");
      if (a) {
        localStorage.setItem("gt.backlog.columns", JSON.stringify({ hidden: [], order: [] }));
        localStorage.setItem("gt.backlog.columns.next", "1");
      }
    },
    [look, density, all] as const,
  );
  await show(page);
  await expect(page.locator("html")).toHaveAttribute("data-style", look);
}

/** (Re)opens the backlog on this test's games only, without touching what is stored. */
async function show(page: Page) {
  await page.goto("backlog");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(NAME);
  await expect(rows(page)).toHaveCount(LENGTHS.length);
}

/** What is wrong with the start buttons and row menus, scrolled fully left or right: outside the cell or the view, or covered. */
const outside = (page: Page, toEnd: boolean, buttons = [".row-play", ".kebab"]) =>
  page.evaluate(
    ([end, sels]) => {
      const tw = document.querySelector<HTMLElement>(".tw")!;
      tw.scrollIntoView({ block: "start" });
      tw.scrollLeft = end ? tw.scrollWidth : 0;
      const view = tw.getBoundingClientRect();
      const out: string[] = [];
      for (const row of document.querySelectorAll("table.sheet tbody tr[data-id]"))
        for (const sel of sels) {
          const el = row.querySelector<HTMLElement>(sel)!;
          const c = el.getBoundingClientRect();
          const td = el.closest("td")!.getBoundingClientRect();
          const over = Math.max(c.right - td.right, td.left - c.left, c.right - (view.left + tw.clientWidth), view.left - c.left);
          if (over > 0.5) out.push(`${row.textContent?.slice(0, 40)} ${sel} out by ${Math.round(over)}px`);
          if (!el.contains(document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2))) out.push(`${row.textContent?.slice(0, 40)} ${sel} covered`);
        }
      return out;
    },
    [toEnd, buttons] as const,
  );

const sizes = (page: Page) => page.locator("table.sheet thead th[data-col]").evaluateAll((els) => Object.fromEntries(els.map((e) => [(e as HTMLElement).dataset.col!, (e as HTMLElement).offsetWidth])));
const stored = (page: Page, table = "backlog") => page.evaluate((t) => JSON.parse(localStorage.getItem(`gt.${t}.columns`) ?? "null") as { widths?: Record<string, number>; hidden?: string[] } | null, table);
const scrollable = (page: Page) => page.locator(".tw").evaluate((el) => el.scrollWidth - el.clientWidth);
const handle = (page: Page, header: string) => page.getByRole("separator", { name: `Resize ${header}`, exact: true });
const sorts = (page: Page) => page.locator("table.sheet thead th[aria-sort]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-sort")));

/** Presses on a point of the handle and moves by `dx`; the button stays down. */
async function grab(page: Page, on: Locator, dx: number) {
  await on.scrollIntoViewIfNeeded();
  // Nothing takes the pointer while a page transition is still running.
  await expect.poll(() => on.evaluate((el) => (({ x, y, width, height }) => el.contains(document.elementFromPoint(x + width / 2, y + height / 2)))(el.getBoundingClientRect()))).toBe(true);
  const box = (await on.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 6 });
}
async function drag(page: Page, on: Locator, dx: number) {
  await grab(page, on, dx);
  await page.mouse.up();
}

for (const look of LOOKS) {
  for (const density of ["comfortable", "compact"] as const) {
    test(`${look}, ${density}: start button and row menu stay inside the table at every width`, async ({ page }) => {
      test.setTimeout(90_000);
      await backlog(page, look, density, true);
      for (const name of ["Short", "Medium", "Long", "Epic", "Ongoing"]) await expect(page.locator("table.sheet tbody .lenp", { hasText: name })).toHaveCount(1);
      for (const lengthShown of [true, false]) {
        if (!lengthShown) {
          await page.setViewportSize({ width: 1440, height: 1200 });
          await (await openView(page)).getByRole("button", { name: "Choose columns…" }).click();
          await page.getByRole("menu", { name: "Choose columns" }).getByRole("checkbox", { name: "Length" }).uncheck();
          await page.keyboard.press("Escape");
          await expect(page.getByRole("columnheader", { name: "Length" })).toHaveCount(0);
        }
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 1200 });
          for (const end of [false, true]) await expect.poll(() => outside(page, end), { message: `${width}px, scrolled ${end ? "right" : "left"}` }).toEqual([]);
          await rows(page).nth(2).getByRole("button", { name: /^Start playing / }).click();
          const dialog = page.getByRole("dialog", { name: "Start playing" });
          await expect(dialog).toBeVisible();
          await dialog.getByRole("button", { name: "Cancel" }).click();
          await expect(dialog).toBeHidden();
        }
      }
      // Dragging works in this look too.
      await page.locator(".tw").evaluate((el) => (el.scrollLeft = 0));
      const before = await sizes(page);
      await drag(page, handle(page, "Platform"), 40);
      await expect.poll(() => sizes(page)).toMatchObject({ platform: before.platform! + 40, priority: before.priority });
    });
  }
}

test("the start button is in every row, and P starts the keyboard row's game", async ({ page }) => {
  await backlog(page);
  await expect(rows(page).nth(1).getByRole("button", { name: /^Start playing / })).toHaveCSS("opacity", "1");
  await page.getByRole("region", { name: /^Backlog table/ }).focus();
  await page.keyboard.press("j");
  await page.keyboard.press("p");
  await expect(page.getByRole("dialog", { name: "Start playing" })).toBeVisible();
});

test("drag, double-click, reload and reset", async ({ page }) => {
  await backlog(page);
  const before = await sizes(page);
  const order = await sorts(page);
  const platform = handle(page, "Platform");
  await expect(platform).toHaveAttribute("aria-orientation", "vertical");
  await expect(platform).toHaveAttribute("aria-valuenow", String(before.platform));
  await expect(platform).toHaveCSS("cursor", "col-resize");

  // Nothing is saved until release, and nothing else changes width.
  await grab(page, platform, 60);
  await expect.poll(() => sizes(page)).toEqual({ ...before, platform: before.platform! + 60 });
  expect(await stored(page)).toBeNull();
  await expect(page.locator("th.rz-on")).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(async () => (await stored(page))?.widths).toEqual({ platform: before.platform! + 60 });
  await expect(page.locator("th.rz-on")).toHaveCount(0);
  await expect(platform).toHaveAttribute("aria-valuenow", String(before.platform! + 60));
  expect(await sizes(page)).toEqual({ ...before, platform: before.platform! + 60 });
  expect(await sorts(page)).toEqual(order);
  await expect(page.getByRole("menu")).toHaveCount(0);

  await show(page);
  await expect.poll(() => sizes(page)).toEqual({ ...before, platform: before.platform! + 60 });

  await platform.dblclick();
  await expect.poll(() => sizes(page)).toEqual(before);
  expect((await stored(page))?.widths).toBeUndefined();
  expect(await sorts(page)).toEqual(order);

  // The grab area reaches a few pixels into the next header.
  const edge = (await platform.boundingBox())!;
  await page.mouse.move(edge.x + edge.width + 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width + 26, edge.y + edge.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await sizes(page)).platform).toBe(before.platform! + 24);

  // A click that doesn't move saves nothing; Escape gives up a drag.
  await handle(page, "Main").click();
  expect((await stored(page))?.widths).toEqual({ platform: before.platform! + 24 });
  await grab(page, handle(page, "Main"), 80);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(async () => (await sizes(page)).main).toBe(before.main);
  expect((await stored(page))?.widths).toEqual({ platform: before.platform! + 24 });

  // The Columns popover's reset puts widths back too.
  await (await openView(page)).getByRole("button", { name: "Choose columns…" }).click();
  await page.getByRole("menu", { name: "Choose columns" }).getByRole("button", { name: "Reset to default" }).click();
  await page.keyboard.press("Escape");
  await expect.poll(() => sizes(page)).toEqual(before);
  expect((await stored(page))?.widths).toBeUndefined();
});

test("limits: the header stays whole, and broken stored widths are ignored", async ({ page }) => {
  await backlog(page, "classic", "comfortable", true);
  const before = await sizes(page);
  for (const header of ["Released", "Priority", "What next score", "Length", "Pick"]) {
    const h = handle(page, header);
    // Pick is no longer a frozen column: start from the left, or it can sit under the title.
    await page.locator(".tw").evaluate((el) => (el.scrollLeft = 0));
    await drag(page, h, -900);
    const th = page.locator("table.sheet thead th", { has: h });
    const min = Number(await h.getAttribute("aria-valuemin"));
    await expect.poll(() => th.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(min);
    // Every part of the header is still inside its column.
    expect(await th.evaluate((el) => [...el.querySelectorAll(".th-in > *")].every((c) => c.getBoundingClientRect().right <= el.getBoundingClientRect().right + 0.5)), header).toBe(true);
  }
  await drag(page, handle(page, "Platform"), 1200);
  await expect.poll(async () => (await sizes(page)).platform).toBe(640);
  for (const end of [false, true]) expect(await outside(page, end)).toEqual([]);

  await page.evaluate(() => localStorage.setItem("gt.backlog.columns", JSON.stringify({ hidden: [], order: [], widths: { platform: "wide", nothing: 300, year: -4 } })));
  await show(page);
  await expect.poll(() => sizes(page)).toEqual(before);
});

test("keyboard: arrows move the edge by 8px, Home and Enter reset", async ({ page }) => {
  await backlog(page);
  const before = await sizes(page);
  const order = await sorts(page);
  const platform = handle(page, "Platform");
  await platform.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await sizes(page)).platform).toBe(before.platform! + 8);
  await expect(platform).toBeFocused();
  await expect(platform).toHaveAttribute("aria-valuenow", String(before.platform! + 8));
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await sizes(page)).platform).toBe(before.platform! - 8);
  await page.keyboard.press("Home");
  await expect.poll(() => sizes(page)).toEqual(before);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect.poll(() => sizes(page)).toEqual(before);
  // None of those keys reached the table.
  await expect(page.locator("tbody tr.is-kb")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await sorts(page)).toEqual(order);
});

test("the title takes spare room, and the table scrolls when the columns outgrow it", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1200 });
  await backlog(page);
  const before = await sizes(page);
  expect(await scrollable(page)).toBe(0);

  // Narrower columns: the title grows by as much. (Linux has no filter button, so it has room to give.)
  await drag(page, handle(page, "Linux"), -30);
  await expect.poll(() => sizes(page)).toEqual({ ...before, linux: before.linux! - 30, title: before.title! + 30 });
  expect(await scrollable(page)).toBe(0);
  await handle(page, "Linux").dblclick();

  // Wider ones: the title keeps its width, the table scrolls and the actions stay.
  await drag(page, handle(page, "Platform"), 100);
  await expect.poll(() => sizes(page)).toEqual({ ...before, platform: before.platform! + 100 });
  expect(await scrollable(page)).toBe(100);
  for (const end of [false, true]) expect(await outside(page, end)).toEqual([]);
  await page.locator(".tw").evaluate((el) => (el.scrollLeft = 0));
  await handle(page, "Platform").dblclick();
  await expect.poll(() => sizes(page)).toEqual(before);

  // The title ("Game") itself: narrower leaves the room before the actions, and nothing else moves.
  await drag(page, handle(page, "Game"), -200);
  await expect.poll(() => sizes(page)).toEqual({ ...before, title: before.title! - 200 });
  expect(await scrollable(page)).toBe(0);
  for (const end of [false, true]) expect(await outside(page, end)).toEqual([]);
  const view = (await page.locator(".tw").boundingBox())!;
  const acts = (await page.locator("table.sheet thead th.fzr").boundingBox())!;
  expect(Math.round(view.x + view.width - (acts.x + acts.width))).toBeLessThanOrEqual(1);
  await show(page);
  await expect.poll(async () => (await sizes(page)).title).toBe(before.title! - 200);
  await handle(page, "Game").dblclick();
  await expect.poll(() => sizes(page)).toEqual(before);

  // A frozen column moves the title along with it.
  await drag(page, handle(page, "Next"), 40);
  await expect.poll(async () => (await sizes(page)).place).toBe(before.place! + 40);
  const place = (await page.locator('thead th[data-col="place"]').boundingBox())!;
  for (const cell of [page.locator('thead th[data-col="title"]'), rows(page).first().locator("td").nth(1)]) expect((await cell.boundingBox())!.x).toBeCloseTo(place.x + place.width, 0);
});

test("dragging the column next to the actions keeps its edge in sight", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1200 });
  await backlog(page, "classic", "comfortable", true);
  await page.locator(".tw").evaluate((el) => (el.scrollLeft = el.scrollWidth));
  const before = await sizes(page);
  await drag(page, handle(page, "Length"), 80);
  await expect.poll(async () => (await sizes(page)).length).toBe(before.length! + 80);
  const th = (await page.locator('thead th[data-col="length"]').boundingBox())!;
  const acts = (await page.locator("thead th.fzr").boundingBox())!;
  expect(th.x + th.width).toBeLessThanOrEqual(acts.x + 1);
});

test("wishlist: the row menu is pinned; completed: columns resize", async ({ page }) => {
  await add(page, { title: `${NAME} wished`, owned: false });
  const done = await add(page, { title: `${NAME} finished`, platform: "Linux" });
  for (const [path, data] of [["start", { target: "Main" }], ["complete", { score: 8 }]] as const) {
    const res = await page.request.post(`api/games/${done}/${path}`, { headers: WRITE, data });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.evaluate(() => {
    for (const k of ["wishlist", "completed"]) {
      localStorage.setItem(`gt.${k}.view`, "table");
      localStorage.removeItem(`gt.${k}.columns`);
    }
  });
  for (const look of LOOKS) {
    await page.evaluate((l) => localStorage.setItem("gt-style", l), look);
    await page.goto("wishlist");
    await expect(rows(page).first()).toBeVisible();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 1200 });
      for (const end of [false, true]) await expect.poll(() => outside(page, end, [".wl-more", ".kebab"]), { message: `${look} ${width}px` }).toEqual([]);
    }
  }

  await page.evaluate(() => {
    localStorage.setItem("gt-style", "classic");
    localStorage.setItem("gt.completed.carts", "0");
  });
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto("completed");
  const platform = handle(page, "Platform");
  await expect(platform).toBeVisible();
  const before = await sizes(page);
  await drag(page, platform, 50);
  await expect.poll(async () => (await sizes(page)).platform).toBe(before.platform! + 50);
  expect((await stored(page, "completed"))?.widths).toEqual({ platform: before.platform! + 50 });
  await page.reload();
  await expect.poll(async () => (await sizes(page)).platform).toBe(before.platform! + 50);
});

test("a phone shows cards, with no handles", async ({ page }) => {
  await add(page, { title: `${NAME} phone`, owned: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("backlog");
  await expect(page.locator("li.cr").first()).toBeVisible();
  await expect(page.getByRole("separator", { name: /^Resize / })).toHaveCount(0);
});
