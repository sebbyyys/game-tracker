# Web UI conventions (phase c)

The UI implements **design direction D**, which the user approved. Spec: `design/direction-d.html` (open it; reuse its markup patterns and class names). Screenshots: `screenshots/direction-d/*.png`. All design-system CSS is in `src/styles/design.css` (ported from the mockup, includes the token and contrast table) plus `src/styles/components.css` (app additions). **Do not edit those two files.** If your section needs extra CSS, create `src/styles/<section>.css` and import it from your page file. Use the existing tokens only (`var(--text2)`, `var(--h-play)`, `var(--t-backlog)` …); never hard-code colours.

## User's standing requests
- Colour carries meaning, the same everywhere:
  - Lifecycle: backlog = `--h-backlog` (violet), playing = `--h-play` (blue), completed = `--h-done` (green). Achievements = `--h-goal`, lookup = `--h-lookup`.
  - Goal and score = yellow (`--goal-ink`, `--score`, `--star`). Warnings / stale = `--warn` with an icon. Errors = `--err`.
  - Length buckets = `--len-1..4`. Priority = `--pri-high/med/low`. Era ramp = `--era-1..4`.
  - Text never takes the series colour. A coloured dot or bar sits beside the text in normal text ink.
- **Every game is interactive.** Clicking a game anywhere (table row, list item, Now playing title, Up next entry) opens the **game drawer** with `useGameDrawer().open(id)` from `src/router.tsx`. It sets `?game=<id>`, so the drawer opens over any page.
- **Backlog rows need more vertical space.** Use `<DataTable roomy>`, which gives 46px rows.
- There is more interactivity in the final build generally: inline edits, menus, hover tooltips on charts, keyboard support.
- Words: sentence case, plain verbs, no all-caps labels, no emoji. Errors say what happened and how to fix it. Empty states invite an action.

## Stack
React 19, TanStack Router (code routes in `src/router.tsx`), TanStack Query, plain CSS classes from the design system, and Tailwind v4 utilities for small layout tweaks only. Icons come from `lucide-react`, always through `<Icon icon={X} />` from `components/ui.tsx`. The project uses TypeScript strict mode with `noUncheckedIndexedAccess` and `erasableSyntaxOnly`, which means no enums, no parameter properties and no namespaces. Imports use `.ts`/`.tsx` extensions.

## Shared building blocks (use them; don't fork them)
- `lib/api.ts`: `api<T>(path, {method, json, query, body})` throws `ApiError` with a plain-language message. Every mutation returns `Mutation<T> = {result, activityId}`.
- `lib/queries.ts`:
  - Query hooks: `useStats(year?)`, `useBacklog()`, `usePlaying()`, `useCompleted()`, `useGames(q?)`, `useGame(id)`, `useAchievements(gameId?)`, `useAchievementSummary()`, `useLookup(status?)`, `useSettings()`, `useActivity()`.
  - Every key starts with `"data"`; `queryClient.invalidateQueries({queryKey:["data"]})` refreshes everything.
  - Add a missing hook in your own file, or ask the integrator. Don't edit queries.ts.
- `lib/actions.ts`:
  - `useRunAction()` gives `run(fn, message)`: it calls the API, refreshes, and shows a toast with **Undo**. It returns the result, or `undefined` on error, in which case an error toast has already been shown.
  - `actions.*` covers addSession, start, complete, toBacklog, updateGame, deleteGame, createGame, bulkUpdate, updatePlaythrough and updateCompletion.
  - **No confirmation dialogs for destructive actions.** Do the action and let the toast offer Undo.
- `lib/undo.ts`: `toast(message, {activityId?, tone?})`.
- `lib/duration-field.ts` + `components/DurationField.tsx`: every duration input. It accepts `23h 50m`, `23h`, `50m`, `23:50` and `23.5`, and echoes "= 23h 50m" as you type.
- `lib/nav.ts`: `SECTIONS`, `hueVars(hue)` (sets `--h --t --c`), `STATUS_HUE`, `STATUS_LABEL`.
- `components/ui.tsx`: `Icon`, `PageHead`, `Panel` (`.pn` with optional hue mark), `DotLabel`, `Pill`, `Stars`, `BigDuration` (50<small>h</small> 48<small>m</small>), `Warn`, `EmptyState`, `ErrorState`, `Skeleton`.
- `components/DataTable.tsx`: the one table component.
  - Behaviour: sticky header, frozen leading columns, sort, funnel facet filters with chips, selection, keyboard navigation (↑↓/j/k, Space/x, Enter, Esc), `onOpen(row)` on click/Enter, a `status` footer and a `toolbar` slot.
  - Columns: `{id, header, cell, sort?, filter?: {value, label?, order?}, width?, align?: "right", frozen?, hideOnPhone?}`.
  - Use it for every list table on the section pages. The small dashboard tables use the `.ct` class instead.
- `components/Dialog.tsx`: a modal form, rendered as a bottom sheet on phones. `components/Menu.tsx` provides `Menu` and `MenuOpt`, popovers anchored to a button.
- `components/actions/AddTime.tsx`: the +30m/+1h/+2h/Custom chips. On a phone they collapse to "Add time" and then a chip, so logging takes two taps.
- `components/actions/StartPlayingDialog.tsx` and `MarkCompleteDialog.tsx`: the lifecycle dialogs.
- `@gt/core`:
  - Formatting: `formatDuration` (gives "2,118h 53m"), `formatNumber`, `formatRatio`, `formatPercent`, `formatYears`.
  - Dates: `daysBetween`, `addDays`, `yearOf`.
  - Lists: `TARGETS`, `PRIORITIES`, `RECOMMEND`, `ACHIEVEMENT_*`, `LOOKUP_STATUSES`.
  - Row types: `BacklogRow`, `PlayingRow`, `CompletedRow`, `Dashboard`. All numbers come from the server's views and stats. **Never recompute** a calculation in the UI if the API already returns it.

## API (base `/api`, JSON; durations in minutes or "1h 30m" strings)
- **Views:**
  - `GET /views/backlog` returns `{today, rows:[{game,row:BacklogRow}]}`.
  - `GET /views/playing` returns `{today, rows:[{game,playthrough,row:PlayingRow}]}`.
  - `GET /views/completed` returns `{today, rows:[{game,completion|null,row:CompletedRow|null}]}`.
  - `GET /stats[?year=]` returns the Dashboard.
- **Games:**
  - `GET/POST /games`, `GET/PATCH/DELETE /games/{id}` (GET returns GameDetail: `{game, playthroughs:[…sessions], completions, achievements}`).
  - `POST /games/bulk {ids, patch}`.
  - Lifecycle: `POST /games/{id}/start|complete|backlog`.
- **Playthroughs and completions:**
  - `PATCH/DELETE /playthroughs/{id}`, `POST /playthroughs/{id}/sessions {duration, playedOn?, note?}`, `DELETE /sessions/{id}`.
  - `GET /completions`, `PATCH/DELETE /completions/{id}`.
- **Achievements:** `GET/POST /achievements[?gameId=]`, `PATCH/DELETE /achievements/{id}`, `GET /achievements/summary`.
- **Lookup:** `GET /lookup[?status=]`, `POST /lookup {name} | {items:[…]}`, `PATCH/DELETE /lookup/{id}`, `POST /lookup/{id}/fill {main,extra,completionist,matchedAs?,matchPct?,status?}`, `POST /lookup/{id}/promote {releaseYear?,platform?,owned?,priority?}` (returns `{duplicate, game, item}`).
- **Settings:** `GET /settings` (adds `effectiveStatsYear`), `PUT /settings` (partial).
- **Activity:** `GET /activity?limit&before` returns `{items:[{id,at,action,summary,source,undoneAt,undoable}], nextBefore}`. `POST /activity/{id}/undo`.
- **Data:**
  - `GET /backup` (a download).
  - `POST /restore` (JSON or multipart `file`, .json/.json.gz).
  - `POST /import/seed?mode=merge|replace&settings=&dryRun=` (JSON or multipart `file`).
  - `POST /import/sheet?mode&dryRun` (multipart `files`, .xlsx/.csv).
  - `GET /backups`, `POST /backups/run`, `GET /backups/{name}`.
- **Docs:** the full OpenAPI document is at `GET /api/openapi.json`. Check it for exact field names before using an endpoint (e.g. `curl -s localhost:8080/api/openapi.json | python3 -m json.tool | less`).

## Dev servers (already running; don't start others on these ports)
- API at http://127.0.0.1:8080. It runs on PGlite, with AUTH_MODE=none and the **full seed** loaded (111 backlog, 4 playing, 32 completed).
- Vite at http://127.0.0.1:5173 (HMR) proxies `/api` to it.
- The data is shared by several agents working in parallel. If you change data while testing, put it back (use Undo or the API) so other agents' screenshots stay true. Never run imports or restores in replace mode against the dev API. For import/restore tests, call the server's test helpers instead (`apps/server/test/app-helpers.ts`).

## Checks before you finish
1. `pnpm exec tsc -b` from the project root must be clean for your files.
2. Playwright (installed at the root as `@playwright/test`, Chromium installed): put throwaway scripts outside the repo and import Playwright by the absolute path of the repo's `node_modules/@playwright/test/index.mjs`.
   - Shoot your pages at 1440×900 and 390×844, dark and light (light: `localStorage.setItem("gt-theme","light")`, or `?theme=light` on the first load), into `screenshots/app/<section>-<theme>-<desktop|phone>.png`.
   - Assert zero console errors and zero requests to hosts other than 127.0.0.1/localhost.
3. **Look at every screenshot yourself** and fix overlaps, truncation, misalignment, contrast and empty-looking areas before reporting. Compare against direction D.
4. Keyboard: everything works without a mouse, and focus is visible.
