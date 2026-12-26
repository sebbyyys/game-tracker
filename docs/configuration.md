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
| `API_TOKEN` | | Bearer token with full access to the API; empty turns it off. For something that only reads, make a [read-only token](api.md#read-only-tokens) in the app instead |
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
| `DISCORD_WEBHOOK_URL` | | Optional. Send the same notifications to a Discord channel (https webhook URL). Posting starts and finishes there too is a switch under Settings → Notifications |
| `WEBHOOK_URL` / `WEBHOOK_SECRET` | | Optional. Tell a service of your own when a game is started or finished, see [Webhook](#webhook). `http://` is fine on your LAN. The secret signs what is sent |
| `APP_URL` | | Optional. The public address of this app, so links in notifications open it and the [calendar link](import.md#release-dates-in-your-calendar-app) starts with it, e.g. `https://games.example.com` |
| `MC_STATS_DIR` | | Optional. A Minecraft server's `world/stats` folder, mounted read-only; players' play time is read hourly. See [time-sources.md](time-sources.md) |
| `STEAM_API_KEY` / `STEAM_ID` | | Turn on Settings → Steam and launchers (library and achievement import). See [import.md](import.md) |
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` | | Optional. Turn on single sign-on (Pocket ID, Authelia, Authentik, Keycloak). The issuer is the provider's address, the one whose `/.well-known/openid-configuration` works. Both are needed. See [deploy.md](deploy.md#single-sign-on-pocket-id-authelia-authentik-keycloak) |
| `OIDC_CLIENT_SECRET` | | The client secret; leave empty for a public client (PKCE only) |
| `OIDC_REDIRECT_URL` | `<your address>/api/auth/oidc/callback` | The callback address registered at the provider. The default uses `APP_URL` when set, else the address you opened the app at |
| `OIDC_ALLOWED_EMAILS` / `OIDC_ALLOWED_GROUPS` | | Comma lists of who may sign in. **At least one is required**, or every SSO sign-in is refused. An email only counts when the provider says it is verified. Groups come from the `groups` claim |
| `OIDC_LABEL` | `Sign in with SSO` | Text of the button on the sign-in page |
| `OIDC_SCOPES` | `openid profile email groups` | Scopes asked for |
| `PASSWORD_LOGIN` | `on` | `off` hides the password form and refuses password sign-in, but only while SSO is configured. `reset-password` and the API token still work |
| `PUID` / `PGID` | `1000` | Container user; must own the data folder (`./data`, or `/mnt/data/stacks/game-tracker/data` with `deploy/`) |

## Webhook

With `WEBHOOK_URL` set, the server POSTs JSON to it when you start, finish, drop or shelve a game, or finish its story. Restart the server after changing `.env`. **Settings → Notifications → Send a test** sends an event called `test`.

- A change waits two minutes before it goes, so an Undo stops it.
- Only things dated in the last 7 days go, so filling in old games sends nothing. Going back to an earlier run counts as today.
- Several games finished, dropped or shelved at once are sent one by one.
- Adding a game that is already being played or finished, imports, restores and automatic Steam or launcher updates send nothing.
- A request that times out (10 seconds) or gets a 5xx answer is tried once more, then left. Redirects are not followed. A restart can lose what happened in its last two minutes.

The events are `game.started` (`run.resumed` is true for a run you went back to, including **Continue for 100%**), `game.story_finished` (a story day noted on a run that isn't finished yet), `game.completed`, `game.dropped`, `game.shelved` and `test`.

```json
{
  "id": "4211:p87:1773519065000",
  "event": "game.completed",
  "at": "2026-03-14T20:11:05.000Z",
  "game": { "id": 42, "title": "Hades", "platform": "PC", "steamAppId": 1145360 },
  "run": {
    "id": 87,
    "name": null,
    "startedOn": "2026-02-01",
    "endedOn": "2026-03-14",
    "playedMin": 1920,
    "storyOn": "2026-03-10",
    "storyMin": 1860,
    "score": 9,
    "hundredPercent": false,
    "resumed": false
  }
}
```

Times are minutes, and anything not known is `null` (`test` has `game` and `run` null). `id` is the same if an event arrives twice, so you can drop repeats. Review text, notes, prices and who you played with are never sent.

Each request has the header `x-gametracker-event`. With `WEBHOOK_SECRET` set (any long random text, e.g. `openssl rand -hex 32`) it also has `x-gametracker-signature: t=<unix seconds>,v1=<hex>`, the HMAC-SHA256 of `<t>.<the body as sent>`. To check it in Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

// `body` is the request body exactly as received, before JSON.parse.
export function fromGameTracker(body, signature, secret) {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signature ?? "");
  if (!match) return false;
  const [, t, mac] = match;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false; // an old request played back
  return timingSafeEqual(createHmac("sha256", secret).update(`${t}.${body}`).digest(), Buffer.from(mac, "hex"));
}
```
