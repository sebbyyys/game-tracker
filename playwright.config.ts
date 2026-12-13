import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests run against a live instance: the Docker container (default http://127.0.0.1:8080),
 * or any URL in E2E_BASE_URL. Set E2E_PASSWORD when the instance uses AUTH_MODE=password.
 *
 *   docker compose --profile bundled-db up -d --build && pnpm e2e
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:8080",
    trace: "retain-on-failure",
    colorScheme: "dark",
  },
});
