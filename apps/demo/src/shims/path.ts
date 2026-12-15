/** Minimal posix node:path. */
const norm = (p: string) => {
  const abs = p.startsWith("/");
  const out: string[] = [];
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") out.pop();
    else out.push(s);
  }
  return (abs ? "/" : "") + out.join("/") || (abs ? "/" : ".");
};
export const sep = "/";
export const join = (...parts: string[]) => norm(parts.filter(Boolean).join("/"));
export const resolve = (...parts: string[]) => {
  let r = "";
  for (const p of parts.reverse()) {
    r = r ? `${p}/${r}` : p;
    if (p.startsWith("/")) break;
  }
  return norm(r.startsWith("/") ? r : `/${r}`);
};
export const dirname = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) || "/" : ".");
export const basename = (p: string, ext?: string) => {
  const b = p.slice(p.lastIndexOf("/") + 1);
  return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
};
export const extname = (p: string) => {
  const b = basename(p);
  const i = b.lastIndexOf(".");
  return i > 0 ? b.slice(i) : "";
};
export const relative = (_from: string, to: string) => to;
export const isAbsolute = (p: string) => p.startsWith("/");
export default { sep, join, resolve, dirname, basename, extname, relative, isAbsolute };
