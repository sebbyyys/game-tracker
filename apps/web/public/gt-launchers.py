#!/usr/bin/env python3
"""Send Prism Launcher, Heroic and Lutris play time from this PC to Game Tracker, and when Steam games were played.

    python3 gt-launchers.py setup          ask for the app's address and API token
                        setup --prism DIR  also look for Prism Launcher in DIR (a portable or moved install)
    python3 gt-launchers.py sync --dry-run show what would be sent; sends nothing
    python3 gt-launchers.py                send what changed (the same as "sync")
    python3 gt-launchers.py install-timer  sync every 10 minutes (systemd user timer, no root)
    python3 gt-launchers.py install-live   instead of the timer: sync within a minute or two of closing a game
    python3 gt-launchers.py remove-timer   undo install-timer or install-live (remove-live is the same)
    python3 gt-launchers.py watch          what install-live runs
    python3 gt-launchers.py fill-hours     add the time of day to Steam days already logged (--dry-run to look first)
    python3 gt-launchers.py export my.csv  your Heroic and Lutris games, for Settings, Backup and import

The launchers' files are only ever read. Hours you played before the first sync are not added.
Steam games listed in Lutris are left out: Game Tracker reads those from Steam itself.
From Steam's log only the app id and when each game started and closed are sent. Steam stays the only source of its
play time: the log says when it was played, never how much.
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
import re
import shutil
import signal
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
LIVE_UNIT = UNIT + "-live"
STEAM_LOG = "logs/gameprocess_log.txt"
SEND_DAYS = 7  # how far back a sync sends Steam's play times
MAX_SESSIONS = 1000  # the server's limit per call
MAX_APP_ID = 2**31 - 1  # above it are shortcuts to programs that aren't from Steam
REOPEN_GAP = dt.timedelta(minutes=1)
POLL, SETTLE, FULL_EVERY = 15, 3, 600  # seconds between looks, to let a file settle, and between full passes
BUSY = -1  # another sync holds the lock
SOURCES = {"Heroic": "heroic", "Lutris": "lutris", "Prism": "prism"}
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
SLACK = 300  # seconds of leeway between this PC's clock and what Prism wrote
OLD_SERVER = "Prism Launcher's time wasn't sent: your Game Tracker is older than this script. Update Game Tracker and it is sent then."
STEAM_ANSWERS = {
    "old": "Steam's play times weren't taken: your Game Tracker is older than this script. Update it and they are sent then.",
    "off": "Steam's play times weren't taken: Play time from Steam is switched off in Game Tracker.",
    "not-configured": "Steam's play times weren't taken: Steam sync isn't set up on the Game Tracker server.",
}


class Stop(Exception):
    """A problem that ends the run, with a message for the person."""

    def __init__(self, message: str, code: int = 1):
        super().__init__(message)
        self.code = code


class Missing(Stop):
    """The server has no such address: often an older Game Tracker."""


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


def steam_dirs() -> list:
    """Steam's folders, each once: two of the usual names are often the same folder."""
    dirs = [xdg("XDG_DATA_HOME", ".local/share") / "Steam", Path.home() / ".steam/steam", Path.home() / ".var/app/com.valvesoftware.Steam/.local/share/Steam"]
    return list(dict.fromkeys(d.resolve() for d in dirs if os.path.isdir(d)))  # isdir: no permission is just no


def prism_dirs(extra: str) -> list:
    """Prism Launcher's data folders (prismlauncher.org/wiki/getting-started/data-location; launcher/Application.cpp)."""
    dirs = [xdg("XDG_DATA_HOME", ".local/share") / "PrismLauncher", Path.home() / ".var/app/org.prismlauncher.PrismLauncher/data/PrismLauncher"]
    return dirs + [Path(p) for p in (os.environ.get("PRISMLAUNCHER_DATA_DIR", ""), extra) if p]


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


# Prism Launcher. What its files hold, from its source (github.com/PrismLauncher/PrismLauncher):
#   launcher/BaseInstance.cpp, setMinecraftRunning: lastLaunchTime is when the last session began, in milliseconds since 1970;
#     totalTimePlayed is all sessions and lastTimePlayed the length of the last one, both in seconds. With RecordGameTime
#     off none of them change. An instance's own RecordGameTime counts only with OverrideGameTime on.
#   launcher/minecraft/MinecraftInstance.cpp: $INST_NAME is the "name" setting.
#   launcher/InstanceList.cpp: every folder in InstanceDir with an instance.cfg is an instance. Groups are only a list
#     in instgroups.json, not folders.


def qt_value(raw: str) -> str:
    """One value as Qt's QSettings writes it (qtbase, src/corelib/io/qsettings.cpp): quotes and backslash escapes."""
    escapes = {"0": "\0", "a": "\a", "b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t", "v": "\v"}
    out: list = []
    quoted = False
    keep = i = 0  # trailing spaces outside quotes are dropped
    while i < len(raw):
        c = raw[i]
        i += 1
        if c == '"':
            quoted = not quoted
            keep = len(out)
            continue
        if c == ";" and not quoted:
            break
        escaped = c == "\\" and i < len(raw)
        if escaped:
            c = raw[i]
            i += 1
            if c == "x":
                digits = re.match("[0-9a-fA-F]*", raw[i:]).group()
                i += len(digits)
                if not digits:
                    continue
                c = chr(int(digits, 16) & 0xFFFF)
            else:
                c = escapes.get(c, c)
        out.append(c)
        if quoted or escaped or not c.isspace():
            keep = len(out)
    text = "".join(out[:keep])
    if text.startswith("@@"):
        text = text[1:]
    return text.encode("utf-16", "surrogatepass").decode("utf-16", "replace")  # joins \x escaped pairs


def unquote(text: str) -> str:
    return text[1:-1] if len(text) > 1 and text[0] == text[-1] == '"' and any(c in text for c in ";=,") else text


def old_value(raw: str) -> str:
    """A value in the older MultiMC format, which has no ConfigVersion (launcher/settings/INIFile.cpp, parseOldFileFormat)."""
    raw = re.split(r"(?<!\\)#", raw, maxsplit=1)[0].strip()
    return unquote(re.sub(r"\\(.)", lambda m: {"n": "\n", "t": "\t"}.get(m[1], m[1]), raw))


def read_ini(path: Path) -> dict:
    """The [General] settings of a prismlauncher.cfg or instance.cfg."""
    with open(path, encoding="utf-8-sig", errors="replace") as f:
        lines = f.read().split("\n")
    pairs: dict = {}
    section = "General"
    for line in lines:
        line = line.strip()
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1]
        elif section == "General" and "=" in line and not line.startswith((";", "#")):
            key, value = line.split("=", 1)
            pairs[key.strip()] = value.strip()
    version = pairs.get("ConfigVersion")
    if version is None:
        return {k: old_value(v) for k, v in pairs.items()}
    values = {k: qt_value(v) for k, v in pairs.items()}
    return {k: unquote(v) for k, v in values.items()} if version == "1.1" else values


def flag(value, default: bool) -> bool:
    return {"true": True, "1": True, "false": False, "0": False}.get(str(value).strip().lower(), default)


def instance_folders(path: Path) -> bool:
    try:
        return any((child / "instance.cfg").is_file() for child in path.iterdir())
    except OSError:
        return False


def looks_like_prism(path: Path) -> bool:
    return (path / "prismlauncher.cfg").is_file() or (path / "instances").is_dir() or instance_folders(path)


def read_instance(folder: Path, records: bool) -> dict:
    cfg = read_ini(folder / "instance.cfg")
    if flag(cfg.get("OverrideGameTime"), False):
        records = flag(cfg.get("RecordGameTime"), records)
    # Prism calls an instance with no name "Unnamed Instance"; the server trims keys and takes 200 characters.
    name = cfg.get("name", "").strip()[:200].strip() or "Unnamed Instance"
    return {
        "id": str(folder.resolve()),
        "key": name,
        "sec": int(min(number(cfg.get("totalTimePlayed")), MAX_TOTAL * 60)),
        "session": int(min(number(cfg.get("lastTimePlayed")), MAX_TOTAL * 60)),
        "launch": int(min(number(cfg.get("lastLaunchTime")), 1e14)),
        "uuid": cfg.get("uuid", ""),
        "records": records,
    }


def read_prism(extra: str, problems: list) -> dict:
    """Every instance in every Prism folder found. "folders" lists the instance folders that could be looked into."""
    folders: list = []
    instances: dict = {}
    off = False
    for data in prism_dirs(extra):
        if not data.is_dir():
            continue
        settings: dict = {}
        try:
            for name in ("prismlauncher.cfg", "polymc.cfg", "multimc.cfg"):
                if (data / name).is_file():
                    settings = read_ini(data / name)
                    break
        except OSError as e:
            problems.append(f"Can't read Prism Launcher's settings: {e}")
            continue  # without them neither the instances folder nor "record game time" is known
        records = flag(settings.get("RecordGameTime"), True)
        try:
            more = json.loads(settings.get("AdditionalInstanceDirs") or "[]")
        except ValueError:
            more = []
        names = [settings.get("InstanceDir") or "instances"] + [d for d in (more if isinstance(more, list) else []) if isinstance(d, str) and d]
        roots = [data / n for n in names]  # a relative one is inside the data folder
        if extra and data == Path(extra) and not any(r.is_dir() for r in roots) and instance_folders(data):
            roots = [data]  # setup was given the instances folder itself
        for root in roots:
            if not root.is_dir():
                continue
            try:
                children = sorted(root.iterdir())
            except OSError as e:
                problems.append(f"Can't read {root}: {e}")
                continue
            folders.append(root)
            off = off or not records
            for child in children:
                try:
                    if (child / "instance.cfg").is_file():
                        one = read_instance(child, records)
                        instances.setdefault(one["id"], one)
                except OSError as e:
                    problems.append(f"Can't read {child / 'instance.cfg'}: {e}")
    return {"folders": list(dict.fromkeys(folders)), "instances": list(instances.values()), "off": off}


def tally_prism(instances: list, state: dict, now: dt.datetime) -> list:
    """One row per instance name, with a total that only grows by play seen on this PC.

    Prism keeps a total per instance. Sending that as it is would add old hours again when an instance is renamed, copied with
    its play time, brought from another PC or replaced, so the last figures of every instance are remembered and a name's
    total only grows by what was played since. A name seen for the first time gets a note in the state, like any other game.
    """
    memory = state.get("prism")
    if not isinstance(memory, dict) or not isinstance(memory.get("instances"), dict):
        memory = state["prism"] = {"scanned": None, "instances": {}}
    known = memory["instances"]
    scanned = parse_time(memory.get("scanned"))
    earlier = [(r["sec"], r["launch"]) for r in known.values()]
    present = {i["id"] for i in instances}
    stamp = now.timestamp()
    totals: dict = {}
    for one in instances:
        record = known.get(one["id"])
        if record is None:  # a folder renamed with its instance: the same uuid, or exactly the same figures
            for old, r in known.items():
                if old not in present and ((one["uuid"] and r["uuid"] == one["uuid"]) or (one["sec"] and (r["sec"], r["launch"]) == (one["sec"], one["launch"]))):
                    record = known.pop(old)
                    break
        if record and record["uuid"] and one["uuid"] and record["uuid"] != one["uuid"]:
            record = None  # another instance has taken over the folder
        played = 0
        was = record.get("was") if record else None  # the figures from before the total last went down
        if record:
            grew = one["sec"] - record["sec"]
            # Never more than the time gone by since the last session known about, and sessions only move forward.
            start = record["launch"] / 1000 or parse_time(record["seen"]).timestamp()
            if 0 < grew <= stamp - start + SLACK and one["launch"] >= record["launch"] and [one["sec"], one["launch"]] != was:
                played = grew
            elif grew < 0:
                was = [record["sec"], record["launch"]]
        elif scanned and (one["sec"], one["launch"]) not in earlier:
            # A new instance counts only if all of its time fits since the last look. A copy or an import doesn't.
            last_look = scanned.timestamp()
            if one["launch"] / 1000 >= last_look - SLACK and one["sec"] <= stamp - last_look + SLACK:
                played = one["sec"]
        known[one["id"]] = {"sec": one["sec"], "launch": one["launch"], "uuid": one["uuid"], "seen": iso(now), "was": was}
        t = totals.setdefault(one["key"], {"sec": 0, "played": 0, "end": 0})
        t["sec"] += one["sec"]
        t["played"] += played
        if one["launch"]:
            t["end"] = max(t["end"], one["launch"] / 1000 + one["session"])
    memory["scanned"] = iso(now)
    rows = []
    for key, t in sorted(totals.items(), key=lambda kv: kv[0].lower()):
        ident = f"Prism:{key}"
        note = state["games"].get(ident)
        if note is None:
            before = t["sec"] - t["played"]
            note = state["games"][ident] = {"base": before // 60, "sent": None, "sec": before}
        note["sec"] += t["played"]
        rows.append(game("Prism", key, key, note["sec"] // 60, last=parse_time(t["end"]), installed=True))
    return rows


def found_lines(games: list, prism: dict, skipped: list) -> list:
    """What was found per launcher, and whether Prism is recording time at all."""
    ones = prism["instances"]
    if prism["folders"]:
        where = ", ".join(str(f) for f in prism["folders"])
        out = [f"Prism Launcher: {len(ones)} {'instance' if len(ones) == 1 else 'instances'}, {duration(sum(i['sec'] for i in ones) // 60)} played, in {where}"]
    else:
        out = ["Prism Launcher: not found (if yours is somewhere else: python3 gt-launchers.py setup --prism FOLDER)"]
    for source, there in (("Heroic", any(d.is_dir() for d in heroic_dirs())), ("Lutris", any(d.is_file() for d in lutris_dbs()))):
        count = sum(g["source"] == source for g in games)
        left = f" ({len(skipped)} Steam games left out)" if source == "Lutris" and skipped else ""
        out.append(f"{source}: {count} {'game' if count == 1 else 'games'}{left}" if there else f"{source}: not found")
    warning = record_warning(prism)
    return out + [warning] if warning else out


def record_warning(prism: dict) -> str:
    """What to say when Prism's "Record time spent playing instances" is off; "" when it is on."""
    ones = prism["instances"]
    off = sorted({i["key"] for i in ones if not i["records"]})
    if (off and len(off) == len({i["key"] for i in ones})) or (not ones and prism["off"]):
        return "Prism is not recording play time: tick \"Record time spent playing instances\" in Prism's settings (Game Time), or nothing is counted."
    if not off:
        return ""
    more = f" and {len(off) - 5} more" if len(off) > 5 else ""
    return f"\"Record time spent playing instances\" is off in Prism for {', '.join(off[:5])}{more}: that time isn't counted."


def stale_timer_note() -> str:
    """The timer and live mode run their own copy of this script, so a fresh download doesn't reach them by itself."""
    copy, this = installed_script(), Path(__file__).resolve()
    try:
        if copy.is_file() and copy.resolve() != this and copy.read_bytes() != this.read_bytes():
            who, command = ("Live mode", "install-live") if (unit_dir() / f"{LIVE_UNIT}.service").exists() else ("The timer", "install-timer")
            return f"{who} runs a different copy of this script. To update it: python3 gt-launchers.py {command}"
    except OSError:
        pass
    return ""


# ---------------------------------------------------------------------------------------------------------------
# Steam's log. Lines carry local time without a zone. A game is several processes: a session runs from the first
# "adding PID" while the app isn't open to "Remove N from running list". Only app ids, process ids and times are taken
# from a line, never the command line on it.

STEAM_LINE = re.compile(r"\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\] (.*)")
ADDED = re.compile(r"AppID (\d+) adding PID (\d+) as a tracked process")
ENDED = re.compile(r"AppID (\d+) no longer tracking PID (\d+)")
CLOSED = re.compile(r"Remove (\d+) from running list\s*$")


def local_time(text: str, after: dt.datetime | None) -> dt.datetime | None:
    """A line's local time in UTC. In the hour that comes twice when clocks go back, the line before tells which."""
    try:
        naive = dt.datetime.strptime(text, "%Y-%m-%d %H:%M:%S")
        first, second = (naive.replace(fold=f).astimezone(dt.timezone.utc) for f in (0, 1))
    except (ValueError, OverflowError, OSError):
        return None
    return second if after and first < after <= second else first


class SteamLog:
    """One Steam folder's log, read on from where it was left."""

    def __init__(self, folder: Path):
        self.path = folder / STEAM_LOG
        self.previous = self.path.with_name("gameprocess_log.previous.txt")
        self.inode = None
        self.offset = 0
        self.rest = b""  # a line still being written
        self.open: dict = {}  # app id -> its start, its running processes, and when the last one ended
        self.last = None
        self.sessions: list = []  # closed ones, as (app id, start, end)

    def read(self, problems: list) -> list:
        try:
            now = os.stat(self.path)
            if now.st_ino != self.inode:
                # A new file. The one read so far is the "previous" one now: finish that first.
                if self.previous.is_file() and self.inode in (None, self.previous.stat().st_ino):
                    self.take(self.previous)
                self.inode, self.offset, self.rest = now.st_ino, 0, b""
            elif now.st_size < self.offset:  # cut short: read it again
                self.offset, self.rest = 0, b""
            if now.st_size > self.offset:
                self.take(self.path)
        except FileNotFoundError:
            pass
        except OSError as e:
            problems.append(f"Can't read Steam's log at {self.path}: {e.strerror or e}")
        return self.sessions

    def take(self, path: Path) -> None:
        with open(path, "rb") as f:
            f.seek(self.offset)
            data = f.read()
        self.offset += len(data)
        lines = (self.rest + data).split(b"\n")
        self.rest = lines.pop()
        for line in lines:
            self.line(line.decode("utf-8", "replace").rstrip())

    def line(self, text: str) -> None:
        found = STEAM_LINE.match(text)
        message = found[2] if found else text
        if message.startswith("Client version"):
            self.open.clear()  # Steam started again: what was open never says when it ended
            return
        added, ended, closed = ADDED.match(message), ENDED.match(message), CLOSED.match(message)
        when = local_time(found[1], self.last) if found and (added or ended or closed) else None
        if when is None:
            return
        self.last = when
        if added:
            app = int(added[1])
            run = self.open.get(app)
            # All its processes ended a while ago and it never left the list: it was opened again, that end is unknown.
            if run is None or (run["empty"] and when - run["empty"] > REOPEN_GAP):
                run = self.open[app] = {"start": when, "pids": set(), "empty": None}
            run["pids"].add(added[2])
            run["empty"] = None
        elif ended:
            run = self.open.get(int(ended[1]))
            if run:
                run["pids"].discard(ended[2])
                run["empty"] = None if run["pids"] else when
        else:
            run = self.open.pop(int(closed[1]), None)
            if run:
                self.sessions.append((int(closed[1]), run["start"], when))


def read_steam_log(problems: list, logs: dict | None = None) -> list:
    """Closed Steam sessions on this PC as (app id, start, end) in UTC. `logs` keeps each file's place between reads."""
    logs = {} if logs is None else logs
    found: list = []
    for folder in steam_dirs():
        found += logs.setdefault(folder, SteamLog(folder)).read(problems)
    latest = dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=SLACK)
    # Left out: under a minute, over 16 hours, ending before it began or in the future.
    real = {(app, start, end) for app, start, end in found if 0 < app <= MAX_APP_ID and 60 <= (end - start).total_seconds() <= 16 * 3600 and end <= latest}
    return sorted(real, key=lambda s: (s[1], s[0]))


def session_key(session: tuple) -> str:
    app, start, end = session
    return f"{app} {iso(start)} {iso(end)}"


def steam_memory(state: dict) -> dict:
    """What the state file notes about Steam's play times: the ones sent, and the last answer that was printed."""
    memory = state.get("steam")
    if not isinstance(memory, dict):
        memory = state["steam"] = {}
    if not isinstance(memory.get("sent"), list):
        memory["sent"] = []
    return memory


def unsent_sessions(sessions: list, state: dict, now: dt.datetime) -> list:
    """The last week's sessions not sent yet. Older notes are dropped from the state."""
    since = now - dt.timedelta(days=SEND_DAYS)
    memory = steam_memory(state)
    memory["sent"] = [k for k in memory["sent"] if (parse_time(str(k).split()[-1]) or since) > since]
    sent = set(memory["sent"])
    return [s for s in sessions if s[2] > since and session_key(s) not in sent]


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
    prism = str(data.get("prism") or "")
    if required and not url:
        raise Stop("Not set up yet. Run: python3 gt-launchers.py setup", 2)
    if url:
        check_url(url)
    return {"url": url, "token": token, "prism": prism}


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
                raise Missing(f"Nothing at {url}. Check the address, and that Game Tracker is up to date.", 2)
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


def plan(games: list, state: dict | None, url: str, now: dt.datetime, prism: dict | None = None) -> tuple:
    """What to send, and the state with every game noted. Nothing is written here."""
    first = state is None
    if state is None:
        state = {"server": url, "since": iso(now), "games": {}}
    since = parse_time(state["since"])
    if prism and prism["folders"]:
        games = games + tally_prism(prism["instances"], state, now)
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
    "kept": "waiting to be linked (Settings, Steam and launchers)",
    "not-counted": "not counted, the game's time comes from another source",
    "ignored": "ignored (switched off in the app)",
    "empty": "no new time",
    "none": "not added",
}


def say(line: str, told: set | None, file=None) -> None:
    """Live mode syncs again and again, so it says each thing once (`told`)."""
    if told is not None:
        if line in told:
            return
        told.add(line)
    print(line, file=file or sys.stdout)


def report_problems(problems: list, told: set | None = None) -> None:
    for p in problems:
        say(p, told, sys.stderr)


def send_sessions(config: dict, sessions: list, fill: bool = False) -> tuple:
    """Sends Steam's play times. Returns the server's answer ("ok", "off", "old"...) and how many days got their hours."""
    filled = 0
    for i in range(0, len(sessions), MAX_SESSIONS):
        body = {"sessions": [{"appId": app, "start": iso(start), "end": iso(end)} for app, start, end in sessions[i : i + MAX_SESSIONS]]}
        if fill:
            body["fill"] = True
        try:
            reply = request(config, "/api/steam/play-times", body)
        except Missing:
            return "old", filled
        answer = reply.get("state")
        if answer != "ok" and answer not in STEAM_ANSWERS:
            raise Stop(f"{config['url']} answered, but not like Game Tracker. Check the address.", 2)
        if answer != "ok":
            return answer, filled
        filled += int(number(reply.get("filled")))
    return "ok", filled


def cmd_sync(dry_run: bool, logs: dict | None = None, told: set | None = None) -> int:
    """One pass. Live mode passes `logs` (Steam's logs, read on) and `told` (what it has said already)."""
    live = told is not None
    config = load_config(required=not dry_run)
    lock = None
    if not dry_run:
        state_file().parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        lock = open(state_file().with_suffix(".lock"), "w")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            lock.close()
            if live:
                return BUSY
            print("Another sync is running.")
            return 0
    games, problems, skipped = read_launchers()
    prism = read_prism(config["prism"], problems)
    report_problems(problems, told)
    steam_problems: list = []  # the log is extra detail: not reading it doesn't fail the sync
    sessions = read_steam_log(steam_problems, logs)
    report_problems(steam_problems, told)
    if not games and not prism["instances"] and not problems and not live:
        print("No Prism, Heroic or Lutris games found yet.")
    now = dt.datetime.now(dt.timezone.utc)
    stored = load_state(config["url"])
    first_prism = bool(prism["folders"]) and not (stored or {}).get("prism")
    todo, state = plan(games, stored, config["url"], now, prism)
    due = unsent_sessions(sessions, state, now)
    found = found_lines(games, prism, skipped)
    note = stale_timer_note()

    if dry_run:
        print("\n".join(found))
        for _, g, body in todo:
            print(f"{g['source']:6}  {duration(g['total']):>8}  {g['name']}" + ("  (first time: all counted)" if body.get("baselineMin") == 0 else ""))
        total = len(games) + len({i["key"] for i in prism["instances"]})
        print(f"Would send {len(todo)} of {total} games. Nothing was sent.")
        if sessions:
            print(f"Would send {len(due)} Steam play times (when games were played, last {SEND_DAYS} days).")
        if skipped:
            print(f"Left out {len(skipped)} Steam games in Lutris.")
        if stored is None:
            print("On the first sync, hours you've already played are only noted, not added.")
        elif first_prism:
            print("Prism Launcher is new here: hours you've already played in it are only noted, not added.")
        if note:
            print(note)
        return 1 if problems else 0

    # The timer's log gets only what needs doing something about.
    for line in filter(None, (record_warning(prism), note)):
        say(line, told)
    failed = 0
    takes_prism = None
    sends: list = []
    try:
        save_state(state)  # the first sync's totals are kept even if the server can't be reached
        for ident, g, body in todo:
            if g["source"] == "Prism":
                if takes_prism is None:  # an older server would count the old start and stop commands on top of the totals
                    takes_prism = request(config, "/api/time/sources").get("totalsOverEvents") is True
                    if not takes_prism:
                        say(OLD_SERVER, told, sys.stderr)
                if not takes_prism:
                    failed += 1
                    continue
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
        # Last, so that nothing wrong with Steam's times holds up the launchers'.
        if due:
            memory = steam_memory(state)
            try:
                answer = send_sessions(config, due)[0]
            except Refused as e:
                failed += 1
                answer = f"The server turned down Steam's play times: {e}"
            if answer == "ok":
                memory["sent"] += [session_key(s) for s in due]
                print(f"Steam: sent {len(due)} play {'time' if len(due) == 1 else 'times'}.")
            elif memory.get("told") != answer:  # once, not on every pass
                print(STEAM_ANSWERS.get(answer, answer), file=sys.stderr)
            memory["told"] = "" if answer == "ok" else answer
            save_state(state)
    finally:
        if lock:
            lock.close()
    if not todo and not due and not live:
        print("Nothing new to send.")
    return 1 if failed or problems else 0


def cmd_fill_hours(dry_run: bool) -> int:
    config = load_config(required=not dry_run)
    problems: list = []
    sessions = read_steam_log(problems)
    report_problems(problems)
    if not sessions:
        print("No Steam play times found in Steam's log.")
        return 1 if problems else 0
    if dry_run:
        print(f"Would send {len(sessions)} Steam play times to fill in the time of day. Nothing was sent.")
        return 0
    answer, filled = send_sessions(config, sessions, fill=True)
    if answer != "ok":
        print(STEAM_ANSWERS[answer], file=sys.stderr)
        return 1
    print(f"Filled in the time of day for {filled} {'day' if filled == 1 else 'days'}.")
    return 0


# ---------------------------------------------------------------------------------------------------------------
# Live mode


def watched_files() -> list:
    """The files that change when a game starts or closes."""
    files = [folder / STEAM_LOG for folder in steam_dirs()]
    for folder in heroic_dirs():
        files += [folder / "store/timestamp.json"] + [folder / name for name, _ in HEROIC_LIBRARIES]
    for db in lutris_dbs():
        files += [db, db.with_name(db.name + "-wal")]
    try:
        prism = read_prism(load_config(required=False)["prism"], [])
    except (Stop, OSError):
        return files
    return files + prism["folders"] + [Path(i["id"]) / "instance.cfg" for i in prism["instances"]]


def look(files: list) -> list:
    """Each file's size and time of change, without opening any."""
    out: list = []
    for path in files:
        try:
            info = os.stat(path)
            out.append((str(path), info.st_size, info.st_mtime_ns))
        except OSError:
            out.append((str(path),))
    return out


def watch(run, clock=time.monotonic, sleep=time.sleep) -> None:
    """Calls `run` when a launcher's or Steam's file changes, and every 10 minutes. Only a signal ends it."""
    files: list = []
    seen: list | None = None
    due = clock()
    wait_for_full = False  # a wrong address or token: a changed file doesn't help
    failing = ""
    while True:
        now = look(files)
        full = clock() >= due
        if full or (not wait_for_full and now != seen):
            if full:
                due = clock() + FULL_EVERY
            else:
                for _ in range(10):  # a game that is closing writes more than once
                    sleep(SETTLE)
                    now, before = look(files), now
                    if now == before:
                        break
            files = watched_files()
            seen = look(files)  # before the pass, so a change during it is seen afterwards
            try:
                if run() == BUSY:
                    seen = None
                failing, wait_for_full = "", False
            except Exception as e:  # whatever one pass runs into, the next one tries again
                wait_for_full = isinstance(e, Stop) and e.code == 2
                message = str(e) or type(e).__name__
                if message != failing:
                    failing = message
                    print(failing, file=sys.stderr)
        sleep(POLL)


def cmd_watch() -> int:
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    logs: dict = {}
    told: set = set()
    print(f"Watching for games closing, and syncing every {FULL_EVERY // 60} minutes anyway.")
    watch(lambda: cmd_sync(False, logs, told))
    return 0


# ---------------------------------------------------------------------------------------------------------------
# Setup, export, timer and live mode


def cmd_setup(prism: str | None = None) -> int:
    try:
        old = load_config(required=False)
    except Stop:
        old = {"url": "", "token": "", "prism": ""}
    if prism is None:
        prism = old["prism"]
    elif prism:
        folder = Path(prism).expanduser().resolve()  # the timer runs from somewhere else
        if not looks_like_prism(folder):
            raise Stop(f"That doesn't look like a Prism Launcher folder: {folder}\nGive the folder that holds prismlauncher.cfg or your instances.", 2)
        prism = str(folder)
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
    write_private(config_file(), json.dumps({"url": url, "token": token, **({"prism": prism} if prism else {})}, indent=1))
    print(f"Saved to {config_file()} (only you can read it).")
    reply = request({"url": url, "token": token}, "/api/time/sources")
    games, problems, skipped = read_launchers()
    found = read_prism(prism, problems)
    report_problems(problems)
    print("\n".join(found_lines(games, found, skipped)))
    if found["instances"] and reply.get("totalsOverEvents") is not True:
        print("Update Game Tracker: this one is too old to take Prism Launcher's time.", file=sys.stderr)
    if stale_timer_note():
        print(stale_timer_note())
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
    print(f"Wrote {len(rows)} games to {target}. Import it under Settings, Backup and import.")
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


def install_script() -> Path:
    """The copy of this script that the timer or live mode runs."""
    if not config_file().is_file():
        raise Stop("Run setup first: it reads the address and token from the saved settings.", 2)
    script = installed_script()
    script.parent.mkdir(parents=True, exist_ok=True)
    if Path(__file__).resolve() != script.resolve():
        shutil.copyfile(Path(__file__).resolve(), script)
    unit_dir().mkdir(parents=True, exist_ok=True)
    return script


def remove_units(*names: str) -> list:
    """Switches these off and deletes their files. Returns what was deleted."""
    there = [unit_dir() / name for name in names if (unit_dir() / name).exists()]
    for path in there:
        # A timer's own service is only run by it.
        if path.name != f"{UNIT}.service":
            systemctl("disable", "--now", path.name)
        path.unlink()
        print(f"Removed {path}")
    return there


def cmd_install_timer() -> int:
    script = install_script()
    remove_units(f"{LIVE_UNIT}.service")  # only one of the two runs
    service = unit_dir() / f"{UNIT}.service"
    timer = unit_dir() / f"{UNIT}.timer"
    service.write_text(f"[Unit]\nDescription=Send Prism, Heroic and Lutris play time to Game Tracker\n\n[Service]\nType=oneshot\nExecStart={systemd_quote(sys.executable)} {systemd_quote(str(script))} sync\n", encoding="utf-8")
    timer.write_text("[Unit]\nDescription=Game Tracker play time, every 10 minutes\n\n[Timer]\nOnStartupSec=2min\nOnUnitActiveSec=10min\n\n[Install]\nWantedBy=timers.target\n", encoding="utf-8")
    print(f"Wrote {script}\nWrote {service}\nWrote {timer}")
    if not (systemctl("daemon-reload") and systemctl("enable", "--now", f"{UNIT}.timer")):
        print(f"The files are there, but the timer isn't running. Try: systemctl --user enable --now {UNIT}.timer", file=sys.stderr)
        return 1
    print(f"Syncing every 10 minutes. See what it did: journalctl --user -u {UNIT}\nTo undo: python3 {script} remove-timer")
    return 0


def cmd_install_live() -> int:
    script = install_script()
    remove_units(f"{UNIT}.timer", f"{UNIT}.service")  # only one of the two runs
    name = f"{LIVE_UNIT}.service"
    service = unit_dir() / name
    service.write_text(
        "[Unit]\nDescription=Send play time to Game Tracker as games close\n\n"
        f"[Service]\nExecStart={systemd_quote(sys.executable)} -u {systemd_quote(str(script))} watch\nRestart=on-failure\nRestartSec=30\nNice=10\n\n"
        "[Install]\nWantedBy=default.target\n",
        encoding="utf-8",
    )
    print(f"Wrote {script}\nWrote {service}")
    # restart, so that one already running takes the new copy
    if not (systemctl("daemon-reload") and systemctl("enable", name) and systemctl("restart", name)):
        print(f"The files are there, but live mode isn't running. Try: systemctl --user enable --now {name}", file=sys.stderr)
        return 1
    print(f"Live mode is on. See what it did: journalctl --user -u {LIVE_UNIT}\nTo undo: python3 {script} remove-live")
    return 0


def cmd_remove_timer() -> int:
    removed = remove_units(f"{UNIT}.timer", f"{UNIT}.service", f"{LIVE_UNIT}.service")
    if installed_script().exists():
        installed_script().unlink()
        print(f"Removed {installed_script()}")
        removed.append(installed_script())
    if removed:
        systemctl("daemon-reload")
    else:
        print("There was no timer or live mode to remove.")
    print(f"Kept your settings ({config_file()}) and what was already sent ({state_file()}).")
    return 0


def main(argv: list | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] == "--dry-run":
        argv.insert(0, "sync")
    parser = argparse.ArgumentParser(prog="gt-launchers.py", description="Send Prism, Heroic and Lutris play time to Game Tracker.")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("setup", help="ask for the app's address and API token").add_argument("--prism", metavar="FOLDER", help="Prism Launcher's folder, if it isn't the usual one")
    sub.add_parser("sync", help="send what changed (the default)").add_argument("--dry-run", action="store_true", help="show what would be sent; send nothing")
    sub.add_parser("export", help="write your games to a CSV file for Settings, Backup and import").add_argument("file")
    sub.add_parser("install-timer", help="sync every 10 minutes with a systemd user timer")
    sub.add_parser("remove-timer", help="undo install-timer or install-live")
    sub.add_parser("install-live", help="sync as games close, with a systemd user service")
    sub.add_parser("remove-live", help="the same as remove-timer")
    sub.add_parser("watch", help="keep syncing as games close (what install-live runs)")
    sub.add_parser("fill-hours", help="add the time of day to Steam days already logged").add_argument("--dry-run", action="store_true", help="show what would be sent; send nothing")
    args = parser.parse_args(argv)
    try:
        if args.command == "setup":
            return cmd_setup(args.prism)
        if args.command == "sync":
            return cmd_sync(args.dry_run)
        if args.command == "export":
            return cmd_export(args.file)
        if args.command == "install-timer":
            return cmd_install_timer()
        if args.command == "install-live":
            return cmd_install_live()
        if args.command == "watch":
            return cmd_watch()
        if args.command == "fill-hours":
            return cmd_fill_hours(args.dry_run)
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
