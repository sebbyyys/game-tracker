/** The "Sync Steam" buttons. None of them shows unless the server can sync from Steam (never in the demo). */
import { RefreshCw } from "lucide-react";
import { useGameSyncing, useSteamReady, useSteamSyncAll, useSteamSyncGame, useSyncingAll } from "../../lib/steam-sync.ts";
import { ago } from "../achievements/sync.tsx";
import { Icon } from "../ui.tsx";
import "../../styles/steam-sync.css";

interface SyncableGame {
  id: number;
  title: string;
  steamAppId?: number | null;
}

/** Page head: play time, wishlist and achievements. Icon and words on a wide screen, the icon alone on a phone. */
export function SyncAllButton() {
  const { ready } = useSteamReady();
  const busy = useSyncingAll();
  const sync = useSteamSyncAll();
  if (!ready) return null;
  return (
    <button type="button" className={`btn ss-all${busy ? " is-syncing" : ""}`} aria-label="Sync Steam" aria-disabled={busy || undefined} title="Read play time, wishlist and achievements from Steam now" onClick={() => void sync()}>
      <Icon icon={RefreshCw} />
      <span className="ss-label">{busy ? "Syncing…" : "Sync Steam"}</span>
    </button>
  );
}

/** Game details, top right: the one place for it in every status and layout. */
export function SyncGameButton({ game, syncedAt }: { game: SyncableGame; syncedAt: string | null | undefined }) {
  const { ready } = useSteamReady();
  const busy = useGameSyncing(game.id);
  const sync = useSteamSyncGame();
  if (!ready || game.steamAppId == null) return null;
  const last = syncedAt ? `Last synced ${ago(syncedAt)}.` : "Not synced yet.";
  return (
    <button type="button" className={`ibtn2 dw-sync${busy ? " is-syncing" : ""}`} aria-label="Sync Steam" aria-disabled={busy || undefined} title={`Read play time, achievements and details from Steam now. ${last}`} onClick={() => void sync(game.id)}>
      <Icon icon={RefreshCw} />
      <span className="ss-label">{busy ? "Syncing…" : "Sync Steam"}</span>
    </button>
  );
}

/** The mark in a "from Steam" line: a small button that syncs the game when the server can, else just the mark (or, `buttonOnly`, nothing). */
export function SyncedMark({ game, size = 14, buttonOnly }: { game: SyncableGame; size?: number; buttonOnly?: boolean }) {
  const { ready } = useSteamReady();
  const busy = useGameSyncing(game.id);
  const sync = useSteamSyncGame();
  if (!ready || game.steamAppId == null) return buttonOnly ? null : <Icon icon={RefreshCw} size={size} />;
  return (
    <button type="button" className={`ss-mini${busy ? " is-syncing" : ""}`} aria-label={`Sync ${game.title} from Steam`} aria-disabled={busy || undefined} title="Sync from Steam now" onClick={() => void sync(game.id)}>
      <Icon icon={RefreshCw} size={size} />
    </button>
  );
}
