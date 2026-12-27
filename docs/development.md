# Development

Back to the [README](../README.md).

Requirements: Node 24 or newer, and pnpm (`corepack enable`).

```bash
pnpm install
```

```bash
pnpm test
```

```bash
pnpm typecheck
```

Run against an in-process Postgres (PGlite), so no database server is needed:

```bash
DATABASE_URL=pglite://./.devdb AUTH_MODE=none DATA_DIR=./.devdata node --watch apps/server/src/main.ts
```

```bash
pnpm --filter @gt/web exec vite
```

The Vite dev server (port 5173) proxies `/api` to the API on 8080. `pnpm build` produces the production bundle in `apps/server/dist` (UI included). The Docker image is built from it.

`pnpm test` runs `vitest run`. The browser tests in `e2e/` use Playwright against a running app (set `E2E_PASSWORD` if it uses `AUTH_MODE=password`):

```bash
E2E_BASE_URL=http://127.0.0.1:5173 pnpm exec playwright test
```

The screenshot matrix is skipped unless you set `SCREENSHOTS=1`:

```bash
SCREENSHOTS=1 E2E_BASE_URL=http://127.0.0.1:5173 pnpm exec playwright test screenshots
```

Layout:
- `packages/core`: durations and every calculation (pure and tested).
- `apps/server`: Hono API, Drizzle and Postgres, importers and backups.
- `apps/web`: the React UI.
- `apps/demo`: the public browser demo (the real server over PGlite in a worker). Adding a game there fills in its details from a short bundled list; nothing leaves the browser.

### What's new
Each round adds an entry at the top of `apps/web/src/whats-new.md` and bumps `LATEST_ROUND` in `apps/web/src/lib/whatsNew.ts`; `whatsNew.test.ts` fails if they differ. The app shows the file on its What's new page, and marks it as unread on devices that saw an older round.

### Motion
The tokens are at the top of `apps/web/src/styles/design.css`; `apps/web/src/lib/motion.test.ts` fails on a fixed time below 600ms.

- Time with tokens: `--dur-fast` (120ms) for hover and press, `--dur-base` (200ms) for small things opening, `--dur-slow` (300ms) for windows and sheets, `--dur-expressive` (500ms) for bars and reveals.
- Closing is never slower than opening (`--dur-exit`, `--dur-exit-fast`).
- Nothing moves further than 24px (`--dist-lg`) when it opens. Full-height phone sheets are the exception.
- With reduced motion nothing travels or scales; a fade is fine. The `--dist-*` and `--scale-*` tokens collapse and keyframe animations stop by themselves. A transition of size or position, or a lift on hover, needs its own reduced-motion rule.
- Long scenes (Wrapped's story, Lamplight's room light, spinners) keep their own times.

### Compression and caching
`pnpm build` writes a brotli (`.br`) and gzip (`.gz`) copy next to every text asset, and the server sends those to clients that accept them. API responses and other text of 1 KB or more are compressed on the fly with brotli or gzip, whichever the client prefers. Responses that are already encoded are left alone, so a reverse proxy doesn't need its own compression for this app. It can stay on without double-compressing. The service worker (`sw.js`) precaches the app's files from `precache-manifest.json`, so repeat visits load from the device.

### Screenshots

The README screenshots in `docs/screenshots/` are generated from a running instance with `README_SHOTS=1 E2E_BASE_URL=http://127.0.0.1:5173 pnpm exec playwright test e2e/readme-shots.spec.ts`.
