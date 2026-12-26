# Deploy, update and back up

Back to the [README](../README.md).

## Deploy (Proxmox LXC + Docker)

**Step by step:** [`deploy/HANDOVER.md`](../deploy/HANDOVER.md) walks through the whole install with a ready-to-fill [`deploy/.env.template`](../deploy/.env.template) and a [`deploy/docker-compose.yml`](../deploy/docker-compose.yml) that runs a prebuilt image against your Postgres. The sections below are the reference.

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

On first start with an empty database the app adds 2–3 example games per section, so you can see how everything works. A Get started card on the dashboard walks you through adding your games, connecting Steam, setting a goal and clearing the examples (they go to the trash, so it can be undone); installs that already existed never see it. Import your real data when you are ready ([import.md](import.md)); a **Replace** import removes the examples.

**No Postgres of your own?** `docker compose --profile bundled-db up -d --build` also starts a Postgres 18 container. Use the `db` lines in `.env.example` for `DATABASE_URL` and `BUNDLED_DB_PASSWORD`. Its files live in `./pgdata` (owned by the container's postgres user; leave its ownership alone), separate from the app's `./data`. The app waits for it to accept connections, so the start order doesn't matter.

### Sign-in
`AUTH_MODE=password` (the default) shows a sign-in page with a username and a password. On the first start the app creates your account from `APP_USERNAME` (default `admin`) and **either** `APP_PASSWORD` (plain text) **or**, better, `APP_PASSWORD_HASH`. Generate the hash with:

```bash
docker compose run --rm app node cli.js hash-password
```

It prints a line like `APP_PASSWORD_HASH=scrypt$32768$8$1$…`. Put it in `.env` with the value in single quotes (`APP_PASSWORD_HASH='scrypt$…'`) so compose keeps the `$` signs, clear `APP_PASSWORD`, then run `docker compose up -d`. Sign-ins last `SESSION_DAYS` (30) and extend while you use the app. Failed sign-ins are limited to 10 per 15 minutes per IP and per username.

After that first start the database is the source of truth: accounts and passwords live in the `users` table and the password in `.env` is ignored (the log says so if it no longer matches). Change your display name, username, avatar and password in **Settings → Account → Profile**, where you can also see your signed-in devices and sign out the other ones. Changing the password signs out every other device. Everyone who was signed in before this version has to sign in once more.

Forgot the password? `docker compose exec app node cli.js reset-password <username>` (it asks for the new password, or reads it from stdin) sets it and signs that account out everywhere. `node cli.js create-user <username>` adds another account for later; every account is an admin and sees the same library for now. The API token (`API_TOKEN`) keeps working unchanged and acts as the first account; its changes show as "api" in the activity log. For a dashboard that only shows your games, make a [read-only token](api.md#read-only-tokens) in **Settings → Account** instead.

**Two-step sign-in (optional).** Each account can turn it on in Settings > Account > Profile: scan a QR code with an authenticator app, confirm with a code, and keep the ten single-use recovery codes. After that, signing in asks for the password and then a 6-digit code (or a recovery code). Lost the phone and the codes? `docker compose exec app node cli.js reset-2fa <username>` turns it off for that account. The bearer `API_TOKEN` is not affected, nor is `AUTH_MODE=none`. Backups never contain the secret or the recovery codes.

Backups list your accounts (username, display name) for reference only: never password hashes, avatars or sessions, and a restore never creates, changes or removes an account or password. The avatar is kept in `DATA_DIR/profile`.

`AUTH_MODE=none` turns sign-in off. Only use it on a network you trust. Writes (anything but GET) still need an `x-gt-client` header or `Authorization: Bearer <API_TOKEN>`, so a web page you visit can't post to the app from your browser. Scripts and automation in this mode should send one of them.

### Single sign-on (Pocket ID, Authelia, Authentik, Keycloak)
Optional. Set `OIDC_ISSUER`, `OIDC_CLIENT_ID` (and `OIDC_CLIENT_SECRET` if your provider gives one) and who may sign in (`OIDC_ALLOWED_EMAILS` and/or `OIDC_ALLOWED_GROUPS`); the sign-in page then shows a button (`OIDC_LABEL`) next to the password form. It uses the authorization code flow with PKCE, state and a nonce, and checks the ID token's signature, issuer, audience and expiry. Everything is in [configuration.md](configuration.md).

**Pocket ID.** In Pocket ID, add an OIDC client: name `Game Tracker`, callback URL `https://games.example.com/api/auth/oidc/callback` (the same as `OIDC_REDIRECT_URL`; it must match exactly, and with `BASE_PATH` it includes the path). Copy the client ID and secret. Optionally make a user group (for example `gamers`), add yourself, and allow only that group on the client. Then in `.env`:

```
OIDC_ISSUER=https://id.example.com
OIDC_CLIENT_ID=<client id>
OIDC_CLIENT_SECRET=<client secret>
OIDC_ALLOWED_GROUPS=gamers        # and/or OIDC_ALLOWED_EMAILS=you@example.com
OIDC_LABEL=Sign in with Pocket ID
```

Authelia, Authentik and Keycloak work the same way: register a client with that callback URL, scopes `openid profile email groups`, and use the provider's issuer address. If your provider leaves `email` or `groups` out of the ID token, the app asks its userinfo endpoint.

How it maps to your account: this is a one-person app, so the first allowed SSO sign-in links to your existing account (the provider's stable user id is stored), and later sign-ins match that id. No second account is ever created, and a different SSO user can't take over a linked account. Settings, Account, Profile shows the link and lets you unlink it (needs your password). SSO sign-ins **skip the two-step code**, because your provider does its own second step. The API token and `AUTH_MODE=none` are not affected. An `http://` issuer works for a provider on the same Docker network; use `https://` otherwise.

If sign-in is refused the page says only "Sign-in failed. Try again or use your password."; the reason (wrong state, rejected token, not on the allow-list) is in the server log (`docker compose logs app`). `PASSWORD_LOGIN=off` removes the password form once SSO works; if the provider is ever down, set it back to `on` (or remove it) and restart, or use the API token. Keep `APP_PASSWORD` set the first time so the account exists.

### Minecraft server play time (optional)
To read a Minecraft server's play time, mount its stats folder read-only and point `MC_STATS_DIR` at it. Add this to the app's `volumes` in your compose file (the repo's compose file isn't changed for you), set `MC_STATS_DIR=/mc-stats` in `.env`, and restart:

```
      - /path/to/minecraft/world/stats:/mc-stats:ro
```

Details: [time-sources.md](time-sources.md).

### Reverse proxy (subdomain)
Point a subdomain (e.g. `games.home.lan`) at `http://game-tracker:8080` (the container name on the `proxy` network; see `deploy/HANDOVER.md`) and set `TRUST_PROXY=true`, so the app trusts `X-Forwarded-Proto/For`. The session cookie is then marked Secure over HTTPS, and rate limits see the real client IP. No other proxy settings are needed: no websockets. Uploads are up to 25 MB, except a restore, which takes up to 300 MB (an *Export everything* ZIP with your pictures). If your proxy limits body size, allow that.

If the proxy has a sign-in of its own, let `/api/calendar/feed/` through (after `BASE_PATH`, if you set one), so a calendar app can fetch your [release dates](import.md#release-dates-in-your-calendar-app). The key in the address protects it.

Caddy:

```caddyfile
games.home.lan {
	reverse_proxy game-tracker:8080
}
```

Nginx Proxy Manager: create a proxy host to `game-tracker:8080` with SSL on, and add `client_max_body_size 300m;` in the Advanced tab.

To serve the app on a subpath instead (e.g. `home.lan/games`), set `BASE_PATH=/games` and proxy that path **without** stripping it.

---

## Update

```bash
cd /mnt/data/stacks/game-tracker
```

Download a backup first (Settings → Backup and import), or copy the newest file from `data/backups/`. Then replace the app files with the new version, keeping `.env` and `data/`, and rebuild:

```bash
docker compose up -d --build
```

```bash
docker image prune -f
```

Database migrations run automatically on start. Check `docker compose logs -f app` for `Database connected and migrations applied.`

---

## Backup and restore

| What | How |
|---|---|
| **Download a backup now** | Settings → Backup and import → *Download backup*, or `GET /api/backup`. One JSON file holds every game, playthrough, session, completion, achievement, lookup item and the settings, but no pictures. |
| **Export everything** | Settings → Backup and import → *Export everything*, or `GET /api/export.zip`. One ZIP named `game-tracker-export-YYYY-MM-DD.zip` with a CSV file for games, runs, play sessions, completions, achievements, wishlist (with prices), run notes and lists, the same JSON backup, a README and your own pictures (`pictures/`: covers and banners you set, list covers and platform icons). The ZIP can be restored as it is. It never holds accounts, passwords, sign-ins, API keys, tokens or notification addresses. Profile pictures and art fetched from the web aren't in it, and deleted games are left out. |
| **Daily automatic backups** | Written at `BACKUP_TIME` (03:30) in `TZ` to `data/backups/game-tracker-YYYY-MM-DD.json.gz`. The newest `BACKUP_KEEP` (14) are kept. They hold no pictures. Run one on demand with Settings → Backup and import → Daily backups → *Back up now* or `POST /api/backups/run`. |
| **Restore** | Settings → Backup and import → *Restore from file*, then choose an *Export everything* `.zip`, or a `.json` or `.json.gz` backup. This **replaces everything** in the tracker. It's the one action that asks for confirmation, because undo can't reverse it. API: `POST /api/restore` (multipart `file`, or the JSON body), up to 300 MB. |

**Pictures.** Only *Export everything* carries them. A ZIP restore writes each picture after the data, replacing the one that game or list had, and gives a platform its icon only if it has none. It deletes no other file, and a picture that is missing or unreadable is left out and counted; the rest is restored all the same. Art fetched from the web is in no backup: it's a cache in `data/art/`, taken from that folder after a restore if it's still there, or downloaded again.

**A ZIP over 300 MB** can't be uploaded. Unzip it on the server, copy the contents of `pictures/games` into `data/art/custom` and of `pictures/lists` into `data/art/lists`, give them to the container user (`sudo chown -R 1000:1000 data/art`, or your `PUID` and `PGID`), then restore the `.json` from the ZIP. Covers and banners show once the games' art has been looked up again (`ENRICH=on`, the default). Upload platform icons again in Settings > Library > Platform icons.

Copy `data/backups/` off the box with your usual backup tool (e.g. Proxmox Backup Server for the whole LXC, or `rsync`).

### Database-level backup (optional)
The JSON backups above are the supported path and don't depend on the Postgres version. For a raw dump as well:

```bash
pg_dump -h <pg-host> -U game_tracker -Fc game_tracker > game_tracker-$(date +%F).dump
```

```bash
pg_restore -h <pg-host> -U game_tracker -d game_tracker --clean --if-exists game_tracker-2026-12-12.dump
```

### If the server dies

**Keep these somewhere other than the server** (another machine, another disk or cloud storage):

- `data/backups/`, the daily backup files. Copy them off regularly.
- Now and then an *Export everything* ZIP: the only one-file backup that has your own pictures.
- `.env`: the database address, the first sign-in, the API token and any keys. It holds secrets, so store it as carefully as a password.
- The password or key of whatever encrypts your backups. Without it those copies can't be read, so don't keep it only on the server or inside the backups.
- For the exact same art, and as another copy of your own pictures: `data/art/`.

A copy of Postgres's own data folder (such as `./pgdata`) taken while Postgres is running is **not** a safe backup: it can be inconsistent and fail to start. Use the backup files, or `pg_dump`.

**From an empty machine to a working tracker**

1. Install Docker Engine with the compose plugin and put this repository's files in a folder, in the same version as before or a newer one.
2. Copy your saved `.env` into that folder. No copy? Run `cp .env.example .env` and fill it in as in [Configure and start](#configure-and-start). Either way it needs `APP_PASSWORD` or `APP_PASSWORD_HASH` for this first start (unless `AUTH_MODE=none`).
3. Give it a new, empty database and point `DATABASE_URL` at it: either [create the role and database](#postgres) on a Postgres server, or use the bundled one (the `db` lines in `.env.example`, and add `--profile bundled-db` to the `docker compose` commands).
4. Create the data folder. If you saved `data/art/`, copy it into `data/` now. Then give the folder to the container user (1000, or your `PUID` and `PGID`) and start:

   ```bash
   mkdir -p data && sudo chown -R 1000:1000 data
   docker compose up -d --build
   curl -fsS http://localhost:8080/healthz
   ```

5. Open the app on port 8080 (or your `HOST_PORT`) and sign in as `APP_USERNAME` (`admin` if unset) with the password from `.env`, even if you had changed it in the app. A few example games are there; restoring replaces them.
6. In **Settings > Backup and import > Restore from file**, choose a file from your own computer, then **Replace everything**. Your newest daily `game-tracker-YYYY-MM-DD.json.gz` has the latest data; an *Export everything* ZIP also brings your pictures back.
7. On the same screen click **Back up now**, then **Test latest backup now**, so the new server has a good backup of its own.

**What doesn't come back**

| Not in the backup | What to do |
|---|---|
| Accounts, passwords, two-step sign-in and the single sign-on link | The first account is made again from `.env`. Set your name, picture and password and turn two-step sign-in on in Settings > Account > Profile. Single sign-on links again the next time you use it. Add other accounts with `docker compose exec app node cli.js create-user <username>`. |
| Your profile picture | Upload it again in Settings > Account > Profile. Copying the file back isn't enough. |
| Your covers and banners, list covers and platform icons, from a `.json` or `.json.gz` | Restore an *Export everything* ZIP instead. Without one, covers return only if you saved `data/art/` (the backup remembers which is which and how each is framed), and platform icons have to be uploaded again in Settings > Library > Platform icons. |
| Art fetched from the web | Looked up again in the background, if `ENRICH` is `on` (the default). |
| The activity log, so undo for earlier changes, and past notifications | Nothing to do; they start fresh. |

**Rehearse it** with a second copy that has its own folder, database and port:

1. Put the repository's files in a new folder, for example `game-tracker-rehearsal`.
2. Add `docker-compose.override.yml` there, so it doesn't clash with the real one:

   ```yaml
   services:
     app:
       container_name: game-tracker-rehearsal
       image: game-tracker:rehearsal
     db:
       container_name: game-tracker-rehearsal-db
   ```

3. Write a small new `.env` there. Don't copy the real one: it points at your real database, and a restore replaces what is in it.

   ```
   DATABASE_URL=postgres://game_tracker:change-me@db:5432/game_tracker
   APP_PASSWORD=rehearsal-only
   HOST_PORT=8081
   ENRICH=off
   ```

4. In that folder run `mkdir -p data && sudo chown -R 1000:1000 data`, then `docker compose --profile bundled-db up -d --build`.
5. Open port 8081, sign in as `admin`, restore your newest backup as above and look around. Games show placeholders instead of fetched art because `ENRICH=off`.
6. Remove it with `docker compose --profile bundled-db down` in that folder, then delete the folder (`pgdata/` needs `sudo`).

**Test the backup on the server:** Settings > Backup and import > Daily backups > **Test latest backup now** unpacks the newest daily file and restores it in a trial run that is always undone, so nothing changes. The same test runs after each daily backup and sends a notification if it fails. It says nothing about your copies elsewhere; the rehearsal does.
