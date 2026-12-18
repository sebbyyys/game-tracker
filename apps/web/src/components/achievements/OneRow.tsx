import { Check, Gem, Lock, Star, Trophy } from "lucide-react";
import { useState } from "react";
import { Icon } from "../ui.tsx";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { AchIcon } from "./AchIcon.tsx";
import { BAND_LABEL, bandOf, describe, isUnlocked, pctText } from "./achOne.ts";

/** The description line of a row or the detail view. It always renders something, so every row has the same shape. */
export function AchDescription({ a, showHidden, big }: { a: Achievement; showHidden: boolean; big?: boolean }) {
  const [shown, setShown] = useState(false);
  const d = describe(a, showHidden);
  const cls = `ao-desc${big ? " big" : ""}`;
  if (d.kind === "text") return <p className={cls}>{d.text}</p>;
  if (d.kind === "spoiler")
    return (
      <p className={`${cls} ao-hid`}>
        <span className={shown ? undefined : "ao-spoil"} aria-hidden={shown ? undefined : true}>{d.text}</span>
        {shown ? null : (
          <button type="button" className="rowlink ao-reveal" aria-label={`Reveal the description of ${a.name}`} onClick={(e) => { e.stopPropagation(); setShown(true); }}>
            Reveal
          </button>
        )}
      </p>
    );
  if (d.kind === "secret")
    return (
      <p className={`${cls} ao-hid`}>
        <b>Hidden achievement</b>
        <span className="muted">Steam keeps the description secret until it's unlocked</span>
      </p>
    );
  return <p className={`${cls} muted`}>{a.steamApiName == null ? "No description added" : "Steam gives no description for this one"}</p>;
}

export function RarityBar({ pct, className = "" }: { pct: number | null; className?: string }) {
  const band = bandOf(pct);
  return (
    <div className={`ao-rar ${className}`} data-band={band}>
      <div className="ao-rar-top">
        <span>{pct == null ? "No rarity data" : BAND_LABEL[band]}</span>
        {pct != null ? <b className="num">{pctText(pct)}</b> : null}
      </div>
      <div className="ao-rar-bar" role="img" aria-label={pct == null ? "No rarity data" : `${pctText(pct)} of players have it`}><i style={{ width: `${pct ?? 0}%` }} /></div>
    </div>
  );
}

/** One achievement in the One game list. The name opens the single view; the star toggles "going for". */
export function OneRow({ a, today, showHidden, busy, onOpen, onTarget }: { a: Achievement; today: string; showHidden: boolean; busy?: boolean; onOpen: (a: Achievement) => void; onTarget: (a: Achievement) => void }) {
  const on = isUnlocked(a);
  return (
    <li className={`ao-row ${on ? "on" : "locked"}${a.target ? " target" : ""}`} data-id={a.id} data-ach-name={a.name} data-state={on ? "unlocked" : "locked"} data-hidden={a.hidden ? "1" : "0"} data-ach-target={a.target ? "1" : "0"} onClick={() => onOpen(a)}>
      <span className="ao-mark" aria-hidden="true"><Icon icon={on ? Check : Lock} /></span>
      {a.hasIcon ? <AchIcon a={a} size={40} /> : <span className="ach-ph ao-ph" aria-hidden="true"><Icon icon={Trophy} /></span>}
      <div className="ao-body">
        <div className="ao-name">
          <button type="button" className="ao-open" onClick={(e) => { e.stopPropagation(); onOpen(a); }} aria-label={`${a.name}: open details`}>{a.name}</button>
          <span className="ao-state">{on ? "Unlocked" : "Locked"}</span>
          {a.type === "DLC" ? <span className="mk tag">DLC</span> : null}
          {bandOf(a.rarityPct) === "ultra" ? <span className="mk rare" title="Under 5% of players have it"><Icon icon={Gem} />Rare</span> : null}
        </div>
        <AchDescription a={a} showHidden={showHidden} />
      </div>
      <RarityBar pct={a.rarityPct} />
      <span className="ao-when">{on ? (a.unlockedOn ? shortDate(a.unlockedOn, today) : "Unlocked") : "Not yet"}</span>
      <button type="button" className="tg-star" disabled={busy} aria-pressed={a.target} aria-label={`Go for ${a.name}`} title={a.target ? "Going for this. Click to stop." : "Go for this one"} onClick={(e) => { e.stopPropagation(); onTarget(a); }}>
        <Icon icon={Star} />
      </button>
    </li>
  );
}
