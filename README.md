# Game Tracker

A self-hosted, single-user tracker for your backlog, the games you're playing, what you've finished and your achievements. It replaces the Google Sheet. It runs as one Docker container against your own Postgres, loads nothing from CDNs, and has a REST API for automation (Hermes). The only outside requests are the server's art and link lookups (Steam, Backloggd) and, if you set it up, the Steam library import; `ENRICH=off` and leaving the Steam key empty keep the install fully offline.

## Features

- Dashboard, Now playing, Backlog, Completed, Lists, Achievements, Lookup (HowLongToBeat queue) and Settings.
- The Dashboard starts short: your week, your goal for the year and what's up next are each said once, and the charts sit behind tabs. Each style lays it out its own way (Handheld has one screen with tabs and L and R keys). Edit dashboard adds, moves and removes cards, such as **Looking back** (what you finished, started or played around this day in the past), **Backlog age** (how long games have waited), **Genres** (what you own, start and finish) and **New or older games** (how the year's play time splits by how old each game was). There are also **Playing habits** (what a usual week is, how the last 90 days compare, which weekdays you play on, and the time of day where Steam, a launcher or the timer recorded it) and **Hours played per week**, which marks your usual week behind the bars.
- The Backlog is in the order to play next, with the reason under each title: it weighs priority, how short a game is and how long it has waited. Filters, sort, columns and saved views sit in two menus.
- Table columns can be resized by dragging the edge of a header (double-click resets one; arrow keys work too). Widths are kept on each device, and each row's actions stay in view.
- Runs and replays: start a new run or continue one, name runs, drop or shelve them, and see them in the Runs tab. A run from before can be added by hand, and time can be logged on any run, on any day of it. A run can be split in two at a day or merged with the one before it, with Undo. Each run lists the achievements unlocked during it, and two runs can be compared side by side. A run also keeps your dated notes and a history of the areas you have been in. With "Progress towards game length" switched on in Settings (off by default) they also show % done, time left, a pace graph against the HowLongToBeat time and a likely finish date.
- Story and 100%: **Story finished…** notes the day you finished the story and how long it took, and the run stays in Now playing until you have done everything. **Continue for 100%** takes a finished game back there without counting it twice.
- What a game cost and who you played with, both optional: cost per hour, **Paid** and **Played with** in the tables, and the **What you spent** and **Who you play with** dashboard cards (off until you turn them on). Currencies are never added together, and none of it goes on share cards or the calendar feed.
- Steam play time per day, a play calendar, and Steam library import.
- Live mode for a Linux gaming PC: close a game and the tracker usually knows within a minute or two, with the hours you played it ([how](docs/time-sources.md#live-mode-and-steams-log)).
- Forgot to press Start? A small card says what you played and offers to add it to Now playing, with the time on the right days, also for games you haven't added yet.
- One timeline per game (in Play history): added, started, days played, achievements, notes, completions and price changes. The latest Steam news for a game is on its Overview.
- **Sync Steam** buttons for one game (its details, right-click or Ctrl+K) or for everything (Dashboard and Now playing). "Mark complete" syncs the game first, so its hours and achievements are current.
- Achievements with Steam sync (every few hours, and within about 10 minutes of playing), per-game sync choice and an import list.
- Wishlist with prices from IsThereAnyDeal, Steam and GG.deals, price history and launch-day alerts. Release dates can go in your own calendar app, through a private link.
- **Lists** you make yourself (numbered or not, with a note, drag or arrow keys to reorder; add one game or a selection from the right-click menu, the selection bar or a game's details; view as a list, covers or details, sorted and filtered, each list keeping its own view; a cover from a game's art or your own picture; the lists themselves reorder the same way and show as cards or rows), and **Best of** by year and genre from your own scores, which you can save as a list.
- Add game by searching IGDB, with cover art and HowLongToBeat-style lengths.
- **Related games** in a game's details (same series or developer, and where each one stands), and the critics' score (Metacritic or IGDB) beside your own.
- Platform icons, tags, and **Pick for tonight** (three suggestions for the time you have).
- **Search** with Ctrl+K: games, sections, commands, achievements and named runs, grouped by kind with **View all** when there are more, and **Did you mean** for a near miss. Filter choices on the lists show how many rows each would give, and **Clear filters** brings an emptied list back.
- Now playing takes a soft wash of each game's art colour in every look; in Classic and Midnight you can switch it off in Settings → Appearance.
- Dark or light in every style, with a soft paper-like light mode in Classic and Midnight. **Settings → Appearance → Contrast** has a High setting with stronger text, borders round things and no washes of colour; Automatic (the default) follows your device.
- **Settings → Appearance** shows each style with a small picture of your own dashboard. Style and theme can change at two times of the day (off until you switch it on, kept on that device), and Classic can have an accent colour, as the other styles have colours of their own.
- Sounds, off until you turn them on in Settings → Appearance: for finishing and starting a game, logging time, achievements (rare ones too) and reaching a goal. Each of the four styles has its own set, made in the browser with no audio files. Volume and which moments are chosen per device.
- Optional: a Discord post, or a signed [webhook](docs/configuration.md#webhook) to a service of your own, when you start or finish a game.
- Username login with several devices, undo for every change (activity log), a yearly Wrapped page and an installable phone app (PWA).
- A **What's new** page listing every update, with a search box. A mark shows after an update until you have opened it.
- Share cards: a picture of a finished game (card, ticket or poster) or of your year (cover wall or summary), made in your browser. You choose what it shows; nothing is uploaded. Open it from a finished run, from "Mark complete" or from the Wrapped page. Sharing and copying need https; downloading always works.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/dashboard.png" alt="Dashboard with the games you are playing, the yearly goal and finished stats"><br>Dashboard</td>
<td width="50%"><img src="docs/screenshots/backlog.png" alt="Backlog table with art, platform, lengths and a length bucket"><br>Backlog</td>
</tr>
</table>

## Quick start

On the home server use the files in [`deploy/`](deploy/HANDOVER.md) (prebuilt image, joins the `proxy` network, uses the existing `postgres`). The local build-and-test path:

```bash
cp .env.example .env
mkdir -p data && sudo chown -R 1000:1000 data
```

Edit `.env`: at minimum set `DATABASE_URL` (a Postgres 15+ database and role named `game_tracker`), a password (`APP_PASSWORD`, or better `APP_PASSWORD_HASH` from `docker compose run --rm app node cli.js hash-password`), `API_TOKEN` if Hermes will use the API, and `TRUST_PROXY=true` behind a reverse proxy. Then:

```bash
docker compose up -d --build
curl -fsS http://localhost:8080/healthz
```

Open `http://localhost:8080` and sign in with `APP_USERNAME` (default `admin`) and your password. The first start adds a few example games and shows a Get started card on the dashboard, which helps you add your own games and clear the examples; you can also import from Settings → Backup and import. Migrations run on every start.

## Update

Back up first (Settings → Backup and import), replace the app files keeping `.env` and `data/`, then:

```bash
docker compose up -d --build
```

Check `docker compose logs -f app` for `Database connected and migrations applied.` Details: [docs/deploy.md](docs/deploy.md).

## Backup

Daily automatic backups go to `data/backups/` (newest 14 kept). Settings → Backup and import downloads or restores one (`GET /api/backup`). Restore replaces everything. *Back up everything* there downloads a ZIP of spreadsheet (CSV) files, a backup and your own pictures (`GET /api/export.zip`), which can be restored as it is. The other backups leave pictures out. Raw `pg_dump` commands are in [docs/deploy.md](docs/deploy.md), and so is [what to do if the server dies](docs/deploy.md#if-the-server-dies).

## More docs

- [What's new](apps/web/src/whats-new.md): what each update added, also shown in the app
- [docs/deploy.md](docs/deploy.md): Proxmox LXC, Postgres, sign-in, reverse proxy, update, backup and restore
- [docs/import.md](docs/import.md): Sheet, seed-data, Steam, game libraries, links, Backloggd, prices, launch days, the calendar link, Linux
- [docs/time-sources.md](docs/time-sources.md): play time from Prism, Heroic, Lutris, a Minecraft server, the session timer and any script
- [docs/api.md](docs/api.md): API, Hermes lookup workflow, art and links, logging play time
- [docs/configuration.md](docs/configuration.md): every environment variable
- [docs/development.md](docs/development.md): development, tests, compression and caching
- [docs/FUTURE.md](docs/FUTURE.md): ideas not built yet
- [deploy/HANDOVER.md](deploy/HANDOVER.md): step-by-step server install
