// Generates A–D.svg and A–D-icon.svg. Run: node design/logo/build.mjs
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const MARK = { v: "#875BF7", b: "#2E90FA", g: "#12B76A" };   // read on dark and light
const TILE = { v: "#A48AFB", b: "#53B1FD", g: "#32D583" };   // app dark-theme hues, on #121212
const f = (n) => +n.toFixed(2);
const pt = (r, a) => [f(32 + r * Math.cos((a * Math.PI) / 180)), f(32 + r * Math.sin((a * Math.PI) / 180))];
const arc = (r, a0, a1) => { const [x0, y0] = pt(r, a0), [x1, y1] = pt(r, a1); return `M${x0} ${y0}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`; };

const A = (c, id) => `<g fill="none" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">
<path d="${arc(22, -72, 14)}" stroke="${c.v}"/><path d="${arc(22, 46, 132)}" stroke="${c.b}"/><path d="${arc(22, 164, 252)}" stroke="${c.g}"/>
<path d="M23.5 32.5l6 6.5 11-13" stroke="${c.g}" stroke-width="6.5"/></g>`;

const card = (x, y, w, h, r, c, cutRect, id) => cutRect
  ? `<mask id="${id}"><rect width="64" height="64" fill="#fff"/><rect x="${cutRect[0]}" y="${cutRect[1]}" width="${cutRect[2]}" height="${cutRect[3]}" rx="${r + 3}" fill="#000"/></mask><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}" mask="url(#${id})"/>`
  : `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`;
const B = (c, id) => {
  const w = 30, h = 38, r = 5;
  const P = [[7, 6], [16, 14], [25, 20]]; // back, middle, front (top-left)
  const cut = (i) => [P[i + 1][0] - 3, P[i + 1][1] - 3, w + 6, h + 6];
  return `${card(...P[0], w, h, r, c.v, cut(0), id + "0")}${card(...P[1], w, h, r, c.b, cut(1), id + "1")}${card(...P[2], w, h, r, c.g)}
<path d="M32.5 39.5l5 5.5 9-11" fill="none" stroke="#121212" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;
};

const C = (c, id) => `<mask id="${id}"><rect width="64" height="64" fill="#fff"/><path d="M26 22.5v15.2a1.6 1.6 0 0 0 2.4 1.4l12.6-7.6a1.6 1.6 0 0 0 0-2.8l-12.6-7.6A1.6 1.6 0 0 0 26 22.5z" fill="#000"/></mask>
<path d="M14 11a5 5 0 0 1 5-5h26a5 5 0 0 1 5 5v33H14z" fill="${c.b}" mask="url(#${id})"/>
<path d="M14 47.5h36V56.5a1.8 1.8 0 0 1-2.9 1.4L32 46.4 16.9 57.9A1.8 1.8 0 0 1 14 56.5z" fill="${c.g}"/>`;

const D = (c) => {
  const s = 14, g = 4.5, o = 32 - (3 * s + 2 * g) / 2;
  const on = { "1,0": c.v, "2,1": c.b, "1,2": c.g, "0,2": c.g };
  let out = "";
  for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) {
    const k = `${r},${q}`, x = f(o + q * (s + g)), y = f(o + r * (s + g));
    out += on[k] ? `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="3.5" fill="${on[k]}"/>`
      : `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="3.5" fill="${c.v}" fill-opacity=".3"/>`;
  }
  return out;
};

const marks = { A, B, C, D };
const scale = { A: 0.92, B: 0.9, C: 0.88, D: 0.92 };
for (const [k, fn] of Object.entries(marks)) {
  writeFileSync(join(dir, `${k}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${fn(MARK, k + "m")}</svg>\n`);
  const s = scale[k];
  writeFileSync(join(dir, `${k}-icon.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#121212"/><g transform="translate(32 32) scale(${s}) translate(-32 -32)">${fn(TILE, k + "t")}</g></svg>\n`);
}
