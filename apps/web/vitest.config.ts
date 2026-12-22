import { defineProject } from "vitest/config";
// Logic that lives in src/lib (cache patches, invalidation, prefetch keys). No DOM needed.
// CSS is skipped by default; lib/room.test.ts reads lamplight.css to check its default colours.
export default defineProject({ test: { name: "web", include: ["src/**/*.test.ts"], css: { include: [/lamplight\.css/] } } });
