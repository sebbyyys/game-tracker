import { Check, ChevronDown, ExternalLink, GripVertical, Lock, MoreHorizontal } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { formatPercent, isRare } from "@gt/core";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { Icon, IconButton } from "../ui.tsx";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { today } from "./AchievementDialog.tsx";
import { AchIcon } from "./AchIcon.tsx";
import { HIDDEN_BY_STEAM, hiddenBySteam } from "./achOne.ts";
import { RareIcon } from "../icons/OwnIcon.tsx";

export interface AchGroup {
  gameId: number;
  game: ArtGame;
  items: Achievement[];
  unlocked: number;
  rare: number;
  /** Every achievement the game has, however the page is filtered. */
  total: number;
  /** Latest unlock date, for sorting. */
  lastUnlocked: string | null;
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
  const wrap = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<number | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const [drag, setDrag] = useState<{ id: number; over: number } | null>(null);

  // A moved group is re-inserted by the browser, which drops focus: put it back on the grip that was used.
  useLayoutEffect(() => {
    const id = focusAfter.current;
    if (id == null) return;
    focusAfter.current = null;
    wrap.current?.querySelector<HTMLElement>(`[data-grip="${id}"]`)?.focus();
  }, [groups]);

  const indexAt = useCallback((x: number, y: number, fallback: number) => {
    const els = [...(wrap.current?.querySelectorAll<HTMLElement>(":scope > .ach-group") ?? [])];
    let best = fallback;
    let bestD = Infinity;
    els.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        best = i;
        bestD = -1;
      } else if (bestD >= 0) {
        const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
        if (d < bestD) (bestD = d, (best = i));
      }
    });
    return best;
  }, []);

  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>, id: number, from: number) => {
    if (!reorder || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    pointer.current = { x: e.clientX, y: e.clientY };
    let over = from;
    setDrag({ id, over });
    let raf = 0;
    const tick = () => {
      const y = pointer.current.y;
      const edge = 70;
      if (y < edge) window.scrollBy(0, -Math.ceil((edge - y) / 5));
      else if (y > window.innerHeight - edge) window.scrollBy(0, Math.ceil((y - (window.innerHeight - edge)) / 5));
      const next = indexAt(pointer.current.x, pointer.current.y, over);
      if (next !== over) {
        over = next;
        setDrag({ id, over });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const move = (ev: PointerEvent) => {
      pointer.current = { x: ev.clientX, y: ev.clientY };
    };
    const end = (commit: boolean) => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      document.documentElement.classList.remove("ach-dragging");
      setDrag(null);
      if (commit && over !== from) {
        focusAfter.current = id;
        reorder.onMove(id, over, "drag");
      }
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") end(false);
    };
    document.documentElement.classList.add("ach-dragging");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
  };

  const gripKey = (e: ReactKeyboardEvent<HTMLButtonElement>, id: number, i: number) => {
    if (!reorder) return;
    const to = e.key === "ArrowUp" || e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowDown" || e.key === "ArrowRight" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? groups.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    if (to < 0 || to >= groups.length || to === i) return;
    focusAfter.current = id;
    reorder.onMove(id, to, "key");
  };

  return (
    <div className={`ach-groups${drag ? " is-dragging" : ""}`} ref={wrap}>
      {groups.map((g, gi) => {
        const pct = g.items.length ? g.unlocked / g.items.length : 0;
        const done = g.unlocked === g.items.length && g.items.length > 0;
        const open = isOpen(g.gameId);
        const bodyId = `ach-body-${g.gameId}`;
        const from = drag ? groups.findIndex((x) => x.gameId === drag.id) : -1;
        const drop = drag && drag.over === gi && drag.id !== g.gameId ? (drag.over > from ? " drop-after" : " drop-before") : "";
        return (
          <section key={g.gameId} className={`pn ach-group flush${open ? " is-open" : ""}${reorder ? " can-move" : ""}${drag?.id === g.gameId ? " dragging" : ""}${drop}`} aria-label={`${title(g.gameId)} achievements`}>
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
                  onPointerDown={(e) => startDrag(e, g.gameId, gi)}
                  onKeyDown={(e) => gripKey(e, g.gameId, gi)}>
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
                  {g.unlocked} of {g.items.length} unlocked
                  {g.rare > 0 ? <span className="ach-rare-n"><Icon icon={RareIcon} small />{g.rare} rare</span> : null}
                </span>
              </div>
              <div className="ach-gfoot">
                <span className={`ach-bar${done ? " done" : ""}`} role="progressbar" aria-label={`${title(g.gameId)} progress`} aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <i className="grow-x" style={{ "--p": pct } as CSSProperties} />
                </span>
                <span className="ach-gpct">{done ? <Icon icon={Check} label="Complete" /> : formatPercent(pct)}</span>
              </div>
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
