"""Tests for apps/web/public/gt-launchers.py: made-up Heroic, Lutris, Prism Launcher and Steam files and a fake local server.

Run with: python3 -m unittest discover -s apps/server/test -p "gt_launchers_test.py"
"""

from __future__ import annotations

import ast
import contextlib
import csv
import datetime as dt
import fcntl
import io
import json
import os
import shutil
import signal
import sqlite3
import stat
import subprocess
import sys
import tempfile
import threading
import types
import unittest
from unittest import mock
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "web" / "public" / "gt-launchers.py"
TOKEN = "made-up-token-123456"


class Fake:
    """Records every request; answers from `script` first, then 200."""

    def __init__(self):
        self.requests: list = []
        self.script: list = []
        self.old = False  # a Game Tracker from before totals took over from start and stop
        self.steam = (200, {"state": "ok", "kept": 0, "filled": 0, "activityId": None})  # for Steam's play times
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def handle_any(self):
                length = int(self.headers.get("content-length") or 0)
                body = json.loads(self.rfile.read(length) or b"null")
                fake.requests.append({"method": self.command, "path": self.path, "headers": {k.lower(): v for k, v in self.headers.items()}, "body": body})
                usual = {"sources": [], **({} if fake.old else {"totalsOverEvents": True})} if self.command == "GET" else {"linked": False, "addedMin": 0, "outcome": "kept", "activityId": None}
                status, headers, reply = fake.script.pop(0) if fake.script else (200, {}, usual)
                if self.path == "/api/steam/play-times":
                    status, reply = fake.steam
                data = reply.encode() if isinstance(reply, str) else json.dumps(reply).encode()
                self.send_response(status)
                for k, v in headers.items():
                    self.send_header(k, v)
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = handle_any

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def bodies(self) -> list:
        return [r["body"] for r in self.requests if r["method"] == "POST"]


def ago(**delta) -> str:
    return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.heroic = self.home / ".config/heroic"
        self.lutris = self.home / ".local/share/lutris/pga.db"
        self.fake = Fake()
        self.addCleanup(self.fake.close)
        self.env = {"HOME": str(self.home), "PATH": os.environ.get("PATH", ""), "GT_URL": self.fake.url, "GT_TOKEN": TOKEN}

    def run_script(self, *args, env=None, text_in=""):
        done = subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True, env=env or self.env, input=text_in, timeout=60)
        self.assertNotIn(TOKEN, done.stdout + done.stderr, "the token must never be printed")
        return done

    def write(self, path: Path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(data if isinstance(data, str) else json.dumps(data))

    def heroic_times(self, times: dict, folder=None):
        self.write((folder or self.heroic) / "store/timestamp.json", times)

    def heroic_library(self, rows: list, rel="store_cache/legendary_library.json", key="library", folder=None):
        self.write((folder or self.heroic) / rel, {key: rows, "__timestamp": {}})

    def lutris_games(self, rows: list, path=None):
        path = path or self.lutris
        path.parent.mkdir(parents=True, exist_ok=True)
        path.unlink(missing_ok=True)
        con = sqlite3.connect(path)
        con.execute("CREATE TABLE games (id INTEGER PRIMARY KEY, name TEXT, slug TEXT, platform TEXT, runner TEXT, playtime REAL, lastplayed INTEGER, installed INTEGER, service TEXT)")
        for r in rows:
            row = {"platform": "Linux", "runner": "linux", "playtime": None, "lastplayed": None, "installed": 1, "service": None, **r}
            con.execute(f"INSERT INTO games ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))
        con.commit()
        con.close()

    def state(self) -> dict:
        return json.loads((self.home / ".local/state/game-tracker/launchers-state.json").read_text())

    def set_since(self, **delta):
        """Pretend the first sync was this long ago."""
        state = self.state()
        state["since"] = ago(**delta)
        (self.home / ".local/state/game-tracker/launchers-state.json").write_text(json.dumps(state))

    def by_name(self) -> dict:
        return {b["name"]: b for b in self.fake.bodies()}


class Reading(Base):
    def test_export_reads_both_launchers_and_every_store(self):
        self.heroic_times({"a1": {"firstPlayed": "2026-01-01T10:00:00.000Z", "lastPlayed": "2026-02-03T12:00:00.000Z", "totalPlayed": 95}, "orphan": {"totalPlayed": 5}})
        self.heroic_library([{"app_name": "a1", "title": "Made Up One", "is_installed": True}, {"app_name": "d1", "title": "Some DLC", "install": {"is_dlc": True}}])
        self.heroic_library([{"app_name": "g1", "title": "Made Up Gog"}], "store_cache/gog_library.json", "games")
        self.heroic_library([{"app_name": "n1", "title": "Made Up Amazon"}], "store_cache/nile_library.json")
        self.heroic_library([{"app_name": "s1", "title": "Made Up Sideload", "is_installed": True}], "sideload_apps/library.json", "games")
        self.lutris_games(
            [
                {"name": "Made Up Lutris", "slug": "made-up-lutris", "platform": "Windows", "runner": "wine", "playtime": 2.5, "lastplayed": 1767225600},
                {"name": "From Steam Service", "slug": "s", "service": "steam", "playtime": 9},
                {"name": "From Steam Runner", "slug": "r", "runner": "steam", "playtime": 9},
            ]
        )
        target = self.home / "games.csv"
        done = self.run_script("export", str(target))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Left out 2 Steam games", done.stdout)
        with open(target, newline="", encoding="utf-8") as f:
            rows = {r["Name"]: r for r in csv.DictReader(f)}
        self.assertEqual(sorted(rows), ["Made Up Amazon", "Made Up Gog", "Made Up Lutris", "Made Up One", "Made Up Sideload"])
        self.assertEqual(list(rows["Made Up One"]), ["Name", "Source", "Platforms", "Playtime Minutes", "Last Activity", "Installed"])
        self.assertEqual((rows["Made Up One"]["Source"], rows["Made Up One"]["Playtime Minutes"], rows["Made Up One"]["Installed"]), ("Epic", "95", "true"))
        self.assertEqual(rows["Made Up Gog"]["Source"], "GOG")
        self.assertEqual(rows["Made Up Amazon"]["Source"], "Amazon")
        self.assertEqual(rows["Made Up Sideload"]["Source"], "Sideloaded")
        lutris = rows["Made Up Lutris"]
        self.assertEqual((lutris["Source"], lutris["Platforms"], lutris["Playtime Minutes"]), ("Lutris", "Windows", "150"))
        self.assertRegex(lutris["Last Activity"], r"^202[56]-\d\d-\d\d$")
        self.assertEqual(self.fake.requests, [])

    def test_flatpak_and_xdg_folders(self):
        flat = self.home / ".var/app/com.heroicgameslauncher.hgl/config/heroic"
        self.heroic_times({"f1": {"totalPlayed": 12}}, folder=flat)
        self.heroic_library([{"app_name": "f1", "title": "Flatpak Game"}], folder=flat)
        self.lutris_games([{"name": "Flatpak Lutris", "slug": "fl", "playtime": 1}], self.home / ".var/app/net.lutris.Lutris/data/lutris/pga.db")
        xdg = self.home / "elsewhere"
        self.heroic_times({"x1": {"totalPlayed": 3}}, folder=xdg / "heroic")
        done = self.run_script("sync", env={**self.env, "XDG_CONFIG_HOME": str(xdg)})
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(sorted(b["name"] for b in self.fake.bodies()), ["Flatpak Game", "Flatpak Lutris", "x1"])

    def test_nothing_installed_is_not_an_error(self):
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("No Prism, Heroic or Lutris games found", done.stdout)
        self.assertEqual(self.fake.requests, [])

    def test_the_lutris_database_is_left_as_it_was(self):
        self.lutris_games([{"name": "Made Up", "slug": "m", "playtime": 1}])
        before = self.lutris.read_bytes()
        self.run_script("sync")
        self.assertEqual(self.lutris.read_bytes(), before)

    def test_a_broken_file_is_named_and_the_rest_still_goes(self):
        self.heroic_times("{not json")
        self.heroic_library([{"app_name": "a1", "title": "Made Up One"}])
        self.lutris_games([{"name": "Made Up Lutris", "slug": "m", "playtime": 1}])
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 1)
        self.assertIn("Can't read", done.stderr)
        self.assertIn("timestamp.json", done.stderr)
        self.assertEqual([b["name"] for b in self.fake.bodies()], ["Made Up Lutris"])
        self.assertEqual(list(self.state()["games"]), ["Lutris:m"])

    def test_syntax_works_on_python_3_9(self):
        ast.parse(SCRIPT.read_text(), feature_version=(3, 9))


class Syncing(Base):
    def setUp(self):
        super().setUp()
        self.heroic_library([{"app_name": "a1", "title": "Made Up One"}, {"app_name": "a2", "title": "Never Played"}])
        self.heroic_times({"a1": {"firstPlayed": ago(days=30), "lastPlayed": "2026-02-03T12:00:00.123Z", "totalPlayed": 95}})
        self.lutris_games([{"name": "Made Up Lutris", "slug": "made-up", "playtime": 2.5, "lastplayed": 1767225600}])

    def test_first_sync_sends_totals_only_and_later_ones_only_what_changed(self):
        done = self.run_script()
        self.assertEqual(done.returncode, 0, done.stderr)
        sent = self.by_name()
        self.assertEqual(sorted(sent), ["Made Up Lutris", "Made Up One"])
        self.assertEqual(sent["Made Up One"], {"source": "Heroic", "kind": "heroic", "key": "a1", "name": "Made Up One", "totalMin": 95, "at": "2026-02-03T12:00:00Z"})
        self.assertEqual(sent["Made Up Lutris"], {"source": "Lutris", "kind": "lutris", "key": "made-up", "name": "Made Up Lutris", "totalMin": 150, "at": "2026-01-01T00:00:00Z"})
        headers = self.fake.requests[0]["headers"]
        self.assertEqual((headers["authorization"], headers["x-gt-client"], self.fake.requests[0]["path"]), (f"Bearer {TOKEN}", "1", "/api/time/report"))

        self.fake.requests.clear()
        self.assertIn("Nothing new to send", self.run_script("sync").stdout)
        self.assertEqual(self.fake.requests, [])

        self.lutris_games([{"name": "Made Up Lutris", "slug": "made-up", "playtime": 3, "lastplayed": 1767312000}])
        self.run_script("sync")
        self.assertEqual(self.fake.bodies(), [{"source": "Lutris", "kind": "lutris", "key": "made-up", "name": "Made Up Lutris", "totalMin": 180, "at": "2026-01-02T00:30:00Z"}])

    def test_games_first_played_after_the_first_sync_count_from_zero(self):
        self.run_script("sync")
        self.fake.requests.clear()
        self.set_since(days=2)
        recent = int((dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=1)).timestamp())
        self.heroic_library([{"app_name": "a1", "title": "Made Up One"}, {"app_name": "a2", "title": "Never Played"}, {"app_name": "new", "title": "Bought Later"}, {"app_name": "old", "title": "Old History"}])
        self.heroic_times(
            {
                "a1": {"firstPlayed": ago(days=30), "lastPlayed": ago(hours=1), "totalPlayed": 125},
                "a2": {"firstPlayed": ago(hours=3), "lastPlayed": ago(hours=1), "totalPlayed": 40},
                "new": {"firstPlayed": ago(hours=2), "lastPlayed": ago(hours=1), "totalPlayed": 30},
                "old": {"firstPlayed": ago(days=400), "lastPlayed": ago(hours=1), "totalPlayed": 600},
            }
        )
        # A library brought over from another PC: far more play than there has been time for since the first sync.
        self.lutris_games([{"name": "Made Up Lutris", "slug": "made-up", "playtime": 2.5, "lastplayed": 1767225600}, {"name": "Copied In", "slug": "copied", "playtime": 500, "lastplayed": recent}])
        self.run_script("sync")
        sent = self.by_name()
        self.assertEqual(sent["Never Played"].get("baselineMin"), 0)
        self.assertEqual(sent["Bought Later"].get("baselineMin"), 0)
        self.assertNotIn("baselineMin", sent["Made Up One"])
        self.assertNotIn("baselineMin", sent["Old History"])
        self.assertNotIn("baselineMin", sent["Copied In"])
        self.assertNotIn("Made Up Lutris", sent)

    def test_a_failed_send_is_tried_again(self):
        self.fake.script = [(500, {}, "boom")]
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 1)
        self.assertIn("500", done.stderr)
        self.assertEqual([g["sent"] for g in self.state()["games"].values()], [None, None, None])
        self.fake.requests.clear()
        self.assertEqual(self.run_script("sync").returncode, 0)
        self.assertEqual(len(self.fake.bodies()), 2)
        self.assertTrue(all("baselineMin" not in b for b in self.fake.bodies()))

    def test_play_before_the_server_was_first_reached_still_counts(self):
        done = self.run_script("sync", env={**self.env, "GT_URL": "http://127.0.0.1:9"})
        self.assertEqual(done.returncode, 1)
        self.assertIn("Can't reach http://127.0.0.1:9", done.stderr)
        state = self.state()
        state["server"] = self.fake.url  # as if the same server came back
        state["since"] = ago(days=1)
        (self.home / ".local/state/game-tracker/launchers-state.json").write_text(json.dumps(state))
        self.heroic_times({"a1": {"firstPlayed": ago(days=30), "lastPlayed": ago(minutes=5), "totalPlayed": 115}})
        self.run_script("sync")
        self.assertEqual((self.by_name()["Made Up One"]["baselineMin"], self.by_name()["Made Up One"]["totalMin"]), (95, 115))

    def test_waits_when_the_server_asks(self):
        self.fake.script = [(429, {"retry-after": "0"}, {"error": {"code": "rate_limited", "message": "Too many"}})]
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("asked to wait", done.stdout)
        self.assertEqual(len(self.fake.bodies()), 3)
        self.assertEqual(self.fake.bodies()[0], self.fake.bodies()[1])

    def test_wrong_token(self):
        self.fake.script = [(401, {}, {"error": {"code": "unauthorized", "message": "no"}})]
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 2)
        self.assertIn("didn't accept the token", done.stderr)
        self.assertEqual(len(self.fake.requests), 1)

    def test_one_refused_game_does_not_stop_the_others(self):
        self.fake.script = [(400, {}, {"error": {"code": "invalid", "message": "bad key"}})]
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 1)
        self.assertIn("bad key", done.stderr)
        self.assertEqual(len(self.fake.bodies()), 2)

    def test_something_else_at_the_address(self):
        self.fake.script = [(200, {"content-type": "text/html"}, "<!doctype html>")]
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 2)
        self.assertIn("not like Game Tracker", done.stderr)

    def test_a_redirect_to_another_host_is_refused(self):
        other = Fake()
        self.addCleanup(other.close)
        for code in (302, 307):
            self.fake.script = [(code, {"location": f"{other.url}/api/time/report"}, "")]
            done = self.run_script("sync")
            self.assertEqual(done.returncode, 2, done.stderr)
            self.assertIn("nothing was sent there", done.stderr)
        self.assertEqual(other.requests, [])

    def test_a_redirect_on_the_same_host_is_followed_with_the_body(self):
        self.fake.script = [(308, {"location": "/games/api/time/report"}, "")]
        self.assertEqual(self.run_script("sync").returncode, 0)
        self.assertEqual(self.fake.requests[1]["path"], "/games/api/time/report")
        self.assertEqual(self.fake.requests[1]["body"], self.fake.requests[0]["body"])

    def test_dry_run_sends_and_writes_nothing(self):
        done = self.run_script("sync", "--dry-run")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Made Up One", done.stdout)
        self.assertIn("Nothing was sent", done.stdout)
        self.assertEqual(self.fake.requests, [])
        self.assertFalse((self.home / ".local/state").exists())
        # It also works before setup.
        env = {"HOME": str(self.home), "PATH": self.env["PATH"]}
        self.assertEqual(self.run_script("--dry-run", env=env).returncode, 0)


class SettingUp(Base):
    def mode(self, path: Path) -> int:
        return stat.S_IMODE(path.stat().st_mode)

    def test_setup_saves_a_private_file_that_sync_then_uses(self):
        env = {"HOME": str(self.home), "PATH": self.env["PATH"]}
        self.fake.script = [(200, {}, {"sources": []})]
        # getpass reads standard input when there is no terminal.
        done = subprocess.run([sys.executable, str(SCRIPT), "setup"], capture_output=True, text=True, env=env, input=f"{self.fake.url}/\n{TOKEN}\n", timeout=60, start_new_session=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertNotIn(TOKEN, done.stdout)
        config = self.home / ".config/game-tracker/launchers.json"
        self.assertEqual(self.mode(config), 0o600)
        self.assertEqual(json.loads(config.read_text()), {"url": self.fake.url, "token": TOKEN})
        self.lutris_games([{"name": "Made Up", "slug": "m", "playtime": 1}])
        self.assertEqual(self.run_script("sync", env=env).returncode, 0)
        self.assertEqual(self.fake.requests[-1]["headers"]["authorization"], f"Bearer {TOKEN}")
        self.assertEqual(self.mode(self.home / ".local/state/game-tracker/launchers-state.json"), 0o600)

    def test_environment_wins_over_the_file(self):
        self.write(self.home / ".config/game-tracker/launchers.json", {"url": "http://127.0.0.1:9", "token": "other"})
        self.lutris_games([{"name": "Made Up", "slug": "m", "playtime": 1}])
        self.assertEqual(self.run_script("sync").returncode, 0)
        self.assertEqual(len(self.fake.bodies()), 1)

    def test_sync_before_setup(self):
        done = self.run_script("sync", env={"HOME": str(self.home), "PATH": self.env["PATH"]})
        self.assertEqual(done.returncode, 2)
        self.assertIn("setup", done.stderr)

    def test_timer_install_and_remove(self):
        bin_dir = self.home / "bin"
        bin_dir.mkdir()
        log = self.home / "systemctl.log"
        stub = bin_dir / "systemctl"
        stub.write_text(f'#!/bin/sh\necho "$@" >> "{log}"\n')
        stub.chmod(0o755)
        env = {**self.env, "PATH": f"{bin_dir}:{self.env['PATH']}"}
        self.assertEqual(self.run_script("install-timer", env=env).returncode, 2)  # no saved settings yet
        self.write(self.home / ".config/game-tracker/launchers.json", {"url": self.fake.url, "token": TOKEN})

        done = self.run_script("install-timer", env=env)
        self.assertEqual(done.returncode, 0, done.stderr)
        units = self.home / ".config/systemd/user"
        service = (units / "game-tracker-launchers.service").read_text()
        copy = self.home / ".local/share/game-tracker/gt-launchers.py"
        self.assertIn(f'"{copy}" sync', service)
        self.assertNotIn(TOKEN, service)
        self.assertIn("OnUnitActiveSec=10min", (units / "game-tracker-launchers.timer").read_text())
        self.assertIn("remove-timer", done.stdout)
        self.assertIn("--user enable --now game-tracker-launchers.timer", log.read_text())

        self.assertEqual(self.run_script("remove-timer", env=env).returncode, 0)
        self.assertEqual(list(units.iterdir()), [])
        self.assertFalse(copy.exists())
        self.assertIn("--user disable --now game-tracker-launchers.timer", log.read_text())
        self.assertIn("no timer", self.run_script("remove-timer", env=env).stdout)


def unix(**delta) -> int:
    return int((dt.datetime.now(dt.timezone.utc) - dt.timedelta(**delta)).timestamp())


class PrismBase(Base):
    def setUp(self):
        super().setUp()
        self.prism = self.home / ".local/share/PrismLauncher"

    def instance(self, folder: str, name: str | None = None, total=0, session=0, launch=0, root=None, more="", version="1.3"):
        """An instance.cfg as Prism writes it. total and session are seconds, launch is unix seconds (written as ms)."""
        lines = ["[General]", f"ConfigVersion={version}", "InstanceType=OneSix"] if version else ["InstanceType=OneSix"]
        if name is not None:
            lines.append(f"name={name}")
        if total:
            lines += [f"totalTimePlayed={total}", f"lastTimePlayed={session}"]
        if launch:
            lines.append(f"lastLaunchTime={launch * 1000}")
        self.write((root or self.prism / "instances") / folder / "instance.cfg", "\n".join([*lines, more, ""]))

    def remove(self, folder: str):
        shutil.rmtree(self.prism / "instances" / folder)

    def prism_settings(self, *lines, folder=None):
        self.write((folder or self.prism) / "prismlauncher.cfg", "\n".join(["[General]", "ConfigVersion=1.3", *lines, ""]))

    def sync(self) -> dict:
        """Run a sync and give back what was sent, by key."""
        self.fake.requests.clear()
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 0, done.stderr)
        return {b["key"]: b for b in self.fake.bodies()}

    def look_was(self, **delta):
        """Pretend the last look, and everything remembered about each instance, is this old."""
        state = self.state()
        state["since"] = state["prism"]["scanned"] = ago(**delta)
        for record in state["prism"]["instances"].values():
            record["seen"] = ago(**delta)
        self.write(self.home / ".local/state/game-tracker/launchers-state.json", state)

    def minutes(self, sent: dict) -> dict:
        return {k: (b["totalMin"], b.get("baselineMin")) for k, b in sent.items()}


class PrismTime(PrismBase):
    def setUp(self):
        super().setUp()
        self.old_launch = unix(days=40)
        self.instance("vanilla", "Made Up Vanilla", total=36000, session=1800, launch=self.old_launch)
        self.instance("unplayed", "Made Up Unplayed")

    def test_the_first_sync_only_notes_old_hours_and_later_play_is_sent(self):
        sent = self.sync()
        end = dt.datetime.fromtimestamp(self.old_launch + 1800, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.assertEqual(sent, {"Made Up Vanilla": {"source": "Prism", "kind": "prism", "key": "Made Up Vanilla", "name": "Made Up Vanilla", "totalMin": 600, "at": end}})
        self.assertEqual(self.sync(), {})
        self.look_was(hours=3)
        launch = unix(hours=2)
        self.instance("vanilla", "Made Up Vanilla", total=36000 + 3600, session=3600, launch=launch)
        sent = self.sync()
        self.assertEqual(self.minutes(sent), {"Made Up Vanilla": (660, None)})
        self.assertEqual(sent["Made Up Vanilla"]["at"], dt.datetime.fromtimestamp(launch + 3600, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))

    def test_prism_new_to_an_existing_install_adds_no_old_hours(self):
        shutil.rmtree(self.prism)
        self.lutris_games([{"name": "Made Up Lutris", "slug": "m", "playtime": 1}])
        self.sync()
        state = self.state()
        state["since"] = ago(days=90)
        self.write(self.home / ".local/state/game-tracker/launchers-state.json", state)
        self.instance("vanilla", "Made Up Vanilla", total=36000, session=1800, launch=unix(hours=1))
        dry = self.run_script("sync", "--dry-run")
        self.assertIn("Prism Launcher is new here", dry.stdout)
        self.assertEqual(self.minutes(self.sync()), {"Made Up Vanilla": (600, None)})
        self.assertNotIn("is new here", self.run_script("sync", "--dry-run").stdout)

    def test_a_new_instance_counts_from_zero(self):
        self.sync()
        self.look_was(hours=5)
        self.instance("fresh", "Made Up Fresh", total=3600, session=3600, launch=unix(hours=2))  # made and played since the last look
        self.instance("later", "Made Up Later")
        self.assertEqual(self.minutes(self.sync()), {"Made Up Fresh": (60, 0)})
        self.instance("later", "Made Up Later", total=120, session=120, launch=unix(seconds=130))
        self.assertEqual(self.minutes(self.sync()), {"Made Up Later": (2, 0)})

    def test_an_instance_brought_in_with_hours_adds_none_of_them(self):
        self.sync()
        self.look_was(days=2)
        self.instance("old-launch", "Made Up Imported", total=3600, session=600, launch=unix(days=300))
        self.instance("too-much", "Made Up Moved Over", total=500 * 3600, session=600, launch=unix(hours=1))
        self.assertEqual(self.minutes(self.sync()), {"Made Up Imported": (60, None), "Made Up Moved Over": (30000, None)})

    def test_a_copy_with_its_play_time_is_not_counted_again(self):
        self.sync()
        self.instance("vanilla (2)", "Made Up Copy", total=36000, session=1800, launch=self.old_launch)
        self.instance("vanilla (3)", "Made Up Vanilla", total=36000, session=1800, launch=self.old_launch)
        self.assertEqual(self.minutes(self.sync()), {"Made Up Copy": (600, None)})  # and the same name adds nothing

    def test_a_renamed_instance_carries_on_from_where_it_was(self):
        self.sync()
        self.look_was(hours=3)
        self.instance("vanilla", "Made Up Renamed", total=36000 + 1800, session=1800, launch=unix(hours=1))
        self.assertEqual(self.minutes(self.sync()), {"Made Up Renamed": (630, 600)})
        # And back again: the old name only gets what is new.
        self.instance("vanilla", "Made Up Vanilla", total=36000 + 2400, session=600, launch=unix(seconds=700))
        self.assertEqual(self.minutes(self.sync()), {"Made Up Vanilla": (610, None)})

    def test_a_renamed_folder_is_still_the_same_instance(self):
        self.instance("packed", "Made Up Pack", total=7200, session=600, launch=unix(days=9), more="uuid=abc123")
        self.sync()
        self.look_was(hours=3)
        self.remove("vanilla")
        self.instance("Renamed Vanilla", "Renamed Vanilla", total=36000, session=1800, launch=self.old_launch)  # no uuid: same figures
        self.remove("packed")
        self.instance("Renamed Pack", "Renamed Pack", total=7200 + 1200, session=1200, launch=unix(hours=1), more="uuid=abc123")
        self.assertEqual(self.minutes(self.sync()), {"Renamed Pack": (140, 120), "Renamed Vanilla": (600, None)})

    def test_a_reset_or_replaced_instance_adds_nothing_twice(self):
        self.instance("packed", "Made Up Pack", total=7200, session=600, launch=unix(days=9), more="uuid=one")
        self.sync()
        self.look_was(hours=2)
        self.instance("vanilla", "Made Up Vanilla", launch=self.old_launch)  # "Reset playtime"
        self.instance("packed", "Made Up Pack", total=72000, session=600, launch=unix(hours=1), more="uuid=two")  # another one under the same folder name
        self.assertEqual(self.sync(), {})
        self.look_was(hours=2)
        self.instance("vanilla", "Made Up Vanilla", total=900, session=900, launch=unix(hours=1))
        self.assertEqual(self.minutes(self.sync()), {"Made Up Vanilla": (615, None)})

    def test_an_old_copy_put_back_and_then_undone_is_not_play(self):
        newer, older = unix(days=2), unix(days=20)
        self.instance("vanilla", "Made Up Vanilla", total=36000, session=1800, launch=newer)
        self.sync()
        self.instance("vanilla", "Made Up Vanilla", total=18000, session=1800, launch=older)
        self.assertEqual(self.sync(), {})
        self.instance("vanilla", "Made Up Vanilla", total=36000, session=1800, launch=newer)
        self.assertEqual(self.sync(), {})

    def test_more_hours_than_there_has_been_time_for_are_not_play(self):
        self.instance("vanilla", "Made Up Vanilla", total=36000, session=1800, launch=unix(hours=5))
        self.sync()
        self.instance("vanilla", "Made Up Vanilla", total=360000, session=1800, launch=unix(hours=4))  # a restored or swapped folder
        self.assertEqual(self.sync(), {})

    def test_a_deleted_instance_and_a_new_one_with_its_name(self):
        self.sync()
        self.remove("vanilla")
        self.assertEqual(self.sync(), {})
        self.look_was(hours=3)
        self.instance("vanilla2", "Made Up Vanilla", total=600, session=600, launch=unix(hours=1))
        self.assertEqual(self.minutes(self.sync()), {"Made Up Vanilla": (610, None)})

    def test_instances_sharing_a_name_add_up(self):
        self.instance("other", "Made Up Vanilla", total=600, session=600, launch=unix(days=2))
        self.assertEqual(self.minutes(self.sync()), {"Made Up Vanilla": (610, None)})

    def test_a_drive_that_is_away_changes_nothing(self):
        away = self.home / "drive/instances"
        self.prism_settings(f"InstanceDir={away}")
        self.instance("there", "Made Up There", total=600, session=600, launch=unix(days=2), root=away)
        self.assertEqual(list(self.sync()), ["Made Up There"])
        away.rename(self.home / "unplugged")
        self.assertEqual(self.sync(), {})
        (self.home / "unplugged").rename(away)
        self.assertEqual(self.sync(), {})

    def test_an_older_server_gets_no_prism_time_but_the_rest_still_goes(self):
        self.lutris_games([{"name": "Made Up Lutris", "slug": "m", "playtime": 1}])
        self.fake.old = True
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 1)
        self.assertIn("Update Game Tracker", done.stderr)
        self.assertEqual(done.stderr.count("wasn't sent"), 1)
        self.assertEqual([b["source"] for b in self.fake.bodies()], ["Lutris"])
        self.fake.old = False
        self.assertEqual(self.minutes(self.sync()), {"Made Up Vanilla": (600, None)})


class PrismFiles(PrismBase):
    def test_names_as_prism_writes_them(self):
        names = {
            "quoted": ('"Made Up, Pack; v=2"', "Made Up, Pack; v=2"),
            "escaped": ('Say \\"hi\\" \\\\ there', 'Say "hi" \\ there'),
            "utf8": ("Caf\u00e9 \u2603", "Caf\u00e9 \u2603"),
            "hex": ("Caf\\xe9 \\xd83d\\xde00", "Caf\u00e9 \U0001F600"),
            "at": ("@@home", "@home"),
            "spaces": ('"  Padded  "', "Padded"),
            "hash": ("Pack #3", "Pack #3"),
        }
        for folder, (written, _) in names.items():
            self.instance(folder, written, total=600)
        self.instance("old", r"Old \# MultiMC # a comment", total=600, version=None)
        self.instance("v11", r'"\"Old, quoted\""', total=600, version="1.1")
        self.instance("nameless", None, total=600)
        self.assertEqual(sorted(self.sync()), sorted([*(n for _, n in names.values()), "Old # MultiMC", "Old, quoted", "Unnamed Instance"]))

    def test_odd_values_and_other_things_in_the_folder(self):
        root = self.prism / "instances"
        self.instance("words", "Made Up Words", more="totalTimePlayed=lots\nlastLaunchTime=never")
        self.instance("negative", "Made Up Negative", more="totalTimePlayed=-50")
        self.instance("sections", "Made Up Sections", total=600, more="[UI]\nname=Not this\ntotalTimePlayed=999999")
        self.instance("no-launch", "Made Up No Launch", total=600, session=600)
        self.instance("absurd", "Made Up Absurd", total=600, launch=10**15)
        self.write(root / "instgroups.json", {"formatVersion": "1", "groups": {"Made Up Group": {"instances": ["sections"]}}})
        self.write(root / ".tmp/abc/instance.cfg", "[General]\nname=Half made\ntotalTimePlayed=600\n")
        (root / "not-an-instance").mkdir()
        sent = self.sync()
        self.assertEqual(self.minutes(sent), {"Made Up Sections": (10, None), "Made Up No Launch": (10, None), "Made Up Absurd": (10, None)})
        self.assertNotIn("at", sent["Made Up No Launch"])

    def test_the_files_are_left_as_they_were(self):
        self.prism_settings("RecordGameTime=true")
        self.instance("a", "Made Up", total=600)
        before = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.prism.rglob("*") if p.is_file()}
        self.sync()
        self.assertEqual({p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.prism.rglob("*") if p.is_file()}, before)

    def test_flatpak_and_moved_instance_folders(self):
        flat = self.home / ".var/app/org.prismlauncher.PrismLauncher/data/PrismLauncher"
        self.instance("f", "Made Up Flatpak", total=600, root=flat / "instances")
        self.prism_settings("InstanceDir=packs", 'AdditionalInstanceDirs="[\\"more\\"]"')
        self.instance("r", "Made Up Relative", total=600, root=self.prism / "packs")
        self.instance("m", "Made Up More", total=600, root=self.prism / "more")
        self.instance("stale", "Made Up Not Looked At", total=600)
        self.assertEqual(sorted(self.sync()), ["Made Up Flatpak", "Made Up More", "Made Up Relative"])
        self.prism_settings(f"InstanceDir={self.home / 'games'}")
        self.instance("g", "Made Up Absolute", total=600, root=self.home / "games")
        self.assertIn("Made Up Absolute", self.sync())

    def test_setup_takes_a_folder_and_sync_keeps_using_it(self):
        env = {"HOME": str(self.home), "PATH": self.env["PATH"]}
        env_with_server = {**env, "GT_URL": self.fake.url, "GT_TOKEN": TOKEN}
        portable = self.home / "Portable Prism"
        self.prism_settings(folder=portable)
        self.instance("p", "Made Up Portable", total=5400, root=portable / "instances")
        done = self.run_script("setup", "--prism", str(portable), env=env_with_server)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Prism Launcher: 1 instance, 1h 30m played", done.stdout)
        self.assertIn("Heroic: not found", done.stdout)
        config = self.home / ".config/game-tracker/launchers.json"
        self.assertEqual(json.loads(config.read_text())["prism"], str(portable))
        self.assertEqual(self.run_script("sync", env=env).returncode, 0)
        self.assertEqual([b["key"] for b in self.fake.bodies()], ["Made Up Portable"])
        # Running setup again keeps it, and the instances folder itself works too.
        self.assertEqual(self.run_script("setup", env=env_with_server).returncode, 0)
        self.assertEqual(json.loads(config.read_text())["prism"], str(portable))
        done = self.run_script("setup", "--prism", str(portable / "instances"), env=env_with_server)
        self.assertIn("1 instance", done.stdout)
        wrong = self.run_script("setup", "--prism", str(self.home / "nowhere"), env=env_with_server)
        self.assertEqual(wrong.returncode, 2)
        self.assertIn("doesn't look like a Prism Launcher folder", wrong.stderr)

    def test_dry_run_says_what_was_found(self):
        self.instance("a", "Made Up", total=600)
        self.lutris_games([{"name": "Made Up Lutris", "slug": "m", "playtime": 1}, {"name": "S", "slug": "s", "runner": "steam", "playtime": 1}])
        done = self.run_script("sync", "--dry-run")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Prism Launcher: 1 instance, 10m played", done.stdout)
        self.assertIn("Heroic: not found", done.stdout)
        self.assertIn("Lutris: 1 game (1 Steam games left out)", done.stdout)
        self.assertIn("Would send 2 of 2 games", done.stdout)
        self.assertEqual(self.fake.requests, [])
        self.assertFalse((self.home / ".local/state").exists())

    def test_record_game_time_off_is_said_clearly(self):
        self.instance("a", "Made Up A", total=600)
        self.instance("b", "Made Up B", total=600)
        self.assertNotIn("Record time", self.run_script("sync").stdout)
        self.prism_settings("RecordGameTime=false")
        self.assertIn("Prism is not recording play time", self.run_script("sync").stdout)
        # An instance's own setting counts only when it overrides the general one.
        self.instance("a", "Made Up A", total=600, more="OverrideGameTime=true\nRecordGameTime=true")
        out = self.run_script("sync", "--dry-run").stdout
        self.assertIn("off in Prism for Made Up B:", out)
        self.prism_settings("RecordGameTime=true")
        self.instance("a", "Made Up A", total=600, more="OverrideGameTime=false\nRecordGameTime=false")
        self.instance("b", "Made Up B", total=600, more="OverrideGameTime=true\nRecordGameTime=false")
        self.assertIn("off in Prism for Made Up B:", self.run_script("sync").stdout)

    def test_an_older_copy_for_the_timer_is_pointed_out(self):
        self.write(self.home / ".local/share/game-tracker/gt-launchers.py", "# older\n")
        self.assertIn("install-timer", self.run_script("sync", "--dry-run").stdout)


# Steam's log and live mode. Times in the log are local, so these run in UTC unless they say otherwise.


def stamp(when: dt.datetime) -> str:
    return when.strftime("%Y-%m-%d %H:%M:%S")


def zulu(when: dt.datetime) -> str:
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def added(app: int, at: dt.datetime, pid=100) -> str:
    return f'[{stamp(at)}] AppID {app} adding PID {pid} as a tracked process "/made/up/launcher --private-word game"'


def gone(app: int, at: dt.datetime, pid=100) -> str:
    return f"[{stamp(at)}] AppID {app} no longer tracking PID {pid}, exit code 0"


def removed(app: int, at: dt.datetime) -> str:
    return f"[{stamp(at)}] Remove {app} from running list"


def played(app: int, start: dt.datetime, end: dt.datetime) -> list:
    """A whole session, as two processes."""
    return [added(app, start), added(app, start, 101), gone(app, end, 101), gone(app, end), removed(app, end)]


class SteamBase(Base):
    def setUp(self):
        super().setUp()
        self.env["TZ"] = "UTC"
        self.steam = self.home / ".local/share/Steam"
        self.now = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None, microsecond=0)

    def log(self, lines: list, folder=None, name="gameprocess_log.txt") -> Path:
        path = (folder or self.steam) / "logs" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"".join((line if isinstance(line, bytes) else line.encode()) + b"\n" for line in lines))
        return path

    def session(self, app: int, minutes=60, **ago_) -> list:
        start = self.now - dt.timedelta(**ago_)
        return played(app, start, start + dt.timedelta(minutes=minutes))

    def calls(self) -> list:
        return [r["body"] for r in self.fake.requests if r["path"] == "/api/steam/play-times"]

    def sent(self) -> list:
        return [(s["appId"], s["start"], s["end"]) for body in self.calls() for s in body["sessions"]]


class SteamReading(SteamBase):
    def filled(self) -> list:
        done = self.run_script("fill-hours")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertNotIn("private-word", done.stdout + done.stderr)
        self.assertNotIn("private-word", json.dumps(self.fake.requests))
        return self.sent()

    def test_only_whole_sessions_are_taken(self):
        t = self.now - dt.timedelta(days=30)
        at = lambda **d: t + dt.timedelta(**d)
        lines = [
            "",
            "a line without a time",
            f"[{stamp(t)}] Client version: 1",
            *played(900001, at(hours=1), at(hours=2, minutes=30)),
            f"[{stamp(at(hours=3))}] SSGL: something else",
            # Steam started again before this one closed: when it ended is unknown
            added(900002, at(hours=3)),
            f"[{stamp(at(hours=4))}] Client version: 1",
            removed(900002, at(hours=4, minutes=30)),
            # opened again without ever leaving the list: only the second time counts
            added(900003, at(hours=5), 10),
            gone(900003, at(hours=5, minutes=10), 10),
            added(900003, at(hours=7), 20),
            gone(900003, at(hours=7, minutes=20), 20),
            removed(900003, at(hours=7, minutes=20)),
            *played(900004, at(hours=8), at(hours=8, seconds=30)),  # under a minute
            *played(900005, at(hours=9), at(hours=26)),  # over 16 hours
            *played(900006, at(hours=31), at(hours=30)),  # ends before it began
            *played(900007, self.now + dt.timedelta(hours=1), self.now + dt.timedelta(hours=2)),  # in the future
            b"\xff\xfe not text \x00",
            f"[2026-13-45 99:99:99] Remove 900001 from running list",
            removed(900099, at(hours=40)),  # never seen starting
            # several processes, one after another: one session
            added(900008, at(hours=41), 30),
            added(900008, at(hours=41), 31),
            gone(900008, at(hours=41, minutes=5), 30),
            gone(900008, at(hours=42), 31),
            removed(900008, at(hours=42)),
            added(900009, at(hours=43)),
        ]
        path = self.log(lines)
        with open(path, "ab") as f:
            f.write(removed(900009, at(hours=44)).encode()[:-4])  # half a last line
        self.assertEqual(
            self.filled(),
            [
                (900001, zulu(at(hours=1)), zulu(at(hours=2, minutes=30))),
                (900003, zulu(at(hours=7)), zulu(at(hours=7, minutes=20))),
                (900008, zulu(at(hours=41)), zulu(at(hours=42))),
            ],
        )
        self.assertTrue(self.calls()[0]["fill"])

    def test_the_older_log_and_each_folder_once(self):
        t = self.now - dt.timedelta(days=20)
        later = t + dt.timedelta(hours=5)
        self.log([*played(900001, t, t + dt.timedelta(hours=1)), added(900002, t + dt.timedelta(hours=2))], name="gameprocess_log.previous.txt")
        self.log([removed(900002, t + dt.timedelta(hours=3))])
        (self.home / ".steam").mkdir()
        (self.home / ".steam/steam").symlink_to(self.steam)
        self.log(played(900003, later, later + dt.timedelta(hours=1)), folder=self.home / ".var/app/com.valvesoftware.Steam/.local/share/Steam")
        self.assertEqual([app for app, _, _ in self.filled()], [900001, 900002, 900003])
        self.assertEqual(len(self.calls()), 1)

    def test_clocks_going_back_and_forward(self):
        self.env["TZ"] = "CET-1CEST,M3.5.0/2,M10.5.0/3"
        self.log(
            [
                # 02:00 to 03:00 comes twice: started the first time round, closed the second
                added(900001, dt.datetime(2025, 10, 26, 2, 30)),
                removed(900001, dt.datetime(2025, 10, 26, 2, 10)),
                # 02:00 to 03:00 doesn't happen
                added(900002, dt.datetime(2026, 3, 29, 1, 30)),
                removed(900002, dt.datetime(2026, 3, 29, 3, 30)),
            ]
        )
        self.assertEqual(
            self.filled(),
            [(900001, "2025-10-26T00:30:00Z", "2025-10-26T01:10:00Z"), (900002, "2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z")],
        )


class SteamSending(SteamBase):
    def test_sync_sends_the_last_week_once(self):
        lines = [*self.session(900001, days=10), *self.session(900002, days=3), *self.session(900003, hours=2)]
        self.log(lines)
        dry = self.run_script("sync", "--dry-run")
        self.assertIn("Would send 2 Steam play times", dry.stdout)
        self.assertEqual(self.fake.requests, [])

        done = self.run_script("sync")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Steam: sent 2 play times.", done.stdout)
        self.assertEqual([app for app, _, _ in self.sent()], [900002, 900003])
        self.assertNotIn("fill", self.calls()[0])

        again = self.run_script("sync")
        self.assertEqual(len(self.calls()), 1)
        self.assertIn("Nothing new to send.", again.stdout)

        self.log(lines + played(900004, self.now - dt.timedelta(minutes=30), self.now - dt.timedelta(minutes=10)))
        self.run_script("sync")
        self.assertEqual([s["appId"] for s in self.calls()[1]["sessions"]], [900004])
        self.assertEqual(len(self.state()["steam"]["sent"]), 3)

    def test_state_files_from_before_and_old_notes(self):
        self.lutris_games([{"name": "Made Up", "slug": "m", "playtime": 1}])
        self.run_script("sync")
        state = self.state()
        state.pop("steam", None)  # as an older copy of the script left it
        self.write(self.home / ".local/state/game-tracker/launchers-state.json", state)
        self.log(self.session(900001, hours=3))
        self.assertIn("Steam: sent 1 play time.", self.run_script("sync").stdout)
        state = self.state()
        state["steam"]["sent"].append(f"900002 {ago(days=20)} {ago(days=19)}")
        self.write(self.home / ".local/state/game-tracker/launchers-state.json", state)
        self.run_script("sync")
        self.assertEqual(len(self.state()["steam"]["sent"]), 1)

    def test_a_server_that_wont_take_them_is_said_once(self):
        for answer, words in (
            ((404, "Not found"), "older than this script"),
            ((200, {"state": "off"}), "switched off"),
            ((200, {"state": "not-configured"}), "isn't set up"),
        ):
            with self.subTest(words):
                shutil.rmtree(self.home / ".local/state", ignore_errors=True)
                self.fake.requests.clear()
                self.fake.steam = answer
                self.log(self.session(900001, hours=3))
                self.lutris_games([{"name": "Made Up", "slug": "m", "playtime": 1}])
                first = self.run_script("sync")
                self.assertEqual(first.returncode, 0, first.stderr)
                self.assertIn(words, first.stderr)
                self.assertIn("/api/time/report", [r["path"] for r in self.fake.requests])
                second = self.run_script("sync")
                self.assertEqual(second.returncode, 0, second.stderr)
                self.assertNotIn(words, second.stderr)
                self.fake.steam = (200, {"state": "ok"})
                self.assertIn("Steam: sent 1 play time.", self.run_script("sync").stdout)

    def test_times_turned_down_dont_hold_up_the_launchers(self):
        self.fake.steam = (400, {"error": {"message": "A session can't end in the future."}})
        self.log(self.session(900001, hours=3))
        self.lutris_games([{"name": "Made Up", "slug": "m", "playtime": 1}])
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 1)
        self.assertIn("A session can't end in the future.", done.stderr)
        self.assertIn("Lutris: Made Up", done.stdout)
        self.assertNotIn("A session", self.run_script("sync").stderr)

    @unittest.skipIf(os.geteuid() == 0, "root reads everything")
    def test_a_log_that_cant_be_read(self):
        path = self.log(self.session(900001, hours=3))
        path.chmod(0)
        self.addCleanup(path.chmod, 0o600)
        self.lutris_games([{"name": "Made Up", "slug": "m", "playtime": 1}])
        done = self.run_script("sync")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(len([line for line in done.stderr.splitlines() if "Can't read Steam's log" in line]), 1)
        self.assertIn("Lutris: Made Up", done.stdout)

    def test_fill_hours(self):
        t = self.now - dt.timedelta(days=60)
        self.log([line for i in range(1001) for line in played(900001, t + dt.timedelta(minutes=5 * i), t + dt.timedelta(minutes=5 * i + 2))])
        dry = self.run_script("fill-hours", "--dry-run")
        self.assertIn("Would send 1001 Steam play times", dry.stdout)
        self.assertEqual(self.fake.requests, [])
        self.fake.steam = (200, {"state": "ok", "kept": 0, "filled": 2, "activityId": 1})
        done = self.run_script("fill-hours")
        self.assertIn("Filled in the time of day for 4 days.", done.stdout)
        self.assertEqual([(len(b["sessions"]), b["fill"]) for b in self.calls()], [(1000, True), (1, True)])
        self.fake.steam = (200, {"state": "off"})
        off = self.run_script("fill-hours")
        self.assertEqual(off.returncode, 1)
        self.assertIn("switched off", off.stderr)


def load_script():
    """The script as a module, without leaving compiled files beside it."""
    module = types.ModuleType("gt_launchers")
    module.__file__ = str(SCRIPT)
    exec(compile(SCRIPT.read_text(encoding="utf-8"), str(SCRIPT), "exec"), module.__dict__)
    return module


class Enough(BaseException):
    """Ends the watch loop in a test."""


class Watching(SteamBase):
    def setUp(self):
        super().setUp()
        patch = mock.patch.dict(os.environ, {"HOME": str(self.home), "PATH": self.env["PATH"], "GT_URL": self.fake.url, "GT_TOKEN": TOKEN}, clear=True)
        patch.start()
        self.addCleanup(patch.stop)
        self.script = load_script()

    def drive(self, until: int, events=None, run=None) -> list:
        """Runs watch() on a made-up clock. `events` happen at their second. Returns when the sync ran."""
        now, runs, events = [0], [], dict(events or {})

        def sleep(seconds):
            now[0] += seconds
            for at in sorted(k for k in events if k <= now[0]):
                events.pop(at)()
            if now[0] >= until:
                raise Enough

        def pass_():
            runs.append(now[0])
            return run(len(runs)) if run else 0

        errors = io.StringIO()
        with contextlib.redirect_stderr(errors), self.assertRaises(Enough):
            self.script.watch(pass_, clock=lambda: now[0], sleep=sleep)
        self.said = errors.getvalue()
        return runs

    def test_a_changed_file_syncs_once_it_settles(self):
        self.log(self.session(900001, hours=3))
        more = lambda: self.log(self.session(900001, hours=3) + self.session(900002, hours=1))
        self.assertEqual(self.drive(800, {100: more}), [0, 108, 603])
        self.assertEqual(self.drive(700), [0, 600])

    def test_waits_while_the_file_is_still_being_written(self):
        path = self.log(["one"])

        def write():
            with open(path, "a") as f:
                f.write("more\n")

        self.assertEqual(self.drive(400, {100: write, 108: write, 111: write}), [0, 114])

    def test_another_sync_running_is_tried_again(self):
        self.assertEqual(self.drive(100, run=lambda n: self.script.BUSY if n == 1 else 0), [0, 18])

    def test_errors_and_stop_never_end_it(self):
        self.log([])

        def fails(n):
            raise [self.script.Stop("Can't reach it"), self.script.Stop("Can't reach it"), KeyError("odd")][min(n, 3) - 1]

        write = lambda: self.log(["changed"])
        self.assertEqual(self.drive(700, {100: write}, run=fails), [0, 108, 603])
        self.assertEqual(self.said.count("Can't reach it"), 1)
        self.assertIn("odd", self.said)

        def refused(n):
            raise self.script.Stop("The server didn't accept the token.", 2)

        self.log([])
        # A changed file doesn't help with that: only the pass every 10 minutes tries again.
        self.assertEqual(self.drive(1300, {100: write}, run=refused), [0, 600, 1200])
        self.assertEqual(self.said.count("didn't accept the token"), 1)

    def test_the_files_it_watches(self):
        self.log([])
        self.lutris_games([{"name": "Made Up", "slug": "m", "playtime": 1}])
        self.heroic_times({})
        self.write(self.home / ".local/share/PrismLauncher/instances/a/instance.cfg", "[General]\nInstanceType=OneSix\n")
        files = self.script.watched_files()
        for path in (
            self.steam / "logs/gameprocess_log.txt",
            self.heroic / "store/timestamp.json",
            self.heroic / "sideload_apps/library.json",
            self.lutris,
            self.lutris.with_name("pga.db-wal"),
            self.home / ".local/share/PrismLauncher/instances",
            self.home / ".local/share/PrismLauncher/instances/a/instance.cfg",
        ):
            self.assertIn(path.resolve(), [f.resolve() for f in files])

    def test_the_log_is_read_on_from_where_it_was_left(self):
        logs, problems = {}, []
        apps = lambda: [s[0] for s in self.script.read_steam_log(problems, logs)]
        t = self.now - dt.timedelta(days=2)
        at = lambda minutes: t + dt.timedelta(minutes=minutes)
        path = self.log(played(900001, at(0), at(10)))
        self.assertEqual(apps(), [900001])
        with mock.patch.object(self.script.SteamLog, "take", side_effect=AssertionError("read again")):
            self.assertEqual(apps(), [900001])
        with open(path, "a") as f:
            f.write(added(900002, at(20)) + "\n" + removed(900002, at(30))[:-6])
        self.assertEqual(apps(), [900001])
        with open(path, "a") as f:
            f.write(removed(900002, at(30))[-6:] + "\n" + added(900003, at(40)) + "\n")
        self.assertEqual(apps(), [900001, 900002])
        # Steam moves the log aside and starts a new one: the end of the old one is read first
        with open(path, "a") as f:
            f.write("\n".join([removed(900003, at(50)), added(900004, at(60))]) + "\n")
        os.replace(path, path.with_name("gameprocess_log.previous.txt"))
        self.log([removed(900004, at(70)), "x" * 2000])
        self.assertEqual(apps(), [900001, 900002, 900003, 900004])
        # cut short: read from the start again
        path.write_text("\n".join(played(900005, at(80), at(90))) + "\n")
        self.assertEqual(apps(), [900001, 900002, 900003, 900004, 900005])
        self.assertEqual(problems, [])

    def test_never_two_syncs_at_once(self):
        lock = self.home / ".local/state/game-tracker/launchers-state.lock"
        lock.parent.mkdir(parents=True)
        with open(lock, "w") as held:
            fcntl.flock(held, fcntl.LOCK_EX)
            self.assertEqual(self.script.cmd_sync(False, {}, set()), self.script.BUSY)
        self.assertEqual(self.fake.requests, [])

    def test_stopping_it_ends_cleanly(self):
        before = signal.getsignal(signal.SIGTERM)
        self.addCleanup(signal.signal, signal.SIGTERM, before)
        codes = []

        def stop(run):
            with self.assertRaises(SystemExit) as ended:
                signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)
            codes.append(ended.exception.code)

        with mock.patch.object(self.script, "watch", stop), contextlib.redirect_stdout(io.StringIO()):
            self.script.cmd_watch()
        self.assertEqual(codes, [0])


class LiveService(Base):
    def test_live_mode_takes_over_from_the_timer_and_back(self):
        bin_dir = self.home / "bin"
        bin_dir.mkdir()
        log = self.home / "systemctl.log"
        stub = bin_dir / "systemctl"
        stub.write_text(f'#!/bin/sh\necho "$@" >> "{log}"\n')
        stub.chmod(0o755)
        env = {**self.env, "PATH": f"{bin_dir}:{self.env['PATH']}"}
        self.assertEqual(self.run_script("install-live", env=env).returncode, 2)  # no saved settings yet
        self.write(self.home / ".config/game-tracker/launchers.json", {"url": self.fake.url, "token": TOKEN})
        units = self.home / ".config/systemd/user"
        names = lambda: sorted(p.name for p in units.iterdir())
        copy = self.home / ".local/share/game-tracker/gt-launchers.py"
        self.assertEqual(self.run_script("install-timer", env=env).returncode, 0)

        done = self.run_script("install-live", env=env)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(names(), ["game-tracker-launchers-live.service"])
        service = (units / "game-tracker-launchers-live.service").read_text()
        for line in (f'"{copy}" watch\n', "Restart=on-failure\n", "RestartSec=30\n", "Nice=10\n", "WantedBy=default.target\n"):
            self.assertIn(line, service)
        self.assertNotIn(TOKEN, service)
        self.assertIn("remove-live", done.stdout)
        calls = log.read_text()
        self.assertIn("--user disable --now game-tracker-launchers.timer", calls)
        self.assertIn("--user enable game-tracker-launchers-live.service", calls)
        self.assertIn("--user restart game-tracker-launchers-live.service", calls)

        copy.write_text("# older\n")
        dry = self.run_script("sync", "--dry-run", env=env).stdout
        self.assertIn("Live mode runs a different copy", dry)
        self.assertIn("install-live", dry)

        self.assertEqual(self.run_script("install-timer", env=env).returncode, 0)
        self.assertEqual(names(), ["game-tracker-launchers.service", "game-tracker-launchers.timer"])
        self.assertIn("--user disable --now game-tracker-launchers-live.service", log.read_text())

        self.run_script("install-live", env=env)
        self.assertEqual(self.run_script("remove-live", env=env).returncode, 0)
        self.assertEqual(names(), [])
        self.assertFalse(copy.exists())
        self.assertIn("no timer or live mode", self.run_script("remove-timer", env=env).stdout)


if __name__ == "__main__":
    unittest.main()
