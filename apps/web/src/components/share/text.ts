/** Fitting words into boxes, and file names. Pure: the canvas only supplies the measuring. */

export type Measure = (text: string) => number;

/** The text cut to the width, with an ellipsis when something had to go. */
export function ellipsize(measure: Measure, text: string, maxWidth: number): string {
  if (measure(text) <= maxWidth) return text;
  const chars = [...text];
  while (chars.length > 1 && measure(`${chars.join("").trimEnd()}…`) > maxWidth) chars.pop();
  return `${chars.join("").trimEnd()}…`;
}

/** Greedy wrap. A word wider than the box is broken by characters, and `broke` says so. */
export function wrapText(measure: Measure, text: string, maxWidth: number): { lines: string[]; broke: boolean } {
  const lines: string[] = [];
  let line = "";
  let broke = false;
  for (let word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= maxWidth) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    while (measure(word) > maxWidth && [...word].length > 1) {
      const chars = [...word];
      let n = chars.length - 1;
      while (n > 1 && measure(chars.slice(0, n).join("")) > maxWidth) n--;
      lines.push(chars.slice(0, n).join(""));
      word = chars.slice(n).join("");
      broke = true;
    }
    line = word;
  }
  if (line) lines.push(line);
  return { lines, broke };
}

/** At most `maxLines` lines; whatever is left over ends in an ellipsis on the last one. */
export function clampLines(measure: Measure, text: string, maxWidth: number, maxLines: number): string[] {
  const { lines } = wrapText(measure, text, maxWidth);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(measure, lines.slice(maxLines - 1).join(" "), maxWidth);
  return kept;
}

/** A list of facts on as few lines as will hold them, breaking between facts and never inside one that fits. */
export function wrapFacts(measure: Measure, facts: readonly string[], maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const fact of facts) {
    const next = line ? `${line}, ${fact}` : fact;
    if (!line || measure(next) <= maxWidth) line = next;
    else {
      lines.push(`${line},`);
      line = fact;
    }
  }
  if (line) lines.push(line);
  return lines.map((l) => ellipsize(measure, l, maxWidth));
}

export interface FitOptions {
  maxWidth: number;
  maxLines: number;
  maxHeight?: number;
  /** Font sizes to try, biggest first. */
  from: number;
  to: number;
  /** Line height as a multiple of the size. */
  lineHeight: number;
  measureAt: (size: number) => Measure;
}

/**
 * The biggest size at which the text fits whole (no broken words, no cut). Only when even the smallest size can't, it is
 * cut at the lines that are left.
 */
export function fitText(text: string, { maxWidth, maxLines, maxHeight = Infinity, from, to, lineHeight, measureAt }: FitOptions): { size: number; lines: string[] } {
  for (let size = Math.max(from, to); size >= to; size -= 2) {
    const { lines, broke } = wrapText(measureAt(size), text, maxWidth);
    if (!broke && lines.length <= maxLines && lines.length * size * lineHeight <= maxHeight) return { size, lines };
  }
  const room = Math.max(1, Math.min(maxLines, Math.floor(maxHeight / (to * lineHeight))));
  return { size: to, lines: clampLines(measureAt(to), text, maxWidth, room) };
}

/** The first line of a text, cut at about `max` characters on a word. */
export function cutOnWord(text: string, max = 120): string {
  const line = (text.split(/\r?\n/).find((l) => l.trim()) ?? "").replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const head = line.slice(0, max + 1);
  const at = head.lastIndexOf(" ");
  return `${(at > max / 2 ? head.slice(0, at) : line.slice(0, max)).replace(/[\s,;:.–—-]+$/, "")}…`;
}

export function slug(text: string): string {
  const s = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return s || "game";
}

/** "hades-finished-post.png", "2026-wall-story.png". */
export const cardFilename = (name: string | number, card: string, size: string) => `${slug(String(name))}-${card}-${size}.png`;
