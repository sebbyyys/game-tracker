/** Worker globals the server code expects. Imported first, so it runs before any server module. */
const g = globalThis as unknown as { process?: unknown };
g.process ??= { env: {}, pid: 1, platform: "browser", cwd: () => "/", versions: {}, argv: [], on: () => {}, emitWarning: () => {} };
export {};
