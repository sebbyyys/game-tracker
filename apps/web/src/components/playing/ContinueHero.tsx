import { Pencil } from "lucide-react";
import { useGameDrawer } from "../../router.tsx";
import { GameArt, Icon } from "../ui.tsx";
import type { PlayingItem } from "./parts.tsx";
import { FactList, HeroStats, LinkIcons, useFacts } from "./facts.tsx";

/**
 * "Pick up where you left off": the game you played most recently, large, with its game time, progress, last played and achievements, and on the right what else is known about it (lengths, genre, dates).
 * With Show time left off it leaves out the progress figures.
 */
export function ContinueHero({ item, today, showLeft, onEdit }: { item: PlayingItem; today: string; showLeft: boolean; onEdit: () => void }) {
  const r = item.row;
  const drawer = useGameDrawer();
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
        <HeroStats item={item} f={f} today={today} showLeft={showLeft} />
        <div className="hero-act">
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
