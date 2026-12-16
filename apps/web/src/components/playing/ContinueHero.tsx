import { Pencil } from "lucide-react";
import { formatDuration } from "@gt/core";
import { lastPlayedText } from "../../lib/dates.ts";
import { useGameDrawer } from "../../router.tsx";
import { AddTime } from "../actions/AddTime.tsx";
import { GameArt, Icon } from "../ui.tsx";
import { ofLine } from "./layoutBits.tsx";
import { Bar, TimeLeft, type PlayingItem } from "./parts.tsx";
import { FactList, LinkIcons, useFacts } from "./facts.tsx";

/**
 * "Pick up where you left off": the game you played most recently, large, with one-tap time, and on the right what else is known about it (lengths, Steam time, achievements, dates).
 * With Show time left off it shows only time played and last played, no target figures or progress bar.
 */
export function ContinueHero({ item, today, showLeft, onEdit }: { item: PlayingItem; today: string; showLeft: boolean; onEdit: () => void }) {
  const r = item.row;
  const drawer = useGameDrawer();
  const frac = r.progress ?? 0;
  const f = useFacts(item);
  const ongoing = item.game.ongoing;
  showLeft = showLeft && !ongoing;
  return (
    <section className="hero" aria-label={`Continue ${r.title}`}>
      <button type="button" className="hero-art" tabIndex={-1} aria-hidden="true" onClick={() => drawer.open(r.gameId)}>
        <GameArt game={item.game} w={420} style={{ width: "100%" }} />
      </button>
      <div className="hero-body">
        <p className="hero-kicker">Continue playing</p>
        <h2 className="hero-title">
          <button type="button" onClick={() => drawer.open(r.gameId)}>
            {r.title}
          </button>
        </h2>
        <p className="hero-line">
          <b>{formatDuration(r.playedMin)}</b> played, last played {lastPlayedText(r, today)}
        </p>
        {showLeft ? (
          <div className="hero-prog">
            <Bar title={r.title} frac={frac} pct={Math.round(frac * 100)} />
            <span>
              {ofLine(r)}
              {r.hoursLeftMin != null ? (
                <>
                  , <TimeLeft minutes={r.hoursLeftMin} /> left
                </>
              ) : null}
            </span>
          </div>
        ) : null}
        <div className="hero-act">
          <AddTime playthroughId={r.playthroughId} title={r.title} compact />
          <button type="button" className="btn ghost" onClick={onEdit}>
            <Icon icon={Pencil} /> Edit
          </button>
        </div>
      </div>
      <aside className="hero-side" aria-label={`About ${r.title}`}>
        <FactList item={item} f={f} today={today} />
        <LinkIcons f={f} title={r.title} />
      </aside>
    </section>
  );
}
