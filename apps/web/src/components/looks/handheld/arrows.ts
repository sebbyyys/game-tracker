/**
 * Where an arrow key, Home or End goes among things laid out in wrapping rows (each the only child of its list item):
 * along the row, or to the nearest one in the row above or below. Null when it isn't a moving key.
 */
export function arrowTarget(all: HTMLElement[], at: HTMLElement, key: string): HTMLElement | undefined | null {
  const i = all.indexOf(at);
  if (key === "ArrowRight") return all[i + 1];
  if (key === "ArrowLeft") return all[i - 1];
  if (key === "Home") return all[0];
  if (key === "End") return all[all.length - 1];
  if (key !== "ArrowUp" && key !== "ArrowDown") return null;
  const step = key === "ArrowDown" ? 1 : -1;
  const top = (el: HTMLElement) => el.parentElement!.offsetTop;
  const mid = (el: HTMLElement) => el.parentElement!.offsetLeft + el.parentElement!.offsetWidth / 2;
  let j = i;
  while (all[j] && top(all[j]!) === top(at)) j += step;
  const row = all[j] ? top(all[j]!) : null;
  let to: HTMLElement | undefined;
  for (; all[j] && top(all[j]!) === row; j += step) if (!to || Math.abs(mid(all[j]!) - mid(at)) < Math.abs(mid(to) - mid(at))) to = all[j];
  return to;
}
