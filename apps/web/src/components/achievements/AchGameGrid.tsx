import { Check, ExternalLink, Lock } from "lucide-react";
import { useId, type CSSProperties } from "react";
import { CoverArt } from "../completed/CoverWall.tsx";
import type { ArtGame } from "../GameArt.tsx";
import { Icon, IconButton } from "../ui.tsx";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { today } from "./AchievementDialog.tsx";
import { AchIcon } from "./AchIcon.tsx";
import type { GameProgress } from "./achSections.ts";
import { AchievementsIcon, RareIcon } from "../icons/OwnIcon.tsx";
import "../../styles/completed.css";

export interface AchCard extends GameProgress {
  game: ArtGame;
  title: string;
  /** The last few unlocked, newest first. */
  latest: Achievement[];
}

function Card({ c, portraits, onOpen, onOpenGame }: { c: AchCard; portraits: boolean; onOpen: (id: number) => void; onOpenGame: (id: number) => void }) {
  const sub = useId();
  const share = c.total ? c.unlocked / c.total : 0;
  return (
    <li className={`ach-card${c.done ? " done" : ""}`} data-game-id={c.gameId}>
      <span className="cw-art ach-card-art">
        <CoverArt game={c.game} portraits={portraits} />
      </span>
      <div className="ach-card-body">
        <button type="button" className="ach-card-open" aria-describedby={sub} onClick={() => onOpen(c.gameId)}>
          <span>{c.title}</span>
        </button>
        <span id={sub} className="ach-card-prog">
          {c.notLoaded ? (
            <>
              <span className="num">{c.unlocked} unlocked</span>
              <span className="ach-noload">Locked ones not loaded yet</span>
            </>
          ) : (
            <>
              <span className="num">
                {c.unlocked} of {c.total}
                <span className="sr-only"> unlocked</span>
              </span>
              {c.done ? (
                <span className="ach-alldone"><Icon icon={Check} size={13} />All done</span>
              ) : (
                <span className="ach-card-pct num">{Math.min(99, Math.round(share * 100))}%</span>
              )}
            </>
          )}
        </span>
        {c.notLoaded ? null : (
          <span className={`ach-bar${c.done ? " done" : ""}`} aria-hidden="true">
            <i style={{ "--p": share, width: `${share * 100}%` } as CSSProperties} />
          </span>
        )}
        <span className="ach-card-meta">
          {c.rare > 0 ? <span className="ach-card-rare"><Icon icon={RareIcon} small />{c.rare} rare</span> : null}
          <span>{c.lastUnlocked ? `Last ${shortDate(c.lastUnlocked, today())}` : c.unlocked ? "No unlock date" : "Nothing unlocked yet"}</span>
        </span>
        {c.latest.length > 0 ? (
          <ul className="ach-card-icons" aria-label="Latest unlocked">
            {c.latest.map((a) => (
              <li key={a.id} title={a.name}>
                {a.hasIcon ? <AchIcon a={a} size={26} /> : <span className="ach-ph" aria-hidden="true"><Icon icon={a.status === "Unlocked" ? AchievementsIcon : Lock} size={13} /></span>}
                <span className="sr-only">{a.name}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <IconButton icon={ExternalLink} label={`Open game: ${c.title}`} className="ach-card-game" onClick={() => onOpenGame(c.gameId)} />
    </li>
  );
}

/** A card a game: cover, progress and the last few unlocks. The card opens the game in One game; the small button its window. */
export function AchGameGrid({ cards, portraits, onOpen, onOpenGame }: { cards: AchCard[]; portraits: boolean; onOpen: (id: number) => void; onOpenGame: (id: number) => void }) {
  return (
    <ul className="ach-cards">
      {cards.map((c) => (
        <Card key={c.gameId} c={c} portraits={portraits} onOpen={onOpen} onOpenGame={onOpenGame} />
      ))}
    </ul>
  );
}
