import { defineProject } from "vitest/config";
// Logic that lives in src/lib (cache patches, invalidation, prefetch keys). No DOM needed.
export default defineProject({ test: { name: "web", include: ["src/**/*.test.ts"] } });
