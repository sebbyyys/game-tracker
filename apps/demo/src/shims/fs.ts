/** Stand-in for node:fs and node:fs/promises: there is no disk in the browser, so every read finds nothing. */
const enoent = (p: unknown) => Object.assign(new Error(`ENOENT: no such file or directory, ${String(p)}`), { code: "ENOENT" });
const none = async (p?: unknown): Promise<never> => {
  throw enoent(p);
};
export const readFile = none;
export const writeFile = none;
export const mkdir = async () => undefined;
export const readdir = async () => [] as string[];
export const rename = none;
export const rm = async () => undefined;
export const unlink = none;
export const stat = none;
export const access = none;
export const existsSync = () => false;
export const readFileSync = (p: unknown): never => {
  throw enoent(p);
};
export default { readFile, writeFile, mkdir, readdir, rename, rm, unlink, stat, access, existsSync, readFileSync };
