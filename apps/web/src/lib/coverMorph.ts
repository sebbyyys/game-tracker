import { readOpenIn } from "./openGames.ts";
import type { Style } from "./looks.ts";

/**
 * For the window in the middle: the cover you clicked grows into the window's art, and shrinks back on close.
 * The router already runs every navigation as a view transition (main.tsx wraps the call), so this only names the two
 * pictures at the right moments. The side panel, phones and switching between games are left exactly as they were,
 * and with reduced motion, or without view transitions, the window simply fades.
 */

type Start = typeof document.startViewTransition;
type Arg = Parameters<Start>[0];

const COVER = "dw-cover";
/** How long the new page may wait for the window's art before giving up on the morph. */
const WAIT_MS = 350;
/** How long after a click or key press a navigation still counts as coming from it. */
const FRESH_MS = 3000;

let activated: { el: Element; at: number } | null = null;
/** The cover each open window grew out of, so closing puts it back there. */
let origin: { id: number; el: HTMLElement } | null = null;
let named: HTMLElement[] = [];
let run = 0;

if (typeof document !== "undefined") {
  const note = (e: Event) => {
    if (e.type === "keydown" && !["Enter", " "].includes((e as KeyboardEvent).key)) return;
    if (e.target instanceof Element) activated = { el: e.target, at: performance.now() };
  };
  document.addEventListener("pointerdown", note, { capture: true, passive: true });
  document.addEventListener("keydown", note, { capture: true, passive: true });
}

function visible(el: Element) {
  const r = el.getBoundingClientRect();
  return r.width >= 24 && r.height >= 24 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && getComputedStyle(el).visibility === "visible";
}

/** The first picture of this game's art inside `root` that is on screen. */
function artIn(root: ParentNode, id: number): HTMLElement | null {
  for (const img of root.querySelectorAll<HTMLImageElement>(`img[src*="/api/games/${id}/art/"]`)) {
    const el = img.closest<HTMLElement>(".gart") ?? img;
    if (img.naturalWidth > 0 && visible(el) && !el.closest("dialog, .dw-root")) return el;
  }
  return null;
}

/** The cover that was clicked: looked for around the click first, then in this game's row (keyboard opening). */
function clickedCover(id: number): HTMLElement | null {
  if (!activated || performance.now() - activated.at > FRESH_MS || !activated.el.isConnected) return null;
  let el: Element | null = activated.el;
  if (el.closest("dialog, .dw-root")) return null;
  for (let up = 0; el && up < 6 && el !== document.body && el.tagName !== "MAIN"; up++, el = el.parentElement) {
    const found = artIn(el, id);
    if (found) return found;
    const row: string | null = el.getAttribute("data-game-id");
    if (row != null) return null; // the clicked row or card has no picture of its own
  }
  for (const row of document.querySelectorAll(`main [data-game-id="${id}"]`)) {
    const found = artIn(row, id);
    if (found) return found;
  }
  return null;
}

/** Where a closing window's art goes: the cover it came from, or this game's row or card. */
function homeCover(id: number): HTMLElement | null {
  if (origin?.id === id && origin.el.isConnected && visible(origin.el)) return origin.el;
  for (const row of document.querySelectorAll(`main [data-game-id="${id}"]`)) {
    const found = artIn(row, id);
    if (found) return found;
  }
  return null;
}

const openWindow = () => document.querySelector<HTMLElement>(".dw-root:not(.dw-ghost) .dw[data-game]");
const windowArt = () => openWindow()?.querySelector<HTMLElement>(".dw-hero .gart:not([data-art='none'])") ?? null;
/** The art can only travel from where it can be seen: not once the window has been scrolled past it. */
const artOnClose = () => ((openWindow()?.querySelector(".dw-scroll")?.scrollTop ?? 0) < 48 ? windowArt() : null);

function name(el: HTMLElement) {
  el.style.viewTransitionName = COVER;
  named.push(el);
}
function unname() {
  for (const el of named) {
    el.style.viewTransitionName = "";
    el.style.backgroundImage = "";
    el.style.backgroundSize = "";
  }
  named = [];
}
function reset() {
  unname();
  document.documentElement.classList.remove("dw-vt", "dw-morph");
}

async function waitFor<T>(find: () => T | null): Promise<T | null> {
  const end = performance.now() + WAIT_MS;
  let found = find();
  while (!found && performance.now() < end) {
    await new Promise((r) => setTimeout(r, 16));
    found = find();
  }
  return found;
}

/** `start(arg)`, with the cover morph added when this navigation opens or closes the window. `next` is the new `?game=`. */
export function startWithCoverMorph(start: Start, arg: Arg, next: unknown): ViewTransition {
  const shown = openWindow();
  const from = shown ? Number(shown.dataset.game) : null;
  const to = Number(next) > 0 ? Number(next) : null;
  if (from === to) return start(arg);

  const html = document.documentElement;
  const inMiddle = from != null ? shown!.closest(".dw-mid") != null : readOpenIn((html.dataset.style ?? "classic") as Style) === "middle" && !matchMedia("(max-width: 760px)").matches;
  reset();
  if (!inMiddle) return start(arg);

  const mine = ++run;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let source: HTMLElement | null = null;
  if (!still && from == null && to != null) {
    source = clickedCover(to);
    if (source) origin = { id: to, el: source };
  } else if (!still && from != null && to == null) source = artOnClose();
  const src = source?.querySelector("img")?.currentSrc || (source instanceof HTMLImageElement ? source.currentSrc : "");

  // While the window comes or goes, <main> is not a layer of its own: it would be painted over the window.
  html.classList.add("dw-vt");
  if (source) {
    html.classList.add("dw-morph");
    name(source);
  }

  const update = typeof arg === "function" ? arg : arg?.update;
  const morphed = async () => {
    unname(); // the old picture has been taken
    await update?.();
    if (!source || mine !== run) return;
    if (to != null) {
      const art = await waitFor(windowArt);
      if (!art || mine !== run) return;
      // Until the large picture has loaded, the clicked one stands in for it.
      if (src && !art.querySelector("img")?.complete) {
        art.style.backgroundImage = `url("${src}")`;
        art.style.backgroundSize = "cover";
      }
      name(art);
    } else if (from != null) {
      const home = homeCover(from);
      if (home) name(home);
    }
  };

  const t = start(typeof arg === "function" || !arg ? morphed : { ...arg, update: morphed });
  const done = () => void (mine === run && reset());
  t.finished.then(done, done);
  return t;
}
