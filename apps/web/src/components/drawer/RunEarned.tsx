import { useState } from "react";
import { MILESTONE_LABEL, pluralize, type RunAchievements } from "@gt/core";
import type { Achievement } from "../../lib/types.ts";
import { AchIcon } from "../achievements/AchIcon.tsx";
import { pctText } from "../achievements/achOne.ts";
import { TargetRow } from "../achievements/TargetRow.tsx";
import { AchievementsIcon } from "../icons/OwnIcon.tsx";
import { Icon } from "../ui.tsx";
import { niceDate } from "./shared.tsx";
import "../../styles/ach-targets.css";

/** What was unlocked during one run: how many, the rarest, the milestones and, on demand, all of them. */
export function RunEarned({ label, earned, today }: { label: string; earned: RunAchievements<Achievement>; today: string }) {
  const [all, setAll] = useState(false);
  const { count, rarest, milestones, list } = earned;
  return (
    <div className="rn-earned">
      <h4>Achievements</h4>
      <p>{pluralize(count, "achievement")} in this run</p>
      {rarest ? (
        <div className="rn-rarest">
          {rarest.hasIcon ? <AchIcon a={rarest} /> : <span className="ach-ph" aria-hidden="true"><Icon icon={AchievementsIcon} /></span>}
          <div>
            <span className="rn-k">Rarest</span>
            <b>{rarest.name}</b>
            <span className="rn-k">{pctText(rarest.rarityPct!)} of players have it</span>
          </div>
        </div>
      ) : null}
      {milestones.length ? (
        <dl className="rn-miles">
          {milestones.map((m) => (
            <div key={m.kind}>
              <dt>{MILESTONE_LABEL[m.kind]}</dt>
              <dd>
                <b>{m.achievement.name}</b> <span className="num">{niceDate(m.date)}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <button type="button" className="btn sm" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? "Hide the list" : count === 1 ? "Show it" : `Show all ${count}`}
      </button>
      {all ? (
        <ul className="dw-ach tg-list" aria-label={`Achievements in ${label}`}>
          {list.map((a) => <TargetRow key={a.id} a={a} today={today} compact />)}
        </ul>
      ) : null}
    </div>
  );
}
