/**
 * Heroic and Lutris: the Settings cards, a prefilled link, choosing between Prism and a Minecraft server, and importing
 * the launcher script's export. Makes its own games and sources and cleans up.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";
import { openFold, openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };
const SCRIPT = fileURLToPath(new URL("../apps/web/public/gt-launchers.py", import.meta.url));

async function cleanup(page: Page, title: string, sourceNames: string[] = []) {
  const list = (await (await page.request.get("api/activity", { params: { limit: "80" } })).json()).items as { id: number; action: string; undoneAt: string | null; summary: string }[];
  for (const a of list) if (a.action !== "undo" && !a.undoneAt && a.summary.includes(title)) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
  const sources = (await (await page.request.get("api/time/sources")).json()).sources as { id: number; name: string }[];
  for (const s of sources.filter((x) => sourceNames.includes(x.name))) await page.request.delete(`api/time/sources/${s.id}`, { headers: H });
}
async function newPlayingGame(page: Page, title: string) {
  const id = (await (await page.request.post("api/games", { headers: H, data: { title } })).json()).result.id as number;
  await page.request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main" } });
  return id;
}
const report = async (page: Page, body: object) => expect((await page.request.post("api/time/report", { headers: H, data: body })).ok()).toBeTruthy();
const overview = async (page: Page) => (await (await page.request.get("api/time/sources")).json()) as { links: { id: number; displayName: string; gameId: number | null }[] };

test("the setup rows come in order, the script downloads and the Steam link goes to its section", async ({ page }) => {
  const sec = await openSettings(page, "time");
  await expect(sec.locator(".ts-src h4")).toHaveText(["Prism, Heroic and Lutris", "Minecraft server", "Anything else"]);
  await openFold(sec, "Prism, Heroic and Lutris");
  const card = sec.getByRole("article", { name: "Prism, Heroic and Lutris" });
  await expect(card).toContainText("Hours from before you set it up aren't added.");
  for (const cmd of ["gt-launchers.py setup", "gt-launchers.py sync --dry-run", "gt-launchers.py install-live", "gt-launchers.py install-timer", "gt-launchers.py fill-hours"]) await expect(card).toContainText(cmd);
  // Live mode is the one to take, so it comes before the timer.
  await expect(card).toHaveText(/install-live[^]*install-timer/);
  const url = /curl -fsSLO "([^"]+)"/.exec(await card.locator("pre").first().innerText())![1]!;
  const script = await page.request.get(url);
  expect(script.ok()).toBeTruthy();
  expect(await script.text()).toMatch(/^#!\/usr\/bin\/env python3/);
  await sec.getByRole("link", { name: "Steam section" }).click();
  await expect(page.locator("#steam")).toBeInViewport();
});

test("a key with the same title as one game is filled in, and you still press Link", async ({ page }) => {
  const stamp = Date.now();
  const title = `E2E Lantern: Harbour ${stamp}`;
  const source = `E2E Heroic ${stamp}`;
  const id = await newPlayingGame(page, title);
  try {
    const name = `E2E Lantern Harbour ${stamp}`;
    await report(page, { source, kind: "heroic", key: "app", name, totalMin: 20 });
    const sec = await openSettings(page, "time", "Keys waiting for a game");
    const row = sec.getByRole("list", { name: "Keys waiting for a game" }).getByRole("listitem").filter({ hasText: name });
    await expect(row.getByRole("combobox")).toHaveValue(title);
    expect((await overview(page)).links.find((l) => l.displayName === name)?.gameId).toBeNull();
    await row.getByRole("button", { name: "Link" }).click();
    await openFold(sec, "Linked keys");
    await expect(sec.getByRole("list", { name: "Linked keys" })).toContainText(`Adds to ${title}`);
    expect((await overview(page)).links.find((l) => l.displayName === name)?.gameId).toBe(id);
  } finally {
    await cleanup(page, title, [source]);
  }
});

test("Prism and a Minecraft server: linking asks which counts, and you can change it in the game", async ({ page }) => {
  const stamp = Date.now();
  const title = `E2E Blocks ${stamp}`;
  const prism = `E2E Prism ${stamp}`;
  const server = `E2E Server ${stamp}`;
  const id = await newPlayingGame(page, title);
  const counting = async () => (await (await page.request.get(`api/time/games/${id}`)).json()) as { choice: unknown; counting: number };
  try {
    await report(page, { source: prism, kind: "prism", key: `pack ${stamp}`, totalMin: 10 });
    const first = (await overview(page)).links.find((l) => l.displayName === `pack ${stamp}`)!;
    await page.request.patch(`api/time/links/${first.id}`, { headers: H, data: { gameId: id } });
    await report(page, { source: server, kind: "mcserver", key: `player ${stamp}`, totalMin: 100 });
    await report(page, { source: server, kind: "mcserver", key: `player ${stamp}`, totalMin: 130 });

    const sec = await openSettings(page, "time", "Keys waiting for a game");
    const row = sec.getByRole("list", { name: "Keys waiting for a game" }).getByRole("listitem").filter({ hasText: `player ${stamp}` });
    await row.getByRole("combobox").fill(title);
    await row.getByRole("option", { name: new RegExp(title) }).click();
    await row.getByRole("button", { name: "Link" }).click();
    const ask = page.getByRole("dialog", { name: `Which should count for ${title}?` });
    await expect(ask).toContainText("All Minecraft played on that PC, including single-player and other servers.");
    await expect(ask).toContainText("Only time on your server, but from any device.");
    await expect(ask.getByRole("radio", { name: new RegExp(prism) })).toBeChecked();
    await ask.getByRole("radio", { name: new RegExp(server) }).check();
    await ask.getByRole("button", { name: "Link" }).click();
    await openFold(sec, "Linked keys");
    await openFold(sec, "Time comes from");
    await expect(sec.getByRole("list", { name: "Linked keys" })).toContainText(`Not counted: time comes from ${server}`);
    const choice = sec.getByRole("list", { name: "Time comes from" }).getByRole("combobox", { name: `Time comes from for ${title}` });
    await expect(choice).toContainText(server);

    await page.goto(`playing?game=${id}`);
    const from = page.getByRole("dialog", { name: title }).getByRole("group", { name: "Time comes from" });
    const select = from.getByRole("combobox");
    await expect(select).toContainText(server);
    await pickOption(page, select, `Automatic (${prism})`);
    await expect.poll(async () => (await counting()).choice).toBe("auto");
    await expect(select).toContainText(`Automatic (${prism})`);
  } finally {
    await cleanup(page, title, [prism, server]);
  }
});

test("the launcher script's export imports, and can be undone", async ({ page }, info) => {
  test.skip(spawnSync("python3", ["--version"]).status !== 0, "needs python3");
  const stamp = Date.now();
  const titles = [`E2E Export Quest ${stamp}`, `E2E Export Puzzle ${stamp}`];
  const home = info.outputPath("home");
  const heroic = join(home, ".config/heroic");
  mkdirSync(join(heroic, "store"), { recursive: true });
  mkdirSync(join(heroic, "store_cache"), { recursive: true });
  writeFileSync(join(heroic, "store/timestamp.json"), JSON.stringify({ a: { firstPlayed: "2026-03-01T18:00:00.000Z", lastPlayed: "2026-03-14T20:00:00.000Z", totalPlayed: 95 } }));
  writeFileSync(join(heroic, "store_cache/legendary_library.json"), JSON.stringify({ library: titles.map((t, i) => ({ app_name: i ? "b" : "a", title: t, is_installed: true, runner: "legendary" })) }));
  const file = info.outputPath("export.csv");
  const run = spawnSync("python3", ["-B", SCRIPT, "export", file], { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: "", XDG_DATA_HOME: "", XDG_STATE_HOME: "" }, encoding: "utf8" });
  expect(run.status, run.stderr).toBe(0);
  const tracked = async () => ((await (await page.request.get("api/games/index")).json()) as { title: string }[]).filter((g) => titles.includes(g.title)).length;
  try {
    await page.goto("settings#import");
    await page.getByLabel("Game library file").setInputFiles(file);
    await page.getByRole("button", { name: "Preview import" }).click();
    await expect(page.getByText(/Play time is read as minutes/)).toBeVisible();
    const list = page.getByRole("group", { name: "Games in the file" });
    await expect(list.locator(".pn-row", { hasText: titles[0]! })).toContainText("1h 35m");
    await page.getByRole("button", { name: "Add 2 games" }).click();
    await expect(page.getByRole("heading", { name: "Library imported" })).toBeVisible();
    expect(await tracked()).toBe(2);
    await page.getByRole("button", { name: "Undo import" }).click();
    await expect(page.getByRole("heading", { name: "Import undone" })).toBeVisible();
    expect(await tracked()).toBe(0);
  } finally {
    const list = (await (await page.request.get("api/activity", { params: { limit: "20" } })).json()).items as { id: number; action: string; undoneAt: string | null }[];
    if ((await tracked()) > 0) for (const a of list) if (a.action === "playnite.import" && !a.undoneAt) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
  }
});
