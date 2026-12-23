/** Puts the part of Settings someone asked for in view: unfolds it, scrolls there and, for a search result, lights up the row. */

const ROW = ".st-srow, .field, .st-fold, .lp-row, .st-block, .ts-card, label.check, dl > div, .st-sec";

/** The labelled thing in a section with this wording: a row, a field, a fold or a card. */
function findRow(section: Element, names: string[]): HTMLElement | null {
  const marks = [...section.querySelectorAll<HTMLElement>("h2, h3, h4, label, .lbl, dt")];
  for (const name of names) {
    const mark = marks.find((m) => m.textContent?.trim() === name);
    if (mark) return mark.closest<HTMLElement>(ROW) ?? mark;
  }
  return null;
}

function unfold(el: Element) {
  for (let e: Element | null = el; e; e = e.parentElement) if (e instanceof HTMLDetailsElement) e.open = true;
}

const toBlock = (el: HTMLElement): ScrollLogicalPosition => (el.offsetHeight > innerHeight * 0.6 ? "start" : "center");

function light(el: HTMLElement) {
  el.classList.add("st-hit");
  setTimeout(() => el.classList.remove("st-hit"), 2400);
}

/**
 * `section` null or `top`: the top of the page. `names`: that row of the section. The page is still filling as lookups
 * answer, so the spot is held until it settles, or until the visitor touches the page. Returns a function that stops it.
 */
export function reveal({ section, names, top, watch }: { section: string | null; names: string[] | null; top: boolean; watch: Element }): () => void {
  let done = false;
  let lit: HTMLElement | null = null;
  const run = () => {
    if (done) return;
    const sec = section ? document.getElementById(section) : null;
    if (sec && !names) for (const d of sec.querySelectorAll<HTMLDetailsElement>("details[data-onlink]")) d.open = true;
    const row = sec && names ? findRow(sec, names) : null;
    if (row) {
      unfold(row);
      if (row !== lit) light((lit = row));
      row.scrollIntoView({ block: toBlock(row) });
    } else if (sec && !top) sec.scrollIntoView({ block: "start" });
    else window.scrollTo(0, 0);
  };
  const stop = () => {
    done = true;
    ro.disconnect();
    cancelAnimationFrame(raf);
    clearInterval(tick);
    clearTimeout(end);
    for (const e of INPUT) removeEventListener(e, stop, true);
  };
  const INPUT = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  const ro = new ResizeObserver(run);
  ro.observe(watch);
  const raf = requestAnimationFrame(run);
  const tick = setInterval(run, 150);
  const end = setTimeout(() => {
    // A row that never turned up (a part this server doesn't have): light the section it would be in.
    const sec = section ? document.getElementById(section) : null;
    if (names && !lit && sec && !done) light(sec);
    stop();
  }, 1500);
  for (const e of INPUT) addEventListener(e, stop, { capture: true, passive: true });
  return stop;
}
