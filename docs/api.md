# API, Hermes and play time

Back to the [README](../README.md).

- **Docs:** interactive reference at **`/api/docs`**, and the spec at `/api/openapi.json` (OpenAPI 3.1). Both are served locally.
- **Auth:** set `API_TOKEN` in `.env` (generate one with `openssl rand -hex 32`) and send `Authorization: Bearer <token>`. For a dashboard or script that only shows your games, make a [read-only token](#read-only-tokens) in the app instead. The browser uses its session cookie. Every other `/api/*` endpoint, including `/api/counts` and `/api/games/index`, needs the cookie or one of these tokens. The one exception that returns your games is the [calendar feed](#calendar-feed), which carries its own key in the address.
- **Units:** durations are returned in minutes (`…Min` fields). Requests accept minutes or strings such as `"23h 50m"`. Dates are `YYYY-MM-DD`. "Today" is computed in `TZ`.
- **Errors:** `{ "error": { "code", "message", "details"? } }`. 400 is a validation error: `message` is a readable sentence and `details` names each bad input. The other codes are 401, 404 and 409.
- **Undo:** every write returns `{ "result": …, "activityId": … }`. `POST /api/activity/{activityId}/undo` reverses it and answers with a `message` saying what is back ("Undone. The priority of Hades is High again."). The activity log names the value when one field changed ("Changed the priority of Hades from High to Low"); free text such as notes is never quoted.

| Area | Endpoints |
|---|---|
| Games | `GET/POST /api/games`, `GET/PATCH/DELETE /api/games/{id}`, `POST /api/games/bulk`, `GET /api/games/{id}/related` (see [below](#related-games-and-critic-scores)), `GET /api/games/index` (slim list of every game for search and pickers: `id`, `title`, `status`, `hltbMainMin`, `steamAppId`, `artStatus`, `artVersion`, `artKinds`, `artPrefs`) |
| Lifecycle | `POST /api/games/{id}/start` (`target`, `platform`, `startedOn`, `clockStart`, `waitingTime`, `skipWaitingDay`; see [below](#time-played-before-you-pressed-start)), `POST /api/games/{id}/complete`, `POST /api/games/{id}/continue-100` (see [below](#story-time-and-100)), `POST /api/games/{id}/backlog`, `POST /api/games/{id}/runs` (see [below](#add-a-past-run)) |
| Play time | `POST /api/playthroughs/{id}/sessions` (`duration`, `playedOn`, `note`), `PATCH/DELETE /api/playthroughs/{id}`, `PATCH/DELETE /api/sessions/{id}` (hand-logged time only), `POST /api/playthroughs/{id}/split` and `/merge-previous` (see [below](#split-or-merge-runs)), `POST /api/playthroughs/{id}/leave-out-earlier` (see [below](#hours-from-before-a-run)) |
| Run notes | `POST /api/playthroughs/{id}/notes` (`text`, `notedOn`), `PATCH/DELETE /api/run-notes/{id}`; read them as `journal` on each run of `GET /api/games/{id}`, see [below](#run-notes) |
| Completions | `GET /api/completions`, `PATCH/DELETE /api/completions/{id}` |
| Tables | `GET /api/views/backlog`, `/api/views/playing`, `/api/views/completed` (rows with every computed column) |
| Stats | `GET /api/stats` (every dashboard number), `GET /api/stats/insights` (the Looking back, Backlog age, Genres, New or older games and Playing habits cards, plus `spending` and `people`, optional `today`), `GET /api/counts` (`{backlog, playing, completed, lookupPending, wishlist}`: games per status, pending lookup items and wishlist games, the sidebar numbers) |
| Achievements | `GET/POST /api/achievements`, `PATCH/DELETE /api/achievements/{id}`, `GET /api/achievements/summary` |
| Lookup | `GET /api/lookup?status=Pending`, `POST /api/lookup`, `POST /api/lookup/{id}/fill`, `POST /api/lookup/{id}/promote`, `PATCH/DELETE /api/lookup/{id}` |
| Art and links | `GET /api/games/{id}/art/{hero\|header\|logo}`, `GET/POST/DELETE /api/games/{id}/art/custom` (your own cover and banner), `GET /api/games/{id}/art/report`, `POST /api/games/{id}/enrich`, `GET /api/enrich`, `POST /api/enrich/missing`, `GET /api/games?missing=hltbUrl\|backloggdUrl\|art` |
| Settings | `GET/PUT /api/settings` (PUT is a partial update) |
| Activity | `GET /api/activity` (`q`, `area`, `source`, `from`, `to`), `GET /api/activity/export.csv` (same filters), `POST /api/activity/{id}/undo` |
| Tags | `GET /api/tags`, `POST /api/tags/rename` (`from`, `to`; merges into an existing tag), `POST /api/tags/remove`, `GET /api/games?tag=…`; set with `tags` on a game or `addTags`/`removeTags` in bulk |
| Price and people | `GET /api/people`, `POST /api/people/rename` (`from`, `to`; merges into an existing name), `POST /api/people/remove` (`name`), `GET /api/currencies`; see [below](#price-paid-and-played-with) |
| Insights | `GET /api/sessions` (`from`, `to`, `gameId`), `GET /api/pick` (`minutes`, `mode=any\|continue\|new`, `tag`, `seed`), `GET /api/wrapped`, `GET /api/wrapped/{year}` |
| Notifications | `GET /api/notifications`, `POST /api/notifications/{id}/read` and `/read-all`, `GET /api/notifications/channels` (`{ntfy, discord, webhook}`: which are set up, never the addresses), `POST /api/notifications/test` and `/test-digest` (`sent` and `failed` name the channels). What the [webhook](configuration.md#webhook) receives is described with its settings |
| Releases | `GET /api/releases/upcoming` (tracked games not out yet, with the server's `today`); `?recentDays=30` also returns `recent`: games that came out in that many days before today and aren't completed. `GET /api/calendar/releases.ics`, `GET /api/calendar/feed/{key}.ics`, `GET/POST/DELETE /api/calendar/link` (see [below](#calendar-feed)) |
| Commands | `POST /api/command` (`text`, `dryRun`): spoken-style commands, see [below](#commands-for-hermes) |
| Wishlist | `GET /api/wishlist`, `GET /api/wishlist/search` (`q`, IGDB), `POST /api/wishlist` (`igdbId`, or `title` with `year`/`platform`), `GET /api/wishlist/status` (`{search, prices}`: which sources are set up, no outside calls), `PATCH /api/games/{id}/price` (`overrideMinor`, `overrideNote`), `POST /api/games/{id}/price/refresh`, `POST /api/wishlist/prices/refresh`, `GET /api/prices/stores`, `GET /api/igdb/cover/{imageId}`, `GET /api/pick/pool` |
| Steam import | `GET /api/import/steam`, `POST /api/import/steam/preview`, `GET /api/import/steam/preview/{id}`, `POST /api/import/steam/apply` |
| Steam sync | `POST /api/steam/sync` (play time and wishlist), `GET /api/steam/sync/status`, `POST /api/games/{id}/steam-sync` (one game, see [below](#sync-from-steam-now)), `POST /api/achievements/sync`, `POST /api/games/{id}/achievements/sync`, `GET /api/steam/untracked` and `POST /api/steam/untracked/{appId}/add`, `/dismiss` and `/ignore` (see [below](#games-played-that-arent-tracked)), `POST /api/steam/play-times` (see [below](#steam-play-times-from-a-gaming-pc)) |
| Data | `GET /api/backup`, `GET /api/export.zip` (CSV files, a backup and your own pictures), `POST /api/restore`, `POST /api/import/seed`, `POST /api/import/sheet`, `GET /api/backups`, `POST /api/backups/run`, `GET /api/backups/{name}` |
| Check my data | `GET /api/data/check` (read only), `POST /api/data/check/fine` (`key`, `fine`: hide a finding or show it again) |
| Search | `GET /api/search/extras` (`q`, `limit`): achievements and named runs whose name contains `q`, names that start with it first. Up to 8 of each, or `limit` up to 200; `achievementsTotal` and `runsTotal` count every match |
| Read-only tokens | `GET/POST /api/tokens`, `DELETE /api/tokens/{id}` (the browser's sign-in only; see [below](#read-only-tokens)) |
| Health | `GET /healthz` (no auth) |

### Read-only tokens
For a dashboard or script that shows your games. Make one under **Settings → Account → API and about → Read-only tokens**, give it a name and copy it then: it starts with `gtr_` and isn't shown again (only a hash of it is stored). Send it like the other token, `Authorization: Bearer gtr_…`. You can have 20.

**It can read** (`GET` and `HEAD` only), including your notes, what you paid and who you played with:

- `/api/counts`, `/api/stats`, `/api/stats/charts`, `/api/stats/insights`
- `/api/games`, `/api/games/index`, `/api/games/{id}` and its `related`, `run-events`, `price-history` and `art/{kind}`
- `/api/views/backlog`, `/api/views/playing`, `/api/views/completed`
- `/api/completions`, `/api/sessions`, `/api/calendar`, `/api/calendar/releases.ics`, `/api/releases/upcoming`
- `/api/achievements`, `/api/achievements/summary`
- `/api/lists`, `/api/lists/best`, `/api/lists/{id}` and its `cover`
- `/api/wishlist`, `/api/tags`, `/api/platforms`, `/api/platforms/icon/{id}`
- `/api/pick`, `/api/wrapped`, `/api/wrapped/{year}`

**It can't do anything else**, which answers 403: no changes of any kind, and no reading of settings, your profile, tokens, the calendar link, backups, exports, the activity log, imports or notifications, or anything that asks another service (lookups, Steam, news, wishlist search, achievement icons). That holds with `AUTH_MODE=none` too.

A token works until you press **Remove**, also after you change your password. A wrong or removed one answers 401. Tokens are not in backups or exports; restoring a backup or **Start fresh** leaves them as they are.

The app sends no CORS headers, so the requests have to come from a server or a script, not from a web page in your browser.

```bash
curl -H "Authorization: Bearer $GAMES_TOKEN" https://games.home.lan/api/counts
# {"backlog":42,"playing":2,"completed":17,"lookupPending":0,"wishlist":5}
```

For [Homepage](https://gethomepage.dev), a `customapi` widget in `services.yaml`, with the token in the `HOMEPAGE_VAR_GAMES_TOKEN` environment variable of the Homepage container:

```yaml
- Games:
    - Game Tracker:
        href: https://games.home.lan
        widget:
          type: customapi
          url: https://games.home.lan/api/counts
          refreshInterval: 60000
          headers:
            Authorization: Bearer {{HOMEPAGE_VAR_GAMES_TOKEN}}
          mappings:
            - field: playing
              label: Playing
              format: number
            - field: backlog
              label: Backlog
              format: number
            - field: completed
              label: Completed
              format: number
            - field: wishlist
              label: Wishlist
              format: number
```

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

### Default platform
With `defaultPlatform` set (**Settings → Library → Platforms**; one of `platforms`, otherwise stored as `null`) every newly added game gets it, whatever the source says. On `POST /api/games`, `POST /api/wishlist` and `POST /api/lookup/{id}/promote`, a `platform` that is left out or `""` gets the default, one you send is kept, and an explicit `null` stays empty (the details lookup then leaves it empty too). Steam imports and sync use the default unless the import names a platform; the library import keeps the platform each row sends. Restores, seeds and sheet or template imports keep their own, and games you already have are never changed.

### Art and links
With `ENRICH=on` (the default) the server looks up every new game in the background, one at a time: first the art and links below, then the game details (unless **Settings → Lookups and prices → Fill in missing details automatically** is off), then the ProtonDB and Steam Deck ratings for a game with a Steam app. However the game was added, a single one is usually done within a minute; a big import is worked through in batches of 40 with a rest between them, and a source that is busy is tried again later. `GET /api/games/{id}` has `"lookingUp": true` while a game added in the last two minutes is still waiting for any of this.
- **Steam:** the store search finds the app by exact title (accents, ™ and "II"/"2" don't matter; "Deluxe Edition" and the like are accepted). A subtitle Steam adds ("Destroy All Humans! 2 - Reprobed") is accepted when it is the only candidate, or when one candidate is the stem that the others extend (e.g. "Destroy All Humans! 2 - Reprobed" over its DLC), and the title has three or more words or a number; "Devil May Cry 3: Dante's Awakening" finds "Devil May Cry 3 Special Edition". When an original and a remake share a name, the game's release year picks one. An add-on ("GTA IV: The Lost and Damned", or any game set to DLC) with no Steam page of its own uses the art of its base game in your library. The banner (library hero), the 460×215 header and the logo are cached in `data/art/steam/<appId>/` and served by the app, so your browser never contacts Steam.
- **SteamGridDB (optional):** with `STEAMGRIDDB_API_KEY` set, games Steam can't match (or marked **Not on Steam**) are searched there with the same title rules. The banner, a landscape header and the logo are cached in `data/art/sgdb/`. A refused key is logged once and the source stays off until restart.
- **IGDB (optional):** the same `IGDB_CLIENT_ID` / `IGDB_CLIENT_SECRET` as the wishlist also fill missing art, only for games Steam and SteamGridDB both miss (for example GTA VI, which isn't on Steam yet). It uses the game's IGDB id when it has one, otherwise a strict title search (a near miss gets no art rather than the wrong picture). The largest artwork (or a screenshot) becomes the banner and the cover the header, cached in `data/art/igdb/`.
- **Backloggd:** the game's page, found the same way. Only an empty link is filled; a link you entered is never replaced.
- **HowLongToBeat:** not fetched by the server, because the site blocks automated clients. Hermes supplies those links via the Lookup queue (above). To backfill games you already have, Hermes can list them with `GET /api/games?missing=hltbUrl` and set each with `PATCH /api/games/{id}` `{"hltbUrl":"https://howlongtobeat.com/game/…"}`.

#### Your own cover and banner
Each game has two slots for pictures of your own: a **cover** (tall) and a **banner** (wide). Lookups never replace them.

- `POST /api/games/{id}/art/custom?slot=cover|banner` sets one: JSON `{"url": "https://…"}` (the server downloads it) or the image as multipart field `file` or a raw `image/*` body. JPEG, PNG, WebP, AVIF or GIF up to 8 MB. Without `slot` the shape decides: wider than 1.2:1 is a banner.
- `GET /api/games/{id}/art/custom?slot=cover|banner` serves one. `DELETE` with `slot` removes that one, without it both.
- `GET /api/games/{id}/art/header` and `/hero` are wide: your banner, else fetched wide art, else your cover. `?fetched=wide|tall` leaves your pictures out.
- Tall places in the app take your cover, else fetched tall art, else your banner, else fetched wide art.
- `coverFocus` and `bannerFocus` on `PATCH /api/games/{id}` say which part must stay in view when a picture is cropped: `{"x": 50, "y": 20, "zoom": 1, "fit": "fill"}` (x and y 0 to 100, zoom 1 to 2; `"fit": "whole"` shows all of it over a blurred copy; `null` goes back to the centre). They can be undone like any edit, and also frame fetched art of that shape.
- A game's `artPrefs` says which slots are filled and holds both framings; it is `null` when there is nothing to say.

A single custom cover from before the two slots is sorted into one of them by its shape when the server starts; the file is left as it is. Pictures live in `data/art/custom/<gameId>/`. The `.json` backup records the slots and the framing, not the image files; the export ZIP carries the files too ([Export and restore](#export-and-restore)).

A wrong or missing match is fixed in the game's **Details** tab: paste the Steam store link (or app number), mark it **Not on Steam**, or fetch again. **Settings → Lookups and prices → Art and links** shows the counts and can retry every game without art. If Steam or Backloggd is unreachable or asks the app to slow down, lookups pause for five minutes and resume by themselves.

Only "not found" (404 or 410) means a picture doesn't exist. When a download fails otherwise, the game is finished with what did arrive, tried again a few times a little later without holding up other games, and then once a week. A picture file that has gone from `data/art/` is fetched again when it is next asked for. Fetching a game's art again keeps the old pictures until the new ones have arrived. The search pictures under `/api/gameinfo/` and `/api/igdb/cover/` answer `503` when the source fails and `404` when it has none.

### Related games and critic scores
A game's details list others of yours from the same series and by the same developer, each with where it stands (six of each, and the rest on request), and show a critics' score where one is known. The score is information only: no pick score or statistic uses it.

- **Where the facts come from:** the game details lookup, from answers it already asks for, so nothing more is sent anywhere. Steam's store details give the developers and the Metacritic score. IGDB (only with keys) gives developers, series names and its own critic score, when at least three reviews are behind it. Steam wins where both know.
- **On a game:** `developers`, `series` (both `null` until looked up, `[]` when the source lists none), `criticScore` (0 to 100 or `null`) and `criticSource` (`"metacritic"` or `"igdb"`). They can't be edited, don't show in the activity log, and are kept in backups. Games you already have are filled in once, in batches like any lookup.
- **Without a lookup** titles that differ only in their number or subtitle ("Portal" and "Portal 2") still count as one series.
- `GET /api/games/{id}/related` answers `{"series": {"name", "total", "games"}, "developer": {…}}`, at most `limit` games in each (default 6). A game already under the series is left out of the developer's.

### Logging play time
```bash
curl -X POST https://games.home.lan/api/playthroughs/7/sessions \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"duration":"1h 30m"}'
```

The active playthrough ids come from `GET /api/views/playing`. In the app, **Log time** (Now playing, the game's Edit and Play history tabs, and the right-click menu) adds time for a day you pick; in Play history, under **Play time**, you can edit or delete what you logged.

A game you haven't started has **Log time** too (in its details, on its Backlog row and right-click menu, and under **Another game…** on a calendar day): it moves to Now playing and the time goes on its run.

A run that is over takes time as well, from **Play time** in Play history, on a day from its start to the day it ended (a run moved back to the backlog with no end date is open until today). The hours on its completion follow when the app filled them in; hours you typed stay.

### Add a past run
`POST /api/games/{id}/runs` adds a run from before, the same as **Add a past run** on the game's Runs tab. The game's status and the run being played stay as they are, and it is one change with Undo.

- `ended` (`completed`, `shelved` or `dropped`) and `endedOn` (not in the future) are needed. `startedOn`, `played` (a duration) and `name` are optional; `score` and `hundredPercent` are for `completed` only.
- When Steam's total lifts another run's hours and already holds this one, send `inSteamTotal: true`: the past run's hours come off that run, so they aren't counted twice. Without it, every other run keeps the hours it showed.

**Steam play time per day.** With a Steam key, the server reads your play time every hour. Steam only reports a running total and the last time you played, so the gain since the last read is placed on the days it was played: a 10-hour session that ends at 01:14 counts 8h 46m on the first day and 1h 14m on the next (split at local midnight in your `TZ`). Each game gets one Steam row per day, shown as "Steam" in Play history; Steam rows can't be edited, but time you log by hand sits beside them as a separate "Logged" row. The first run after midnight adds one note to the Activity log with the day's Steam time per game. Every hourly change can be undone from Activity. The wishlist is still read every three hours.

#### Time played before you pressed Start
With **Play time from Steam** on "ask", time Steam (or a launcher, tracker or the timer) saw on a game you hadn't started waits in an offer. Starting the game yourself takes it: its days and minutes go on the run, the run starts on the first of those days unless you give `startedOn`, and the same Undo takes the run back and brings the offer back. The start window shows it as a ticked box, "Add the 3h 00m Steam already counted", and `GET /api/games/{id}` carries it as `waitingTime` (`{source, minutes, days, clockMin}`, else `null`).

- `waitingTime: false` on `POST /api/games/{id}/start` starts without it and closes the offer.
- `skipWaitingDay` leaves out one day's waiting time, for when you log that day yourself.
- A `clockStart` you send is kept, and the waiting time goes on top of it.

A game that was started before this and still has its offer open is put right by the next Steam sync: the days go on the run in progress, if the run was made after the offer and the last day waiting is at most 14 days before the run started. A day you logged on the run yourself, or another tracker did, is left alone; Steam time already on a day is newer than the waiting time, so the two add up. The change is its own entry in the Activity log, with Undo.

#### Hours from before a run
A game's first run takes Steam's whole total, so someone halfway through when they set the tracker up keeps their hours. A game marked **Played before** is different: its first run, started without a `clockStart`, begins at what Steam had counted before this start (from 30 minutes), however it was started. Those hours stay in the game's total and the run shows what you play from then on. The start window asks, "From before" or "Part of this run"; send `clockStart: 0` to count it all in the run.

`POST /api/playthroughs/{id}/leave-out-earlier` is for a run that already shows them. The clock it started at goes up by the Steam time none of its days explains (30 minutes or more), the hours the app filled in on its completion follow, and story hours that no longer fit are worked out again. Hours you typed on a completion stay, and such a run is not offered. It answers 409 when there is nothing to leave out. It is one change with Undo, and no run is ever changed by itself.

**Time of day.** A session from a sync, tracker or the timer may carry `hours`: the minutes in each local hour of its day, such as `{"20": 45, "21": 30}`. It is left out when the time isn't known, and can add up to less than `minutes`, never more ([which sources give it](time-sources.md#time-of-day)). `GET /api/games/{id}`, `GET /api/sessions` and `GET /api/calendar` include it, the JSON backup keeps it, and `play-sessions.csv` has a "Time of day" column. `GET /api/stats/insights` sums it up as `timeOfDay`: `{minutes, days, hours, mostly}` over the last 12 months, where `hours` (24 numbers) stays empty until there are 10 hours of play with a known time over 5 days, and `mostly` `{from, to}` is the shortest stretch of at most 8 hours holding half of it.

### Story time and 100%
A run and a completion can carry the day the story was finished (`storyOn`) and the run's own time by then (`storyMin`, the same scale as a completion's `playedMin`: the clock less what was on it when the run started). Either may be set without the other, and both are `null` otherwise. The game is still counted once, on the day everything was finished.

- `PATCH /api/playthroughs/{id}`, `PATCH /api/completions/{id}` and `POST /api/games/{id}/complete` take `storyOn` and `story` (a duration such as `"32h"`) or `storyMin`. `null` clears. On `complete`, a field left out comes from the run.
- The story day can't be in the future, before the run's start or after the completion date, and the story time can't be more than the time played. When `complete` or a bulk complete works the hours out from the run, a story time the run already holds raises them to it instead of being refused (it can come from Steam's total, which is ahead of the logged hours).
- `POST /api/games/{id}/continue-100` is for a completed game whose latest completion isn't 100%. It reopens that run with the target "100%" and notes the story on it, and takes any [waiting play time](#time-played-before-you-pressed-start) as a start does. The completion stays as it is while you play; `complete` then changes it instead of adding one, so the game moves to the new day and keeps its score, review, recommendation and start date unless you send others. One Undo puts the old completion back. Dropping or shelving the run leaves it untouched.
- `runs.csv` and `completions.csv` of **Back up everything** have "Story finished on" and "Story hours" columns, and the JSON backup keeps both fields.

### Price paid and played with
A game can carry what you paid for it, and a run who you played with. Both are private: they are not on share cards, Wrapped pictures, the calendar feed, notifications or the webhook.

- `POST /api/games` and `PATCH /api/games/{id}` take `paidMinor` (hundredths, so `1999` is 19.99) and `paidCurrency` (three letters). `0` means free or a gift, and `null` clears both. An amount without a currency keeps the game's own, else the default: the currency of the game priced last, else the one of your price region, else `GBP`. `GET /api/currencies` answers `{preferred, used}`.
- `POST /api/games/{id}/complete`, `PATCH /api/playthroughs/{id}` and `PATCH /api/completions/{id}` take `playedWith`, a list of names that replaces the one there (up to 20 of 40 characters; doubles in any case are dropped).
- Names are kept on the playthrough. A completion's own `playedWith` is only used when it has no playthrough (games imported from a sheet, or added as finished), so read the playthrough's when there is one.
- `GET /api/people` lists every name with its number of games and runs. Rename and remove are each one Activity entry with Undo.
- `GET /api/stats/insights` gives `spending` (per currency, never converted or added up: total, average, by the year of "Got it on", games with no date or price, and the five lowest costs per hour) and `people` (games, runs, minutes and the last day played). A cost per hour needs a price above 0 and at least an hour played.
- `games.csv` of **Back up everything** has "Paid" and "Currency", `runs.csv` and `completions.csv` have "Played with", and the JSON backup keeps all of them. A backup from before has none and restores as it was.

### Run notes
Each run in `GET /api/games/{id}` has a `journal`, oldest first: `{id, playthroughId, notedOn, kind, text}`. List endpoints don't include it.

- `kind: "note"` is an entry you wrote: 1 to 2000 characters (trimmed), on an open or closed run. `notedOn` defaults to today; the future is refused, a date before the run started is fine.
- `kind: "area"` is the history of the run's **Area** box, written by the server when `currentArea` changes through `PATCH /api/playthroughs/{id}`: a correction made the same day rewrites the entry. A value the history doesn't hold yet (typed before there was a history, or filled in by an import) is stored as its own entry before it is replaced, and clearing the box keeps the history. Where it isn't certain that an entry can be rewritten, one is added, so there can be a duplicate. Imports, merges, undo and restore add nothing.
- `PATCH` and `DELETE /api/run-notes/{id}` work on both kinds and never change `currentArea`.

Notes follow their run when games are merged, are part of the JSON backup (`runNotes`), and are in `run-notes.csv` of **Back up everything** (`GET /api/export.zip`).

### Split or merge runs
In a game's **Runs** tab, **More** on a run has **Split run** and **Merge with previous run**. Both show the result before you save, each is one Undo that puts every row back, and the time over the runs stays the same.

- `POST /api/playthroughs/{id}/split` with `{date, name?, earlier: {ended, completedOn?}}`: the second run starts on `date`. Sessions, notes and completions from that day move to it, and it takes over how the run stands (playing, on hold, target, area, ending, review, notes, lengths). The first run keeps the name and any time no session accounts for. `ended` is `stopped`, `shelved`, `dropped` or `completed` (`completedOn` defaults to the first run's last session); it is ignored when a completion from before `date` stays with the first run.
- `POST /api/playthroughs/{id}/merge-previous`: `id` is the later run. Refused when the earlier one is finished. The lower id stays, reviews and notes are joined, sync rows of one source on the same day are added up, and the other run is removed.
- Hours the app filled in on a completion follow its run. Hours you typed stay as they are, so only then can the total change; the dialog says so.
- The shelve and resume marks on a run's timeline come from the activity log and don't move with a split or merge.

### Lists
Your own lists of games, on the **Lists** page. Add a game from the list's search box, from **Add to list** in the right-click menu or a game's details, or through the API. To add several at once, select them and use **Add to list** on the selection bar or the right-click menu: a list that has only some of them is half-ticked. **Best of** on the same page is worked out from your completion scores each time and stored nowhere: each game once with its best score among the completions of that year (or ever), ties to the newest finish, unscored games left out; a genre matches any of a game's genres. **Save as a list** copies it into a numbered list.

- `GET /api/lists`, `GET /api/lists/{id}`, `POST /api/lists` (`{name, note?, numbered?, gameIds?}`), `PATCH` and `DELETE /api/lists/{id}`, `PUT /api/lists/order` (`{ids}`).
- `POST /api/lists/{id}/games/remove` (`{gameIds}`, up to 1000): takes several off as one change; games that aren't on the list are skipped.
- Each game in a list's `items` and `covers` has `owned`; `false` with status `backlog` means it is on the wishlist.
- `POST /api/lists/{id}/games` (`{gameIds}`), `PUT /api/lists/{id}/order` (`{gameIds}`, every game shown, in the new order), `PATCH` and `DELETE /api/lists/{id}/games/{gameId}` (`{note}`).
- `GET /api/lists/best?year=&genre=&limit=` (10 by default).

A list can be shown as **List**, **Covers** or **Details**, sorted by your order, title, score or release year, and filtered by status; games can be moved only in your order with every status shown. Each list opens in its own view, saved with it (`view`: `list`, `covers`, `details` or `null` for list). `PUT /api/lists/{id}/view` (`{view}`) sets it; it is a preference, so it isn't logged or undone. The lists themselves can be cards or rows, which the browser remembers.

A list's **cover** is the first four games unless you choose otherwise with **Change cover**: the art of one of its games, or your own picture.

- `PUT /api/lists/{id}/cover` (`{gameId}`): a game on the list, or `null` for the automatic cover.
- `POST /api/lists/{id}/cover` sets your own picture: JSON `{"url": "https://…"}` (the server downloads it) or the image as multipart field `file` or a raw `image/*` body, with the same limits and checks as your own game art (JPEG, PNG, WebP, AVIF or GIF up to 8 MB). `GET` returns it to signed-in users.
- Lists answer with `coverGame` (the chosen game, while it is on the list) and `coverPicture` (the picture's file name, for `?v=`); with neither the cover is automatic. A chosen game that is deleted or taken off the list gives way to the automatic cover until it is back.

Pictures live in `data/art/lists/<listId>/`. A replaced one stays there, so that Undo can bring it back. The demo can't take a picture of your own.

Every change is one entry in the activity log and can be undone. A deleted game is hidden from its lists and comes back if you undo; merging two games keeps one entry per list. Lists are part of the JSON backup (`lists`, `listItems`), with each list's view and cover choice; the picture files are in the export ZIP, not in the `.json`. Older backups without lists, views or covers still restore. `lists.csv` in the ZIP export has a **View** and a **Cover** column.

### Export and restore
- `GET /api/export.zip`: CSV files, a `README.txt`, `game-tracker-backup-YYYY-MM-DD.json` and your own pictures: covers and banners in `pictures/games/<gameId>/`, list covers in `pictures/lists/<listId>/`, platform icons in `pictures/platforms/<platformId>.png` with `index.json` naming each. A file that is missing on disk is left out. It answers 400 when the ZIP would be over 4 GB or 65,534 files.
- `POST /api/restore`: the JSON body, or multipart `file` with a `.json`, `.json.gz` or export ZIP (told apart by the contents, not the name). This one request takes up to 300 MB (413 beyond that); every other stays at 25 MB.
- Everything a restore needs from the ZIP is read and checked before anything changes: if the backup or one of its pictures is damaged, the answer is a 400 and nothing is changed. Pictures are written after the data, only those the backup's own games, lists and platforms name, and `result.pictures` counts them as `{restored, skipped}` (both 0 for a `.json`). A platform gets its icon only if it has none.
- A ZIP may be stored or deflated, also inside one top folder. It can't have a password or be ZIP64, a picture is at most 8 MB (an icon 200 KB), the `.json` at most 256 MB and everything unpacked at most 512 MB.

### After a Steam import
`POST /api/import/steam/apply` starts reading the full achievement lists (locked ones too) of the games it added, linked or took achievements for as soon as it has answered, 20 games a minute. The import can still be undone: the automatic achievement reads made in the hour after it, on those games, are undone with it, and games that stay linked are read again. A change of your own to the same data still has to be undone first (409), as does a read made later than that hour.

### Sync from Steam now
The automatic syncs need no help, but you don't have to wait for them. How often achievements are read is under [import.md](import.md#achievements-that-stay-current).

- **One game:** **Sync Steam** in the game's details (also in its right-click menu and in Ctrl+K) reads that game's play time and achievements and fills any details that are still empty. Art and links are left as they are. One toast says what changed, and its Undo takes it back. No other game is touched.
- **Everything:** **Sync Steam** at the top of the Dashboard and Now playing reads play time, the wishlist and every tracked game's achievements, plus those of other games played since they were last read. Steam games never read before (backlog ones too) are read right after, in the background, so the button doesn't wait for them; `POST /api/achievements/sync` answers with how many there are in `queued`.
- **Finishing a game:** opening **Mark complete** for a Steam game syncs it first, so the hours and achievements are current. Hours you haven't typed are filled with the fresh number; if you have, yours stay and Steam's are offered beside them. You can finish without waiting: time Steam reports afterwards goes on the run you just finished. Completing several games at once (Now playing, **Select**) syncs the Steam ones one at a time when you press **Mark complete**; a sync that fails never stops it, and you can finish without waiting there too.

`POST /api/games/{id}/steam-sync` answers with what happened to each part (`playtime`, `achievements`, `details`), the active run's time afterwards and `activityIds`, newest first; undo them in that order to take it all back. A part that fails says why and doesn't stop the others. It waits for a Steam sync that is already running, so time is never counted twice. 404 for an unknown game, 409 for one without a Steam app, 503 when Steam isn't set up or `ENRICH` is off.

### Steam play times from a gaming PC

`POST /api/steam/play-times` takes when Steam games were played, as `gt-launchers.py` reads it from Steam's log: `{ "sessions": [{ "appId": 1234, "start": "2026-01-05T19:10:00Z", "end": "2026-01-05T20:40:00Z" }], "fill": false }`. At most 1000 sessions a call, each from a minute to 16 hours long and not ending more than 5 minutes in the future. It needs `API_TOKEN` or a signed-in browser (a read-only token can't), and shares the limit of 60 calls a minute with `/api/time/report`.

No minutes come from this; those are Steam's. Without `fill`, the sessions of the last 14 days are kept to place new Steam time on its days and hours, and a Steam sync is asked for soon (about 30 seconds, then about 3 and 10 minutes if Steam shows nothing new). With `"fill": true`, they only add the time of day to Steam days already logged that have none, as one change that can be undone, and nothing is kept.

The answer is `{ "state": "ok", "kept": 1, "filled": 0, "activityId": null }`. `state` is `off` when Play time from Steam is off (what was kept is forgotten) and `not-configured` when Steam sync isn't set up.

### Games played that aren't tracked
The play time sync reads your whole Steam library, so it also sees play on games the tracker doesn't have. `GET /api/steam/untracked` lists them as `{items: [{appId, name, minutes, days: [{date, minutes}]}]}`, last played first: 10 minutes or more gained since the game was first seen. It is empty while **Play time from Steam** is off, and read-only tokens can't read it.

- `POST /api/steam/untracked/{appId}/add` creates the game (owned), starts it and puts the time on its days. It answers with the game and an `activityId` for one Undo, and 409 when the offer was already dealt with or the game is in the tracker.
- `POST /api/steam/untracked/{appId}/dismiss` (204) drops the time and is quiet about the game for 30 days.
- `POST /api/steam/untracked/{appId}/ignore` puts it on the ignored Steam wishlist list, so it is never suggested or added. It returns `{result: {appId}, activityId}`; undoing that activity brings the offer back and leaves a wishlist item that was waiting as waiting.

### Timeline and Steam news
**Play history** in a game's details opens on a **Timeline**: what happened to the game, newest first, under month headings (added, released, started, time played each day, achievements, notes and areas, shelved and resumed, completed or dropped, and changes of the lowest shop price; key shops are left out). It reads what is already stored and can't be edited there. **Play time**, the other half of the switch, lists each playthrough and its sessions; the app remembers which you picked. Things with no date are counted in a line at the end, not given one.

`GET /api/games/{id}/news` returns up to 5 posts from the game's Steam announcements, `{items: [{id, title, url, date, excerpt}]}`, newest first. No key is needed. The text is cut down to plain text, links are https on Steam's own hosts (otherwise the game's news page), and `date` is the day in your `TZ`. The answer is kept in memory for an hour (a failure for five minutes) and nothing is stored. A game with no Steam app gets an empty list; 404 for an unknown game, 502 when Steam can't be read, 503 when `ENRICH` is off. **Overview** shows the three newest under **Latest news**, or nothing at all when there is nothing to show.

### Calendar feed
Release dates for a calendar app; how to add them is in [import.md](import.md#release-dates-in-your-calendar-app). The file has one all-day event per tracked game (not deleted or completed) with an exact release date from 60 days ago onwards, and `?only=wishlist` keeps the games you don't own.

- `GET /api/calendar/feed/{key}.ics` needs no cookie or token: the key is the secret. `GET` and `HEAD` only. It sends an `ETag` and answers 304 to `If-None-Match`. A wrong or replaced key answers 404, and after 10 wrong ones from one address in 15 minutes, 429; the right key always works.
- `GET /api/calendar/releases.ics` is the same file as a one-off download (cookie or token).
- `GET /api/calendar/link` answers `{key, appUrl}` (`key` is null when there is no link), `POST` makes a new key, which ends the old one, and `DELETE` turns the link off. These need the browser's sign-in: the API token gets 403.

The key is not in backups, exports, the activity log or the server's log. Restoring a backup leaves your link as it was.

### Commands for Hermes
`POST /api/command` takes one sentence and answers with a short one to say aloud. The parsing is fixed (no AI).

```bash
# log time to the game's run in progress (undoable, and in the activity log)
curl -X POST https://games.home.lan/api/command \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"text":"log 1h 30m to Hades yesterday"}'
# {"reply":"Added 1 hour and 30 minutes to Hades for yesterday.","action":"log","result":{…},"activityId":123}

# see what would happen first: nothing is written
curl -X POST https://games.home.lan/api/command \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"text":"log 2h to Enshrouded","dryRun":true}'
```

| Say | Does |
|---|---|
| `log 2h to Enshrouded`, `log 45 min on Balatro on 2026-12-19`, `log 1h to Hades yesterday` | Adds the time to the run in progress. Any duration the app takes (a bare number is hours), more than 0 and at most 24h, today or earlier. It never starts a run. |
| `what should I play tonight?`, `what should I play tonight for 2h?` | Up to three suggestions, the same ones as `GET /api/pick`. Changes nothing. |
| `what am I playing?` | The games in progress with the time played (the time left when "Progress towards game length" is on). Changes nothing. |
| `undo` | Takes back the latest change made through this endpoint, unless something changed the same data since. Saying it twice doesn't go further back. |

A title matches exactly first (case, accents and punctuation don't matter), then by a unique start or whole words. Errors change nothing, and `error.message` can be said aloud: 400 for a sentence it doesn't know or a bad time or date (`error.details.examples`), 404 for no such game, 409 for several matches (`error.details.candidates`), no run in progress or nothing to undo. Restoring a backup clears what `undo` can take back.
