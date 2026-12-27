/**
 * Round 64: fixes. Saved view chips turn on and off (deleting is in the View menu, with Undo), Mastered starts ticked only
 * when the achievements bear it out, a finished game's review is on its Overview, search opens empty and the backup
 * wording. Makes its own games and removes them.
 */
import { expect, test, type Page } from "@playwright/test";
import { openFilters, openView } from "./backlog-helpers.ts";

const H = { "x-gt-client": "e2e" };
const stamp = `Zz e2e r64 ${Date.now() % 1_000_000}`;
let n = 0;

type G = { id: number; title: string };

test.afterEach(async ({ page }) => {
  const mine = (await (await page.request.get("api/games", { params: { q: stamp } })).json()) as G[];
  for (const g of mine) await page.request.delete(`api/games/${g.id}`, { headers: H });
  await page.request.put("api/settings", { headers: H, data: { backlog: { views: null } } });
});

async function add(page: Page, data: object = {}) {
  const title = `${stamp} ${++n}`;
  const res = await page.request.post("api/games", { headers: H, data: { title, platform: "PC", owned: true, ...data } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return { id: (await res.json()).result.id as number, title };
}

async function achievements(page: Page, gameId: number, unlocked: number, all: number) {
  for (let i = 1; i <= all; i++) {
    const res = await page.request.post("api/achievements", { headers: H, data: { gameId, name: `Zz ach ${i}`, status: i <= unlocked ? "Unlocked" : "Locked" } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
}

async function complete(page: Page, id: number, data: object) {
  const res = await page.request.post(`api/games/${id}/complete`, { headers: H, data });
  expect(res.ok(), await res.text()).toBeTruthy();
}

test("saved view chips: on while applied, off again on a second press or a change by hand", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await add(page);
  await page.goto("backlog");
  const chips = page.getByRole("group", { name: "Saved views" });
  const chip = chips.getByRole("button", { name: "Switch only", exact: true });
  const under = chips.getByRole("button", { name: "Under 10h", exact: true });
  const owned = page.getByRole("button", { name: /^Owned/ }).first();
  const platform = page.getByRole("button", { name: "Remove Platform filter" });
  const length = page.getByRole("button", { name: "Remove Length filter" });
  // "Owned" is in the filters panel, which stays open beside the chips.
  await openFilters(page);
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  // No cross on a chip any more.
  await expect(chips.getByRole("button", { name: /^Remove saved view/ })).toHaveCount(0);

  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(owned).toHaveAttribute("aria-pressed", "false");
  await expect(platform).toBeVisible();
  // Another view takes over; pressing it again goes back to what was there before either.
  await under.click();
  await expect(under).toHaveAttribute("aria-pressed", "true");
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(platform).toHaveCount(0);
  await expect(length).toBeVisible();
  await under.click();
  await expect(under).toHaveAttribute("aria-pressed", "false");
  await expect(owned).toHaveAttribute("aria-pressed", "true");
  await expect(length).toHaveCount(0);
  await expect(platform).toHaveCount(0);

  // What was typed before a view comes back after it.
  const search = page.getByRole("searchbox", { name: "Search backlog titles" });
  await search.fill(stamp);
  await chip.click();
  await expect(search).toHaveValue("");
  await chip.click();
  await expect(search).toHaveValue(stamp);

  // A filter changed by hand turns the chip off and leaves the change alone.
  await chip.click();
  await search.fill("x");
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(platform).toBeVisible();
  await chip.click();
  await platform.click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
});

test("a deleted view comes back with Undo", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await add(page);
  await page.goto("backlog");
  const chips = page.getByRole("group", { name: "Saved views" });
  const chip = chips.getByRole("button", { name: "Switch only", exact: true });
  await expect(chip).toBeVisible();
  await (await openView(page)).getByRole("button", { name: "Rename or delete views…" }).click();
  await page.getByRole("button", { name: "Delete view Switch only" }).click();
  const gone = page.locator(".toast", { hasText: 'Deleted view "Switch only".' });
  await expect(gone).toBeVisible();
  await expect(chip).toHaveCount(0);
  await gone.getByRole("button", { name: "Undo" }).click();
  await expect(chip).toBeVisible();
});

async function openFinish(page: Page, g: G) {
  await page.goto(`playing?game=${g.id}`);
  await page.getByRole("dialog", { name: g.title }).getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark complete" });
  await expect(dlg.getByLabel("Review")).toBeVisible();
  return dlg;
}

async function target100(page: Page, id: number) {
  const d = (await (await page.request.get(`api/games/${id}`)).json()) as { playthroughs: { id: number; active: boolean }[] };
  const res = await page.request.patch(`api/playthroughs/${d.playthroughs.find((p) => p.active)!.id}`, { headers: H, data: { target: "100%" } });
  expect(res.ok(), await res.text()).toBeTruthy();
}

test("Mastered starts ticked only when every achievement is unlocked", async ({ page }) => {
  const short = await add(page, { status: "playing" });
  await achievements(page, short.id, 1, 3);
  await target100(page, short.id);
  let dlg = await openFinish(page, short);
  await expect(dlg.getByText("1 of 3 achievements unlocked")).toBeVisible();
  const box = dlg.getByLabel("Mastered (100%)");
  await expect(box).not.toBeChecked();
  // Your own tick is what gets saved.
  await box.check();
  await expect(box).toBeChecked();

  const all = await add(page, { status: "playing" });
  await achievements(page, all.id, 2, 2);
  dlg = await openFinish(page, all);
  await expect(dlg.getByLabel("Mastered (100%)")).toBeChecked();
  await expect(dlg.getByText(/achievements unlocked/)).toHaveCount(0);

  const none = await add(page, { status: "playing" });
  await target100(page, none.id);
  dlg = await openFinish(page, none);
  await expect(dlg.getByLabel("Mastered (100%)")).not.toBeChecked();
  await expect(dlg.getByText(/achievements? unlocked/)).toHaveCount(0);
});

test("carried on for 100% with achievements still locked: not ticked", async ({ page }) => {
  const g = await add(page, { status: "playing" });
  await achievements(page, g.id, 1, 2);
  await complete(page, g.id, { score: 7 });
  expect((await page.request.post(`api/games/${g.id}/continue-100`, { headers: H, data: {} })).ok()).toBeTruthy();
  const dlg = await openFinish(page, g);
  // The earlier finish is filled in, so the run has been read.
  await expect(dlg.getByRole("button", { name: "7", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dlg.getByLabel("Mastered (100%)")).not.toBeChecked();
  await expect(dlg.getByText("1 of 2 achievements unlocked")).toBeVisible();
});

test("a finished game's review is on its Overview, long ones clamped", async ({ page }) => {
  const long = await add(page, { status: "playing" });
  const text = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a long review.`).join("\n");
  await complete(page, long.id, { score: 9, notes: text });
  await page.goto(`completed?game=${long.id}`);
  let win = page.getByRole("dialog", { name: long.title });
  const review = win.getByRole("region", { name: "Review" });
  await expect(review).toContainText("Line 1 of a long review.");
  const body = review.locator("p");
  const height = () => body.evaluate((el) => el.getBoundingClientRect().height);
  const clamped = await height();
  const more = review.getByRole("button", { name: "Show more" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(review.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  expect(await height()).toBeGreaterThan(clamped * 2);
  await win.getByRole("tab", { name: "Edit" }).click();
  await expect(win.getByLabel("Review", { exact: true })).toHaveValue(text);

  const brief = await add(page, { status: "playing" });
  await complete(page, brief.id, { notes: "Short and good." });
  await page.goto(`completed?game=${brief.id}`);
  win = page.getByRole("dialog", { name: brief.title });
  await expect(win.getByRole("region", { name: "Review" })).toContainText("Short and good.");
  await expect(win.getByRole("button", { name: "Show more" })).toHaveCount(0);
});

test("search opens empty every time", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  const box = page.getByRole("combobox", { name: "Search" });
  for (const close of ["Escape", "Control+k"]) {
    await page.keyboard.press("Control+k");
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("");
    await box.fill("backup");
    await expect(page.getByRole("option", { name: /Backup and export/ })).toBeVisible();
    await page.keyboard.press(close);
    await expect(box).toBeHidden();
  }
  await page.keyboard.press("Control+k");
  await expect(box).toHaveValue("");
});

test("backing up is called backing up, spreadsheets are Export CSV", async ({ page }) => {
  await page.goto("settings#backup");
  await expect(page.getByRole("link", { name: "Back up data", exact: true })).toHaveAttribute("href", /\/api\/backup$/);
  await expect(page.getByRole("link", { name: "Back up everything", exact: true })).toHaveAttribute("href", /\/api\/export\.zip$/);
  await page.goto("activity");
  await expect(page.getByRole("button", { name: "Export CSV" }).or(page.getByRole("link", { name: "Export CSV" }))).toBeVisible();
});
