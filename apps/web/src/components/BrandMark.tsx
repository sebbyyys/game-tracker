import type { CSSProperties } from "react";

// 3x3 log grid: the filled squares trace a check and move from backlog to playing to completed.
// Colours come from the section hue tokens, so the mark follows the dark/light theme.
const S = 14;
const G = 4.5;
const O = 32 - (3 * S + 2 * G) / 2;
const CELLS: { r: number; c: number; hue: "backlog" | "play" | "done" | null }[] = [
  { r: 0, c: 0, hue: null },
  { r: 0, c: 1, hue: null },
  { r: 0, c: 2, hue: "done" },
  { r: 1, c: 0, hue: "backlog" },
  { r: 1, c: 1, hue: null },
  { r: 1, c: 2, hue: "done" },
  { r: 2, c: 0, hue: null },
  { r: 2, c: 1, hue: "play" },
  { r: 2, c: 2, hue: null },
];
const FALLBACK = { backlog: "#A48AFB", play: "#53B1FD", done: "#32D583" };

export function BrandMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} aria-hidden="true" focusable="false">
      {CELLS.map(({ r, c, hue }) => {
        const fill = hue ? `var(--h-${hue}, ${FALLBACK[hue]})` : "color-mix(in srgb, var(--h-backlog, #A48AFB) 30%, transparent)";
        const style: CSSProperties = { fill };
        return <rect key={`${r}${c}`} x={O + c * (S + G)} y={O + r * (S + G)} width={S} height={S} rx={3.5} style={style} />;
      })}
    </svg>
  );
}
