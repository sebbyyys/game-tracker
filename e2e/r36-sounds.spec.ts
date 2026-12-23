/**
 * The app's sounds, against a live instance. A stand-in AudioContext (set before the page loads) records what would have
 * played and nothing is heard. Makes its own games and removes them; the goals are put back afterwards. Steam is never called.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { SCORE, TRIM } from "../apps/web/src/lib/sound/score.ts";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
/** How many oscillators each look's instrument uses for one note. */
const VOICES = { classic: 4, midnight: 4, lamplight: 3, handheld: 1 };

interface Heard {
  level: number;
  trim: number | null;
  oscs: number;
}

/** Runs in the page: just enough of Web Audio, writing down each master gain, the gain under it and its oscillators. */
function standIn() {
  const log = { contexts: 0, sounds: [] as (Heard & { at: number })[], oscillators: 0 };
  (window as unknown as { __audio: typeof log }).__audio = log;
  const destination = {};
  const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
  class Node {
    gain = param();
    frequency = param();
    Q = param();
    delayTime = param();
    type = "";
    buffer = null;
    sound: (typeof log.sounds)[number] | undefined;
    kind: string;
    constructor(kind: string) {
      this.kind = kind;
    }
    connect(to: unknown) {
      const under = (to as Node | undefined)?.sound;
      if (this.kind === "gain" && to === destination) {
        this.sound = { level: this.gain.value, trim: null, oscs: 0, at: Date.now() };
        log.sounds.push(this.sound);
      } else if (this.kind === "gain" && under && under.trim === null) under.trim = this.gain.value;
      return to;
    }
    disconnect() {}
    setPeriodicWave() {}
    start() {
      if (this.kind !== "osc") return;
      log.oscillators++;
      const last = log.sounds.at(-1);
      if (last) last.oscs++;
    }
    stop() {}
  }
  (window as unknown as { AudioContext: unknown }).AudioContext = class {
    state = "running";
    currentTime = 0;
    sampleRate = 8000;
    destination = destination;
    constructor() {
      log.contexts++;
    }
    resume() {
      this.state = "running";
      return Promise.resolve();
    }
    suspend() {
      this.state = "suspended";
      return Promise.resolve();
    }
    createGain = () => new Node("gain");
    createOscillator = () => new Node("osc");
    createBiquadFilter = () => new Node("filter");
    createDelay = () => new Node("delay");
    createBufferSource = () => new Node("noise");
    createBuffer = (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) });
    createPeriodicWave = () => ({});
  };
}

/** "classic finish" and so on, from the measured level and the number of notes. The case sounds sit under their own bus. */
function nameOf(s: Heard): string {
  if (s.level === 0.2) return "case";
  for (const look of LOOKS) for (const [m, notes] of Object.entries(SCORE[look])) if (TRIM[look][m as keyof typeof TRIM.classic] === s.trim && s.oscs === notes.length * VOICES[look]) return `${look} ${m}`;
  return `unknown ${s.trim} ${s.oscs}`;
}

const log = <T>(page: Page, pick: "sounds" | "contexts" | "oscillators") => page.evaluate((k) => (window as unknown as { __audio: Record<string, unknown> }).__audio[k], pick) as Promise<T>;
const heard = async (page: Page) => (await log<Heard[]>(page, "sounds")).map(nameOf);
const forget = (page: Page) => page.evaluate(() => void ((window as unknown as { __audio: { sounds: unknown[] } }).__audio.sounds.length = 0));
/** Exactly these, and nothing more a moment later. Then starts afresh. */
async function hears(page: Page, ...names: string[]) {
  await expect.poll(() => heard(page)).toEqual(names);
  await page.waitForTimeout(700);
  expect(await heard(page)).toEqual(names);
  await forget(page);
}
/** Nothing at all, once whatever was done has had its chance. */
async function silent(page: Page) {
  await page.waitForTimeout(900);
  expect(await heard(page)).toEqual([]);
}

/** Sounds on from the start (as if turned on earlier), unless the test changes it later. */
const soundsOn = (page: Page, moments: Record<string, boolean> = {}) =>
  page.addInitScript(
    (v) => {
      if (sessionStorage.getItem("zz-sounds")) return;
      sessionStorage.setItem("zz-sounds", "1");
      localStorage.setItem("gt.sounds", v);
    },
    JSON.stringify({ on: true, volume: 60, moments }),
  );

const made: number[] = [];
let stamp = 0;
async function game(request: APIRequestContext, name: string, status: "backlog" | "playing" = "playing") {
  const title = `Zz e2e snd ${name} ${Date.now()}-${++stamp}`;
  const res = await request.post("api/games", { headers: H, data: { title, owned: true } });
  const id = ((await res.json()) as { result: { id: number } }).result.id;
  made.push(id);
  if (status === "playing") expect((await request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main" } })).ok()).toBeTruthy();
  return { id, title };
}
const goals = async (request: APIRequestContext) => ((await (await request.get("api/stats")).json()) as { goal: { done: number; goal: number } }).goal;
const setYearly = (request: APIRequestContext, yearlyGoal: number) => request.put("api/settings", { headers: H, data: { yearlyGoal, goals: { weekHours: null, monthHours: null, monthAchievements: null, monthGames: null } } });

let settings: { yearlyGoal: number; goals?: Record<string, number | null> };
test.beforeAll(async ({ request }) => {
  settings = await (await request.get("api/settings")).json();
});
test.beforeEach(async ({ page, request }) => {
  await page.addInitScript(standIn);
  await setYearly(request, 900); // far off, so finishing a game is only that
});
test.afterEach(async ({ request }) => {
  for (const id of made.splice(0)) await request.delete(`api/games/${id}`, { headers: H });
});
test.afterAll(async ({ request }) => {
  await request.put("api/settings", { headers: H, data: { yearlyGoal: settings.yearlyGoal, goals: settings.goals ?? {} } });
});

const finish = async (page: Page) => {
  await page.getByRole("dialog").getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark complete" });
  await dlg.getByRole("button", { name: /^(Mark complete|Save)$/ }).click();
  await expect(dlg).toBeHidden();
};
const addHalfHour = (page: Page, title: string) => page.getByRole("dialog").getByRole("button", { name: `Add 30m to ${title}` }).click();
const undo = (page: Page) => page.getByRole("button", { name: "Undo" }).last().click();

test("off until turned on: nothing is made or fetched, whatever you do", async ({ page, request }) => {
  const fetched: string[] = [];
  page.on("request", (r) => void (/lib\/sound\/(engine|player|score|cues)|\/engine-/.test(r.url()) && fetched.push(r.url())));
  const g = await game(request, "off");
  await page.goto(`playing?game=${g.id}`);
  await addHalfHour(page, g.title);
  await expect(page.getByText(`Added 0h 30m to ${g.title}.`)).toBeVisible();
  await finish(page);
  await silent(page);
  expect(await log<number>(page, "contexts")).toBe(0);
  expect(fetched).toEqual([]);
});

test("Settings turns them on for this device, and every choice survives a reload", async ({ page }) => {
  let sec = await openSettings(page, "appearance");
  const master = sec.getByRole("switch", { name: "Play sounds" });
  await expect(master).not.toBeChecked();
  await expect(sec.getByRole("slider", { name: "Volume" })).toHaveCount(0);
  await expect(sec.getByText("This is for this device only, and each style has its own sounds.")).toBeVisible();

  await master.click();
  await hears(page, "classic ach"); // the confirmation
  const volume = sec.getByRole("slider", { name: "Volume" });
  await expect(volume).toHaveValue("60");
  const boxes = sec.getByRole("list", { name: "Sounds to play" }).getByRole("checkbox");
  await expect(boxes).toHaveCount(6);
  for (let i = 0; i < 6; i++) await expect(boxes.nth(i)).toBeChecked();

  const names = { finish: "Finish a game", ach: "Earn an achievement", rare: "Earn a rare achievement", goal: "Reach a goal", start: "Start a game", log: "Log time" };
  for (const [m, label] of Object.entries(names)) {
    await sec.getByRole("button", { name: `Play ${label}`, exact: true }).click();
    await hears(page, `classic ${m}`);
  }

  await volume.focus();
  await page.keyboard.press("ArrowRight");
  await hears(page, "classic ach"); // one when the slider is let go
  await sec.getByRole("checkbox", { name: "Log time" }).uncheck();
  // The play button works whether ticked or not.
  await sec.getByRole("button", { name: "Play Log time" }).click();
  await hears(page, "classic log");

  await page.reload();
  sec = page.locator("#appearance");
  await expect(sec.getByRole("switch", { name: "Play sounds" })).toBeChecked();
  await expect(sec.getByRole("slider", { name: "Volume" })).toHaveValue("61");
  await expect(sec.getByRole("checkbox", { name: "Log time" })).not.toBeChecked();
  await expect(sec.getByRole("checkbox", { name: "Finish a game" })).toBeChecked();
  await silent(page); // nothing on page load

  await sec.getByRole("switch", { name: "Play sounds" }).click();
  await expect(sec.getByRole("slider", { name: "Volume" })).toHaveCount(0);
  await silent(page);
});

test("starting, logging and finishing each play once; undo and locking are silent", async ({ page, request }) => {
  await soundsOn(page);
  const g = await game(request, "flow", "backlog");
  await page.goto(`backlog?game=${g.id}`);
  await page.getByRole("dialog").getByRole("button", { name: "Start playing" }).click();
  await page.getByRole("dialog", { name: "Start playing" }).getByRole("button", { name: "Start playing" }).click();
  await hears(page, "classic start");

  await addHalfHour(page, g.title);
  await hears(page, "classic log");
  await undo(page);
  await silent(page);

  await finish(page);
  await hears(page, "classic finish");
  await undo(page);
  await silent(page);
});

test("an unticked moment is silent, and the next that applies plays instead", async ({ page, request }) => {
  await soundsOn(page, { finish: false, start: false });
  const g = await game(request, "unticked");
  await page.goto(`playing?game=${g.id}`);
  await finish(page);
  await silent(page);

  // "Log time" on a game not started is a start and a log: with "start" unticked, the log plays.
  await page.setViewportSize({ width: 390, height: 844 });
  const b = await game(request, "startlog", "backlog");
  await page.goto(`backlog?game=${b.id}`);
  await page.getByRole("dialog").getByRole("button", { name: "Log time" }).click();
  const dlg = page.getByRole("dialog", { name: "Log time" });
  await dlg.getByLabel("How long").fill("20m");
  await dlg.getByRole("button", { name: "Log time" }).click();
  await hears(page, "classic log");
});

test("reaching the yearly goal wins over finishing; unticked, the finish plays; past it, only the finish", async ({ page, request }) => {
  await soundsOn(page);
  const a = await game(request, "goal a");
  const b = await game(request, "goal b");
  const c = await game(request, "goal c");
  await setYearly(request, (await goals(request)).done + 1);

  await page.goto(`playing?game=${a.id}`);
  await finish(page);
  await hears(page, "classic goal");

  await page.goto(`playing?game=${b.id}`);
  await finish(page); // already reached
  await hears(page, "classic finish");

  await setYearly(request, (await goals(request)).done + 1);
  await page.evaluate(() => localStorage.setItem("gt.sounds", JSON.stringify({ on: true, volume: 60, moments: { goal: false } })));
  await page.goto(`playing?game=${c.id}`);
  await finish(page);
  await hears(page, "classic finish");
});

test("marking achievements plays once, rare ones their own sound", async ({ page, request }) => {
  await soundsOn(page);
  const g = await game(request, "ach");
  const add = (data: object) => request.post("api/achievements", { headers: H, data: { gameId: g.id, ...data } });
  await add({ name: "Zz Common", rarityPct: 40 });
  await add({ name: "Zz Rare", rarityPct: 2 });
  await add({ name: "Zz Detail", rarityPct: 70 });

  await page.goto(`achievements?tab=one&gameId=${g.id}`);
  await page.getByRole("button", { name: "Zz Detail: open details" }).click();
  const one = page.getByRole("dialog", { name: "Zz Detail" });
  await one.getByRole("button", { name: "Mark unlocked" }).click();
  await hears(page, "classic ach");
  await one.getByRole("button", { name: "Mark locked" }).click();
  await silent(page);

  await page.goto(`playing?game=${g.id}`);
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("tab", { name: /^Achievements/ }).click();
  await drawer.getByRole("button", { name: /^All \d/ }).click();
  await drawer.getByRole("button", { name: /^Zz Common: .*Mark unlocked$/ }).click();
  await hears(page, "classic ach");
  await drawer.getByRole("button", { name: /^Zz Rare: .*Mark unlocked$/ }).click();
  await hears(page, "classic rare");
  await drawer.getByRole("button", { name: /^Zz Rare: .*Mark locked$/ }).click();
  await silent(page);
});

const runOf = (at: string, unlocked: number, unlockedRare = 0, firstRead = false) => ({ at, games: 1, added: 0, unlocked, unlockedRare, firstRead, skipped: 0, stoppedBecause: null });
const status = (lastRun: ReturnType<typeof runOf>) => ({ configured: true, enabled: true, running: false, lastRunAt: lastRun.at, lastRun, nextRunAt: null, tracked: 3 });

test("Sync all plays one sound, and the automatic watcher doesn't play it again", async ({ page }) => {
  await soundsOn(page);
  let last = runOf("2026-12-20T08:00:00.000Z", 0);
  await page.route("**/api/achievements/sync/status", (route) => route.fulfill({ json: status(last) }));
  await page.route("**/api/achievements/sync", (route) => {
    last = runOf(new Date().toISOString(), 3, 1);
    return route.fulfill({ json: last });
  });
  await page.goto("achievements");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("gt.sounds.seenSync"))).toBe("2026-12-20T08:00:00.000Z");
  await page.getByRole("button", { name: "Sync all" }).first().click();
  await hears(page, "classic rare");
});

test("the automatic sync is heard once when it brings something new, never on page load", async ({ page }) => {
  await soundsOn(page);
  await page.clock.install();
  let last = runOf("2026-12-20T08:00:00.000Z", 4);
  await page.route("**/api/achievements/sync/status", (route) => route.fulfill({ json: status(last) }));
  await page.goto("backlog");
  const seen = () => page.evaluate(() => localStorage.getItem("gt.sounds.seenSync"));
  await expect.poll(seen).toBe(last.at); // first time seen: remembered, not played
  await page.getByRole("heading", { level: 1 }).click();
  await silent(page);

  last = runOf("2026-12-20T14:00:00.000Z", 2);
  await page.clock.fastForward("05:01");
  await hears(page, "classic ach");
  await page.clock.fastForward("05:01");
  await silent(page);

  last = runOf("2026-12-20T20:00:00.000Z", 40, 9, true); // a game read for the first time: old history
  await page.clock.fastForward("05:01");
  await expect.poll(seen).toBe(last.at);
  await silent(page);

  last = runOf("2026-12-21T02:00:00.000Z", 1, 1);
  await page.reload();
  await expect.poll(seen).toBe(last.at);
  await page.getByRole("heading", { level: 1 }).click();
  await silent(page);
});

test("each look plays its own sounds", async ({ page, request }) => {
  await soundsOn(page);
  const g = await game(request, "looks", "backlog");
  const sec = await openSettings(page, "appearance");
  for (const [look, label] of [["midnight", "Midnight"], ["lamplight", "Lamplight"], ["handheld", "Handheld"], ["classic", "Classic"]] as const) {
    await sec.getByRole("radio", { name: new RegExp(`^${label}`) }).check();
    await expect(page.locator("html")).toHaveAttribute("data-style", look);
    for (const [m, what] of [["finish", "Finish a game"], ["rare", "Earn a rare achievement"], ["log", "Log time"]] as const) {
      await sec.getByRole("button", { name: `Play ${what}` }).click();
      await hears(page, `${look} ${m}`);
    }
  }
  // And a real action uses the look that is on.
  await sec.getByRole("radio", { name: /^Midnight/ }).check();
  await page.goto(`backlog?game=${g.id}`);
  await page.getByRole("dialog").getByRole("button", { name: "Start playing" }).click();
  await page.getByRole("dialog", { name: "Start playing" }).getByRole("button", { name: "Start playing" }).click();
  await hears(page, "midnight start");
  await page.evaluate(() => localStorage.setItem("gt-style", "classic"));
});

test.describe("the case sounds", () => {
  test.use({ reducedMotion: "reduce" });

  test("still play, with their own mute", async ({ page }) => {
    await soundsOn(page);
    await page.goto("./?pick=1");
    const dialog = page.getByRole("dialog", { name: "Pick for tonight" });
    await dialog.getByRole("button", { name: "No limit" }).click();
    await dialog.getByRole("button", { name: "Open a case" }).click();
    await dialog.getByRole("button", { name: "Open case" }).click();
    await expect(dialog.getByRole("region", { name: "Result" })).toBeVisible();
    await expect.poll(() => heard(page)).toEqual(["case"]);
    expect(await log<number>(page, "oscillators")).toBeGreaterThan(0);
    expect(await log<number>(page, "contexts")).toBe(1); // shared with the app's sounds

    // Muting the case leaves the app's sounds on.
    await dialog.getByRole("button", { name: "Mute sounds" }).click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gt.sounds")!).on)).toBe(true);
    const sec = await openSettings(page, "appearance");
    await sec.getByRole("button", { name: "Play Finish a game" }).click();
    await hears(page, "classic finish");
    expect(await page.evaluate(() => localStorage.getItem("gt.caseSound"))).toBe("off");
  });
});

test("on a phone: no sideways scroll, and everything is big enough to tap", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await soundsOn(page);
  const sec = await openSettings(page, "appearance");
  const block = sec.locator(".snd");
  await expect(block).toBeVisible();
  const targets = [sec.locator("label.check", { hasText: "Play sounds" }), block.getByRole("slider"), ...(await block.locator("label.check").all()), ...(await block.getByRole("button").all())];
  expect(targets).toHaveLength(14);
  for (const t of targets) {
    const box = (await t.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
