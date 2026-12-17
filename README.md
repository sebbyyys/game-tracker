# Game Tracker

A self-hosted, single-user tracker for your backlog, the games you're playing, what you've finished and your achievements. It replaces the Google Sheet. It runs as one Docker container against your own Postgres, loads nothing from CDNs, and has a REST API for automation (Hermes). The only outside requests are the server's art and link lookups (Steam, Backloggd) and, if you set it up, the Steam library import; `ENRICH=off` and leaving the Steam key empty keep the install fully offline.

- **Sections:** Dashboard, Now playing, Backlog, Completed, Achievements, Lookup (the HowLongToBeat queue) and Settings.
- **Durations** are stored as whole minutes and shown as `23h 50m`. Every duration field and API field accepts `23h 50m`, `23h`, `50m`, `23:50`, `23.5` or a number of minutes.
- **Add game:** search IGDB from the Add game dialog and pick a result. Each result shows the cover, year, platforms, rating and the HowLongToBeat-style lengths, and picking one fills the form. You can still enter details by hand. Needs the IGDB keys (see the configuration table).
- **Wishlist:** games you want but don't own (backlog with owned off). Search IGDB or add by title. Prices come from IsThereAnyDeal and Steam, and from GG.deals if you set a key, which adds key shops such as CDKeys and Kinguin. Each game shows the cheapest price and a price history graph. In Settings → Prices, set your region, pick up to 3 stores to show and leave out stores you don't want. A price you type in by hand always wins. Prices refresh daily at 04:00, and **Pick for tonight** can include the wishlist.
- **Achievements:** with a Steam key, achievements sync by themselves for games you are playing or have finished. In a game's Achievements tab, choose Automatic, Always or Never for that game, or press **Sync now**. Backlog games are not synced yet (see [`docs/FUTURE.md`](docs/FUTURE.md)).
- **Art:** banners and covers come from Steam first, then SteamGridDB, then IGDB for games the other two miss.
- **Undo instead of confirmations:** every change lands in the activity log and can be undone from its toast, from the **Activity log** page (filter, search, download as CSV), or with `POST /api/activity/{id}/undo`.
- **Extras:** tags (edit in a game's Details, bulk add/remove, filter, rename or merge in Settings → Tags), **Pick for tonight** (Dashboard or Ctrl/⌘K: say how much time you have, get three suggestions with reasons), play-session history on the Dashboard, a yearly **Wrapped** page, Steam library and achievement import, and an installable app (PWA) for your phone's home screen.

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/screenshots/dashboard.png" alt="Dashboard with the games you are playing, the yearly goal and finished stats"><br>Dashboard</td>
<td width="50%"><img src="docs/screenshots/backlog.png" alt="Backlog table with art, platform, lengths and a length bucket"><br>Backlog</td>
</tr>
<tr>
<td><img src="docs/screenshots/wishlist.png" alt="Wishlist with prices, discounts and the store for each game"><br>Wishlist with prices</td>
<td><img src="docs/screenshots/add-game.png" alt="Add game dialog showing IGDB search results with cover art, ratings and lengths"><br>Add game: search with art, details and lengths</td>
</tr>
<tr>
<td><img src="docs/screenshots/drawer.png" alt="Game drawer with progress, lengths and links"><br>Game drawer</td>
<td><img src="docs/screenshots/pick.png" alt="Pick for tonight dialog with three suggestions and reasons"><br>Pick for tonight</td>
</tr>
<tr>
<td><img src="docs/screenshots/achievements.png" alt="Achievements page grouped by game"><br>Achievements</td>
<td><img src="docs/screenshots/dashboard-light.png" alt="Dashboard in the light theme"><br>Light theme</td>
</tr>
</table>

On a phone it switches to a bottom bar:

<img src="docs/screenshots/phone.png" alt="Dashboard on a phone" width="260">

The screenshots are generated from a running instance with `README_SHOTS=1 E2E_BASE_URL=http://127.0.0.1:5173 pnpm exec playwright test e2e/readme-shots.spec.ts`.

---

## 1. Deploy (Proxmox LXC + Docker)

**Step by step:** [`deploy/HANDOVER.md`](deploy/HANDOVER.md) walks through the whole install with a ready-to-fill [`deploy/.env.template`](deploy/.env.template) and a [`deploy/docker-compose.yml`](deploy/docker-compose.yml) that runs a prebuilt image against your Postgres. The sections below are the reference.

### LXC prerequisites
Docker inside an unprivileged LXC needs these features: **Options → Features → `nesting=1`, `keyctl=1`**. If you prefer the CLI, run this on the Proxmox host:

```bash
pct set <CTID> --features nesting=1,keyctl=1
```

Install Docker Engine with the compose plugin inside the container (`docker compose version` should work).

### Postgres
Create a role and database once on your existing server (Postgres 15 or newer):

```sql
CREATE ROLE game_tracker LOGIN PASSWORD 'choose-a-password';
CREATE DATABASE game_tracker OWNER game_tracker;
```

On the server the app reaches the `postgres` container over the `proxy` network, so no IP allow-list is usually needed (the official postgres image already accepts password logins from other containers). Only if Postgres runs outside Docker (e.g. in another LXC), allow the tracker's IP in `pg_hba.conf`, e.g. `host game_tracker game_tracker 192.168.1.20/32 scram-sha-256`.

The app creates and upgrades its tables automatically on every start (migrations run before it listens).

### Configure and start
**On the home server**, use the files in `deploy/` instead: the stack lives in `/mnt/data/stacks/game-tracker/`, joins the external `proxy` Docker network and uses the existing `postgres` container. See `deploy/HANDOVER.md`. The steps below are the local build-and-test path with the root `docker-compose.yml`.

Copy this folder somewhere on the host, then:

```bash
cd game-tracker
cp .env.example .env
```

Edit `.env`. At minimum set `DATABASE_URL`, a password (see below), `API_TOKEN` if Hermes will use the API, and `TRUST_PROXY=true` if it sits behind a reverse proxy. Every variable is described in `.env.example`.

Create the data folder, owned by the container user (UID 1000 by default, or `PUID`/`PGID` from `.env`):

```bash
mkdir -p data && sudo chown -R 1000:1000 data
```

Build and start:

```bash
docker compose up -d --build
```

Check it is healthy:

```bash
docker compose ps
```

```bash
curl -fsS http://localhost:8080/healthz
```

(With the `deploy/` setup no port is published; use `docker exec game-tracker node healthcheck.mjs` or the public `/healthz` URL.)

`/healthz` returns `{"status":"ok"}` only when the database answers; Docker's HEALTHCHECK uses the same check. If Postgres is still starting (e.g. after a host reboot), the app waits up to a minute for it instead of exiting.

On first start with an empty database the app adds 2–3 example games per section, so you can see how everything works. Import your real data when you are ready (section 4); a **Replace** import removes the examples.

**No Postgres of your own?** `docker compose --profile bundled-db up -d --build` also starts a Postgres 18 container. Use the `db` lines in `.env.example` for `DATABASE_URL` and `BUNDLED_DB_PASSWORD`. Its files live in `./pgdata` (owned by the container's postgres user; leave its ownership alone), separate from the app's `./data`. The app waits for it to accept connections, so the start order doesn't matter.

### Sign-in
`AUTH_MODE=password` (the default) shows a sign-in page with a username and a password. On the first start the app creates your account from `APP_USERNAME` (default `admin`) and **either** `APP_PASSWORD` (plain text) **or**, better, `APP_PASSWORD_HASH`. Generate the hash with:

```bash
docker compose run --rm app node cli.js hash-password
```

It prints a line like `APP_PASSWORD_HASH=scrypt$32768$8$1$…`. Put it in `.env` with the value in single quotes (`APP_PASSWORD_HASH='scrypt$…'`) so compose keeps the `$` signs, clear `APP_PASSWORD`, then run `docker compose up -d`. Sign-ins last `SESSION_DAYS` (30) and extend while you use the app. Failed sign-ins are limited to 10 per 15 minutes per IP and per username.

After that first start the database is the source of truth: accounts and passwords live in the `users` table and the password in `.env` is ignored (the log says so if it no longer matches). Change your display name, username, avatar and password in **Settings, Profile**, where you can also see your signed-in devices and sign out the other ones. Changing the password signs out every other device. Everyone who was signed in before this version has to sign in once more.

Forgot the password? `docker compose exec app node cli.js reset-password <username>` (it asks for the new password, or reads it from stdin) sets it and signs that account out everywhere. `node cli.js create-user <username>` adds another account for later; every account is an admin and sees the same library for now. The API token (`API_TOKEN`) keeps working unchanged and acts as the first account; its changes show as "api" in the activity log.

Backups list your accounts (username, display name) for reference only: never password hashes, avatars or sessions, and a restore never creates, changes or removes an account or password. The avatar is kept in `DATA_DIR/profile`.

`AUTH_MODE=none` turns sign-in off. Only use it on a network you trust. Writes (anything but GET) still need an `x-gt-client` header or `Authorization: Bearer <API_TOKEN>`, so a web page you visit can't post to the app from your browser. Scripts and automation in this mode should send one of them.

### Reverse proxy (subdomain)
Point a subdomain (e.g. `games.home.lan`) at `http://game-tracker:8080` (the container name on the `proxy` network; see `deploy/HANDOVER.md`) and set `TRUST_PROXY=true`, so the app trusts `X-Forwarded-Proto/For`. The session cookie is then marked Secure over HTTPS, and rate limits see the real client IP. No other proxy settings are needed: no websockets, and uploads (restores and imports) are up to 25 MB. If your proxy limits body size, allow that.

Caddy:

```caddyfile
games.home.lan {
	reverse_proxy game-tracker:8080
}
```

Nginx Proxy Manager: create a proxy host to `game-tracker:8080` with SSL on, and add `client_max_body_size 25m;` in the Advanced tab.

To serve the app on a subpath instead (e.g. `home.lan/games`), set `BASE_PATH=/games` and proxy that path **without** stripping it.

---

## 2. Update

```bash
cd /mnt/data/stacks/game-tracker
```

Download a backup first (Settings → Backup), or copy the newest file from `data/backups/`. Then replace the app files with the new version, keeping `.env` and `data/`, and rebuild:

```bash
docker compose up -d --build
```

```bash
docker image prune -f
```

Database migrations run automatically on start. Check `docker compose logs -f app` for `Database connected and migrations applied.`

---

## 3. Backup and restore

| What | How |
|---|---|
| **Download a backup now** | Settings → Backup → *Download backup*, or `GET /api/backup`. One JSON file holds every game, playthrough, session, completion, achievement, lookup item, the settings and the activity log. |
| **Daily automatic backups** | Written at `BACKUP_TIME` (03:30) in `TZ` to `data/backups/game-tracker-YYYY-MM-DD.json.gz`. The newest `BACKUP_KEEP` (14) are kept. Run one on demand with Settings → *Back up now* or `POST /api/backups/run`. |
| **Restore** | Settings → Backup → *Restore from file*, then choose a `.json` or `.json.gz` backup. This **replaces everything** in the tracker. It's the one action that asks for confirmation, because undo can't reverse it. API: `POST /api/restore` (multipart `file`, or the JSON body). |

Game art isn't in the backup: it's a cache in `data/art/`. After a restore, each game's art comes back from that folder if it's still there, or is downloaded again.

Copy `data/backups/` off the box with your usual backup tool (e.g. Proxmox Backup Server for the whole LXC, or `rsync`).

### Database-level backup (optional)
The JSON backups above are the supported path and don't depend on the Postgres version. For a raw dump as well:

```bash
pg_dump -h <pg-host> -U game_tracker -Fc game_tracker > game_tracker-$(date +%F).dump
```

```bash
pg_restore -h <pg-host> -U game_tracker -d game_tracker --clean --if-exists game_tracker-2026-12-12.dump
```

---

## 4. Import your data

Both importers first show a **dry run** (what would be added, warnings, near-duplicate titles), so nothing changes until you confirm.

**From `seed-data.json`:** Settings → Import → *seed-data.json*. Choose **Merge** (adds alongside what exists; same-title games are matched, not duplicated) or **Replace** (clears games, playthroughs, completions, achievements and lookups first). Tick *Include settings* to take the goal, buckets and platforms from the file too. Your full export gives **111 backlog / 4 playing / 32 completed**.

**From the Google Sheet:** *File → Download → Microsoft Excel (.xlsx)*, or one CSV per tab. Then Settings → Import → *Sheet export* and pick the file(s). Columns are matched by their header names; any column it doesn't recognise is listed in the dry run.

**From the command line,** inside the container:

```bash
docker compose cp seed-data.json app:/tmp/seed-data.json
```

```bash
docker compose exec app node cli.js import-seed /tmp/seed-data.json --replace --settings
```

`import-sheet <file.xlsx | file.csv ...> [--replace]` works the same way.

Near-duplicates (for example "God of War Ragnarok" vs "God of War: Ragnarök") are reported, never merged silently. Fix them in the Backlog afterwards.

### From Steam (library and achievements)
1. Get a Steam Web API key at <https://steamcommunity.com/dev/apikey> (any domain name works, e.g. `localhost`).
2. In Steam, set your profile's **Game details** to **Public** (Edit profile → Privacy settings). Steam only shares owned games and achievements of public profiles.
3. Add both to `.env` and restart (`docker compose up -d`):

   ```
   STEAM_API_KEY=<your key>
   STEAM_ID=<your SteamID64, custom profile name, or profile link>
   ```

4. Settings → Steam → **Check my Steam library**. The preview lists games you own but don't track (tick the ones to add to the backlog), tracked games it can link to their Steam app (so art follows), and achievements Steam shows as unlocked (mark tracked ones unlocked with Steam's date, and optionally add the ones you don't track yet). Nothing changes until you press **Apply**, and the whole import is one undoable change.

The key stays on the server: the browser never sees it, and it's only sent to `api.steampowered.com`.

### From Playnite (Epic, GOG, Xbox and the rest)
Playnite has no export of its own, so install the **Library Exporter Advanced** add-on in Playnite and export your library as CSV (JSON works too). Then Settings → Import → **Playnite library** → choose the file → **Preview import**.

- Columns are matched by name: `Name`, `Source`/`Library`, `GameId`, `Playtime`, `CompletionStatus`, `ReleaseDate`/`ReleaseYear`, `Platforms`, `LastActivity`, `Hidden` and a few common variants. If a required column is missing, the error lists the columns the file has.
- Plain play-time numbers are read as seconds (Playnite's unit); the preview says so.
- Games you already track are never duplicated; the only change to them is filling an empty platform or release year. Importing the same file again adds nothing.
- Beaten and Completed games go to the backlog as *played before* unless you pick **Mark as completed** for that row. The whole import is one undoable change.

### Add a game from a link
Paste a Steam, IGDB, GOG, Epic, Loaded, GG.deals, IsThereAnyDeal, Backloggd, Xbox or Wikipedia link into **Add game** and the matching game comes up ready to add. The link is read by the server, never fetched. On a phone with the app installed, share a link or a game name to Game Tracker to open Add game with it filled in.

### From Backloggd
Backloggd has no export or public API, and its rules for automated clients forbid reading profile and game-list pages, so the app doesn't import a Backloggd profile. Game page links are still filled in automatically (see *Art and links*). To bring a Backloggd list over, copy it into a spreadsheet with a `Title` column (plus any of `Status`, `Platform`, `Rating`) and use the sheet importer above.

### Price alerts, launch days and Linux ratings
- **Price alerts:** open a wishlist game and set **Alert me below** a price. When a price check finds it at or under that, you get one notification (and another only after the price has gone back up). Key-shop prices count unless you turn that off in Settings → Notifications.
- **Launch days:** games in the wishlist or backlog with a release date get a countdown in their details, show in **Coming soon** on the dashboard, and send a notification from 08:00 on release day.
- Notifications always land in the bell in the sidebar. Set `NTFY_URL` and/or `DISCORD_WEBHOOK_URL` to also get them on your phone or in Discord; Settings → Notifications can send a test.
- **Linux:** games with a Steam app get their ProtonDB rating and Steam Deck status (refreshed every two weeks), shown in the Backlog's *Linux* column and the game details. Pick for tonight can keep to games that run well on Linux.

---

## 5. API (for Hermes and scripts)

- **Docs:** interactive reference at **`/api/docs`**, and the spec at `/api/openapi.json` (OpenAPI 3.1). Both are served locally.
- **Auth:** set `API_TOKEN` in `.env` (generate one with `openssl rand -hex 32`) and send `Authorization: Bearer <token>`. The browser uses its session cookie instead. Every other `/api/*` endpoint, including `/api/counts` and `/api/games/index`, needs the cookie or the token.
- **Units:** durations are returned in minutes (`…Min` fields). Requests accept minutes or strings such as `"23h 50m"`. Dates are `YYYY-MM-DD`. "Today" is computed in `TZ`.
- **Errors:** `{ "error": { "code", "message", "details"? } }`. 400 is a validation error: `message` is a readable sentence and `details` names each bad input. The other codes are 401, 404 and 409.
- **Undo:** every write returns `{ "result": …, "activityId": … }`. `POST /api/activity/{activityId}/undo` reverses it.

| Area | Endpoints |
|---|---|
| Games | `GET/POST /api/games`, `GET/PATCH/DELETE /api/games/{id}`, `POST /api/games/bulk`, `GET /api/games/index` (slim list of every game for search and pickers: `id`, `title`, `status`, `hltbMainMin`, `steamAppId`, `artStatus`, `artVersion`, `artKinds`) |
| Lifecycle | `POST /api/games/{id}/start` (`target`, `platform`, `startedOn`, `clockStart`), `POST /api/games/{id}/complete`, `POST /api/games/{id}/backlog` |
| Play time | `POST /api/playthroughs/{id}/sessions` (`duration`, `playedOn`, `note`), `PATCH/DELETE /api/playthroughs/{id}`, `PATCH/DELETE /api/sessions/{id}` (hand-logged time only) |
| Completions | `GET /api/completions`, `PATCH/DELETE /api/completions/{id}` |
| Tables | `GET /api/views/backlog`, `/api/views/playing`, `/api/views/completed` (rows with every computed column) |
| Stats | `GET /api/stats` (every dashboard number), `GET /api/counts` (`{backlog, playing, completed, lookupPending, wishlist}`: games per status, pending lookup items and wishlist games, the sidebar numbers) |
| Achievements | `GET/POST /api/achievements`, `PATCH/DELETE /api/achievements/{id}`, `GET /api/achievements/summary` |
| Lookup | `GET /api/lookup?status=Pending`, `POST /api/lookup`, `POST /api/lookup/{id}/fill`, `POST /api/lookup/{id}/promote`, `PATCH/DELETE /api/lookup/{id}` |
| Art and links | `GET /api/games/{id}/art/{hero\|header\|logo}`, `POST /api/games/{id}/enrich`, `GET /api/enrich`, `POST /api/enrich/missing`, `GET /api/games?missing=hltbUrl\|backloggdUrl\|art` |
| Settings | `GET/PUT /api/settings` (PUT is a partial update) |
| Activity | `GET /api/activity` (`q`, `area`, `source`, `from`, `to`), `GET /api/activity/export.csv` (same filters), `POST /api/activity/{id}/undo` |
| Tags | `GET /api/tags`, `POST /api/tags/rename` (`from`, `to`; merges into an existing tag), `POST /api/tags/remove`, `GET /api/games?tag=…`; set with `tags` on a game or `addTags`/`removeTags` in bulk |
| Insights | `GET /api/sessions` (`from`, `to`, `gameId`), `GET /api/pick` (`minutes`, `mode=any\|continue\|new`, `tag`, `seed`), `GET /api/wrapped`, `GET /api/wrapped/{year}` |
| Wishlist | `GET /api/wishlist`, `GET /api/wishlist/search` (`q`, IGDB), `POST /api/wishlist` (`igdbId`, or `title` with `year`/`platform`), `GET /api/wishlist/status` (`{search, prices}`: which sources are set up, no outside calls), `PATCH /api/games/{id}/price` (`overrideMinor`, `overrideNote`), `POST /api/games/{id}/price/refresh`, `POST /api/wishlist/prices/refresh`, `GET /api/prices/stores`, `GET /api/igdb/cover/{imageId}`, `GET /api/pick/pool` |
| Steam import | `GET /api/import/steam`, `POST /api/import/steam/preview`, `GET /api/import/steam/preview/{id}`, `POST /api/import/steam/apply` |
| Data | `GET /api/backup`, `POST /api/restore`, `POST /api/import/seed`, `POST /api/import/sheet`, `GET /api/backups`, `POST /api/backups/run`, `GET /api/backups/{name}` |
| Health | `GET /healthz` (no auth) |

### Lookup workflow (Hermes)
1. You add titles in **Lookup** (or `POST /api/lookup` with `{"items":[{"name":"Hollow Knight"}]}`). They start as **Pending**.
2. Hermes polls `GET /api/lookup?status=Pending`. For each item it searches HowLongToBeat and either fills the times:

   ```bash
   curl -X POST https://games.home.lan/api/lookup/12/fill \
     -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
     -d '{"main":"26h 30m","extra":"42h","completionist":"63h","matchedAs":"Hollow Knight","matchPct":98,"hltbUrl":"https://howlongtobeat.com/game/26286"}'
   ```

   which sets the status to **Filled**, or marks it with `PATCH /api/lookup/12` `{"status":"Not Found"}`. `hltbUrl` is the HowLongToBeat page it matched (it must be a howlongtobeat.com link); the game's HLTB button then opens that exact page instead of a search.
3. You review Filled items and press **Add to backlog**, or Hermes calls `POST /api/lookup/{id}/promote`. This creates the game with those times and HLTB link, and marks the item **Added**. If a game with that title already exists, nothing is created: the item becomes **Duplicate**, is linked to the existing game (which gets the HLTB link if it had none), and the response has `"duplicate": true`.

### Art and links
With `ENRICH=on` (the default) the server looks up every new game in the background, one at a time:
- **Steam:** the store search finds the app by exact title (accents, ™ and "II"/"2" don't matter; "Deluxe Edition" and the like are accepted). A subtitle Steam adds ("Destroy All Humans! 2 - Reprobed") is accepted when it is the only candidate, or when one candidate is the stem that the others extend (e.g. "Destroy All Humans! 2 - Reprobed" over its DLC), and the title has three or more words or a number; "Devil May Cry 3: Dante's Awakening" finds "Devil May Cry 3 Special Edition". When an original and a remake share a name, the game's release year picks one. An add-on ("GTA IV: The Lost and Damned", or any game set to DLC) with no Steam page of its own uses the art of its base game in your library. The banner (library hero), the 460×215 header and the logo are cached in `data/art/steam/<appId>/` and served by the app, so your browser never contacts Steam.
- **SteamGridDB (optional):** with `STEAMGRIDDB_API_KEY` set, games Steam can't match (or marked **Not on Steam**) are searched there with the same title rules. The banner, a landscape header and the logo are cached in `data/art/sgdb/`. A refused key is logged once and the source stays off until restart.
- **IGDB (optional):** the same `IGDB_CLIENT_ID` / `IGDB_CLIENT_SECRET` as the wishlist also fill missing art, only for games Steam and SteamGridDB both miss (for example GTA VI, which isn't on Steam yet). It uses the game's IGDB id when it has one, otherwise a strict title search (a near miss gets no art rather than the wrong picture). The largest artwork (or a screenshot) becomes the banner and the cover the header, cached in `data/art/igdb/`.
- **Backloggd:** the game's page, found the same way. Only an empty link is filled; a link you entered is never replaced.
- **HowLongToBeat:** not fetched by the server, because the site blocks automated clients. Hermes supplies those links via the Lookup queue (above). To backfill games you already have, Hermes can list them with `GET /api/games?missing=hltbUrl` and set each with `PATCH /api/games/{id}` `{"hltbUrl":"https://howlongtobeat.com/game/…"}`.

A wrong or missing match is fixed in the game's **Details** tab: paste the Steam store link (or app number), mark it **Not on Steam**, or fetch again. **Settings → Art and links** shows the counts and can retry every game without art. If Steam or Backloggd is unreachable or asks the app to slow down, lookups pause for five minutes and resume by themselves.

### Logging play time
```bash
curl -X POST https://games.home.lan/api/playthroughs/7/sessions \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"duration":"1h 30m"}'
```

The active playthrough ids come from `GET /api/views/playing`. In the app, **Log time** (Now playing, the game's Edit and Play history tabs, and the right-click menu) adds time for a day you pick; in Play history you can edit or delete what you logged.

**Steam play time per day.** With a Steam key, the server reads your play time every hour. Steam only reports a running total and the last time you played, so the gain since the last read is placed on the days it was played: a 10-hour session that ends at 01:14 counts 8h 46m on the first day and 1h 14m on the next (split at local midnight in your `TZ`). Each game gets one Steam row per day, shown as "Steam" in Play history; Steam rows can't be edited, but time you log by hand sits beside them as a separate "Logged" row. The first run after midnight adds one note to the Activity log with the day's Steam time per game. Every hourly change can be undone from Activity. The wishlist is still read every three hours.

---

## 6. Configuration reference

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | (required) | `postgres://user:pass@host:5432/db`; with `deploy/`: `postgres://game_tracker:<password>@postgres:5432/game_tracker` |
| `PORT` / `HOST_PORT` | `8080` | Port inside the container and on the host (`HOST_PORT` only if you publish a port; `deploy/` doesn't) |
| `TZ` | `Europe/London` | Time zone for "today", stats and the backup time |
| `DATA_DIR` | `/data` | Data folder in the container; backups go to `$DATA_DIR/backups` |
| `AUTH_MODE` | `password` | `password` or `none` |
| `APP_USERNAME` | `admin` | Username of the first account (only used while there are no accounts) |
| `APP_PASSWORD` / `APP_PASSWORD_HASH` | | Password of the first account, plain or scrypt hash (hash preferred); ignored once the account exists |
| `SESSION_DAYS` | `30` | How long a sign-in lasts |
| `API_TOKEN` | | Bearer token for the API; empty means the API needs a browser session |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-*` from your reverse proxy |
| `COOKIE_SECURE` | `auto` | `auto` (when the request is HTTPS), `true` or `false` |
| `BASE_PATH` | (empty) | Set only when serving under a subpath, e.g. `/games` |
| `BACKUP_TIME` / `BACKUP_KEEP` | `03:30` / `14` | Daily backup time and how many to keep |
| `ENRICH` | `on` | `on`: look up Steam art and Backloggd links for new games (server side). `off`: no outside requests at all |
| `STEAMGRIDDB_API_KEY` | | Optional. Art from SteamGridDB for games Steam can't match. Get a free key at steamgriddb.com: sign in, then Preferences → API |
| `IGDB_CLIENT_ID` / `IGDB_CLIENT_SECRET` | | Optional. Turns on the Add game search, wishlist search and the IGDB art fallback. Free: create an application at dev.twitch.tv/console (set OAuth redirect to `http://localhost`, category "Application Integration"), then copy the Client ID and generate a Client Secret |
| `ITAD_API_KEY` | | Optional. IsThereAnyDeal prices for the wishlist. Free: register an app at isthereanydeal.com/apps/my/ and copy its API key |
| `GGDEALS_API_KEY` | | Optional. GG.deals prices, including key shops such as CDKeys and Kinguin. Free: sign in at gg.deals and create a key at gg.deals/api/ |
| `NTFY_URL` / `NTFY_TOKEN` | | Optional. Send price-drop and launch-day notifications to an ntfy topic (e.g. `https://ntfy.sh/your-topic`; `http://` is fine for ntfy on your LAN). The token is only for topics that need a login |
| `DISCORD_WEBHOOK_URL` | | Optional. Send the same notifications to a Discord channel (https webhook URL) |
| `APP_URL` | | Optional. The public address of this app, so links in notifications open it, e.g. `https://games.example.com` |
| `STEAM_API_KEY` / `STEAM_ID` | | Turn on Settings → Steam (library and achievement import). See *Import your data* |
| `PUID` / `PGID` | `1000` | Container user; must own the data folder (`./data`, or `/mnt/data/stacks/game-tracker/data` with `deploy/`) |

---

## 7. Development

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

### Compression and caching
`pnpm build` writes a brotli (`.br`) and gzip (`.gz`) copy next to every text asset, and the server sends those to clients that accept them. API responses and other text of 1 KB or more are compressed on the fly with brotli or gzip, whichever the client prefers. Responses that are already encoded are left alone, so a reverse proxy doesn't need its own compression for this app. It can stay on without double-compressing. The service worker (`sw.js`) precaches the app's files from `precache-manifest.json`, so repeat visits load from the device.
