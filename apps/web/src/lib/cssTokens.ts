/**
 * For tests: what a colour token really is, read from the stylesheets. It follows the cascade for the rules that set
 * tokens on <html> (`[data-theme]`, `html[data-style][data-theme]` ...), then `var()` and `color-mix()`, the same way the
 * browser does. Pure: the caller hands in the CSS text.
 */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}
/** The `data-*` attributes on <html>, without the `data-` prefix. */
export type Attrs = Record<string, string>;

interface Rule {
  attrs: { name: string; value: string | null; not: boolean }[];
  specificity: number;
  order: number;
  vars: [string, string][];
}

/** Splits at `sep`, ignoring anything inside brackets or quotes. */
function split(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === sep && !depth) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** The rules that are not inside an at-rule, as [selector list, body]. */
function topRules(css: string): [string, string][] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: [string, string][] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ";") from = i + 1;
    if (text[i] !== "{") continue;
    let depth = 1;
    let end = i + 1;
    for (; end < text.length && depth; end++) depth += text[end] === "{" ? 1 : text[end] === "}" ? -1 : 0;
    const prelude = text.slice(from, i).trim();
    if (!prelude.startsWith("@")) out.push([prelude, text.slice(i + 1, end - 1)]);
    from = end;
    i = end - 1;
  }
  return out;
}

const ROOT = /^(html|:root)?((?:\[data-[\w-]+(?:="[^"]*")?\]|:not\(\[data-[\w-]+(?:="[^"]*")?\]\))*)$/;

export function parseSheets(sheets: string[]): Rule[] {
  const rules: Rule[] = [];
  let order = 0;
  for (const css of sheets) {
    for (const [selectors, body] of topRules(css)) {
      const vars = split(body, ";").flatMap((d): [string, string][] => {
        const at = d.indexOf(":");
        return d.startsWith("--") && at > 0 ? [[d.slice(0, at).trim(), d.slice(at + 1).trim()]] : [];
      });
      if (!vars.length) continue;
      for (const sel of split(selectors, ",")) {
        const m = ROOT.exec(sel);
        if (!m || !sel) continue;
        const attrs = [...(m[2] ?? "").matchAll(/(:not\()?\[data-([\w-]+)(?:="([^"]*)")?\]\)?/g)].map((a) => ({ not: !!a[1], name: a[2]!, value: a[3] ?? null }));
        const specificity = (attrs.length + (m[1] === ":root" ? 1 : 0)) * 100 + (m[1] === "html" ? 1 : 0);
        rules.push({ attrs, specificity, order: order++, vars });
      }
    }
  }
  return rules.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
}

const hex = (s: string): Rgba | null => {
  let h = s.slice(1);
  if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join("");
  if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(h)) return null;
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
};

/** The token values on <html> with these attributes. `inline` is what the app sets on the element (your own colours). */
export function tokens(rules: Rule[], attrs: Attrs, inline: Record<string, string> = {}) {
  const map = new Map<string, string>();
  for (const r of rules) {
    if (r.attrs.every((a) => (a.value === null ? a.name in attrs : attrs[a.name] === a.value) !== a.not)) for (const [k, v] of r.vars) map.set(k, v);
  }
  for (const [k, v] of Object.entries(inline)) map.set(k, v);

  /** `var(--x, fallback)` replaced until none are left. */
  const expand = (value: string, seen: number): string => {
    const at = value.indexOf("var(");
    if (at < 0) return value;
    if (seen > 40) throw new Error(`var() goes round: ${value}`);
    let depth = 1;
    let end = at + 4;
    for (; end < value.length && depth; end++) depth += value[end] === "(" ? 1 : value[end] === ")" ? -1 : 0;
    const [name, ...rest] = split(value.slice(at + 4, end - 1), ",");
    const found = map.get(name!) ?? (rest.length ? rest.join(",") : undefined);
    if (found === undefined) throw new Error(`no value for ${name}`);
    return value.slice(0, at) + expand(found, seen + 1) + expand(value.slice(end), seen + 1);
  };

  const parse = (s: string): Rgba => {
    const v = s.trim();
    if (v === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    if (v === "white") return { r: 255, g: 255, b: 255, a: 1 };
    if (v === "black") return { r: 0, g: 0, b: 0, a: 1 };
    if (v.startsWith("#")) {
      const c = hex(v);
      if (c) return c;
    }
    const rgb = /^rgba?\((.*)\)$/.exec(v);
    if (rgb) {
      const [r, g, b, a = "1"] = rgb[1]!.split(/[\s,/]+/).filter(Boolean);
      return { r: +r!, g: +g!, b: +b!, a: a.endsWith("%") ? parseFloat(a) / 100 : +a };
    }
    const mix = /^color-mix\(in srgb,(.*)\)$/.exec(v);
    if (mix) {
      const parts = split(mix[1]!, ",").map((p) => {
        const m = /^(.*?)\s+([\d.]+)%$/.exec(p);
        return m ? { c: parse(m[1]!), p: +m[2]! / 100 } : { c: parse(p), p: null };
      });
      const [x, y] = parts as [(typeof parts)[number], (typeof parts)[number]];
      const p = x.p ?? (y.p === null ? 0.5 : 1 - y.p);
      const q = y.p ?? 1 - p;
      const a = x.c.a * p + y.c.a * q;
      const ch = (k: "r" | "g" | "b") => (a ? (x.c[k] * x.c.a * p + y.c[k] * y.c.a * q) / a : 0);
      return { r: ch("r"), g: ch("g"), b: ch("b"), a };
    }
    throw new Error(`not a colour: ${v}`);
  };

  return {
    has: (name: string) => map.has(name),
    colour: (name: string): Rgba => {
      const v = map.get(name);
      if (v === undefined) throw new Error(`no value for ${name}`);
      return parse(expand(v, 0));
    },
  };
}

/** `top` as the eye sees it over an opaque `bottom`. */
export const over = (top: Rgba, bottom: Rgba): Rgba => ({
  r: top.r * top.a + bottom.r * (1 - top.a),
  g: top.g * top.a + bottom.g * (1 - top.a),
  b: top.b * top.a + bottom.b * (1 - top.a),
  a: 1,
});

const luminance = ({ r, g, b }: Rgba) => {
  const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

/** WCAG contrast of two opaque colours. */
export const ratio = (a: Rgba, b: Rgba) => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
