import type { Page } from "@playwright/test";

/**
 * Every piece of visible text in the matches of `within` (themselves and what they hold) that falls short against what is painted behind it, as readable lines.
 * Colours only: it composites the background colours of the element and its parents, not pictures or gradients.
 * Disabled things need 3:1, the rest `min`; large text (24px, or 18.66px bold) needs `large`.
 */
export function lowContrast(page: Page, min: number, within = "body", large = min): Promise<string[]> {
  return page.evaluate(
    ([min, within, large]) => {
      type C = [number, number, number, number];
      const parse = (s: string): C => {
        const rgb = /^rgba?\(([^)]+)\)/.exec(s);
        const srgb = /^color\(srgb ([^)]+)\)/.exec(s);
        const m = rgb ?? srgb;
        if (!m) throw new Error(`unknown colour ${s}`);
        const p = m[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
        const k = srgb ? 255 : 1;
        return [p[0]! * k, p[1]! * k, p[2]! * k, p[3] ?? 1];
      };
      const over = (t: C, b: C): C => [t[0] * t[3] + b[0] * (1 - t[3]), t[1] * t[3] + b[1] * (1 - t[3]), t[2] * t[3] + b[2] * (1 - t[3]), 1];
      const lum = (c: C) => {
        const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
        return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
      };
      const out = new Set<string>();
      const all = [...document.querySelectorAll<HTMLElement>(within)].flatMap((root) => [root, ...root.querySelectorAll<HTMLElement>("*")]);
      for (const el of new Set(all)) {
        const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join("");
        // Drawn pictures, and decoration hidden from screen readers, are not text to read.
        if (!text || el.closest('[aria-hidden="true"], svg, option')) continue;
        const box = el.getBoundingClientRect();
        if (box.width < 3 || box.height < 3 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const layers: C[] = [];
        let opacity = 1;
        let solid = false;
        for (let e: HTMLElement | null = el; e; e = e.parentElement) {
          const cs = getComputedStyle(e);
          opacity *= Number(cs.opacity);
          if (solid) continue;
          const bg = parse(cs.backgroundColor);
          if (bg[3] > 0) layers.push(bg);
          solid = bg[3] === 1;
        }
        const bg = layers.reduceRight<C>((under, top) => over(top, under), [255, 255, 255, 1]);
        const fg = parse(getComputedStyle(el).color);
        fg[3] *= opacity;
        const a = lum(over(fg, bg));
        const b = lum(bg);
        const got = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        const own = getComputedStyle(el);
        const big = parseFloat(own.fontSize) >= 24 || (parseFloat(own.fontSize) >= 18.66 && Number(own.fontWeight) >= 700);
        const need = el.closest(':disabled, [aria-disabled="true"]') ? 3 : big ? large : min;
        const hex = (c: C) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
        if (got < need) out.add(`${el.tagName.toLowerCase()}.${String(el.className).split(" ").join(".")} "${text.slice(0, 24)}" ${got.toFixed(2)} (${hex(over(fg, bg))} on ${hex(bg)})`);
      }
      return [...out];
    },
    [min, within, large] as const,
  );
}
