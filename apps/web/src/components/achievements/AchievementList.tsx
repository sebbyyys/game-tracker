import { Check, ChevronDown, ExternalLink, GripVertical, Lock, MoreHorizontal } from "lucide-react";
import { memo, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { formatPercent, isRare } from "@gt/core";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { Icon, IconButton } from "../ui.tsx";
import { shortDate } from "../../lib/dates.ts";
import { useDragReorder } from "../../lib/useDragReorder.ts";
import type { Achievement } from "../../lib/types.ts";
import { today } from "./AchievementDialog.tsx";
import { AchIcon } from "./AchIcon.tsx";
import { HIDDEN_BY_STEAM, hiddenBySteam } from "./achOne.ts";
import type { GameProgress } from "./achSections.ts";
import { SyncGameButton } from "./sync.tsx";
import { RareIcon } from "../icons/OwnIcon.tsx";

/** A game's block: its progress (from every achievement it has) and the ones the filters leave showing. */
export interface AchGroup extends GameProgress {
  game: ArtGame & { achievementsSyncedAt?: string | null };
  items: Achievement[];
}

/** Reordering the game groups: `onMove` puts the group at `from` at position `to` (both indexes into the shown groups). */
export interface Reorder {
  onMove: (gameId: number, to: number, how: "key" | "drag") => void;
}

const Row = memo(function Row({ a, isSel, onSelect, onToggle, onEdit, onMenu }: { a: Achievement; isSel: boolean; onSelect: (id: number) => void; onToggle: (a: Achievement) => void; onEdit: (a: Achievement) => void; onMenu: (a: Achievement, anchor: HTMLElement) => void }) {
  const on = a.status === "Unlocked";
  const rare = isRare(a);
  return (
    <li
      data-id={a.id}
      data-achievement-id={a.id}
      data-ach-name={a.name}
      data-ach-target={a.target ? "1" : "0"}
      data-ach-manual={a.steamApiName == null ? "1" : "0"}
      data-state={on ? "unlocked" : "locked"}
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
        {a.description ? <span className="d">{a.description}</span> : hiddenBySteam(a) ? <span className="d steam-hid">{HIDDEN_BY_STEAM}</span> : null}
      </button>
      <span className="ach-when">{a.unlockedOn ? shortDate(a.unlockedOn, today()) : null}</span>
      <span className="ach-rar" title={a.rarityPct == null ? "Rarity unknown" : `${a.rarityPct}% of players have this`}>
        {a.rarityPct == null ? (
          <span className="dash">—</span>
        ) : (
          <>
            <span className="ach-rbar" aria-hidden="true"><i style={{ width: `${Math.max(2, Math.min(100, a.rarityPct))}%` }} /></span>
            <span className="ach-pct">
              {rare ? <Icon icon={RareIcon} small label="Rare" /> : null}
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

/** Animated open/close. Rows are only mounted while open (and for the short close animation), so collapsed lists cost nothing. */
function Collapse({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(r);
    }
    setShown(false);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => setMounted(false), reduce ? 0 : 200);
    return () => clearTimeout(t);
  }, [open]);
  return (
    <div id={id} className={`ach-collapse${shown && open ? " open" : ""}`} inert={!open}>
      <div className="ach-collapse-in">{mounted ? children : null}</div>
    </div>
  );
}

/** One block per game: art, progress, then its achievements. Locked ones are dimmed with a lock; rare ones (under 5%) get a gem and a gold tint. */
export function AchievementList({ isOpen, onToggleGroup, groups, title, selected, onSelect, onOpenGame, onToggle, onEdit, onMenu, reorder }: { isOpen: (id: number) => boolean; onToggleGroup: (id: number) => void; selected: ReadonlySet<number>; onSelect: (id: number) => void; groups: AchGroup[]; title: (id: number) => string; onOpenGame: (id: number) => void; onToggle: (a: Achievement) => void; onEdit: (a: Achievement) => void; onMenu: (a: Achievement, anchor: HTMLElement) => void; reorder?: Reorder }) {
  const { wrap, drag, startDrag, gripKey, dropClass } = useDragReorder<HTMLDivElement>({ items: ".ach-group", ids: groups.map((g) => g.gameId), onMove: reorder?.onMove, rootClass: "ach-dragging" });

  return (
    <div className={`ach-groups${drag ? " is-dragging" : ""}`} ref={wrap}>
      {groups.map((g, gi) => {
        const pct = g.total ? g.unlocked / g.total : 0;
        const open = isOpen(g.gameId);
        const bodyId = `ach-body-${g.gameId}`;
        return (
          <section key={g.gameId} className={`pn ach-group flush${open ? " is-open" : ""}${reorder ? " can-move" : ""}${drag?.id === g.gameId ? " dragging" : ""}${dropClass(g.gameId)}`} aria-label={`${title(g.gameId)} achievements`}>
            <header
              data-game-id={g.gameId}
              className="ach-ghead"
              onClick={(e) => {
                if (!(e.target as HTMLElement).closest("button, a, input")) onToggleGroup(g.gameId);
              }}>
              {reorder ? (
                <button
                  type="button"
                  className="ach-grip"
                  data-grip={g.gameId}
                  aria-label={`Move ${title(g.gameId)}, position ${gi + 1} of ${groups.length}`}
                  aria-description="Drag, or press the up and down arrow keys to move it."
                  title="Drag to reorder, or use the arrow keys"
                  onPointerDown={(e) => startDrag(e, g.gameId)}
                  onKeyDown={(e) => gripKey(e, g.gameId)}>
                  <Icon icon={GripVertical} />
                </button>
              ) : null}
              <GameArt game={g.game} variant="hero" className="ach-gbg" />
              <GameArt game={g.game} className="ach-gthumb" />
              <div className="ach-gt">
                <span className="ach-gtl">
                  <button type="button" className="ach-chev" aria-expanded={open} aria-controls={bodyId} aria-label={`Achievements for ${title(g.gameId)}`} onClick={() => onToggleGroup(g.gameId)}>
                    <Icon icon={ChevronDown} />
                  </button>
                  <button type="button" className="rowlink" onClick={() => onOpenGame(g.gameId)}>{title(g.gameId)}</button>
                  <IconButton icon={ExternalLink} label={`Open game: ${title(g.gameId)}`} className="ach-gopen" onClick={() => onOpenGame(g.gameId)} />
                </span>
                <span className="ach-gsub">
                  {g.notLoaded ? `${g.unlocked} unlocked` : `${g.unlocked} of ${g.total} unlocked`}
                  {g.notLoaded ? <span className="ach-noload">Locked ones not loaded yet</span> : null}
                  {g.rare > 0 ? <span className="ach-rare-n"><Icon icon={RareIcon} small />{g.rare} rare</span> : null}
                </span>
              </div>
              {g.notLoaded ? (
                <div className="ach-gfoot ach-gload">
                  <SyncGameButton size="sm" gameId={g.gameId} steamAppId={g.game.steamAppId} syncedAt={g.game.achievementsSyncedAt} />
                </div>
              ) : (
                <div className="ach-gfoot">
                  <span className={`ach-bar${g.done ? " done" : ""}`} role="progressbar" aria-label={`${title(g.gameId)} progress`} aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
                    <i className="grow-x" style={{ "--p": pct } as CSSProperties} />
                  </span>
                  <span className="ach-gpct">{g.done ? <Icon icon={Check} label="Complete" /> : formatPercent(pct)}</span>
                </div>
              )}
            </header>
            <Collapse id={bodyId} open={open}>
              <ul className="ach-list">
                {g.items.map((a) => (
                  <Row key={a.id} a={a} isSel={selected.has(a.id)} onSelect={onSelect} onToggle={onToggle} onEdit={onEdit} onMenu={onMenu} />
                ))}
              </ul>
            </Collapse>
          </section>
        );
      })}
    </div>
  );
}
