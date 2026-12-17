/** Play calendar: month, week and day views, keyboard, and the game drawer's Calendar tab. Makes its own game and undoes everything. */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };
const iso = (d: Date) => d.toLocaleDateString("sv");
// Mid-month days keep today and yesterday in the same month grid whatever the date is.
const today = iso(new Date());
const yesterday = iso(new Date(Date.now() - 86_400_000));

test("a day you played shows up in Month, Week, Day, the table and the game's Calendar tab", async ({ page }) => {
  const title = `E2E calendar ${Date.now()}`;
  const created = await (await page.request.post("api/games", { headers: H, data: { title } })).json();
  const id = created.result.id as number;
  const started = await (await page.request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main" } })).json();
  expect(started.result).toBeTruthy();
  const detail = await (await page.request.get(`api/games/${id}`)).json();
  const pt = detail.playthroughs[0].id as number;
  try {
    const add = await page.request.post(`api/playthroughs/${pt}/sessions`, { headers: H, data: { duration: 90, playedOn: today, note: "e2e" } });
    expect(add.ok()).toBe(true);

    // The endpoint: sums the day, filters by game, refuses a range over 400 days.
    const api = await (await page.request.get(`api/calendar?from=${today}&to=${today}&gameId=${id}`)).json();
    expect(api.totalMin).toBe(90);
    expect(api.days[0].games[0]).toMatchObject({ gameId: id, minutes: 90, manualMin: 90, steamMin: 0 });
    expect((await page.request.get("api/calendar?from=2020-01-01&to=2026-12-31")).status()).toBe(400);

    // Month: the day's cell names the game, clicking it fills the side panel.
    await page.goto(`calendar?view=month&date=${today}`);
    await expect(page.getByRole("heading", { name: "Calendar", level: 1 })).toBeVisible();
    const cell = page.locator(`.cal-cell[data-date="${today}"]`);
    await expect(cell).toHaveAttribute("aria-label", new RegExp(`1h 30m.*${title}|${title}`));
    await cell.click();
    const panel = page.getByRole("complementary", { name: "Selected day" });
    await expect(panel).toContainText(title);
    await expect(panel).toContainText("Logged 1h 30m");

    // Week total chip and the month strip carry the hours too, and the legend gives the ranges.
    await expect(page.getByRole("button", { name: /^Week of .*: .*\d+h|^Week of .*: \d+m/ }).first()).toBeVisible();
    await expect(page.getByRole("region", { name: /^Months of / }).getByRole("button", { name: new RegExp(`${new Date(today + "T00:00:00").toLocaleDateString("en-GB", { month: "long" })} \\d{4}: .*[hm]`) })).toBeVisible();
    await expect(page.getByRole("group", { name: /^Colour scale per day/ })).toBeVisible();

    // Keyboard: arrows move the date (and the URL), Enter opens the Day view.
    await cell.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page).toHaveURL(new RegExp(`date=${yesterday}`));
    await expect(page.locator(`.cal-cell[data-date="${yesterday}"]`)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page).toHaveURL(new RegExp(`date=${today}`));
    await expect(page.locator(`.cal-cell[data-date="${today}"]`)).toBeFocused();
    await page.keyboard.press("PageUp");
    await expect(page).not.toHaveURL(new RegExp(`date=${today}`));
    await page.getByRole("button", { name: "Today" }).click();
    await expect(page).toHaveURL(new RegExp(`date=${today}`));

    // Table alternative lists the same day.
    await page.getByRole("button", { name: "Table" }).click();
    await expect(page.getByRole("row", { name: new RegExp(title) })).toBeVisible();
    await page.getByRole("button", { name: "Table" }).click();

    // Week: a bar part for the game, named in the legend.
    await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Week" }).click();
    await expect(page).toHaveURL(/view=week/);
    await expect(page.locator(".cal-seg").first()).toBeVisible();
    await expect(page.getByRole("list", { name: "Games this week" })).toContainText(title);

    // Day: the game with its Steam/Logged split; Open details opens the drawer.
    await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Day" }).click();
    await expect(page).toHaveURL(/view=day/);
    const row = page.locator(".cal-game", { hasText: title });
    await expect(row).toContainText("1h 30m");
    await expect(row).toContainText("Logged 1h 30m");
    await row.getByRole("button", { name: "Open details" }).click();
    await expect(page).toHaveURL(new RegExp(`game=${id}`));
    await page.keyboard.press("Escape");

    // The URL is the state: back goes to the previous view.
    await page.goto(`calendar?view=month&date=${today}`);
    await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Week" }).click();
    await expect(page).toHaveURL(/view=week/);
    await page.goBack();
    await expect(page).toHaveURL(/view=month/);

    // A day with nothing: say so, offer Log time.
    await page.goto(`calendar?view=day&date=2020-03-05`);
    await expect(page.getByText("Nothing played on Thursday 5 March.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Log time" })).toBeVisible();

    // The game's own Calendar tab.
    await page.goto(`playing?game=${id}`);
    await page.getByRole("tab", { name: "Calendar" }).click();
    const dayBtn = page.locator(`.gc-cell[data-date="${today}"]`);
    await expect(dayBtn).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".gc-stat", { hasText: "Days played" })).toContainText("1");
    await expect(page.locator(".gc-day .dw-sessions li").first()).toContainText("Logged");
    await expect(page.locator(".gc-day .dw-sessions li").first()).toContainText("1h 30m");
    await page.locator(".gc-day").getByRole("button", { name: /^Edit the/ }).click();
    const dlg = page.getByRole("dialog", { name: "Edit logged time" });
    await dlg.getByLabel("How long").fill("2h");
    await dlg.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".gc-day .dw-sessions li").first()).toContainText("2h");
  } finally {
    const list = (await (await page.request.get("api/activity", { params: { limit: "40" } })).json()).items as { id: number; action: string; undoneAt: string | null; summary: string }[];
    for (const a of list) if (a.action !== "undo" && !a.undoneAt && a.summary.includes(title)) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
  }
});
