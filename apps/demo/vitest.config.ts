import { defineProject } from "vitest/config";
// The demo's own logic (the bundled game list and its routes), run against the same PGlite the server's tests use.
export default defineProject({ test: { name: "demo", include: ["test/**/*.test.ts"], testTimeout: 30000 } });
