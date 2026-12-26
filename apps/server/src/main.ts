import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { todayIn } from "@gt/core";
import { createApp } from "./app.ts";
import { compression } from "./http/compress.ts";
import { serveWebApp } from "./http/static.ts";
import { purgeExpiredSessions } from "./auth/sessions.ts";
import { ensureUsers } from "./auth/users.ts";
import { startBackupScheduler } from "./backup/scheduler.ts";
import { runBackupCheck } from "./backup/verify.ts";
import { connect } from "./db/client.ts";
import { sortCustomArt } from "./enrich/art-slots.ts";
import { Enricher } from "./enrich/enricher.ts";
import { detailsFor, DetailsFiller, registerDetails } from "./enrich/details.ts";
import { CompatChecker, registerCompat } from "./enrich/compat.ts";
import { AchievementSync, registerSync } from "./achievements/steam-sync.ts";
import { SteamSync, registerSteamSync } from "./steam/sync.ts";
import { SteamImporter } from "./import/steam.ts";
import { loadEnv } from "./env.ts";
import { startPriceScheduler } from "./backup/price-scheduler.ts";
import { createWishlist, keysFromEnv } from "./wishlist/index.ts";
import { Notifier, notifierConfigFromEnv } from "./notify/notifier.ts";
import { startNudgeScheduler } from "./notify/nudges.ts";
import { startAnnouncer } from "./notify/announcer.ts";
import { startReleaseScheduler } from "./notify/releases.ts";
import { serverSyncsSteam } from "./time/counting.ts";
import { startMinecraftScheduler } from "./time/minecraft.ts";
import { seedExamplesIfEmpty } from "./import/examples.ts";

const VERSION = process.env.APP_VERSION ?? "dev";

/** Locate the built web UI: STATIC_DIR, next to the bundle (dist/public), or the dev build in apps/web/dist. */
function findStaticDir(configured?: string): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [configured, join(here, "public"), resolve(here, "../../web/dist")].filter(Boolean) as string[];
  return candidates.find((d) => existsSync(join(d, "index.html"))) ?? null;
}

async function main() {
  const env = loadEnv();
  const log = (msg: string) => console.log(`[game-tracker] ${msg}`);

  const handle = await connect(env.DATABASE_URL);
  log("Database connected and migrations applied.");
  if (await seedExamplesIfEmpty(handle.db)) log("First start: added a few example games. Import your data from Settings.");
  // Covers from before there were two picture slots are sorted into cover or banner (only the database changes).
  const sorted = await sortCustomArt(handle.db, env.DATA_DIR).catch((e) => (log(`Sorting custom covers failed: ${(e as Error).message}`), 0));
  if (sorted) log(`Sorted ${sorted} custom cover${sorted === 1 ? "" : "s"} into the cover or banner slot.`);
  await ensureUsers(handle.db, env, log);
  await purgeExpiredSessions(handle.db);

  const backupDir = join(env.DATA_DIR, "backups");
  await mkdir(backupDir, { recursive: true }).catch((e) => log(`Can't create ${backupDir}: ${(e as Error).message}`));
  let notifierForChecks: Notifier | undefined; // set below; the first backup can finish before then
  const scheduler = startBackupScheduler({
    db: handle.db,
    dir: backupDir,
    keep: env.BACKUP_KEEP,
    timeZone: env.TZ,
    at: env.BACKUP_TIME,
    afterBackup: async (file, expected) => {
      const c = await runBackupCheck(handle.db, file, { expected, notifier: notifierForChecks });
      log(`Backup restore test ${c.status}: ${c.detail}`);
    },
  });

  let enricher: Enricher | undefined;
  if (env.ENRICH) {
    // Art, then details, then Linux compatibility: each finished lookup kicks the next.
    enricher = new Enricher({ db: handle.db, dataDir: env.DATA_DIR, log, steamGridDbKey: env.STEAMGRIDDB_API_KEY, onDone: () => detailsFor(handle.db)?.kick() });
    const pruned = await enricher.pruneCache().catch(() => 0);
    if (pruned) log(`Removed cached art for ${pruned} Steam app${pruned === 1 ? "" : "s"} no game uses.`);
    enricher.start();
    log("Art and link lookup is on (Steam, Backloggd). Set ENRICH=off to keep the server offline.");
  } else {
    log("Art and link lookup is off (ENRICH=off).");
  }

  const steam =
    env.STEAM_API_KEY && env.STEAM_ID ? new SteamImporter(handle.db, { apiKey: env.STEAM_API_KEY, steamId: env.STEAM_ID, timeZone: env.TZ, autoSync: env.ENRICH }) : undefined;
  if (steam) log("Steam import is available (Settings → Import).");

  let achievementSync: AchievementSync | undefined;
  let compat: CompatChecker | undefined;
  if (env.ENRICH) {
    compat = new CompatChecker(handle.db, { log });
    registerCompat(handle.db, compat);
    compat.start();
    log("Linux compatibility (ProtonDB tier, Steam Deck rating) is checked for Steam games; set ENRICH=off to keep the server offline.");
  }
  if (steam && env.ENRICH) {
    achievementSync = new AchievementSync(handle.db, { apiKey: env.STEAM_API_KEY!, steamId: env.STEAM_ID!, timeZone: env.TZ }, { enabled: true, log });
    registerSync(handle.db, achievementSync);
    achievementSync.start();
    log("Steam achievements sync automatically for playing and completed games every 6 hours, and within about 10 minutes of playing for every game not switched off.");
  }

  const notifyConfig = notifierConfigFromEnv(env, (m) => log(m));
  const notifier = new Notifier({ db: handle.db, ...notifyConfig, log });
  notifierForChecks = notifier;
  const channels = notifier.channels();
  log(`Notifications: inbox on, ntfy ${channels.ntfy ? "on" : "off"}, Discord ${channels.discord ? "on" : "off"}, webhook ${channels.webhook ? "on" : "off"}.`);
  const mcScheduler = env.MC_STATS_DIR ? startMinecraftScheduler({ db: handle.db, dir: env.MC_STATS_DIR, timeZone: env.TZ, steamConfigured: serverSyncsSteam(env), log }) : null;
  if (mcScheduler) log(`Minecraft play time is read hourly from ${env.MC_STATS_DIR}.`);
  const releaseScheduler = startReleaseScheduler({ db: handle.db, notifier, timeZone: env.TZ, log });
  const nudgeScheduler = startNudgeScheduler({ db: handle.db, notifier, timeZone: env.TZ, log });
  const announcer = startAnnouncer({ db: handle.db, notifier, timeZone: env.TZ, log });

  let steamSync: SteamSync | undefined;
  const wishlist = createWishlist({ db: handle.db, notifier, dataDir: env.DATA_DIR, enabled: env.ENRICH, log, ...keysFromEnv(env) });
  enricher?.setIgdb(wishlist.igdb);
  let details: DetailsFiller | undefined;
  if (env.ENRICH) {
    details = new DetailsFiller(handle.db, {
      igdb: wishlist.igdb,
      timeZone: env.TZ,
      log,
      // A Steam app found here also needs its art (enricher) and its Linux ratings (compat).
      onSteamGame: () => {
        compat?.kick();
        enricher?.kick();
      },
    });
    registerDetails(handle.db, details);
    details.start();
    log(`Game details (year, genre, type, lengths, ids) fill in automatically from ${wishlist.igdb ? "IGDB, then " : ""}the Steam store; switch off in Settings.`);
  }
  if (steam && env.ENRICH) {
    steamSync = new SteamSync(handle.db, { apiKey: env.STEAM_API_KEY!, steamId: env.STEAM_ID!, timeZone: env.TZ }, { log, onAdded: () => { enricher?.kick(); details?.kick(); } });
    registerSteamSync(handle.db, steamSync);
    steamSync.start();
    log("Steam play time and wishlist sync automatically (every 3 hours); change what happens in Settings.");
  }
  const priceScheduler = env.ENRICH ? startPriceScheduler({ db: handle.db, refresher: wishlist.refresher, timeZone: env.TZ, log }) : null;
  if (env.ENRICH) {
    wishlist.refresher.start();
    log(`Wishlist: IGDB search ${wishlist.igdb ? "on" : "off (no IGDB keys)"}, prices from ${wishlist.prices.hasItad ? "IsThereAnyDeal" : "Steam only (no ITAD key)"}.`);
  }

  const today = () => todayIn(env.TZ);
  const api = createApp({ db: handle.db, env, ping: handle.ping, today, version: VERSION, enricher, steam, wishlist, notifier, backupNow: () => scheduler.backupNow() });

  const app = new Hono();
  app.use("*", compression()); // the injected index.html and sw.js; API responses are already handled inside `api`
  app.route("/", api as Hono);

  const staticDir = findStaticDir(env.STATIC_DIR);
  if (staticDir) {
    serveWebApp(app, { staticDir, base: env.BASE_PATH, version: VERSION, authMode: env.AUTH_MODE });
  } else {
    log("No web UI build found; serving the API only.");
  }

  const server = serve({ fetch: app.fetch, port: env.PORT, hostname: env.HOST }, (info) =>
    log(`Listening on http://${info.address}:${info.port}${env.BASE_PATH || ""} (auth: ${env.AUTH_MODE}, TZ ${env.TZ})`),
  );

  const shutdown = async (signal: string) => {
    log(`${signal} received, shutting down.`);
    scheduler.stop();
    priceScheduler?.stop();
    releaseScheduler.stop();
    nudgeScheduler.stop();
    announcer.stop();
    mcScheduler?.stop();
    achievementSync?.stop();
    steamSync?.stop();
    details?.stop();
    compat?.stop();
    void wishlist.refresher.stop();
    void enricher?.stop(); // don't wait for an in-flight download
    server.close();
    await handle.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((e) => {
  const err = e as Error & { cause?: unknown };
  console.error(`[game-tracker] ${err.message}`);
  if (err.cause) console.error(`[game-tracker] Cause: ${(err.cause as Error).message ?? String(err.cause)}`);
  process.exit(1);
});
