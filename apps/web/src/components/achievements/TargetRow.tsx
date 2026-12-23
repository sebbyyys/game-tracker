import { Check, Lock, Star } from "lucide-react";
import { isRare } from "@gt/core";
import { Icon } from "../ui.tsx";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { AchIcon } from "./AchIcon.tsx";
import { HIDDEN_BY_STEAM, hiddenBySteam } from "./achOne.ts";
import { AchievementsIcon, RareIcon } from "../icons/OwnIcon.tsx";

/** The rarity threshold the server uses; shown in a tooltip. */
const RARE_UNDER = 5;

export interface TargetRowProps {
  a: Achievement;
  /** Today's date, so a date in this year shows without the year. */
  today?: string;
  busy?: boolean;
  /** Toggle the target star. Leave out for a list that only reads, such as what was earned in a run. */
  onTarget?: (a: Achievement) => void;
  /** Make the state badge a button that locks/unlocks by hand. Leave out where Steam decides. */
  onUnlock?: (a: Achievement) => void;
  /** Compact rows (no description, smaller icon). */
  compact?: boolean;
}

/**
 * One achievement with an unmistakable state: unlocked = filled check in the accent, the date and the word "Unlocked";
 * locked = lock mark, muted icon and the word "Locked". The star toggles "going for".
 */
export function TargetRow({ a, today, busy, onTarget, onUnlock, compact }: TargetRowProps) {
  const on = a.status === "Unlocked";
  const state = <Icon icon={on ? Check : Lock} />;
  const label = `${a.name}: ${a.status}.`;
  return (
    <li className={`tg-row ${on ? "on" : "locked"}${a.target ? " target" : ""}${compact ? " compact" : ""}${onTarget ? "" : " no-star"}`} data-id={a.id} data-achievement-id={a.id} data-ach-name={a.name} data-ach-target={a.target ? "1" : "0"} data-ach-manual={a.steamApiName == null ? "1" : "0"} data-state={on ? "unlocked" : "locked"}>
      {onUnlock ? (
        <button type="button" className="tg-state ach-tg" disabled={busy} aria-pressed={on} aria-label={`${label} ${on ? "Mark locked" : "Mark unlocked"}`} onClick={() => onUnlock(a)}>
          {state}
        </button>
      ) : (
        <span className="tg-state" role="img" aria-label={label}>{state}</span>
      )}
      {a.hasIcon ? <AchIcon a={a} size={compact ? 28 : 36} /> : <span className="ach-ph tg-ph" aria-hidden="true"><Icon icon={AchievementsIcon} /></span>}
      <div className="tg-body">
        <div className="tg-name">
          <span className="tg-t">{a.name}</span>
          {a.type === "DLC" ? <span className="mk tag">DLC</span> : null}
          {isRare(a) ? (
            <span className="mk rare" title={`Under ${RARE_UNDER}% of players have it`}>
              <Icon icon={RareIcon} small />
              Rare
            </span>
          ) : null}
          {a.target && on ? <span className="mk tg-done">Done</span> : null}
        </div>
        <div className="tg-meta">
          <b className="tg-st">{on ? (a.unlockedOn ? `Unlocked ${shortDate(a.unlockedOn, today)}` : "Unlocked") : "Locked"}</b>
          {a.rarityPct != null ? <span>{a.rarityPct}% of players</span> : null}
        </div>
        {a.description && !compact ? <div className="tg-desc">{a.description}</div> : hiddenBySteam(a) && !compact ? <div className="tg-desc steam-hid">{HIDDEN_BY_STEAM}</div> : null}
      </div>
      {onTarget ? (
        <button type="button" className="tg-star" disabled={busy} aria-pressed={a.target} aria-label={`Go for ${a.name}`} title={a.target ? "Going for this. Click to stop." : "Go for this one"} onClick={() => onTarget(a)}>
          <Icon icon={Star} />
        </button>
      ) : null}
    </li>
  );
}
