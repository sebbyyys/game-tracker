# Time sources

Play time from places other than Steam: Prism Launcher, Heroic, Lutris, a Minecraft server, the session timer, or any script (and Playnite on Windows). It works like the Steam play time sync. Time is split across the days it was played, goes into the game's open run, and a game that isn't being played gets the Continue, New run or Ignore prompt (a backlog game with no earlier runs starts on its own when Settings, Steam and launchers, Play time from Steam is "start automatically"). Each piece is one undoable change in the activity log. Day rows are tagged with their source (Prism, Heroic, Lutris, Playnite, Minecraft server, Timer, Tracked) and can't be edited; log your own time on top.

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
- A key you haven't linked is kept (nothing is lost, up to 50 day entries) and appears under "Keys waiting for a game". Pick the game and select Link, and the kept time is added (undoable). "Ignore key" drops its reports.
- A completed game is treated like a closed run: you get the Continue or New run prompt (never started on its own, whatever the setting). Continue reopens the run and keeps the completion. The same goes for Steam's play time. A disabled source is ignored. Removing a source removes its keys, not the time already added.

## One source per game

A game can be reached by more than one source, such as Steam and Lutris, or Prism and a Minecraft server. Only one of them adds time to it, so nothing is counted twice. Several keys of the same source (two Prism instances, say) all count. Time you type in and the session timer are your own entries and are always kept.

- **Automatic** (until you choose): Steam, if Steam play-time sync is on and Steam has recorded time for the game; otherwise the source you linked first. Owning a game on Steam without having played it there doesn't block Heroic or Lutris. When Steam takes over later, the activity log says so.
- **Time comes from** picks a source yourself. It is in Settings, Steam and launchers, Time comes from, and in the game's details, for games with two or more sources. Linking a key to a game that already has a source asks right away.
- For Minecraft: **Prism** sees all Minecraft played on that PC, including single-player and other servers. **The Minecraft server** sees only time on your server, but from any device.
- A source that isn't counting shows "Not counted" on its key. Its totals are still noted, so switching to it never adds old or double time. Switching changes new time only, leaves logged time alone, and can be undone.

## Prism Launcher

Prism runs a command before an instance launches and after it exits, and gives it the instance name as `$INST_NAME` (Windows: `$env:INST_NAME`). In the instance's Settings, Custom commands, tick Override global settings, and paste the pre-launch and post-exit commands from Settings, Steam and launchers: choose your system under This computer runs, then open Prism, Heroic and Lutris and Without the script (Linux and macOS, `curl`), or Prism Launcher (Windows, PowerShell). The instance name is the key. After the first launch it appears under "Keys waiting for a game"; link it once.

## Heroic and Lutris

`gt-launchers.py` is a small script for a Linux gaming PC. It reads the play time Heroic and Lutris already keep and sends it to Game Tracker. It needs Python 3.9 or newer and nothing else, holds no secrets, and only ever reads the launchers' files. The app serves it at `<app url>/gt-launchers.py`. Run these on the gaming PC (Settings, Steam and launchers, Prism, Heroic and Lutris has them ready to copy):

```
curl -fsSLO "https://games.example.com/gt-launchers.py"
python3 gt-launchers.py setup          # asks for the app's address and API_TOKEN
python3 gt-launchers.py sync --dry-run # shows what would be sent; sends nothing
python3 gt-launchers.py install-timer  # syncs every 10 minutes
```

- `setup` saves the address and token to `~/.config/game-tracker/launchers.json`, readable only by you. `GT_URL` and `GT_TOKEN` override it.
- **Hours from before you set it up aren't added.** The first sync only notes where each total stands. A game first played after that counts from its first session.
- `install-timer` copies the script to `~/.local/share/game-tracker/` and adds a systemd user service and timer (no root). It prints the files it wrote. `remove-timer` takes them away again. `journalctl --user -u game-tracker-launchers` shows what it did.
- Only totals that changed are sent, at most 55 a minute. What was sent is noted in `~/.local/state/game-tracker/`, and a game that failed to send is tried again next time.
- Heroic: `store/timestamp.json` and the library files, in `~/.config/heroic` or the Flatpak folder. Lutris: `pga.db` in `~/.local/share/lutris` or the Flatpak folder. Steam games listed in Lutris are left out, because Steam sync counts them.
- `python3 gt-launchers.py export my-games.csv` writes your whole Heroic and Lutris library to a file for Settings, Backup and import (see [import.md](import.md)).

Each game appears once under "Keys waiting for a game". When exactly one tracked game has the same title it is already filled in; select Link to confirm.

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
