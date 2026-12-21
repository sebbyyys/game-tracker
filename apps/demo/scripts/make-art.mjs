#!/usr/bin/env node
/**
 * One-off, run by hand (not in CI): draws the demo's own achievement icons and profile picture as small SVG files in
 * apps/demo/public/art/. They are original drawings, not any game's artwork.
 *
 *   node apps/demo/scripts/make-art.mjs
 *
 * Each motif gets "<name>.svg" (in colour, for unlocked) and "<name>-locked.svg" (grey). The seed's `demoIcons` says
 * which achievement uses which motif.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../public/art");

const dot = (x, y, r) => `M${x} ${y - r}a${r} ${r} 0 1 0 0 ${2 * r}a${r} ${r} 0 1 0 0 ${-2 * r}z`;
const path = (d) => `<path fill-rule="evenodd" d="${d}"/>`;

/** name -> [hue, shapes in a 64x64 box]. */
const MOTIFS = {
  bell: [42, path("M32 12c-2 0-3.2 1.2-3.2 3v1.6C22.6 18 19 23.500 19 31v8l-4 6h34l-4-6v-8c0-7.500-3.600-13-9.800-14.400V15c0-1.800-1.200-3-3.200-3z") + path("M26.500 48h11a5.500 5.500 0 0 1-11 0z")],
  feather: [190, path("M51 12C33 13 20 25 18 42l-6 9 3 2 6-8c19 0 31-13 30-33zM23 41c5-9 12-16 21-22-7 8-12 15-17 23z")],
  key: [35, path(`${dot(22, 32, 11)}${dot(22, 32, 4.5)}`) + path("M32 29h22v6h-4v8h-5v-8h-3v5h-5v-5h-5z")],
  leaf: [130, path("M51 12C27 13 15 24 15 38c0 4 1 7 3 9l-5 6 3 2 5-6c2 1 5 2 8 2 15 0 25-15 22-39zM23 45c4-11 11-19 20-25-7 9-13 17-16 26z")],
  flame: [14, path("M33 9c2 11 15 15 15 29a16 16 0 0 1-32 0c0-7 3-11 7-14 0 5 2 8 4 9-1-10 1-17 6-24zM32 35c-3 4-6 6-6 10a6 6 0 0 0 12 0c0-4-3-6-6-10z")],
  compass: [205, path(`${dot(32, 32, 21)}${dot(32, 32, 16.5)}`) + path(`M43 21l-6 16-16 6 6-16z${dot(32, 32, 2.5)}`)],
  bolt: [52, path("M37 9L17 36h12l-4 19 22-30H34z")],
  heart: [345, path("M32 52S12 40 12 26c0-6.500 5-12 11.500-12 3.800 0 6.800 2 8.500 5 1.700-3 4.700-5 8.500-5C47 14 52 19.500 52 26c0 14-20 26-20 26z")],
  mountain: [215, path("M6 50l19-31 9 14 5-8 19 25zM25 25l-6 10 5-2 3 3 4-3z")],
  gem: [285, path("M21 14h22l11 14-22 24-22-24zM22 18l-6 9h9zm8 0l-3 9h10l-3-9zm12 0l-3 9h9zM16 31l11 12-4-12zm11 0l5 15 5-15zm14 0l-4 12 11-12z")],
  shield: [160, path("M32 9l21 8v13c0 13-9 21-21 25-12-4-21-12-21-25V17zM32 17l-13 5v8c0 8 5 13 13 17z")],
  crown: [45, path("M11 20l11 9 10-17 10 17 11-9-6 27H17z") + path("M17 50h30v5H17z")],
  moon: [250, path("M37 11a21 21 0 1 0 15 33A18 18 0 0 1 37 11z") + path("M48 14l2.200 4.800 4.800 2.200-4.800 2.200L48 28l-2.200-4.800-4.800-2.200 4.800-2.200z")],
  paw: [25, path("M32 32c7.500 0 14 9 14 15 0 4-3 6-6.500 6-3 0-4.500-2-7.500-2s-4.500 2-7.500 2c-3.500 0-6.500-2-6.500-6 0-6 6.500-15 14-15z") + path(`${dot(15, 31, 5.5)}${dot(24, 19, 6)}${dot(40, 19, 6)}${dot(49, 31, 5.5)}`)],
  skull: [265, path(`M32 10c-12 0-21 8.500-21 19 0 6 3 11 8 14v10h7v-6h3v6h6v-6h3v6h7V43c5-3 8-8 8-14 0-10.500-9-19-21-19z${dot(23.5, 30, 5.5)}${dot(40.5, 30, 5.5)}M32 36l-3.500 7h7z`)],
  flag: [0, path("M15 9h5v46h-5z") + path("M22 13c9-5 16 5 29 1v23c-13 4-20-6-29-1z")],
  dice: [320, path(`M20 12h24a8 8 0 0 1 8 8v24a8 8 0 0 1-8 8H20a8 8 0 0 1-8-8V20a8 8 0 0 1 8-8z${dot(22, 22, 4)}${dot(42, 22, 4)}${dot(32, 32, 4)}${dot(22, 42, 4)}${dot(42, 42, 4)}`)],
  potion: [170, path("M24 9h16v5h-2.500v11l11.500 18c3.500 6 0 11-7 11H22c-7 0-10.500-5-7-11l11.500-18V14H24zM22.500 39l-3.500 5.500c-1.500 3 0 4.500 2.500 4.500h21c2.500 0 4-1.500 2.500-4.500L41.500 39c-7 3-11-3-19 0z")],
  star: [48, path("M32 9l6.800 14.500 15.700 2-11.500 11 3 15.500L32 44.500 18 52l3-15.500-11.500-11 15.700-2z")],
  map: [95, path("M10 17l12-5v35l-12 5z") + path("M26 12l12 5v35l-12-5z") + path("M42 17l12-5v35l-12 5z")],
  book: [230, path("M10 15c9-3.500 16-2 20.500 2.500V52C26 48 19 47 10 49.500z") + path("M54 15c-9-3.500-16-2-20.500 2.500V52C38 48 45 47 54 49.500z")],
  eye: [275, path(`M32 15c14 0 23 17 23 17s-9 17-23 17S9 32 9 32s9-17 23-17z${dot(32, 32, 10.5)}${dot(32, 32, 5)}`)],
  sun: [30, path(dot(32, 32, 11)) + [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<rect x="29.500" y="7" width="5" height="10" rx="2.500" transform="rotate(${a} 32 32)"/>`).join("")],
  sword: [355, path("M54 10v10L30 44 20 34 44 10z") + path("M17 31l16 16-4 4-16-16z") + path("M19 40l5 5-8 8-5-5z") + path(dot(12, 52, 4.5))],
  hourglass: [40, path("M16 9h32v5h-3.500c0 9-4.500 14-9 18 4.500 4 9 9 9 18H48v5H16v-5h3.500c0-9 4.500-14 9-18-4.500-4-9-9-9-18H16zM24 14c0 7 4 11 8 15 4-4 8-8 8-15z")],
  rocket: [195, path(`M32 7c10 8 13 20 9.500 35h-19C19 27 22 15 32 7z${dot(32, 25, 5.5)}`) + path("M22 31l-10 11v10l11-8z") + path("M42 31l10 11v10l-11-8z") + path("M26 45h12l-6 12z")],
};

const tile = (top, bottom, glyph, opacity) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient><rect width="64" height="64" fill="url(#g)"/><g transform="translate(32 32) scale(.82) translate(-32 -32)" fill="${glyph}" opacity="${opacity}">@</g></svg>\n`;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(resolve(OUT, "ach"), { recursive: true });

for (const [name, [hue, shapes]] of Object.entries(MOTIFS)) {
  writeFileSync(resolve(OUT, "ach", `${name}.svg`), tile(`hsl(${hue} 72% 52%)`, `hsl(${(hue + 334) % 360} 68% 30%)`, "#fff", 0.95).replace("@", shapes));
  writeFileSync(resolve(OUT, "ach", `${name}-locked.svg`), tile("#55585f", "#2c2e33", "#c4c7cd", 0.7).replace("@", shapes));
}

// "Demo player": a little robot, in keeping with the icons above.
writeFileSync(
  resolve(OUT, "avatar.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(205 80% 58%)"/><stop offset="1" stop-color="hsl(262 62% 40%)"/></linearGradient><rect width="64" height="64" fill="url(#g)"/><path d="M31 11h2v9h-2z" fill="#fff"/><circle cx="32" cy="11" r="3.500" fill="hsl(45 95% 62%)"/><rect x="10" y="31" width="5" height="12" rx="2.500" fill="#dfe6f5"/><rect x="49" y="31" width="5" height="12" rx="2.500" fill="#dfe6f5"/><rect x="14" y="20" width="36" height="33" rx="11" fill="#fff"/><rect x="19" y="27" width="26" height="13" rx="6.500" fill="hsl(232 40% 18%)"/><circle cx="26.500" cy="33.500" r="3" fill="hsl(172 85% 62%)"/><circle cx="37.500" cy="33.500" r="3" fill="hsl(172 85% 62%)"/><path d="M26 45q6 4 12 0" fill="none" stroke="hsl(232 40% 18%)" stroke-width="2.500" stroke-linecap="round"/></svg>\n`,
);
console.log(`${Object.keys(MOTIFS).length} achievement motifs and the avatar written to ${OUT}`);
