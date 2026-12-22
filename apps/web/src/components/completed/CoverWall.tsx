import { useQuery } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { useCallback, useState } from "react";
import { buildRuns, formatDuration } from "@gt/core";
import { api, BASE } from "../../lib/api.ts";
import { artUrl, initials } from "../../lib/art.ts";
import { shortDate } from "../../lib/dates.ts";
import { keys } from "../../lib/queries.ts";
import type { CompletedView, GameDetail } from "../../lib/types.ts";
import { Icon } from "../ui.tsx";
import { isSteamHeader } from "./wall.ts";

type Item = CompletedView["rows"][number];

/**
 * A game's picture in a portrait box. A wide picture sits on a blurred copy of itself; a game without one gets its title
 * on the plain fallback tile. When the cached picture is Steam's header and lookups are on, Steam's tall cover replaces
 * it once it has loaded (any other picture, such as your own cover, stays).
 */
function CoverArt({ game, portraits }: { game: Item["game"]; portraits: boolean }) {
  const kind = game.artKinds.includes("header") ? "header" : game.artKinds.includes("hero") ? "hero" : null;
  const src = kind ? artUrl(game, kind) : null;
  const [pic, setPic] = useState<{ src: string; wide: boolean; steam: boolean } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tall, setTall] = useState<"on" | "none" | null>(null);
  const measure = useCallback((img: HTMLImageElement, url: string) => setPic({ src: url, wide: img.naturalWidth > img.naturalHeight, steam: isSteamHeader(img.naturalWidth, img.naturalHeight) }), []);
  // An image that finished before React attached onLoad never fires it.
  const ref = useCallback(
    (el: HTMLImageElement | null) => {
      if (el?.complete && el.naturalWidth > 0 && src) measure(el, src);
    },
    [src, measure],
  );

  if (!src || failed === src)
    return (
      <span className="gart cw-none" data-art="none">
        <span className="cw-mono" aria-hidden="true">
          {initials(game.title)}
        </span>
        <span className="cw-name">{game.title}</span>
      </span>
    );
  const loaded = pic?.src === src ? pic : null;
  const upgrade = portraits && loaded?.steam === true && game.steamAppId != null && tall !== "none";
  const covered = upgrade && tall === "on";
  const wide = loaded?.wide === true && !covered;
  return (
    <span className="cw-img" data-wide={wide ? "" : undefined}>
      {wide ? <img className="cw-bg" src={src} alt="" decoding="async" /> : null}
      <img ref={ref} key={src} className={loaded ? "cw-pic on" : "cw-pic"} src={src} alt="" loading="lazy" decoding="async" onLoad={(e) => measure(e.currentTarget, src)} onError={() => setFailed(src)} />
      {upgrade ? <img className={covered ? "cw-tall on" : "cw-tall"} src={`${BASE}/api/gameinfo/steam-cover/${game.steamAppId}`} alt="" loading="lazy" decoding="async" onLoad={() => setTall("on")} onError={() => setTall("none")} /> : null}
    </span>
  );
}

/** Which run of the game this completion was, named as in the drawer. Loaded only while the card is hovered or focused. */
function RunLine({ gameId, completion, peek }: { gameId: number; completion: NonNullable<Item["completion"]>; peek: boolean }) {
  const q = useQuery({ queryKey: keys.game(gameId), queryFn: () => api<GameDetail>(`/api/games/${gameId}`), enabled: peek });
  if (!q.data) return null;
  const runs = buildRuns(q.data.game, q.data.playthroughs, q.data.completions);
  const run = runs.find((r) => r.completionId === completion.id) ?? runs.find((r) => r.playthroughId !== null && r.playthroughId === completion.playthroughId);
  return run ? <span>{run.label}</span> : null;
}

/** The inside of one card of the wall: the cover, its score and 100% mark, and the details shown on hover and focus. */
export function CoverCard({ item, today, portraits, peek, detailsId }: { item: Item; today: string; portraits: boolean; peek: boolean; detailsId: string }) {
  const { game, row, completion } = item;
  const [seen, setSeen] = useState(false);
  if (peek && !seen) setSeen(true);
  return (
    <>
      <span className="cw-art">
        <CoverArt game={game} portraits={portraits} />
        <span className="cw-info">
          <span className="cw-info-t">{game.title}</span>
          <span className="cw-more" id={detailsId}>
            <span>{row ? `Finished ${shortDate(row.completedOn, today)}` : "No completion record"}</span>
            {row ? <span>{row.playedMin == null ? "Hours not logged" : `${formatDuration(row.playedMin)} played`}</span> : null}
            {seen && completion ? <RunLine gameId={game.id} completion={completion} peek={peek} /> : null}
          </span>
        </span>
        {row?.hundredPercent ? (
          <span className="cw-mark cw-100" title="Finished at 100%">
            100%
          </span>
        ) : null}
        {row?.score != null ? (
          <span className="cw-mark cw-score">
            <Icon icon={Star} size={11} />
            {row.score}
          </span>
        ) : null}
      </span>
      <span className="cw-cap">{game.title}</span>
    </>
  );
}

/** A year's heading: the year, how many games and the hours logged on them. */
export function WallHeading({ title, summary }: { title: string; summary: string }) {
  return (
    <h2 className="cw-year">
      {title} <span className="cw-sum">{summary}</span>
    </h2>
  );
}
