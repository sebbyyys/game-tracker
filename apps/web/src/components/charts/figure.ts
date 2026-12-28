/** A bar as drawn: its left edge, width and top. */
export interface BarBox {
  x: number;
  w: number;
  top: number;
}

/** A figure's baseline, lifted above a gridline that would strike through it. `lines` run from the lowest up. */
export const offLine = (y: number, lines: number[]) => lines.reduce((at, line) => (line > at - 11 && line < at + 1 ? line - 3 : at), y);

/**
 * Where the figure over bar `i` goes (`bars` run left to right). A figure can be wider than its bar, and on a taller
 * neighbour it cannot be read: it moves aside, and only when that is not enough goes above the neighbour. It stays
 * inside `edge`, except to get away from a taller bar on its left, when it may reach a little into the card.
 */
export function figureAt(bars: BarBox[], i: number, text: string, edge: number): { x: number; y: number } {
  const own = bars[i]!;
  const left = bars[i - 1];
  const right = bars[i + 1];
  const half = text.length * 3.5;
  const centre = own.x + own.w / 2;
  const y = own.top - 6;
  const reaches = (b: BarBox | undefined): b is BarBox => !!b && b.top < y + 2;
  const end = edge + (reaches(left) ? 15 : 0) - half;
  const most = Math.min(end, reaches(right) ? right.x - half - 1 : Infinity);
  const x = Math.max(Math.min(centre, most), reaches(left) ? left.x + left.w + half + 1 : 0);
  if (x <= most + 0.5) return { x, y };
  return { x: Math.min(centre, end), y: Math.min(own.top, left?.top ?? own.top, right?.top ?? own.top) - 6 };
}
