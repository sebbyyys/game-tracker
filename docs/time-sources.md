# Time sources

Play time from places other than Steam: Prism Launcher, Playnite, a Minecraft server, the session timer, or any script. It works like the Steam play time sync. Time is split across the days it was played, goes into the game's open run, and a game that isn't being played gets the Continue, New run or Ignore prompt (a backlog game with no earlier runs starts on its own when Settings, Steam, play time is "start automatically"). Each piece is one undoable change in the activity log. Day rows are tagged with their source (Prism, Playnite, Minecraft server, Timer, Tracked) and can't be edited; log your own time on top.

Sources and keys are included in backups. Everything lives in Settings, Time sources: your sources with their last report and an On switch, the keys waiting for a game, linked keys, and copy-and-paste setup for each source.

## How it works

A source sends reports to `POST /api/time/report` with `Authorization: Bearer <API_TOKEN>` (set `API_TOKEN` in the server's .env; the app never shows it). Reports are limited to 60 a minute.

```
{ "source": "Prism", "kind": "prism", "key": "Hades II", "name": "Hades II", "totalMin": 120 }
{ "source": "Prism", "key": "Hades II", "event": "start" }
{ "source": "Prism", "key": "Hades II", "event": "stop", "at": "2026-12-21T20:30:00Z" }
```

- `source`: a name (created the first time; `kind` is `prism`, `playnite`, `mcserver` or `generic`) or an id.
- `key`: what the time belongs to, such as an instance name, a game id or a player id. `name` is a readable label.
- `totalMin`: the key's lifetime play time. The first report only sets the baseline, so existing hours are never added. Later reports add the difference. A lower total just resets the baseline.
- `event`: `start` or `stop`. A stop adds the minutes since the start, split by day, at most 16 hours. Under a minute is ignored.
- A key you haven't linked is kept (nothing is lost, up to 50 day entries) and appears under "Keys waiting for a game". Pick the game and select Link, and the kept time is added (undoable). "Ignore key" drops its reports.
- A completed game is treated like a closed run: you get the Continue or New run prompt (never started on its own, whatever the setting). Continue reopens the run and keeps the completion. The same goes for Steam's play time. A disabled source is ignored. Removing a source removes its keys, not the time already added.

## Prism Launcher

Prism runs a command before an instance launches and after it exits, and gives it the instance name as `$INST_NAME` (Windows: `$env:INST_NAME`). In the instance's Settings, Custom commands, tick Override global settings, and paste the pre-launch and post-exit commands from Settings, Time sources, Prism Launcher (Linux and macOS use `curl`, Windows uses PowerShell). The instance name is the key. After the first launch it appears under "Keys waiting for a game"; link it once.

## Playnite

In Playnite, open Settings, Scripting, and paste the script from Settings, Time sources, Playnite into the global script. When a game stops it reports that game's total play time (`$game.Playtime` is in seconds). The first report for a game is the baseline; link it once and later sessions land in your runs. Playnite covers PC launchers and emulators, so this works for Xbox PC, Epic, GOG and more.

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
