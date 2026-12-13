import { Check, Lock, Gem } from "lucide-react";
import { useState } from "react";
import { ACHIEVEMENT_TYPES, type AchievementType } from "@gt/core";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import type { Achievement } from "../../lib/types.ts";
import { EmptyState, Icon } from "../ui.tsx";
import { niceDate, type DrawerData } from "./shared.tsx";

/** The API doesn't expose the rarity threshold; the server counts under 5% as rare. */
const RARE_UNDER = 5;

export function AchievementsTab({ d }: { d: DrawerData }) {
  const { run, busy } = useRunAction();
  const list = d.achievements;
  const unlocked = list.filter((a) => a.status === "Unlocked").length;
  const [name, setName] = useState("");
  const [type, setType] = useState<AchievementType>("Base");
  const [rarity, setRarity] = useState("");
  const rarityNum = rarity.trim() === "" ? null : Number(rarity);
  const rarityBad = rarityNum !== null && (Number.isNaN(rarityNum) || rarityNum < 0 || rarityNum > 100);

  const toggle = (a: Achievement) => {
    const on = a.status === "Locked";
    void run(
      () => api<Mutation<Achievement>>(`/api/achievements/${a.id}`, { method: "PATCH", json: { status: on ? "Unlocked" : "Locked", unlockedOn: on ? d.today : null } }),
      `${a.name} ${on ? "unlocked" : "locked again"}.`,
    );
  };

  return (
    <div className="dw-sec">
      {list.length ? (
        <>
          <p className="dw-note">
            <b className="num">{unlocked}</b> of <b className="num">{list.length}</b> unlocked.
          </p>
          <ul className="dw-ach">
            {list.map((a) => (
              <li key={a.id} className={a.status === "Unlocked" ? "on" : ""}>
                <button type="button" className="ach-tg" disabled={busy} aria-pressed={a.status === "Unlocked"} aria-label={`${a.name}: ${a.status}. ${a.status === "Locked" ? "Mark unlocked" : "Mark locked"}`} onClick={() => toggle(a)}>
                  <Icon icon={a.status === "Unlocked" ? Check : Lock} />
                </button>
                <div className="min-w-0">
                  <div className="ach-n">
                    {a.name}
                    {a.type === "DLC" ? <span className="mk tag">DLC</span> : null}
                    {a.rarityPct != null && a.rarityPct < RARE_UNDER ? (
                      <span className="mk rare" title={`Under ${RARE_UNDER}% of players have it`}>
                        <Icon icon={Gem} />
                        Rare
                      </span>
                    ) : null}
                  </div>
                  <div className="dw-note">
                    {a.status}
                    {a.unlockedOn ? ` on ${niceDate(a.unlockedOn)}` : ""}
                    {a.rarityPct != null ? ` · ${a.rarityPct}% of players` : ""}
                    {a.description ? ` · ${a.description}` : ""}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <EmptyState title="No achievements tracked">Add the ones you're chasing below.</EmptyState>
      )}
      <form
        className="dw-add"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim() || rarityBad) return;
          const r = await run(
            () => api<Mutation<Achievement>>("/api/achievements", { method: "POST", json: { gameId: d.game.id, name: name.trim(), type, rarityPct: rarityNum } }),
            `Achievement added to ${d.game.title}.`,
          );
          if (r) {
            setName("");
            setRarity("");
          }
        }}
      >
        <h3 className="dw-h3">Add achievement</h3>
        <div className="dw-add-row">
          <div className="field grow">
            <label htmlFor="aa-name">Name</label>
            <input id="aa-name" className="inp" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="aa-type">Type</label>
            <select id="aa-type" className="sel" value={type} onChange={(e) => setType(e.target.value as AchievementType)}>
              {ACHIEVEMENT_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="field" style={{ width: 96 }}>
            <label htmlFor="aa-rar">Rarity %</label>
            <input id="aa-rar" className="inp num" inputMode="decimal" value={rarity} onChange={(e) => setRarity(e.target.value)} placeholder="optional" aria-invalid={rarityBad || undefined} />
          </div>
          <button className="btn primary" disabled={busy || !name.trim() || rarityBad}>
            Add
          </button>
        </div>
      </form>
    </div>
  );
}
