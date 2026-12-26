# Game Tracker: hand-over

How to run the tracker on your Proxmox LXC against your existing Postgres container, behind your reverse proxy on a subdomain. The app joins the external Docker network `proxy`, the same one the proxy and Postgres are on. Every command is in order, and a checklist at the end confirms it all works.

This folder (`deploy/`) holds what goes on the LXC:

| File | What it is |
|---|---|
| `docker-compose.yml` | Runs the published image on the `proxy` network. Nothing in it needs editing. |
| `.env.template` | Your settings. Copy it to `.env` on the LXC and fill in the lines marked **Required**. |
| `HANDOVER.md` | This guide. |

The examples use `/mnt/data/stacks/game-tracker` on the LXC, `192.168.1.20` for the LXC and `games.example.lan` for the subdomain. Swap in your own.

The tracker doesn't use Redis. Sessions and rate limits live in Postgres.

---

## 1. Prepare the LXC

On the **Proxmox host**, Docker inside an unprivileged LXC needs nesting and keyctl:

```bash
pct set <CTID> --features nesting=1,keyctl=1
```

Restart the container. Then, **inside the LXC**, install Docker Engine with the compose plugin (Docker's convenience script, or your distro's `docker-ce` packages). Check that it works:

```bash
docker compose version
```

---

## 2. Create the database

Use the existing `postgres` container. Open `psql` in it as an admin (use your admin user's name):

```bash
docker exec -it postgres psql -U <admin user>
```

Then run the following. Choose your own password; a hex one (`openssl rand -hex 16`) avoids URL-escaping.

```sql
CREATE ROLE game_tracker LOGIN PASSWORD 'your-db-password';
```

```sql
CREATE DATABASE game_tracker OWNER game_tracker;
```

Only create the `game_tracker` role and database. Don't touch other roles or databases on that server.

Postgres must be on the `proxy` network (check with `docker network inspect proxy`). The app reaches it as `postgres:5432`, so `pg_hba.conf` needs no change.

The app creates and upgrades its own tables on every start.

---

## 3. Get the image

Every push to `main` is built by GitHub and published as `ghcr.io/sebbyyys/game-tracker:latest`, so nothing needs building on the LXC. Check **Actions → Image** on the repo for a green run first.

The repo is private, so the package is too. Log the LXC in to the registry once:

1. On GitHub: Settings → Developer settings → Personal access tokens → **Tokens (classic)** → generate one with only the **`read:packages`** scope.
2. On the LXC:

```bash
docker login ghcr.io -u sebbyyys
```

Paste the token as the password. Docker stores it for later pulls.

Then pull the image:

```bash
docker pull ghcr.io/sebbyyys/game-tracker:latest
```

(To skip the login, open the package's page on GitHub → Package settings → Change visibility → Public. The image holds only the app, no data, but it's still your call.)

**No internet on the LXC, or you'd rather not use GitHub?** Build locally instead: `docker build -t ghcr.io/sebbyyys/game-tracker:latest .` in a checkout of the repo (or `docker save | gzip` here and `docker load` there), then add `GT_IMAGE=game-tracker` and `GT_PULL_POLICY=never` to `.env` so compose uses that image without pulling. (Tag it with `docker tag` if you named it differently, and keep `GT_IMAGE_TAG` in step.)

---

## 4. Configure

Copy this folder's `docker-compose.yml` and the settings template (as `.env`) to the LXC:

```bash
scp deploy/docker-compose.yml root@192.168.1.20:/mnt/data/stacks/game-tracker/
```

```bash
scp deploy/.env.template root@192.168.1.20:/mnt/data/stacks/game-tracker/.env
```

On the LXC, create the data folder, owned by the container's user. It must exist before the first start, because the compose file bind-mounts it:

```bash
mkdir -p /mnt/data/stacks/game-tracker/data && chown -R 1000:1000 /mnt/data/stacks/game-tracker/data && chmod 600 /mnt/data/stacks/game-tracker/.env
```

Make the password hash. It asks for the password twice and prints a line:

```bash
docker run --rm -it ghcr.io/sebbyyys/game-tracker:latest node cli.js hash-password
```

Make an API token for Hermes:

```bash
openssl rand -hex 32
```

Edit the settings:

```bash
nano /mnt/data/stacks/game-tracker/.env
```

- **`DATABASE_URL`**: `postgres://game_tracker:your-db-password@postgres:5432/game_tracker` (`postgres` is the container's name on the `proxy` network)
- **`APP_PASSWORD_HASH`**: the printed hash, **in single quotes** (`APP_PASSWORD_HASH='scrypt$…'`).
- **`API_TOKEN`**: the token from `openssl`.
- **`TRUST_PROXY=true`** is already set, which is right behind your reverse proxy.
- Optional: `STEAM_API_KEY` and `STEAM_ID` for Settings → Steam (see the comments in the file).

---

## 5. Start

```bash
cd /mnt/data/stacks/game-tracker && docker compose up -d
```

```bash
docker compose logs app
```

You should see `Database connected and migrations applied.` and `Listening on http://0.0.0.0:8080`. If a setting is wrong, the log says which one and how to fix it. Fix it in `.env`, then run `docker compose up -d` again.

No port is published on the LXC, so check health from Docker:

```bash
docker compose ps
```

After a minute the container shows as `healthy`. You can also run the check by hand; it exits 0 once the database answers:

```bash
docker exec game-tracker node healthcheck.mjs
```

Or, once the proxy is set up, open `https://games.example.lan/healthz`; it returns `{"status":"ok",…}`.

On first start the tracker adds a few example games so you can look around. The import in step 7 replaces them.

---

## 6. Reverse proxy

Forward the subdomain to `http://game-tracker:8080`. Your reverse proxy container must be on the `proxy` network, which it already is. There are no websockets. Imports upload up to 25 MB and restores up to 300 MB, so allow that body size.

Caddy:

```caddyfile
games.example.lan {
	reverse_proxy game-tracker:8080
}
```

In Nginx Proxy Manager, add a proxy host to `game-tracker` port `8080` (scheme `http`) with SSL on. Under Advanced, add:

```
client_max_body_size 300m;
```

Open `https://games.example.lan` and sign in with your password.

---

## 7. Import your data

Settings → Import → *seed-data.json*: choose your `seed-data.json`, pick **Replace** and tick **Include settings**. The dry run shows the counts first. Confirm, and you should have **111 backlog / 4 playing / 32 completed**.

It also lists one near-duplicate, "God of War Ragnarok" vs "God of War: Ragnarök". Merge or delete one in the Backlog.

Art and Backloggd links then fill in by themselves over the next few minutes. Steam may ask the app to slow down part-way through; it pauses for five minutes and carries on. Settings → Art and links shows the progress.

---

## 8. Hermes

- API reference: `https://games.example.lan/api/docs`. Spec: `/api/openapi.json`.
- Send `Authorization: Bearer <API_TOKEN>` with every request.
- The Lookup queue: `GET /api/lookup?status=Pending`, then `POST /api/lookup/{id}/fill` with the HowLongToBeat times and `hltbUrl`. The README's *Lookup workflow* has a full example.
- To backfill HowLongToBeat links on existing games: `GET /api/games?missing=hltbUrl`, then `PATCH /api/games/{id}` with `{"hltbUrl": "…"}`.

Quick test from any machine:

```bash
curl -fsS -H "Authorization: Bearer $API_TOKEN" https://games.example.lan/api/stats | head -c 300
```

---

## 9. On your phone

Open the site in your phone's browser, sign in, then:
- Android/Chrome: menu → **Add to Home screen**.
- iPhone/Safari: Share → **Add to Home Screen**.

It opens full screen with its own icon. Logging time is two taps from Now playing.

---

## 10. Checklist

- [ ] `docker compose ps` shows `game-tracker` as **healthy**.
- [ ] `https://games.example.lan` loads over HTTPS and asks for the password. A wrong password is refused.
- [ ] After the import, the sidebar shows Backlog **111**, Now playing **4**, Completed **32**.
- [ ] Dashboard: backlog main time **2,118h 53m**, average score **8.9**.
- [ ] Add 30m to a game in Now playing: the toast appears, **Undo** reverts it.
- [ ] A game's banner art shows when you open it (give the art lookup a few minutes after the import).
- [ ] Settings → Backup → **Download backup** gives a `.json` file.
- [ ] Settings → **Back up now**, then `ls /mnt/data/stacks/game-tracker/data/backups` shows today's `.json.gz`.
- [ ] Tomorrow after 03:30 there's a new file in `data/backups` without you doing anything.
- [ ] The Hermes `curl` above returns JSON; without the token it returns 401.
- [ ] `https://games.example.lan/api/docs` loads.
- [ ] Optional: Settings → Steam → **Check my Steam library** shows a preview (needs the Steam lines in `.env`).
- [ ] Your Proxmox backup job includes this LXC, or you copy `data/backups/` elsewhere.

---

## Updating later

1. Download a backup first (Settings → Backup), or check that `data/backups` has today's file.
2. Pull the newest image and restart on it. Database changes apply automatically on start:

```bash
cd /mnt/data/stacks/game-tracker && docker compose pull && docker compose up -d
```

```bash
docker image prune -f
```

`docker compose logs app` should show `Database connected and migrations applied.`

**Rolling back:** set `GT_IMAGE_TAG` in `.env` to an older version tag (listed on the package page, e.g. `2026.12.13-abc1234`), then `docker compose up -d`. Restore a backup too if the newer version had changed your data.

## Restoring

Settings → Backup → **Restore from file** with an *Export everything* `.zip`, or any `.json` or `.json.gz` backup. It replaces everything, which is why it asks first. Only the ZIP brings your own pictures back; art from the web comes back from `data/art`, or is downloaded again.

## When something's wrong

| You see | Do this |
|---|---|
| `Configuration problem:` in the logs | The next lines name the setting. Fix `.env`, then `docker compose up -d`. |
| `Database not reachable yet…` repeating | The host in `DATABASE_URL` must be `postgres`, and that container must be on the `proxy` network. Check with `docker network inspect proxy`. |
| `password authentication failed` | The password in `DATABASE_URL` doesn't match the role. Percent-encode symbols, or use a hex password. |
| `EACCES` on `/data` | `chown -R 1000:1000 /mnt/data/stacks/game-tracker/data` |
| `network proxy declared as external, but could not be found` | The `proxy` network is missing on this host. Check `docker network ls`; the proxy and Postgres stacks normally create it. |
| Signed out straight after signing in | You're on plain `http://` with `COOKIE_SECURE=true`. Leave it on `auto`, or use the HTTPS address. |
| Imports fail with "too large" through the proxy | Raise the proxy's body limit to 300 MB. |
| No art appears | Settings → Art and links shows whether lookups are paused or failing. `ENRICH=off` turns them off. |
