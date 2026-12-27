/**
 * Round 62: "Back up everything" (then "Export everything") carries your own pictures, and Settings restores the ZIP as it is. Makes its own game and
 * cover. The restore puts back the ZIP taken a moment before, so the rest of the instance is as it was.
 */
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1280, height: 900 } });
const H = { "x-gt-client": "e2e" };
const TITLE = `Zz e2e pictures ${Date.now()}`;
let id = 0;

/** A plain one-colour PNG. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const rows = Buffer.alloc(height * (1 + width * 3), 0x8c);
  for (let y = 0; y < height; y++) rows[y * (1 + width * 3)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const COVER = png(60, 90);

test.afterAll(async ({ request }) => {
  if (id) await request.delete(`api/games/${id}`, { headers: H });
});

test("a cover removed after an export comes back when the ZIP is restored", async ({ page }) => {
  const made = await page.request.post("api/games", { headers: H, data: { title: TITLE } });
  expect(made.ok(), await made.text()).toBe(true);
  id = (await made.json()).result.id as number;
  const set = await page.request.post(`api/games/${id}/art/custom?slot=cover`, { headers: { ...H, "content-type": "image/png" }, data: COVER });
  expect(set.ok(), await set.text()).toBe(true);
  const cover = () => page.request.get(`api/games/${id}/art/custom?slot=cover`);

  await page.goto("settings#backup");
  const section = page.locator("#backup");
  const [download] = await Promise.all([page.waitForEvent("download"), section.getByRole("link", { name: "Back up everything" }).click()]);
  const zip = readFileSync(await download.path());
  expect(zip.includes(`pictures/games/${id}/`)).toBe(true);

  const gone = await page.request.delete(`api/games/${id}/art/custom`, { headers: H });
  expect(gone.ok(), await gone.text()).toBe(true);
  expect((await cover()).status()).toBe(404);

  await section.getByLabel("Backup file").setInputFiles({ name: download.suggestedFilename(), mimeType: "application/zip", buffer: zip });
  const dialog = page.getByRole("dialog", { name: "Restore from this backup?" });
  await dialog.getByRole("button", { name: "Replace everything" }).click();
  await expect(page.getByText(/^Restored \d+ games.*\d+ pictures? came back\./).first()).toBeVisible();
  await expect(dialog).toBeHidden();

  const back = await cover();
  expect(back.status()).toBe(200);
  expect(Buffer.compare(await back.body(), COVER)).toBe(0);
  // And the page shows it.
  await page.goto(`backlog?game=${id}`);
  const art = page.getByRole("dialog").locator(`img[src*="/api/games/${id}/art/"]`).first();
  await expect.poll(() => art.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});
