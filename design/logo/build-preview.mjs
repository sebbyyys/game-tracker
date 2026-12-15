import { writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const opts = {
  A: ["Progress", "Ring of three segments (backlog, playing, completed) with a check inside."],
  B: ["Stack", "Three offset cases in the section hues; the front one is ticked."],
  C: ["Save point", "Bookmark with a play triangle cut out; the tail is the completed hue."],
  D: ["Log grid", "3x3 log grid where the filled squares trace a check, shifting backlog to completed."],
};
const img = (k, px, kind = "icon") => `<img src="${k}${kind === "icon" ? "-icon" : ""}.svg" width="${px}" height="${px}" style="max-width:100%" alt="">`;
const lock = (k, theme) => `<div class="side ${theme}"><span class="brand">${img(k, 28)}<span class="bt">Game Tracker</span></span></div>`;
const row = (k) => `<section class="opt"><h2><b>${k}</b> ${opts[k][0]}</h2><p>${opts[k][1]}</p>
<div class="r"><div class="cap">Icon tile</div><div class="sizes">${[16, 32, 64, 180].map((p) => `<figure>${img(k, p)}<figcaption>${p}</figcaption></figure>`).join("")}</div></div>
<div class="r"><div class="cap">Mark only</div><div class="sizes"><span class="m dk">${img(k, 16, "m")}${img(k, 32, "m")}${img(k, 64, "m")}</span><span class="m lt">${img(k, 16, "m")}${img(k, 32, "m")}${img(k, 64, "m")}</span></div></div>
<div class="r"><div class="cap">Sidebar lockup</div><div class="locks">${lock(k, "dk")}${lock(k, "lt")}</div></div>
<div class="r"><div class="cap">Home screen, 60 px</div><div class="phones"><span class="ph dk"><span class="ic">${img(k, 60)}</span><i>Game Tracker</i></span><span class="ph lt"><span class="ic">${img(k, 60)}</span><i>Game Tracker</i></span></div></div></section>`;
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Logo options</title><style>
@font-face{font-family:"Archivo Cond";src:url("../../apps/web/src/assets/fonts/archivo-latin-wdth-normal.woff2") format("woff2-variations");font-weight:100 900;font-stretch:62% 125%}
@font-face{font-family:"Schibsted Grotesk";src:url("../../apps/web/src/assets/fonts/schibsted-grotesk-latin-wght-normal.woff2") format("woff2-variations");font-weight:400 900}
*{box-sizing:border-box}body{margin:0;font:400 13px/1.45 "Schibsted Grotesk",Arial,sans-serif}
.half{padding:28px 32px}.half.dk{background:#0B0B0B;color:#fff}.half.lt{background:#F7F7F7;color:#171717}
.half>h1{font:650 22px/1 "Archivo Cond";font-stretch:78%;margin:0 0 20px;opacity:.7}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px}
.opt h2{font:650 20px/1 "Archivo Cond";font-stretch:78%;margin:0 0 6px}.opt h2 b{opacity:.5;margin-right:4px}
.opt p{margin:0 0 14px;min-height:38px;opacity:.75;font-size:12.5px}
.r{margin-bottom:16px}.cap{font-size:11.5px;opacity:.55;margin-bottom:6px}
.sizes{display:flex;align-items:flex-end;gap:8px}figure{margin:0;text-align:center}figcaption{font-size:10.5px;opacity:.5;margin-top:4px}
.m{display:inline-flex;align-items:flex-end;gap:10px;padding:8px 10px;border-radius:8px}.m.dk{background:#111}.m.lt{background:#fff;border:1px solid #0002}
.locks{display:flex;flex-direction:column;gap:8px}.side{padding:10px 12px;border-radius:10px;width:220px}
.side.dk{background:#111;color:#fff;border:1px solid #fff2}.side.lt{background:#F1F1F1;color:#171717;border:1px solid #0002}
.brand{display:flex;align-items:center;gap:12px;height:40px;font:650 19px/1 "Archivo Cond";font-stretch:78%;letter-spacing:.005em}
.phones{display:flex;gap:12px}.ph{padding:14px 18px 8px;border-radius:16px;text-align:center}.ph.dk{background:linear-gradient(#1b2433,#0d1018)}.ph.lt{background:linear-gradient(#cfe0f5,#f2e8dc)}
.ph .ic{display:block;width:60px;height:60px;border-radius:14px;overflow:hidden}.ph i{display:block;font:500 10.5px/1 "Schibsted Grotesk";margin-top:6px;font-style:normal;color:#fff}.ph.lt i{color:#222}
img{display:block}
</style></head><body>
<div class="half dk" id="dark"><h1>Dark</h1><div class="grid">${["A", "B", "C", "D"].map(row).join("")}</div></div>
<div class="half lt" id="light"><h1>Light</h1><div class="grid">${["A", "B", "C", "D"].map(row).join("")}</div></div>
</body></html>`;
writeFileSync(join(dir, "preview.html"), html);
