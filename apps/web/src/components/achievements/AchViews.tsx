import { Check, Lock, MoreHorizontal } from "lucide-react";
import { memo, useMemo } from "react";
import { formatPercent, isRare } from "@gt/core";
import { Icon } from "../ui.tsx";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { today } from "./AchievementDialog.tsx";
import { AchIcon } from "./AchIcon.tsx";
import { HIDDEN_BY_STEAM, hiddenBySteam } from "./achOne.ts";
import { longDate, monthLabel } from "./achViews.ts";
import { AchievementsIcon, RareIcon } from "../icons/OwnIcon.tsx";

export interface ItemHandlers {
  selected: ReadonlySet<number>;
  title: (id: number) => string;
  onSelect: (id: number) => void;
  onOpenGame: (id: number) => void;
  onToggle: (a: Achievement) => void;
  onEdit: (a: Achievement) => void;
  onMenu: (a: Achievement, anchor: HTMLElement) => void;
}

function Picture({ a, size }: { a: Achievement; size: number }) {
  return a.hasIcon ? (
    <AchIcon a={a} size={size} />
  ) : (
    <span className="ach-ph" style={{ width: size, height: size }} aria-hidden="true"><Icon icon={a.status === "Unlocked" ? AchievementsIcon : Lock} size={Math.round(size * 0.45)} /></span>
  );
}

function Rarity({ a }: { a: Achievement }) {
  if (a.rarityPct == null) return <span className="ach-rarity dash" title="Rarity unknown">—</span>;
  const rare = isRare(a);
  return (
    <span className={`ach-rarity${rare ? " rare" : ""}`} title={`${a.rarityPct}% of players have this`}>
      {rare ? <Icon icon={RareIcon} small label="Rare" /> : null}
      {formatPercent(a.rarityPct / 100, 1)}
    </span>
  );
}

const Tile = memo(function Tile({ a, h }: { a: Achievement; h: ItemHandlers }) {
  const on = a.status === "Unlocked";
  const sel = h.selected.has(a.id);
  const tip = `ach-tip-${a.id}`;
  return (
    <li
      data-id={a.id}
      className={`ach-tile${on ? " on" : " locked"}${sel ? " sel" : ""}${isRare(a) ? " rare" : ""}`}
      onKeyDown={(e) => {
        if (e.key === "x" && !e.metaKey && !e.ctrlKey && !e.altKey && (e.target as HTMLElement).tagName !== "INPUT") {
          e.preventDefault();
          h.onSelect(a.id);
        }
      }}>
      <input type="checkbox" className="cb ach-chk" checked={sel} onChange={() => h.onSelect(a.id)} aria-label={`Select ${a.name}`} />
      <button type="button" className="ibtn2 ach-tile-menu" aria-label={`Actions for ${a.name}`} aria-haspopup="menu" onClick={(e) => h.onMenu(a, e.currentTarget)}>
        <Icon icon={MoreHorizontal} />
      </button>
      <button type="button" className="ach-tile-main" aria-describedby={a.description || hiddenBySteam(a) ? tip : undefined} onClick={() => h.onEdit(a)}>
        <span className="ach-tile-pic"><Picture a={a} size={64} /></span>
        <span className="ach-tile-name">{a.name}{a.type !== "Base" ? <em>{a.type}</em> : null}</span>
      </button>
      <button type="button" className="rowlink ach-tile-game" onClick={() => h.onOpenGame(a.gameId)}>{h.title(a.gameId)}</button>
      <span className="ach-tile-foot">
        <button type="button" className="ach-badge" aria-pressed={on} aria-label={`${a.name}: ${a.status}. ${on ? "Lock it again" : "Mark as unlocked"}`} onClick={() => h.onToggle(a)}>
          <Icon icon={on ? Check : Lock} />
        </button>
        <span className="ach-when">{a.unlockedOn ? shortDate(a.unlockedOn, today()) : on ? "Unlocked" : "Locked"}</span>
        <Rarity a={a} />
      </span>
      {a.description ? <span id={tip} role="tooltip" className="ach-tip">{a.description}</span> : hiddenBySteam(a) ? <span id={tip} role="tooltip" className="ach-tip">{HIDDEN_BY_STEAM}</span> : null}
    </li>
  );
});

/** Icon tiles: icon, name, game, date or locked, rarity. The description shows on hover or keyboard focus. */
export function AchGrid({ items, h }: { items: Achievement[]; h: ItemHandlers }) {
  return (
    <ul className="ach-grid">
      {items.map((a) => (
        <Tile key={a.id} a={a} h={h} />
      ))}
    </ul>
  );
}

const TimelineItem = memo(function TimelineItem({ a, h }: { a: Achievement; h: ItemHandlers }) {
  const sel = h.selected.has(a.id);
  return (
    <li
      data-id={a.id}
      className={`ach-tl-item${sel ? " sel" : ""}${isRare(a) ? " rare" : ""}`}
      onKeyDown={(e) => {
        if (e.key === "x" && !e.metaKey && !e.ctrlKey && !e.altKey && (e.target as HTMLElement).tagName !== "INPUT") {
          e.preventDefault();
          h.onSelect(a.id);
        }
      }}>
      <input type="checkbox" className="cb ach-chk" checked={sel} onChange={() => h.onSelect(a.id)} aria-label={`Select ${a.name}`} />
      <Picture a={a} size={40} />
      <button type="button" className="ach-name" title={a.description ?? undefined} onClick={() => h.onEdit(a)}>
        <span className="t">{a.name}{a.type !== "Base" ? <em>{a.type}</em> : null}</span>
        <span className="d">{h.title(a.gameId)}</span>
      </button>
      <time className="ach-when" dateTime={a.unlockedOn ?? undefined} title={a.unlockedOn ? longDate(a.unlockedOn) : undefined}>{a.unlockedOn ? shortDate(a.unlockedOn, today()) : "No date"}</time>
      <Rarity a={a} />
      <button type="button" className="ibtn2" aria-label={`Actions for ${a.name}`} aria-haspopup="menu" onClick={(e) => h.onMenu(a, e.currentTarget)}>
        <Icon icon={MoreHorizontal} />
      </button>
    </li>
  );
});

/** Unlocked achievements grouped by month, newest first. Ones without a date come last. */
export function AchTimeline({ items, h }: { items: Achievement[]; h: ItemHandlers }) {
  const months = useMemo(() => {
    const sorted = items
      .filter((a) => a.status === "Unlocked")
      .sort((a, b) => (a.unlockedOn ?? "") < (b.unlockedOn ?? "") ? 1 : (a.unlockedOn ?? "") > (b.unlockedOn ?? "") ? -1 : b.id - a.id);
    const m = new Map<string, Achievement[]>();
    for (const a of sorted) {
      const k = a.unlockedOn ? a.unlockedOn.slice(0, 7) : "none";
      (m.get(k) ?? m.set(k, []).get(k)!).push(a);
    }
    return [...m.entries()];
  }, [items]);
  return (
    <div className="ach-tl">
      {months.map(([k, list]) => (
        <section key={k} className="pn ach-tl-month" aria-label={k === "none" ? "No date" : monthLabel(k)}>
          <h2>{k === "none" ? "No date" : monthLabel(k)} <span className="muted">{list.length}</span></h2>
          <ul>
            {list.map((a) => (
              <TimelineItem key={a.id} a={a} h={h} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
