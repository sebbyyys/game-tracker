import { useSettings } from "../../../lib/queries.ts";
import { useEnrichSources } from "../../../lib/sources.ts";
import { steamSynced } from "../../dashboard/leftOff.ts";
import type { PlayingItem } from "../../playing/parts.tsx";

/** Does Steam fill in this game's time, so there is nothing to type? */
export function useSynced(item: PlayingItem | undefined): boolean {
  const settings = useSettings().data;
  const sources = useEnrichSources();
  return !!item && steamSynced({ source: item.row.playedSource, game: item.game, mode: settings?.steam.playtimeSync, configured: !!sources.data?.steam });
}
