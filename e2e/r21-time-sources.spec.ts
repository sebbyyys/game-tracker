/** Time sources: a launcher reports play time, the key is linked in Settings, the time shows in the game's history; the session timer. Makes its own game and source and cleans up. */
import { expect, test, type Page } from "@playwright/test";
import { openFold, openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

async function cleanup(page: Page, title: string, sourceName: string) {
  const list = (await (await page.request.get("api/activity", { params: { limit: "80" } })).json()).items as { id: number; action: string; undoneAt: string | null; summary: string }[];
  for (const a of list) if (a.action !== "undo" && !a.undoneAt && a.summary.includes(title)) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
  const src = ((await (await page.request.get("api/time/sources")).json()).sources as { id: number; name: string }[]).find((s) => s.name === sourceName);
  if (src) await page.request.delete(`api/time/sources/${src.id}`, { headers: H });
}
async function newPlayingGame(page: Page, title: string) {
  const id = (await (await page.request.post("api/games", { headers: H, data: { title } })).json()).result.id as number;
  await page.request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main" } });
  return id;
}
const played = async (page: Page, id: number) => (await (await page.request.get(`api/games/${id}`)).json()).playthroughs[0].playedMin as number;
const report = (page: Page, source: string, body: object) => page.request.post("api/time/report", { headers: H, data: { source, kind: "prism", ...body } });

test("a reported key is linked in Settings and its time lands in the game's history; undo takes it off", async ({ page }) => {
  const stamp = Date.now();
  const title = `E2E time ${stamp}`;
  const source = `E2E Prism ${stamp}`;
  const id = await newPlayingGame(page, title);
  try {
    expect((await report(page, source, { key: "inst", name: "E2E instance", totalMin: 100 })).ok()).toBeTruthy();
    const r = await (await report(page, source, { key: "inst", totalMin: 145 })).json();
    expect(r).toMatchObject({ linked: false, outcome: "kept" });

    const sec = await openSettings(page, "time", "Your sources", "Keys waiting for a game");
    await expect(sec.getByRole("list", { name: "Time sources" })).toContainText(source);
    const row = sec.getByRole("list", { name: "Keys waiting for a game" }).getByRole("listitem").filter({ hasText: "E2E instance" });
    await expect(row).toContainText("45m kept until you link it");
    await row.getByRole("combobox").fill(title);
    await row.getByRole("option", { name: new RegExp(title) }).click();
    await row.getByRole("button", { name: "Link" }).click();
    await openFold(sec, "Linked keys");
    await expect(sec.getByRole("list", { name: "Linked keys" })).toContainText(`Adds to ${title}`);
    expect(await played(page, id)).toBe(45);

    await page.goto(`playing?game=${id}`);
    await page.getByRole("tab", { name: "Play history" }).click();
    await page.getByRole("tabpanel").getByRole("button", { name: "Play time", exact: true }).click();
    // Just after midnight the 45 minutes are split over two days, so add up the rows instead of reading one.
    const rows = page.locator(".dw-sessions li").filter({ hasText: "Prism" });
    const shown = async () => (await rows.allInnerTexts()).reduce((sum, t) => { const m = /(\d+)h (\d+)m/.exec(t.replace(/\b20\d\d/g, " ")); return sum + (m ? Number(m[1]) * 60 + Number(m[2]) : 0); }, 0);
    await expect.poll(shown).toBe(45);
    await expect(rows.getByRole("button", { name: /Edit the/ })).toHaveCount(0);

    // Undoing the link takes that time off again.
    const acts = (await (await page.request.get("api/activity", { params: { limit: "20" } })).json()).items as { id: number; action: string; undoneAt: string | null }[];
    const linkAct = acts.find((a) => a.action === "time.link" && !a.undoneAt)!;
    await page.request.post(`api/activity/${linkAct.id}/undo`, { headers: H });
    expect(await played(page, id)).toBe(0);
  } finally {
    await cleanup(page, title, source);
  }
});

test("ignore a key and remove a source from Settings", async ({ page }) => {
  const stamp = Date.now();
  const source = `E2E Ignore ${stamp}`;
  try {
    await report(page, source, { key: "k1", name: "Throwaway", totalMin: 10 });
    const sec = await openSettings(page, "time", "Your sources", "Keys waiting for a game");
    const row = sec.getByRole("list", { name: "Keys waiting for a game" }).getByRole("listitem").filter({ hasText: "Throwaway" });
    await row.getByRole("button", { name: "Ignore key" }).click();
    await openFold(sec, "Linked keys");
    await expect(sec.getByRole("list", { name: "Linked keys" })).toContainText("Ignored");
    await sec.getByRole("button", { name: `Remove ${source}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove source" }).click();
    await expect(sec.getByText(source)).toHaveCount(0);
  } finally {
    await cleanup(page, "no-game", source);
  }
});

test("the session timer: start from the game, shows in the sidebar, stop logs the time, undo removes it", async ({ page }) => {
  test.setTimeout(150_000);
  const title = `E2E timer ${Date.now()}`;
  const id = await newPlayingGame(page, title);
  try {
    await page.goto(`playing?game=${id}`);
    const drawer = page.getByRole("dialog", { name: title });
    await drawer.getByRole("button", { name: "Start timer" }).click();
    const chip = page.getByRole("button", { name: new RegExp(`Stop the timer for ${title}`) }).first();
    await expect(chip).toBeVisible();
    // A reload keeps it running.
    await page.reload();
    await expect(drawer.getByRole("button", { name: new RegExp(`Stop the timer for ${title}`) })).toBeVisible();
    await page.waitForTimeout(62_000);
    // The drawer is open over the sidebar chip, so stop from the drawer's own button.
    await drawer.getByRole("button", { name: new RegExp(`Stop the timer for ${title}`) }).click();
    await expect(page.getByRole("status").getByText(new RegExp(`Logged 1m for ${title}`))).toBeVisible();
    expect(await played(page, id)).toBe(1);
    const li = (await (await page.request.get(`api/games/${id}`)).json()).playthroughs[0].sessions[0];
    expect(li).toMatchObject({ source: "timer", minutes: 1 });
    await expect(page.getByRole("button", { name: new RegExp("Stop the timer") })).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).last().click();
    await expect.poll(() => played(page, id)).toBe(0);
  } finally {
    await page.request.post("api/time/timer/stop", { headers: H }).catch(() => undefined);
    await cleanup(page, title, "no-source");
  }
});
