# Time sources

Play time from places other than Steam: Prism Launcher, Heroic, Lutris, a Minecraft server, the session timer, or any script (and Playnite on Windows). A Linux gaming PC can also send [when your Steam games were played](#live-mode-and-steams-log). It works like the Steam play time sync. Time is split across the days it was played, goes into the game's open run, and a game that isn't being played gets the Continue, New run or Ignore prompt (a backlog game with no earlier runs starts on its own when Settings, Steam and launchers, Play time from Steam is "start automatically"). Each piece is one undoable change in the activity log. Day rows are tagged with their source (Prism, Heroic, Lutris, Playnite, Minecraft server, Timer, Tracked) and can't be edited; log your own time on top.

Sources, keys and your "Time comes from" picks are included in backups. Everything lives in Settings, Steam and launchers, Time sources: your sources with their last report and an On switch, the keys waiting for a game, linked keys, and copy-and-paste setup for each source.

## How it works

A source sends reports to `POST /api/time/report` with `Authorization: Bearer <API_TOKEN>` (set `API_TOKEN` in the server's .env; the app never shows it). Reports are limited to 60 a minute.

```
{ "source": "Prism", "kind": "prism", "key": "Hades II", "name": "Hades II", "totalMin": 120 }
{ "source": "Prism", "key": "Hades II", "event": "start" }
{ "source": "Prism", "key": "Hades II", "event": "stop", "at": "2026-12-21T20:30:00Z" }
```

- `source`: a name (created the first time; `kind` is `prism`, `heroic`, `lutris`, `playnite`, `mcserver` or `generic`) or an id.
- `key`: what the time belongs to, such as an instance name, a game id or a player id. `name` is a readable label.
- `totalMin`: the key's lifetime play time. The first report only sets the baseline, so existing hours are never added. Later reports add the difference. A lower total just resets the baseline. `at` says when the key was last played, so the time lands on that day. `baselineMin`, read with a key's first total only, says what the total stood at before (0 counts all of it).
- `event`: `start` or `stop`. A stop adds the minutes since the start, split by day, at most 16 hours. Under a minute is ignored.
- A key that has had a `totalMin` ignores `start` and `stop` from then on, so the same play is never counted by both. A session still open when the first total arrives is left to the totals, and `baselineMin` is not read for a key that `start` and `stop` reported first. (The Minecraft server source is left as it was.)
- A key you haven't linked is kept (nothing is lost, up to 50 day entries) and appears under "Keys waiting for a game". Pick the game and select Link, and the kept time is added (undoable). "Ignore key" drops its reports.
- **Start playing** pressed before you answer the prompt takes the waiting time along: the dialog shows it as a ticked box, and those days go on the run ([details](api.md#time-played-before-you-pressed-start)).
- A completed game is treated like a closed run: you get the Continue or New run prompt (never started on its own, whatever the setting). Continue reopens the run and keeps the completion. The same goes for Steam's play time. A disabled source is ignored. Removing a source removes its keys, not the time already added.

## "You played X. Add it to Now playing?"

While the app is open, a small card in the corner tells you about play time on a game that isn't in Now playing: "You played 3h 00m of X on Steam since Thursday. Add it to Now playing?" with the time per day. It is also listed under "From Steam" on the Dashboard and Now playing and on the game's own page, and Now playing gets a dot in the menu. It shows up after **Sync Steam**, and by itself within a few minutes of the hourly sync. There are no notifications for it, and nothing is added without a press.

- **Add it** starts the game with that time on the days it was played (a game with earlier runs asks Continue or Start a new run). One Undo takes it back.
- **Not now** drops the offer; the game isn't offered again for 30 days. **Close** only hides the card on that device until 30 more minutes were played.
- **Games that aren't in your tracker** (Steam only) get the same card: "It isn't in your tracker yet." **Add it** creates the game, owned and in Now playing. **Never for this game** is for demos, tools and other software: it joins the ignored Steam wishlist items, so it is never suggested or added again (you can still add it by hand, and **Undo** takes the choice back). A deleted game, or one with the same title as a tracked game that isn't linked to Steam, is not offered.
- Only play the app has seen counts. For a game that isn't tracked, the first sync (also the first after a restore or **Start fresh**) only notes Steam's total; a later gain of 10 minutes or more is offered. A game you bought, or a free game you first played, since the last sync counts in full, as long as Steam says it was played since then and its total fits in the time that passed. One that shows up with more than that is only noted. After the server was away, the time is spread over days as in any Steam sync.
- The totals behind this are one small entry in the app's database. Backups and the ZIP export leave it out, and a restore or **Start fresh** forgets it, so the next sync starts counting again from what Steam says then. With **Play time from Steam** off there is no card at all, and nothing is counted for later.

## Time of day

Besides the day, the app keeps the hours of the day something was played (server time zone), where it really knows them. The minutes per day are the same either way; where it isn't certain, no hour is stored. It shows on the Playing habits card and on a day in the calendar.

| Where the time comes from | Time of day |
| --- | --- |
| Session timer | Yes, start to stop. |
| `start` and `stop` events | Yes, unless the 16-hour limit cut the session. |
| Steam | When the read before was at most 3 hours earlier and Steam's last-played time is new since then. Not after the server was off for longer. |
| Steam, with a Linux gaming PC [sending its log](#live-mode-and-steams-log) | Yes for play on that PC that Steam counts soon after the game closes: the hours its log shows. `fill-hours` adds them to days already logged that have none. |
| Heroic and Prism totals | When the total comes with `at`, within 3 hours of it, and the gain fits between the report before and `at`. So a computer that was shut down or away for longer gives no time of day. |
| Lutris totals | No: Lutris only notes when a game was started. |
| Playnite, Minecraft server and other totals | No: there is no dependable time of the play. |
| Time you log by hand, imports, and everything from before this was added | No. |

Two sittings between two reports (the app's server couldn't be reached, say) can be placed together, just before the later one ended. Time cut by switching "Time comes from", or partly left out because another source had counted it, has no hours.

## One source per game

A game can be reached by more than one source, such as Steam and Lutris, or Prism and a Minecraft server. Only one of them adds time to it, so nothing is counted twice. Several keys of the same source (two Prism instances, say) all count. Time you type in and the session timer are your own entries and are always kept.

- **Automatic** (until you choose): Steam, if Steam play-time sync is on and Steam has recorded time for the game; otherwise the source you linked first. Owning a game on Steam without having played it there doesn't block Heroic or Lutris. When Steam takes over later, the activity log says so.
- **Time comes from** picks a source yourself. It is in Settings, Steam and launchers, Time comes from, and in the game's details, for games with two or more sources. Linking a key to a game that already has a source asks right away.
- For Minecraft: **Prism** sees all Minecraft played on that PC, including single-player and other servers. **The Minecraft server** sees only time on your server, but from any device.
- A source that isn't counting shows "Not counted" on its key. Its totals are still noted, so switching to it never adds old or double time. Switching changes new time only, leaves logged time alone, and can be undone.

## Prism Launcher

There are two ways. On Linux, the script in the next section reads Prism's play time by itself, with nothing to paste into Prism. On Windows and macOS, or if you'd rather not run the script, Prism's custom commands report each session.

Either way the key is the instance's name, so an instance you have already linked stays linked when you switch to the script.

### Custom commands

Prism runs a command before an instance launches and after it exits, and gives it the instance name as `$INST_NAME` (Windows: `$env:INST_NAME`). In the instance's Settings, Custom commands, tick Override global settings, and paste the pre-launch and post-exit commands from Settings, Steam and launchers: choose your system under This computer runs, then open Prism, Heroic and Lutris and Without the script (Linux and macOS, `curl`), or Prism Launcher (Windows, PowerShell). After the first launch the instance appears under "Keys waiting for a game"; link it once.

Once the script has sent an instance's time, its `start` and `stop` are ignored, so nothing is counted twice and you can remove the commands whenever you like. To go back to the commands later, remove the Prism source in Settings (time already added stays) and link the instance again.

## Linux: Prism, Heroic and Lutris

`gt-launchers.py` is a small script for a Linux gaming PC. It reads the play time Prism Launcher, Heroic and Lutris already keep and sends it to Game Tracker, with [when your Steam games were played](#live-mode-and-steams-log). It needs Python 3.9 or newer and nothing else, holds no secrets, and only ever reads the launchers' and Steam's files. The app serves it at `<app url>/gt-launchers.py`. Run these on the gaming PC (Settings, Steam and launchers, Prism, Heroic and Lutris has them ready to copy):

```
curl -fsSLO "https://games.example.com/gt-launchers.py"
python3 gt-launchers.py setup          # asks for the app's address and API_TOKEN
python3 gt-launchers.py sync --dry-run # shows what was found and what would be sent; sends nothing
python3 gt-launchers.py install-live   # recommended: sends time as games close
python3 gt-launchers.py install-timer  # or, instead: syncs every 10 minutes
```

- `setup` saves the address and token to `~/.config/game-tracker/launchers.json`, readable only by you. `GT_URL` and `GT_TOKEN` override it.
- **Hours from before you set it up aren't added.** The first sync only notes where each total stands. A game first played after that counts from its first session.
- `install-live` copies the script to `~/.local/share/game-tracker/` and adds a systemd user service (no root) that keeps running at low priority. Every 15 seconds it looks whether Steam's log or a launcher's file changed, and syncs when one did, and every 10 minutes anyway. Heroic, Lutris and Prism write their time when a game closes, so it is sent right after. It never looks at what programs are running. `journalctl --user -u game-tracker-launchers-live` shows what it did.
- `install-timer` is the other choice: the same copy, run every 10 minutes by a systemd user service and timer. `journalctl --user -u game-tracker-launchers` shows what it did.
- Only one of the two runs: installing one turns the other off. Both print the files they wrote, and `remove-timer` (or `remove-live`, the same command) takes away whichever is there.
- **Updating the script:** download it again and run `install-live` (or `install-timer`) again, since it runs its own copy. Update Game Tracker first: an older one is sent Heroic and Lutris time, but no Prism time and no Steam play times.
- Only totals that changed are sent, at most 55 a minute. What was sent is noted in `~/.local/state/game-tracker/`, and a game that failed to send is tried again next time.
- Use one PC for each name. Two PCs that both report a game or instance of the same name upset each other's totals, and wrong time gets added.
- Heroic: `store/timestamp.json` and the library files, in `~/.config/heroic` or the Flatpak folder. Lutris: `pga.db` in `~/.local/share/lutris` or the Flatpak folder. Steam games listed in Lutris are left out, because Steam sync counts them.
- `python3 gt-launchers.py export my-games.csv` writes your whole Heroic and Lutris library to a file for Settings, Backup and import (see [import.md](import.md)).

Each game or instance appears once under "Keys waiting for a game". When exactly one tracked game has the same title it is already filled in; select Link to confirm.

### Live mode and Steam's log

Steam writes down when each game starts and closes, in `logs/gameprocess_log.txt` inside its folder (`~/.local/share/Steam`, `~/.steam/steam` or the Flatpak folder). `sync`, the timer and live mode read it.

- **Sent:** the game's Steam app id and when it started and closed, for the last 7 days, once each. **Not sent:** the command lines and file paths in that log, or anything else from it.
- **Steam's totals stay the only source of Steam minutes.** The log says when you played, never how much: it never adds, removes or creates time.
- After a game closes, Game Tracker asks Steam again in about 30 seconds, and again after about 3 and 10 minutes if Steam hasn't counted it yet. The new minutes go on the days and hours the log shows. With live mode that usually takes a minute or two instead of up to an hour.
- Minutes the log doesn't cover (played on another device, or counted by Steam long after the game closed) are placed as they are without the log.
- One limit: play on another device soon after a session on this PC can be shown at that session's hours, if part of the session hasn't been matched with any of Steam's time.
- Left out: a session under a minute or over 16 hours, and one that has no end (Steam or the PC stopped with the game still open).
- It needs Play time from Steam on. If it is off, Steam sync isn't set up, or Game Tracker is older than the script, the script says so once and carries on with the launchers.
- Game Tracker keeps these play times for up to 14 days, only to place new Steam time. Backups and the ZIP export leave them out; a restore or **Start fresh** forgets them, and none are kept while Play time from Steam is off.
- **Days already logged:** `python3 gt-launchers.py fill-hours` adds the time of day to Steam days that have none, from everything the log still holds (`--dry-run` to look first). Only the time of day is added: no minutes, days or completions change, and days you typed in are left alone. It is one entry in the Activity log, with Undo.

### What it reads from Prism

- **Where:** `~/.local/share/PrismLauncher` and the Flatpak folder (`~/.var/app/org.prismlauncher.PrismLauncher/data/PrismLauncher`), including an instances folder you moved in Prism's settings. For a portable install, or anywhere else: `python3 gt-launchers.py setup --prism /path/to/PrismLauncher`.
- **What:** each instance's `instance.cfg`: its name, its total play time and when it was last launched. Prism writes these when the game closes, so a session is sent at the next sync after that.
- Prism's **Record time spent playing instances** (on by default) has to be on. The script says so when it is off, for all instances or for some.
- A **renamed** instance shows up as a new key; link it once. Only play from then on is added to it.
- A **copy**, an **imported** instance with its hours, a **reset** or a **replaced** one adds no old time. Instances with the same name add up.

## Windows: Playnite

Playnite runs on Windows only. In Playnite, open Settings, Scripting, and paste this into the global script, with your app's address and `API_TOKEN` in place of the two placeholders. When a game stops it reports that game's total play time (`$game.Playtime` is in seconds). The first report for a game is the baseline; link it once and later sessions land in your runs. Playnite covers PC launchers and emulators, so this works for Xbox PC, Epic, GOG and more.

```powershell
function OnGameStopped {
    param($evnArgs)
    $game = $evnArgs.Game
    $body = @{
        source = 'Playnite'
        kind = 'playnite'
        key = [string]$game.Id
        name = $game.Name
        totalMin = [math]::Floor($game.Playtime / 60)
    } | ConvertTo-Json
    Invoke-RestMethod -Method Post -Uri 'https://games.example.com/api/time/report' -Headers @{ Authorization = 'Bearer YOUR_API_TOKEN' } -ContentType 'application/json' -Body $body | Out-Null
}
```

## Minecraft server

The server reads Minecraft's per-player stats files, `world/stats/<uuid>.json`, once an hour (play time is in ticks, 20 a second; `minecraft:play_time`, or the older `minecraft:play_one_minute`). Each player is a key; link each one to your Minecraft game. Player names come from `usercache.json` when it sits in the stats folder or two folders up (the server root).

It is off until you set `MC_STATS_DIR` in the .env to where the folder is mounted in the container. Mount it read-only; this is the line to add to the app's `volumes` in your compose file (the compose file isn't changed for you):

```
      - /path/to/minecraft/world/stats:/mc-stats:ro
```

and in the .env: `MC_STATS_DIR=/mc-stats`. Restart the app. If Minecraft runs on another machine, share or sync that folder to the app's host first.

## Session timer

Start timer is on the Now playing hero, the game drawer and the right-click menu of any game that isn't completed. One timer runs at a time. It is saved on the server, so it survives closing the tab, and shows in the sidebar (and the phone top bar) with the time so far; select it to stop. Stopping logs the minutes (under a minute logs nothing) to the game's open run, with an Undo in the toast. A backlog game is started when its timer stops. Use it for consoles and anything without a source.

## Anything else

Any script can report. For example, a cron job or a game-server hook:

```
curl -X POST "$APP_URL/api/time/report" -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"source":"My launcher","key":"celeste","name":"Celeste","totalMin":120}'
```
