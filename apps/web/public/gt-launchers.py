#!/usr/bin/env python3
"""Send Heroic and Lutris play time from this PC to Game Tracker.

    python3 gt-launchers.py setup          ask for the app's address and API token
    python3 gt-launchers.py sync --dry-run show what would be sent; sends nothing
    python3 gt-launchers.py                send what changed (the same as "sync")
    python3 gt-launchers.py install-timer  sync every 10 minutes (systemd user timer, no root)
    python3 gt-launchers.py remove-timer   undo install-timer
    python3 gt-launchers.py export my.csv  your Heroic and Lutris games, for Settings, Import

Heroic's and Lutris' files are only ever read. Hours you played before the first sync are not added.
Steam games listed in Lutris are left out: Game Tracker reads those from Steam itself.
Python 3.9 or newer, standard library only.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import fcntl
import getpass
import http.client
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

UNIT = "game-tracker-launchers"
SOURCES = {"Heroic": "heroic", "Lutris": "lutris"}
# Heroic's library files and the store each one holds.
HEROIC_LIBRARIES = (
    ("store_cache/legendary_library.json", "Epic"),
    ("store_cache/gog_library.json", "GOG"),
    ("store_cache/nile_library.json", "Amazon"),
    ("sideload_apps/library.json", "Sideloaded"),
)
STEAM_SERVICES = {"steam", "steamwindows", "steamfamily"}
STEAM_RUNNERS = {"steam", "winesteam"}
MAX_TOTAL = 60_000_000
PER_MINUTE = 55  # the server allows 60


class Stop(Exception):
    """A problem that ends the run, with a message for the person."""

    def __init__(self, message: str, code: int = 1):
        super().__init__(message)
        self.code = code


class Refused(Exception):
    """The server turned down one game; the others can still be sent."""


# ---------------------------------------------------------------------------------------------------------------
# Folders


def xdg(var: str, fallback: str) -> Path:
    value = os.environ.get(var, "")
    return Path(value) if os.path.isabs(value) else Path.home() / fallback


def config_file() -> Path:
    return xdg("XDG_CONFIG_HOME", ".config") / "game-tracker" / "launchers.json"


def state_file() -> Path:
    return xdg("XDG_STATE_HOME", ".local/state") / "game-tracker" / "launchers-state.json"


def heroic_dirs() -> list:
    return [xdg("XDG_CONFIG_HOME", ".config") / "heroic", Path.home() / ".var/app/com.heroicgameslauncher.hgl/config/heroic"]


def lutris_dbs() -> list:
    return [xdg("XDG_DATA_HOME", ".local/share") / "lutris/pga.db", Path.home() / ".var/app/net.lutris.Lutris/data/lutris/pga.db"]


def write_private(path: Path, text: str) -> None:
    """Write a file only you can read, in one step."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".gt-")  # created with mode 600
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


# ---------------------------------------------------------------------------------------------------------------
# Reading the launchers


def parse_time(value) -> dt.datetime | None:
    """An ISO time from Heroic, or unix seconds from Lutris. None when there is none."""
    try:
        if isinstance(value, str) and value:
            text = value.strip().replace("Z", "+00:00")
            if "." in text:  # drop the fraction: older Pythons only take some lengths
                head, tail = text.split(".", 1)
                zone = next((tail[i:] for i, ch in enumerate(tail) if ch in "+-"), "")
                text = head + zone
            when = dt.datetime.fromisoformat(text)
            return when if when.tzinfo else when.replace(tzinfo=dt.timezone.utc)
        if isinstance(value, (int, float)) and value > 0:
            return dt.datetime.fromtimestamp(value, dt.timezone.utc)
    except (ValueError, OverflowError, OSError):
        pass
    return None


def iso(when: dt.datetime) -> str:
    return when.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def number(value) -> float:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return 0.0
    return n if 0 < n < float("inf") else 0.0


def game(source: str, key: str, name: str, total: float, **more) -> dict:
    row = {"source": source, "key": key[:200], "name": name[:200], "total": min(int(total), MAX_TOTAL), "last": None, "first": None, "installed": False, "store": source, "platform": "PC", "titled": True}
    row.update(more)
    return row


def read_json(path: Path, problems: list):
    """The file's contents, None when it isn't there. A broken file is noted and raises ValueError."""
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as e:
        problems.append(f"Can't read {path}: {e}")
        raise ValueError(str(path)) from e


def heroic_titles(folder: Path, problems: list) -> dict:
    titles: dict = {}
    for name, store in HEROIC_LIBRARIES:
        try:
            data = read_json(folder / name, problems)
        except ValueError:
            continue
        items = data if isinstance(data, list) else (data.get("library") or data.get("games") or []) if isinstance(data, dict) else []
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict) or not item.get("app_name") or not item.get("title"):
                continue
            install = item.get("install") if isinstance(item.get("install"), dict) else {}
            titles[str(item["app_name"])] = {"title": str(item["title"]), "installed": bool(item.get("is_installed")), "store": store, "dlc": bool(install.get("is_dlc"))}
    return titles


def read_heroic(problems: list) -> list:
    found: dict = {}
    for folder in heroic_dirs():
        if not folder.is_dir():
            continue
        try:
            times = read_json(folder / "store/timestamp.json", problems)
            if times is not None and not isinstance(times, dict):
                problems.append(f"Can't read {folder / 'store/timestamp.json'}: not what Heroic writes")
                raise ValueError("timestamp.json")
        except ValueError:
            continue  # without the play times, nothing from this folder can be trusted
        times = times or {}
        titles = heroic_titles(folder, problems)
        for app in set(times) | set(titles):
            t = times.get(app) if isinstance(times.get(app), dict) else {}
            info = titles.get(app, {})
            total = number(t.get("totalPlayed"))
            if info.get("dlc") and not total:
                continue
            row = game("Heroic", app, info.get("title", app), total, last=parse_time(t.get("lastPlayed")), first=parse_time(t.get("firstPlayed")), installed=info.get("installed", False), store=info.get("store", "Heroic"), titled=bool(info))
            have = found.get(row["key"])
            # The same game in a normal and a Flatpak install: the one with more time on it.
            if not have or (row["total"], row["titled"]) > (have["total"], have["titled"]):
                found[row["key"]] = row
    return list(found.values())


def read_lutris(problems: list, skipped: list) -> list:
    found: dict = {}
    for db in lutris_dbs():
        if not db.is_file():
            continue
        try:
            con = sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)
            try:
                con.row_factory = sqlite3.Row
                rows = [dict(r) for r in con.execute("SELECT * FROM games")]
            finally:
                con.close()
        except (sqlite3.Error, OSError) as e:
            problems.append(f"Can't read {db}: {e}")
            continue
        here: dict = {}
        for r in rows:
            name = str(r.get("name") or "").strip()
            if not name:
                continue
            if str(r.get("service") or "").lower() in STEAM_SERVICES or str(r.get("runner") or "").lower() in STEAM_RUNNERS:
                skipped.append(name)
                continue
            key = str(r.get("slug") or "").strip() or f"id-{r.get('id')}"
            row = game("Lutris", key, name, round(number(r.get("playtime")) * 60), last=parse_time(r.get("lastplayed")), installed=bool(r.get("installed")), platform=str(r.get("platform") or "PC"))
            have = here.get(row["key"])
            if have:  # two entries for one game: their time adds up
                have["total"] = min(have["total"] + row["total"], MAX_TOTAL)
                have["last"] = max(filter(None, (have["last"], row["last"])), default=None)
                have["installed"] = have["installed"] or row["installed"]
            else:
                here[row["key"]] = row
        for key, row in here.items():
            if key not in found or row["total"] > found[key]["total"]:
                found[key] = row
    return list(found.values())


def read_launchers() -> tuple:
    problems: list = []
    skipped: list = []
    games = read_heroic(problems) + read_lutris(problems, skipped)
    games.sort(key=lambda g: (g["source"], g["name"].lower()))
    return games, problems, skipped


# ---------------------------------------------------------------------------------------------------------------
# Settings and the server


def load_config(required: bool = True) -> dict:
    data: dict = {}
    path = config_file()
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, dict):
            raise ValueError("not a settings file")
    except FileNotFoundError:
        pass
    except (OSError, ValueError) as e:
        if not os.environ.get("GT_URL"):
            raise Stop(f"Can't read {path}: {e}\nRun setup again.", 2)
    url = str(os.environ.get("GT_URL") or data.get("url") or "").rstrip("/")
    token = str(os.environ.get("GT_TOKEN") or data.get("token") or "")
    if required and not url:
        raise Stop("Not set up yet. Run: python3 gt-launchers.py setup", 2)
    if url:
        check_url(url)
    return {"url": url, "token": token}


def check_url(url: str) -> None:
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise Stop(f"That doesn't look like a web address: {url}\nUse something like http://192.168.1.10:3000", 2)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def same_host(before: str, after: str) -> bool:
    a, b = urllib.parse.urlsplit(before), urllib.parse.urlsplit(after)
    if a.hostname != b.hostname:
        return False
    if a.scheme == b.scheme:
        return a.port == b.port
    return a.scheme == "http" and b.scheme == "https" and a.port in (None, 80) and b.port in (None, 443)


def request(config: dict, path: str, body: dict | None = None) -> dict:
    """One call to the app. Waits when the server says it has had enough."""
    url = config["url"] + path
    headers = {"accept": "application/json", "x-gt-client": "1", "user-agent": "gt-launchers"}
    if config["token"]:
        headers["authorization"] = "Bearer " + config["token"]
    data = None
    if body is not None:
        headers["content-type"] = "application/json"
        data = json.dumps(body).encode()
    waits = redirects = 0
    while True:
        try:
            req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
            with OPENER.open(req, timeout=30) as res:
                reply = json.loads(res.read().decode())
            if not isinstance(reply, dict):
                raise ValueError("not an object")
            return reply
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308):
                target = urllib.parse.urljoin(url, e.headers.get("location") or "")
                redirects += 1
                if redirects <= 3 and same_host(url, target):
                    url = target
                    continue
                raise Stop(f"The server sent this on to {urllib.parse.urlsplit(target).netloc or 'another address'}, so nothing was sent there. Run setup with the app's own address.", 2)
            if e.code == 429 and waits < 5:
                waits += 1
                try:
                    wait = float(e.headers.get("retry-after") or 60)
                except ValueError:
                    wait = 60.0
                wait = max(0.0, min(wait, 120.0))
                print(f"The server asked to wait {int(wait)} seconds.")
                time.sleep(wait)
                continue
            if e.code in (401, 403):
                raise Stop("The server didn't accept the token. Check API_TOKEN in the server's .env, then run setup again.", 2)
            if e.code == 400:
                try:
                    message = json.loads(e.read().decode())["error"]["message"]
                except (ValueError, KeyError, TypeError):
                    message = "bad request"
                raise Refused(message)
            if e.code == 429:
                raise Stop("The server is still asking to wait. The rest is sent next time.")
            if e.code == 404:
                raise Stop(f"Nothing at {url}. Check the address, and that Game Tracker is up to date.", 2)
            raise Stop(f"The server had a problem ({e.code}). Trying again next time.")
        except (urllib.error.URLError, http.client.HTTPException, OSError) as e:
            raise Stop(f"Can't reach {config['url']}: {getattr(e, 'reason', e)}")
        except ValueError:
            raise Stop(f"{config['url']} answered, but not like Game Tracker. Check the address.", 2)


# ---------------------------------------------------------------------------------------------------------------
# Sync


def load_state(url: str) -> dict | None:
    try:
        with open(state_file(), encoding="utf-8") as f:
            data = json.load(f)
        if data.get("server") == url and isinstance(data.get("games"), dict) and parse_time(data.get("since")):
            return data
    except FileNotFoundError:
        pass
    except (OSError, ValueError, AttributeError) as e:
        print(f"Starting over: can't read {state_file()}: {e}", file=sys.stderr)
    return None


def save_state(state: dict) -> None:
    write_private(state_file(), json.dumps(state, indent=1))


def plan(games: list, state: dict | None, url: str, now: dt.datetime) -> tuple:
    """What to send, and the state with every game noted. Nothing is written here."""
    first = state is None
    if state is None:
        state = {"server": url, "since": iso(now), "games": {}}
    since = parse_time(state["since"])
    elapsed = max(0.0, (now - since).total_seconds() / 60) + 5  # a little slack for clocks
    out = []
    for g in games:
        ident = f"{g['source']}:{g['key']}"
        note = state["games"].get(ident)
        if note is None:
            # Old hours are never added: a game only starts from nothing if it was first played after the first sync.
            fresh = not first and g["last"] is not None and g["last"] >= since and (g["first"] is None or g["first"] >= since - dt.timedelta(minutes=1))
            note = state["games"][ident] = {"base": 0 if fresh else g["total"], "sent": None}
        sent, base, total = note.get("sent"), note.get("base", g["total"]), g["total"]
        if total == sent or (sent is None and total == 0):
            continue
        body = {"source": g["source"], "kind": SOURCES[g["source"]], "key": g["key"], "name": g["name"], "totalMin": total}
        # Only for a key's first total, and only when that much play fits in the time since the first sync.
        if sent is None and base < total and total - base <= elapsed:
            body["baselineMin"] = base
        if g["last"] is not None:
            end = g["last"]
            if g["source"] == "Lutris":  # Lutris notes when a game was started, not when it was closed
                end += dt.timedelta(minutes=max(0, total - (base if sent is None else sent)))
            body["at"] = iso(min(end, now))
        out.append((ident, g, body))
    return out, state


def duration(minutes: int) -> str:
    return f"{minutes // 60}h {minutes % 60}m" if minutes >= 60 else f"{minutes}m"


OUTCOMES = {
    "session": "added",
    "started": "added, game started",
    "suggested": "waiting for you in the app",
    "baseline": "noted, counting starts from here",
    "kept": "waiting to be linked (Settings, Time sources)",
    "not-counted": "not counted, the game's time comes from another source",
    "ignored": "ignored (switched off in the app)",
    "empty": "no new time",
    "none": "not added",
}


def report_problems(problems: list) -> None:
    for p in problems:
        print(p, file=sys.stderr)


def cmd_sync(dry_run: bool) -> int:
    config = load_config(required=not dry_run)
    lock = None
    if not dry_run:
        state_file().parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        lock = open(state_file().with_suffix(".lock"), "w")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            print("Another sync is running.")
            return 0
    games, problems, skipped = read_launchers()
    report_problems(problems)
    if not games and not problems:
        print("No Heroic or Lutris games found yet.")
    now = dt.datetime.now(dt.timezone.utc)
    stored = load_state(config["url"])
    todo, state = plan(games, stored, config["url"], now)

    if dry_run:
        for _, g, body in todo:
            print(f"{g['source']:6}  {duration(g['total']):>8}  {g['name']}" + ("  (first time: all counted)" if body.get("baselineMin") == 0 else ""))
        print(f"Would send {len(todo)} of {len(games)} games. Nothing was sent.")
        if skipped:
            print(f"Left out {len(skipped)} Steam games in Lutris.")
        if stored is None:
            print("On the first sync, hours you've already played are only noted, not added.")
        return 1 if problems else 0

    failed = 0
    sends: list = []
    try:
        save_state(state)  # the first sync's totals are kept even if the server can't be reached
        for ident, g, body in todo:
            sends = [t for t in sends if time.monotonic() - t < 60]
            if len(sends) >= PER_MINUTE:
                print("Pausing to stay within the server's limit.")
                time.sleep(max(0.0, 60 - (time.monotonic() - sends[0])))
            sends.append(time.monotonic())
            try:
                reply = request(config, "/api/time/report", body)
            except Refused as e:
                failed += 1
                print(f"The server turned down {g['name']}: {e}", file=sys.stderr)
                continue
            if "outcome" not in reply:
                raise Stop(f"{config['url']} answered, but not like Game Tracker. Check the address.", 2)
            state["games"][ident]["sent"] = body["totalMin"]
            save_state(state)
            print(f"{g['source']}: {g['name']}, {duration(g['total'])}: {OUTCOMES.get(reply['outcome'], reply['outcome'])}")
    finally:
        if lock:
            lock.close()
    if not todo:
        print("Nothing new to send.")
    return 1 if failed or problems else 0


# ---------------------------------------------------------------------------------------------------------------
# Setup, export, timer


def cmd_setup() -> int:
    try:
        old = load_config(required=False)
    except Stop:
        old = {"url": "", "token": ""}
    url = os.environ.get("GT_URL")
    if not url:
        hint = f" [{old['url']}]" if old["url"] else ""
        url = input(f"Address of your Game Tracker, like http://192.168.1.10:3000{hint}: ").strip() or old["url"]
    url = url.strip().rstrip("/")
    check_url(url)
    token = os.environ.get("GT_TOKEN")
    if token is None:
        token = getpass.getpass("API token (API_TOKEN in the server's .env; leave empty if sign-in is off): ")
    token = token.strip()
    write_private(config_file(), json.dumps({"url": url, "token": token}, indent=1))
    print(f"Saved to {config_file()} (only you can read it).")
    request({"url": url, "token": token}, "/api/time/sources")
    print("Connected. Next: python3 gt-launchers.py sync --dry-run")
    return 0


def cmd_export(target: str) -> int:
    games, problems, skipped = read_launchers()
    report_problems(problems)
    rows = [g for g in games if g["titled"]]
    if not rows:
        print("No games found, so no file was written.", file=sys.stderr)
        return 1
    with open(target, "w", newline="", encoding="utf-8") as f:
        out = csv.writer(f)
        out.writerow(["Name", "Source", "Platforms", "Playtime Minutes", "Last Activity", "Installed"])
        for g in rows:
            out.writerow([g["name"], g["store"], g["platform"], g["total"], g["last"].astimezone().strftime("%Y-%m-%d") if g["last"] else "", "true" if g["installed"] else "false"])
    print(f"Wrote {len(rows)} games to {target}. Import it under Settings, Import.")
    if skipped:
        print(f"Left out {len(skipped)} Steam games in Lutris: import those from Steam.")
    return 1 if problems else 0


def unit_dir() -> Path:
    return xdg("XDG_CONFIG_HOME", ".config") / "systemd" / "user"


def installed_script() -> Path:
    return xdg("XDG_DATA_HOME", ".local/share") / "game-tracker" / "gt-launchers.py"


def systemd_quote(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"').replace("%", "%%").replace("$", "$$") + '"'


def systemctl(*args: str) -> bool:
    try:
        done = subprocess.run(["systemctl", "--user", *args], capture_output=True, text=True)
    except OSError as e:
        print(f"systemctl didn't run: {e}", file=sys.stderr)
        return False
    if done.returncode:
        print(done.stderr.strip() or f"systemctl {' '.join(args)} failed", file=sys.stderr)
    return done.returncode == 0


def cmd_install_timer() -> int:
    if not config_file().is_file():
        raise Stop("Run setup first: the timer reads the address and token from the saved settings.", 2)
    script = installed_script()
    script.parent.mkdir(parents=True, exist_ok=True)
    if Path(__file__).resolve() != script.resolve():
        shutil.copyfile(Path(__file__).resolve(), script)
    service = unit_dir() / f"{UNIT}.service"
    timer = unit_dir() / f"{UNIT}.timer"
    unit_dir().mkdir(parents=True, exist_ok=True)
    service.write_text(f"[Unit]\nDescription=Send Heroic and Lutris play time to Game Tracker\n\n[Service]\nType=oneshot\nExecStart={systemd_quote(sys.executable)} {systemd_quote(str(script))} sync\n", encoding="utf-8")
    timer.write_text("[Unit]\nDescription=Game Tracker play time, every 10 minutes\n\n[Timer]\nOnStartupSec=2min\nOnUnitActiveSec=10min\n\n[Install]\nWantedBy=timers.target\n", encoding="utf-8")
    print(f"Wrote {script}\nWrote {service}\nWrote {timer}")
    if not (systemctl("daemon-reload") and systemctl("enable", "--now", f"{UNIT}.timer")):
        print(f"The files are there, but the timer isn't running. Try: systemctl --user enable --now {UNIT}.timer", file=sys.stderr)
        return 1
    print(f"Syncing every 10 minutes. See what it did: journalctl --user -u {UNIT}\nTo undo: python3 {script} remove-timer")
    return 0


def cmd_remove_timer() -> int:
    paths = [unit_dir() / f"{UNIT}.timer", unit_dir() / f"{UNIT}.service", installed_script()]
    if paths[0].exists():
        systemctl("disable", "--now", f"{UNIT}.timer")
    removed = [p for p in paths if p.exists()]
    for p in removed:
        p.unlink()
        print(f"Removed {p}")
    if removed:
        systemctl("daemon-reload")
    else:
        print("There was no timer to remove.")
    print(f"Kept your settings ({config_file()}) and what was already sent ({state_file()}).")
    return 0


def main(argv: list | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] == "--dry-run":
        argv.insert(0, "sync")
    parser = argparse.ArgumentParser(prog="gt-launchers.py", description="Send Heroic and Lutris play time to Game Tracker.")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("setup", help="ask for the app's address and API token")
    sub.add_parser("sync", help="send what changed (the default)").add_argument("--dry-run", action="store_true", help="show what would be sent; send nothing")
    sub.add_parser("export", help="write your games to a CSV file for Settings, Import").add_argument("file")
    sub.add_parser("install-timer", help="sync every 10 minutes with a systemd user timer")
    sub.add_parser("remove-timer", help="undo install-timer")
    args = parser.parse_args(argv)
    try:
        if args.command == "setup":
            return cmd_setup()
        if args.command == "sync":
            return cmd_sync(args.dry_run)
        if args.command == "export":
            return cmd_export(args.file)
        if args.command == "install-timer":
            return cmd_install_timer()
        return cmd_remove_timer()
    except Stop as e:
        print(e, file=sys.stderr)
        return e.code
    except Refused as e:
        print(f"The server said: {e}", file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        print("Stopped.", file=sys.stderr)
        return 1
    except OSError as e:
        print(f"Couldn't use a file: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
