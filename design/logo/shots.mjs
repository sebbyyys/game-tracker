// node design/logo/shots.mjs [folder for the screenshots]
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "../../node_modules/@playwright/test/index.mjs";
const out = process.argv[2] ?? join(tmpdir(), "gt-logo-shots");
const b = await chromium.launch();
for (const [vw, vh, tag] of [[1440, 900, "desk"], [390, 844, "phone"]])
  for (const theme of ["dark", "light"]) {
    const ctx = await b.newContext({ viewport: { width: vw, height: vh }, colorScheme: theme });
    await ctx.addInitScript((t) => localStorage.setItem("gt-theme", t), theme);
    const p = await ctx.newPage();
    await p.goto("http://127.0.0.1:5173/"); await p.waitForTimeout(1500);
    await p.screenshot({ path: join(out, `${tag}-${theme}.png`) });
    if (tag === "desk") {
      await p.evaluate(() => { localStorage.setItem("gt-rail", "1"); document.documentElement.classList.add("rail"); });
      await p.waitForTimeout(600);
      await p.screenshot({ path: join(out, `rail-${theme}.png`), clip: { x: 0, y: 0, width: 300, height: 300 } });
    }
    await p.route("**/api/auth/status*", (r) => r.fulfill({ json: { authMode: "password", signedIn: false } }));
    await p.route("**/api/auth**", (r) => r.fulfill({ json: { authMode: "password", signedIn: false } }));
    await p.reload(); await p.waitForTimeout(1500);
    await p.screenshot({ path: join(out, `login-${tag}-${theme}.png`) });
    await ctx.close();
  }
await b.close();
console.log(out);
