/** Platform icons: a built-in icon beside a known platform, an uploaded icon (put back afterwards), and the Show platform icons switch. */
import { expect, test } from "@playwright/test";
import { crc32, deflateSync } from "node:zlib";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

/** A solid 64 by 64 PNG (the browser scales it to 128). */
function png(size: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.writeUIntBE(0xe0307a, y * (size * 3 + 1) + 1 + x * 3, 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

type Item = { key: string; name: string; games: number; iconUrl: string | null };
const items = async (page: import("@playwright/test").Page) => ((await (await page.request.get("api/platforms")).json()) as { items: Item[] }).items;

test("a known platform shows an icon before its name on the backlog", async ({ page }) => {
  await page.goto("backlog");
  const label = page.locator(".pi-l").first();
  await expect(label).toBeVisible();
  await expect(label.locator(".pi")).toBeVisible();
  await expect(label.locator(".pi")).toHaveAttribute("aria-hidden", "true");
  await expect(label.locator(".pi-t")).not.toBeEmpty();
});

test("upload an icon for a platform, then go back to automatic", async ({ page }) => {
  const first = (await items(page)).find((p) => p.games > 0);
  test.skip(!first, "No platform in use");
  const name = first!.name;
  try {
    await page.goto("settings#platform-icons");
    const sec = page.locator("#platform-icons");
    await expect(sec).toBeVisible();
    await expect(sec.getByText(/PNG, JPEG, WebP or SVG/)).toBeVisible();
    await page.locator(`input[type="file"][aria-label="Choose an icon for ${name}"]`).setInputFiles({ name: "icon.png", mimeType: "image/png", buffer: png(64) });
    await expect(sec.locator("li", { hasText: name }).getByText(/your icon/)).toBeVisible();
    const row = (await items(page)).find((p) => p.key === first!.key)!;
    expect(row.iconUrl).toMatch(/\/api\/platforms\/icon\/\d+\?v=\d+$/);
    const res = await page.request.get(row.iconUrl!);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("image/png");
    await expect(sec.locator("li", { hasText: name }).locator(`.pi img`)).toBeVisible();
    await sec.locator("li", { hasText: name }).getByRole("button", { name: "Use automatic" }).click();
    await expect(sec.locator("li", { hasText: name }).getByText(/your icon/)).toHaveCount(0);
    expect((await items(page)).find((p) => p.key === first!.key)!.iconUrl).toBeNull();
  } finally {
    await page.request.delete(`api/platforms/icon?name=${encodeURIComponent(name)}`, { headers: H });
  }
});

test("a too-small picture is refused with a plain message", async ({ page }) => {
  const first = (await items(page)).find((p) => p.games > 0);
  test.skip(!first, "No platform in use");
  await page.goto("settings#platform-icons");
  await page.locator(`input[type="file"][aria-label="Choose an icon for ${first!.name}"]`).setInputFiles({ name: "tiny.png", mimeType: "image/png", buffer: png(8) });
  await expect(page.getByText(/at least 32 by 32 pixels/).last()).toBeVisible();
  expect((await items(page)).find((p) => p.key === first!.key)!.iconUrl).toBeNull();
});

test("the Show platform icons switch hides and shows them", async ({ page }) => {
  try {
    await page.goto("backlog");
    const icon = page.locator(".pi-l .pi").first();
    await expect(icon).toBeVisible();
    await page.goto("settings#platform-icons");
    const sw = page.getByRole("switch", { name: "Show platform icons" });
    await expect(sw).toBeChecked();
    await sw.uncheck();
    await page.goto("backlog");
    await expect(page.locator(".pi-l .pi").first()).toBeHidden();
    await page.goto("settings#platform-icons");
    await page.getByRole("switch", { name: "Show platform icons" }).check();
    await page.goto("backlog");
    await expect(page.locator(".pi-l .pi").first()).toBeVisible();
  } finally {
    await page.evaluate(() => localStorage.removeItem("gt-platform-icons"));
  }
});
