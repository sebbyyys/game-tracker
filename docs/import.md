# Import your data

Back to the [README](../README.md).

Both importers first show a **dry run** (what would be added, warnings, near-duplicate titles), so nothing changes until you confirm.

**From `seed-data.json`:** Settings → Backup and import → *seed-data.json*. Choose **Merge** (adds alongside what exists; same-title games are matched, not duplicated) or **Replace** (clears games, playthroughs, completions, achievements and lookups first). Tick *Include settings* to take the goal, buckets and platforms from the file too. Your full export gives **111 backlog / 4 playing / 32 completed**.

**From the Google Sheet:** *File → Download → Microsoft Excel (.xlsx)*, or one CSV per tab. Then Settings → Backup and import → *Sheet export* and pick the file(s). Columns are matched by their header names; any column it doesn't recognise is listed in the dry run.

Three optional columns: **Paid** (also `Price Paid` or `Cost`), such as `19.99`, `£19.99`, `19,99` or `Free`; **Currency**, a three-letter code (without it, the symbol or code in Paid is used, then the game's own, then the default); and **Played With** on the Now Playing and Completed tabs, names separated by commas or semicolons. A blank cell never clears anything, and importing the same file again adds nothing.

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

4. Settings → Steam and launchers → **Check my Steam library**. The preview lists games you own but don't track (tick the ones to add to the backlog), tracked games it can link to their Steam app (so art follows), and achievements Steam shows as unlocked (mark tracked ones unlocked with Steam's date, and optionally add the ones you don't track yet). Nothing changes until you press **Apply**, and the whole import is one undoable change.

The key stays on the server: the browser never sees it, and it's only sent to `api.steampowered.com`.

#### Achievements that stay current
With the two keys set and `ENRICH` on (the default), achievements sync by themselves. Each game has a switch in its Achievements tab:

| Switch | When its achievements are read |
| --- | --- |
| **Automatic**, playing or completed | Every 6 hours, and within about 10 minutes of playing |
| **Automatic**, any other status (backlog, wishlist and so on) | Within about 10 minutes of playing, and otherwise about once a month |
| **Always** | Every 6 hours, and within about 10 minutes of playing |
| **Never** | Not at all |

A game that has never been read gets its full list within a minute or so of being added or linked. Unlocks found on that first read count as old history, so they make no sound.

- **The 10-minute check** asks Steam for your library once, then reads only the games Steam says were played since their last read, or whose total play time went up since the previous check. It never changes play time, which syncs hourly on its own. If Steam is busy it waits 15 minutes; a game that can't be read is left for 6 hours.
- **Every 6 hours** the run reads the playing and completed games (and those on **Always**), then other automatic games played since their last read, then up to 20 whose last read is over 30 days old, oldest first.
- **Steam calls:** the check is 144 a day with nothing played. Reading one game takes 3 calls.


### Purchase dates from Steam
Sets **Got it on** for the games you track to the day you got them on Steam. No API key is needed. Settings → Steam → **Get purchase dates** offers two sources:

- **From the Steam app** (the default) reads Steam's own list of your licences. It names games by Steam app number, so they match exactly.
- **From the licences page** reads the names on the store's page. It is the one that can add games you don't track.

**Got it on** is the day you got a game. For a wishlist game it is the day you wanted it (**Wishlisted on**), and marking the game as owned moves it to the day you got it: today, or the day you first played it if that was earlier. A game you had already started or finished keeps a date later than that.

#### From the Steam app
1. Open the Steam console (the dialog links to `steam://nav/console`) and type `licences_print`.
2. Choose Steam's log file:
   - Linux: `~/.local/share/Steam/logs/console_log.txt` (the folder is hidden: press Ctrl+H, or Ctrl+L and paste the path)
   - Windows: `C:\Program Files (x86)\Steam\logs\console_log.txt`
   - Mac: `~/Library/Application Support/Steam/logs/console_log.txt`

   Or copy the console's text, paste it in the box, then **Preview**.

- The file or text is read in your browser. Only app numbers, dates and whether each licence is active are sent to your server, and nothing of the list is saved. Files can be up to 50 MB.
- Only games your tracker has a Steam app for can be matched.
- An app with several licences gets the earliest active one. A licence from a subscription that ended (EA Play, for example) doesn't hide the copy you bought later. If all of them are inactive, the game is left unticked and says **Inactive licence**. Steam lists a licence that way after a refund, or when a free weekend or a subscription ended, so its date may not be when you got the game.
- A game on a console is left unticked (its Steam app may only be there for artwork), and so are two copies of one app that can't be told apart.
- Steam's window keeps only the last lines, so a copy from it can miss the start. You are told when it does; the log file has them all.

#### From the licences page
1. In your browser, open <https://store.steampowered.com/account/licenses/> ("Licenses and product key activations") and sign in to Steam there.
2. Select everything on the page and copy it.
3. In the dialog, choose **From the licences page**, paste, then **Preview**.

The app never opens that page or asks for your Steam login, and the pasted text is read once, not saved.

- Licences are matched to tracked games by name. Exact names and editions ("... - Ultimate Edition") come ticked; other likely matches are unticked for you to check. Bundles, add-ons and unknown names are listed under **Not matched**, where you can pick a game by hand or add it. Demos and free weekends are skipped.
- A game with several licences gets the earliest one that is not an add-on.
- A licence for a game you don't track is listed under **Not matched**, and that game is added only if you choose it, one row at a time. To add it, set its **Add to** to Backlog, Now playing or Completed (every row starts at **Don't add**). Check the title. Now playing asks when you started (today unless you change it); Completed asks when you finished, with an optional score and hours. The new game is owned, **Got it on** is the licence date, and it gets your default platform. A title you already track, or the same title on two rows, has to be changed first.
- If the dates are numbers that can be read two ways (03/04/2025), you are asked whether the day or the month comes first.

#### Both ways
- A date is left unticked if it is later than the current one, or later than your first play, start or completion. An owned game that still has the date your Steam wishlist gave it is the exception: a later date is ticked.
- A game on your wishlist is left unticked: its date is the day you wanted it, and marking it as owned replaces it.
- On games you already track only "Got it on" changes. The dates and any added games are one change: one Undo takes all of it back, and if anything is wrong nothing is saved. Reading the same list again shows those dates as already set.

### A game library (Heroic, Lutris, Playnite or your own file)
Settings → Backup and import → **Import a game library** → choose a CSV or JSON file → **Preview import**. The card has a small example CSV to download.

- **Heroic and Lutris:** on the gaming PC, `python3 gt-launchers.py export my-games.csv` (see [time-sources.md](time-sources.md#linux-prism-heroic-and-lutris)).
- **Playnite (Windows):** it has no export of its own, so install the **Library Exporter Advanced** add-on and export your library as CSV (JSON works too).
- **Your own file:** a `Name` column is all it needs.

- Columns are matched by name: `Name`, `Source`/`Library`, `GameId`, `Playtime`, `Playtime Minutes`/`Playtime Hours`, `CompletionStatus`, `ReleaseDate`/`ReleaseYear`, `Platforms`, `LastActivity`, `Hidden` and a few common variants. If there is no name column, the error lists the columns the file has.
- A plain number in a `Playtime` column is read as seconds (Playnite's unit); the preview says so.
- Games you already track are never duplicated; the only change to them is filling an empty platform or release year. Importing the same file again adds nothing.
- Beaten and Completed games go to the backlog as *played before* unless you pick **Mark as completed** for that row. The whole import is one undoable change.

### Add a game from a link
Paste a Steam, IGDB, GOG, Epic, Loaded, GG.deals, IsThereAnyDeal, Backloggd, Xbox or Wikipedia link into **Add game** and the matching game comes up ready to add. The link is read by the server, never fetched. On a phone with the app installed, share a link or a game name to Game Tracker to open Add game with it filled in.

### From Backloggd
Backloggd has no export or public API, and its rules for automated clients forbid reading profile and game-list pages, so the app doesn't import a Backloggd profile. Game page links are still filled in automatically (see *Art and links*). To bring a Backloggd list over, copy it into a spreadsheet with a `Title` column (plus any of `Status`, `Platform`, `Rating`) and use the sheet importer above.

### Price alerts, launch days and Linux ratings
- **Price alerts:** open a wishlist game and set **Alert me below** a price. When a price check finds it at or under that, you get one notification (and another only after the price has gone back up). Key-shop prices count unless you turn that off in Settings → Notifications.
- **Launch days:** games in the wishlist or backlog with a release date get a countdown in their details, show in **Coming soon** on the dashboard, and send a notification from 08:00 on release day. Until a game is out, its date follows the store when it moves to another exact day, and Activity says so.
- Notifications always land in the bell in the sidebar. Set `NTFY_URL` and/or `DISCORD_WEBHOOK_URL` to also get them on your phone or in Discord; Settings → Notifications can send a test.
- **Linux:** games with a Steam app get their ProtonDB rating and Steam Deck status (refreshed every two weeks), shown in the Backlog's *Linux* column and the game details. Pick for tonight can keep to games that run well on Linux.

### Release dates in your calendar app
**Calendar → Releases → Add to my calendar** makes a private link. Subscribe to it once and release dates in your calendar follow your games. **Download file** saves the same calendar as `game-releases.ics` to import by hand; a file doesn't update on its own.

Each game with an exact release date is an all-day event, "*title* is out", that says whether it's on your wishlist, in your backlog or being played. Completed and deleted games are left out, as is anything that came out more than 60 days ago or has only a year. Nothing else about a game is sent. **Wishlist only** keeps the games you don't own.

- **Google Calendar** (on the web): beside **Other calendars**, **+** → **From URL**, and paste the link. Google fetches it from the internet, so an address that only works at home won't work, and it can take a day to notice a change.
- **Apple Calendar:** press **Open in calendar app**, or add it yourself: on an iPhone **Calendars** → **Add Calendar** → **Add Subscription Calendar**, on a Mac **File** → **New Calendar Subscription**. For an address that only works at home, keep the subscription on the device rather than in iCloud.
- **Thunderbird:** **New Calendar** → **On the Network**, and paste the link.
- **GNOME Calendar:** **Manage Calendars** → **Add Calendar**, and paste the link.

Anyone with the link can see those titles and dates without signing in. It also shows up in a reverse proxy's access log. **New link** or **Turn off** ends the old one everywhere. If your reverse proxy asks for its own sign-in (basic auth, Authelia, Authentik), let `/api/calendar/feed/` through, as a calendar app can't sign in; everything else can stay behind it.
