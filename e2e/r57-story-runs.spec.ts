/**
 * Round 57: the story day and story hours of any run, in the Runs tab, and the switch for Discord posts. Makes its own
 * games and removes them; the settings it changes are put back.
 */
import { expect, test, type Page } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };
const stamp = `Zzrunstory ${Date.now() % 1_000_000}`;
let n = 0;

const iso = (back: number) => {
  const d = new Date();
  d.setDate(d.getDate() - back);
  return d.toLocaleDateString("sv");
};

type Story = { storyOn: string | null; storyMin: number | null };
const mine = async (page: Page) => (await (await page.request.get("api/games", { params: { q: stamp } })).json()) as { id: number }[];
const full = async (page: Page, id: number) =>
  (await (await page.request.get(`api/games/${id}`)).json()) as { playthroughs: Story[]; completions: (Story & { completedOn: string })[] };

test.afterEach(async ({ page }) => {
  for (const g of await mine(page)) await page.request.delete(`api/games/${g.id}`, { headers: H });
});

async function post(page: Page, path: string, data?: object) {
  const res = await page.request.post(path, { headers: H, data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).result;
}

async function game(page: Page) {
  const title = `${stamp} ${++n}`;
  const added = await post(page, "api/games", { title, platform: "PC", owned: true });
  return { id: added.id as number, title };
}

/** A run from `from` days ago with the sessions given as [days ago, minutes]. */
async function run(page: Page, gameId: number, from: number, sessions: [number, number][], extra: object = {}) {
  const { playthrough } = await post(page, `api/games/${gameId}/start`, { target: "Main", startedOn: iso(from), ...extra });
  for (const [back, duration] of sessions) await post(page, `api/playthroughs/${playthrough.id}/sessions`, { duration, playedOn: iso(back) });
}

async function runsTab(page: Page, path: string, id: number, title: string) {
  await page.goto(`${path}?game=${id}`);
  const win = page.getByRole("dialog", { name: title });
  await win.getByRole("tab", { name: "Runs" }).click();
  return win.getByRole("tabpanel");
}

test("the older of two finished runs takes a story day and hours, and Undo puts them back", async ({ page }) => {
  const g = await game(page);
  await run(page, g.id, 30, [[25, 600], [20, 300]]);
  await post(page, `api/games/${g.id}/complete`, { completedOn: iso(15) });
  await run(page, g.id, 10, [[8, 120]], { mode: "new" });
  await post(page, `api/games/${g.id}/complete`, { completedOn: iso(5) });
  const older = async () => (await full(page, g.id)).completions.find((c) => c.completedOn === iso(15))!;

  const panel = await runsTab(page, "completed", g.id, g.title);
  const first = panel.getByRole("region", { name: "Run 1" });
  await first.getByRole("button", { name: "Edit run" }).click();
  const day = first.getByLabel("Story finished on");
  const hours = first.getByLabel("Story hours");
  const save = first.getByRole("button", { name: "Save run" });
  await expect(day).toHaveValue("");
  await expect(hours).toHaveValue("");
  await expect(first.getByRole("button", { name: /^Use / })).toHaveCount(0);

  await day.fill(iso(14));
  await expect(first.getByText("Finish the story on or before the day you finished.")).toBeVisible();
  await expect(save).toBeDisabled();
  await day.fill(iso(22));
  await first.getByRole("button", { name: "Use 10h 00m" }).click();
  await expect(hours).toHaveValue("10h 00m");
  await expect(first.getByRole("button", { name: /^Use / })).toHaveCount(0);
  await save.click();

  await expect(page.locator(".toast", { hasText: `Run 1 of ${g.title} updated.` })).toBeVisible();
  await expect(first).toContainText("Story 10h 00m · Total 15h 00m");
  expect(await older()).toMatchObject({ storyOn: iso(22), storyMin: 600 });
  expect((await full(page, g.id)).completions.filter((c) => c.storyOn !== null)).toHaveLength(1);
  // Opened again, the form starts from what was saved.
  await first.getByRole("button", { name: "Edit run" }).click();
  await expect(day).toHaveValue(iso(22));
  await expect(hours).toHaveValue("10h 00m");
  await first.getByRole("button", { name: "Cancel" }).click();

  await page.locator(".toast", { hasText: `Run 1 of ${g.title} updated.` }).getByRole("button", { name: "Undo" }).click();
  await expect.poll(older).toMatchObject({ storyOn: null, storyMin: null });
  await expect(first).not.toContainText("Story 10h 00m");
  await first.getByRole("button", { name: "Edit run" }).click();
  await expect(day).toHaveValue("");
  await expect(hours).toHaveValue("");
});

test("a dropped run takes story time and gives it up; wrong values say why", async ({ page }) => {
  const g = await game(page);
  await run(page, g.id, 10, [[6, 300]]);
  await post(page, `api/games/${g.id}/end-run`, { result: "dropped", endedOn: iso(4) });
  const story = async () => (await full(page, g.id)).playthroughs[0]!;

  const panel = await runsTab(page, "backlog", g.id, g.title);
  const first = panel.getByRole("region", { name: "Run 1" });
  await first.getByRole("button", { name: "Edit run" }).click();
  const day = first.getByLabel("Story finished on");
  const hours = first.getByLabel("Story hours");
  const save = first.getByRole("button", { name: "Save run" });

  await day.fill(iso(12));
  await expect(first.getByText("Finish the story on or after the day you started.")).toBeVisible();
  await expect(save).toBeDisabled();
  await day.fill(iso(-1));
  await expect(first.getByText("Pick today or an earlier day.")).toBeVisible();
  await expect(save).toBeDisabled();
  await day.fill(iso(6));
  await hours.fill("9h");
  await expect(first.getByText("Story hours can't be more than the hours played.")).toBeVisible();
  await expect(save).toBeDisabled();
  await hours.fill("abc");
  await expect(save).toBeDisabled();
  await hours.fill("4h");
  await expect(first.getByRole("button", { name: "Use 5h 00m" })).toBeVisible();
  await save.click();
  await expect.poll(story).toMatchObject({ storyOn: iso(6), storyMin: 240 });

  await first.getByRole("button", { name: "Edit run" }).click();
  await expect(hours).toHaveValue("4h 00m");
  await day.fill("");
  await hours.fill("");
  await save.click();
  await expect.poll(story).toMatchObject({ storyOn: null, storyMin: null });
});

test("a run carrying on from a finished game keeps its story day", async ({ page }) => {
  const g = await game(page);
  await post(page, `api/games/${g.id}/complete`, { completedOn: iso(3), played: "20h" });
  await post(page, `api/games/${g.id}/continue-100`);

  const panel = await runsTab(page, "playing", g.id, g.title);
  const first = panel.getByRole("region", { name: "Run 1" });
  await first.getByRole("button", { name: "Edit run" }).click();
  await first.getByLabel("Story finished on").fill("");
  await first.getByRole("button", { name: "Save run" }).click();
  await expect(page.locator(".toast", { hasText: "This run carries on from a finished game, so its story day can be changed but not removed." })).toBeVisible();
  expect((await full(page, g.id)).playthroughs[0]!.storyOn).toBe(iso(3));
});

test("the Discord posts switch needs a channel", async ({ page }) => {
  let channels = { ntfy: false, discord: false, webhook: false };
  await page.route("**/api/notifications/channels", (r) => r.fulfill({ json: channels }));
  const before = (await (await page.request.get("api/settings")).json()) as { notify: { progress?: boolean } };
  try {
    const sec = await openSettings(page, "notifications");
    const post = sec.getByRole("switch", { name: "Post starts and finishes to Discord" });
    await expect(post).toBeDisabled();
    await expect(post).not.toBeChecked();
    await expect(sec.getByText("Discord isn't set up.")).toBeVisible();
    await expect(sec.getByText("Webhook: Off")).toBeVisible();

    channels = { ntfy: false, discord: true, webhook: true };
    await page.reload();
    await expect(post).toBeEnabled();
    await expect(sec.getByText("Discord isn't set up.")).toHaveCount(0);
    await expect(sec.getByText("Webhook: On")).toBeVisible();
    await post.click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect.poll(async () => (await (await page.request.get("api/settings")).json()).notify.progress).toBe(true);
    await page.reload();
    await expect(post).toBeChecked();
  } finally {
    await page.request.put("api/settings", { headers: H, data: { notify: { progress: before.notify.progress ?? false } } });
  }
});
