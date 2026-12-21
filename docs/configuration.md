# Configuration reference

Back to the [README](../README.md).

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | (required) | `postgres://user:pass@host:5432/db`; with `deploy/`: `postgres://game_tracker:<password>@postgres:5432/game_tracker` |
| `PORT` / `HOST_PORT` | `8080` | Port inside the container and on the host (`HOST_PORT` only if you publish a port; `deploy/` doesn't) |
| `TZ` | `Europe/London` | Time zone for "today", stats and the backup time |
| `DATA_DIR` | `/data` | Data folder in the container; backups go to `$DATA_DIR/backups` |
| `AUTH_MODE` | `password` | `password` or `none` |
| `APP_USERNAME` | `admin` | Username of the first account (only used while there are no accounts) |
| `APP_PASSWORD` / `APP_PASSWORD_HASH` | | Password of the first account, plain or scrypt hash (hash preferred); ignored once the account exists |
| `SESSION_DAYS` | `30` | How long a sign-in lasts |
| `API_TOKEN` | | Bearer token for the API; empty means the API needs a browser session |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-*` from your reverse proxy |
| `COOKIE_SECURE` | `auto` | `auto` (when the request is HTTPS), `true` or `false` |
| `BASE_PATH` | (empty) | Set only when serving under a subpath, e.g. `/games` |
| `BACKUP_TIME` / `BACKUP_KEEP` | `03:30` / `14` | Daily backup time and how many to keep |
| `ENRICH` | `on` | `on`: look up Steam art and Backloggd links for new games (server side). `off`: no outside requests at all |
| `STEAMGRIDDB_API_KEY` | | Optional. Art from SteamGridDB for games Steam can't match. Get a free key at steamgriddb.com: sign in, then Preferences → API |
| `IGDB_CLIENT_ID` / `IGDB_CLIENT_SECRET` | | Optional. Turns on the Add game search, wishlist search and the IGDB art fallback. Free: create an application at dev.twitch.tv/console (set OAuth redirect to `http://localhost`, category "Application Integration"), then copy the Client ID and generate a Client Secret |
| `ITAD_API_KEY` | | Optional. IsThereAnyDeal prices for the wishlist. Free: register an app at isthereanydeal.com/apps/my/ and copy its API key |
| `GGDEALS_API_KEY` | | Optional. GG.deals prices, including key shops such as CDKeys and Kinguin. Free: sign in at gg.deals and create a key at gg.deals/api/ |
| `NTFY_URL` / `NTFY_TOKEN` | | Optional. Send price-drop and launch-day notifications to an ntfy topic (e.g. `https://ntfy.sh/your-topic`; `http://` is fine for ntfy on your LAN). The token is only for topics that need a login |
| `DISCORD_WEBHOOK_URL` | | Optional. Send the same notifications to a Discord channel (https webhook URL) |
| `APP_URL` | | Optional. The public address of this app, so links in notifications open it, e.g. `https://games.example.com` |
| `MC_STATS_DIR` | | Optional. A Minecraft server's `world/stats` folder, mounted read-only; players' play time is read hourly. See [time-sources.md](time-sources.md) |
| `STEAM_API_KEY` / `STEAM_ID` | | Turn on Settings → Steam (library and achievement import). See [import.md](import.md) |
| `PUID` / `PGID` | `1000` | Container user; must own the data folder (`./data`, or `/mnt/data/stacks/game-tracker/data` with `deploy/`) |
