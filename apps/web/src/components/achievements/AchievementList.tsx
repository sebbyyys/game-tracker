import { Check, Gem, Lock, MoreHorizontal } from "lucide-react";
import { memo, type CSSProperties } from "react";
import { formatPercent, isRare } from "@gt/core";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { Icon } from "../ui.tsx";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { today } from "./AchievementDialog.tsx";
import { AchIcon } from "./AchIcon.tsx";

export interface AchGroup {
  gameId: number;
  game: ArtGame;
  items: Achievement[];
  unlocked: number;
  rare: number;
}

const Row = memo(function Row({ a, isSel, onSelect, onToggle, onEdit, onMenu }: { a: Achievement; isSel: boolean; onSelect: (id: number) => void; onToggle: (a: Achievement) => void; onEdit: (a: Achievement) => void; onMenu: (a: Achievement, anchor: HTMLElement) => void }) {
  const on = a.status === "Unlocked";
  const rare = isRare(a);
  return (
    <li
      data-id={a.id}
      onKeyDown={(e) => {
        if (e.key === "x" && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          onSelect(a.id);
        }
      }}
      className={`ach-row${isSel ? " sel" : ""}${on ? " on" : " locked"}${rare ? " rare" : ""}${a.hasIcon ? " has-ico" : ""}`}>
      <input type="checkbox" className="cb ach-chk" checked={isSel} onChange={() => onSelect(a.id)} aria-label={`Select ${a.name}`} />
      <button
        type="button"
        className="ach-badge"
        aria-pressed={on}
        aria-label={`${a.name}: ${a.status}. ${on ? "Lock it again" : "Mark as unlocked"}`}
        onClick={() => onToggle(a)}
      >
        <Icon icon={on ? Check : Lock} />
      </button>
      <AchIcon a={a} />
      <button type="button" className="ach-name" title={a.description ?? undefined} onClick={() => onEdit(a)}>
        <span className="t">
          {a.name}
          {a.type !== "Base" ? <em>{a.type}</em> : null}
        </span>
        {a.description ? <span className="d">{a.description}</span> : null}
      </button>
      <span className="ach-when">{a.unlockedOn ? shortDate(a.unlockedOn, today()) : null}</span>
      <span className="ach-rar" title={a.rarityPct == null ? "Rarity unknown" : `${a.rarityPct}% of players have this`}>
        {a.rarityPct == null ? (
          <span className="dash">—</span>
        ) : (
          <>
            <span className="ach-rbar" aria-hidden="true"><i style={{ width: `${Math.max(2, Math.min(100, a.rarityPct))}%` }} /></span>
            <span className="ach-pct">
              {rare ? <Icon icon={Gem} label="Rare" /> : null}
              {formatPercent(a.rarityPct / 100, 1)}
            </span>
          </>
        )}
      </span>
      <button type="button" className="ibtn2" aria-label={`Actions for ${a.name}`} aria-haspopup="menu" onClick={(e) => onMenu(a, e.currentTarget)}>
        <Icon icon={MoreHorizontal} />
      </button>
    </li>
  );
});

/** One block per game: art, progress, then its achievements. Locked ones are dimmed with a lock; rare ones (under 5%) get a gem and a gold tint. */
export function AchievementList({ groups, title, selected, onSelect, onOpenGame, onToggle, onEdit, onMenu }: { selected: ReadonlySet<number>; onSelect: (id: number) => void; groups: AchGroup[]; title: (id: number) => string; onOpenGame: (id: number) => void; onToggle: (a: Achievement) => void; onEdit: (a: Achievement) => void; onMenu: (a: Achievement, anchor: HTMLElement) => void }) {
  return (
    <div className="ach-groups">
      {groups.map((g) => {
        const pct = g.items.length ? g.unlocked / g.items.length : 0;
        const done = g.unlocked === g.items.length && g.items.length > 0;
        return (
          <section key={g.gameId} className="pn ach-group flush" aria-label={`${title(g.gameId)} achievements`}>
            <header className="ach-ghead">
              <GameArt game={g.game} />
              <div className="ach-gt">
                <button type="button" className="rowlink" onClick={() => onOpenGame(g.gameId)}>{title(g.gameId)}</button>
                <span className="ach-gsub">
                  {g.unlocked} of {g.items.length} unlocked
                  {g.rare > 0 ? <span className="ach-rare-n"><Icon icon={Gem} />{g.rare} rare</span> : null}
                </span>
              </div>
              <span className={`ach-bar${done ? " done" : ""}`} role="progressbar" aria-label={`${title(g.gameId)} progress`} aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
                <i className="grow-x" style={{ "--p": pct } as CSSProperties} />
              </span>
              <span className="ach-gpct">{done ? <Icon icon={Check} label="Complete" /> : formatPercent(pct)}</span>
            </header>
            <ul className="ach-list">
              {g.items.map((a) => (
                <Row key={a.id} a={a} isSel={selected.has(a.id)} onSelect={onSelect} onToggle={onToggle} onEdit={onEdit} onMenu={onMenu} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
