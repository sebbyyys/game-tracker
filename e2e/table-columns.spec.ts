/**
 * Choosing table columns (hide, reorder, reset, remembered per table) and Export CSV on Backlog, Completed and Wishlist.
 * Read-only: only localStorage `gt.<table>.columns` changes.
 */
import { expect, test, type Page } from "@playwright/test";
import { openView } from "./backlog-helpers.ts";
import { readFileSync } from "node:fs";

async function open(page: Page, path: string, table: string) {
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
  await page.evaluate(([k]) => localStorage.removeItem(k!), [`gt.${table}.columns`, `gt.${table}.view`]);
  await page.evaluate(([k]) => localStorage.setItem(k!, "table"), [`gt.${table}.view`]);
  await page.goto(path);
  await expect(page.getByRole("table")).toBeVisible();
}

const headers = (page: Page) => page.locator("table.sheet thead th").evaluateAll((els) => els.map((e) => (e.textContent ?? "").replace(/[↑↓]/g, "").trim()).filter(Boolean));

/** On the Backlog, Columns and Export CSV are in the View menu. */
const inViewMenu = (page: Page) => page.url().includes("/backlog");

async function columnsMenu(page: Page) {
  if (inViewMenu(page)) await (await openView(page)).getByRole("button", { name: "Choose columns…" }).click();
  else await page.getByRole("button", { name: "Columns" }).click();
  const menu = page.getByRole("menu", { name: "Choose columns" });
  await expect(menu).toBeVisible();
  return menu;
}

/** Minimal CSV reader: quoted fields, doubled quotes, CRLF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"' && text[i + 1] === '"') (f += '"', i++);
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") (row.push(f), (f = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = "";
    } else f += c;
  }
  if (f || row.length) (row.push(f), rows.push(row));
  return rows;
}

test("completed: hide and reorder columns, remembered after reload, then reset", async ({ page }) => {
  await open(page, "completed", "completed");
  const before = await headers(page);
  // The last one: the menu keeps hidden columns in place, so hiding one between the two swapped below would take up the move.
  const hideName = before.at(-1)!;
  expect(before).toContain(hideName);

  let menu = await columnsMenu(page);
  // Title is fixed: shown, ticked and disabled.
  await expect(menu.getByRole("checkbox", { name: "Title (always shown)" })).toBeDisabled();
  await menu.getByRole("checkbox", { name: hideName }).uncheck();
  await expect.poll(() => headers(page)).not.toContain(hideName);

  // Move the first movable column down one place.
  const movable = before.filter((h) => h !== "Title" && h !== hideName);
  const first = movable[0]!;
  await menu.getByRole("button", { name: `Move ${first} down` }).click();
  await expect(menu.getByRole("button", { name: `Move ${first} down` })).toBeFocused();
  await page.keyboard.press("Escape");
  const expected = [...movable];
  [expected[0], expected[1]] = [expected[1]!, expected[0]!];
  await expect.poll(async () => (await headers(page)).filter((h) => h !== "Title")).toEqual(expected);

  await page.reload();
  await expect(page.getByRole("table")).toBeVisible();
  await expect.poll(async () => (await headers(page)).filter((h) => h !== "Title")).toEqual(expected);
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem("gt.completed.columns") ?? "null"));
  expect(stored.hidden).toContain(hideName === "Pace vs HLTB" ? "pace" : stored.hidden[0]);

  menu = await columnsMenu(page);
  await menu.getByRole("button", { name: "Reset to default" }).click();
  await expect.poll(() => headers(page)).toEqual(before);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByRole("table")).toBeVisible();
  expect(await headers(page)).toEqual(before);
});

test("a broken saved value falls back to the default columns", async ({ page }) => {
  await open(page, "completed", "completed");
  const before = await headers(page);
  await page.evaluate(() => localStorage.setItem("gt.completed.columns", "{nope"));
  await page.reload();
  await expect(page.getByRole("table")).toBeVisible();
  expect(await headers(page)).toEqual(before);
});

for (const [path, table, label] of [
  ["backlog", "backlog", "Backlog"],
  ["completed", "completed", "Completed"],
  ["wishlist", "wishlist", "Wishlist"],
] as const) {
  test(`${label}: Export CSV matches the rows and columns on screen`, async ({ page }) => {
    await open(page, path, table);
    const exportBtn = page.getByRole("button", { name: "Export CSV" });
    if (path !== "backlog" && !(await exportBtn.isEnabled())) test.skip(true, `${label} has no rows to export`);
    // Hide one column first, so the export has to follow the screen.
    const shown = await headers(page);
    // "Next" and the title ("Game" on the Backlog) are always shown.
    const hide = shown.find((h) => !["Title", "Game", "Next", "Pick"].includes(h))!;
    const menu = await columnsMenu(page);
    await menu.getByRole("checkbox", { name: hide }).uncheck();
    await page.keyboard.press("Escape");
    await expect.poll(() => headers(page)).not.toContain(hide);

    if (path === "backlog") await openView(page);
    const [download] = await Promise.all([page.waitForEvent("download"), exportBtn.click()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`^${table}-\\d{4}-\\d{2}-\\d{2}\\.csv$`));
    const raw = readFileSync((await download.path())!, "utf8");
    expect(raw.charCodeAt(0)).toBe(0xfeff);
    const rows = parseCsv(raw.slice(1));
    // The Backlog's "Game" column is "Title" in the file, so the file can be imported again.
    expect(rows[0]).toEqual((await headers(page)).filter((h) => h !== "").map((h) => (h === "Game" ? "Title" : h)));
    const count = Number(((await page.locator(".status b").first().innerText()).match(/\d+/) ?? ["0"])[0]);
    expect(rows.length - 1).toBe(count);
  });
}
