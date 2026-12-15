import { Check, Lock, Gem, RefreshCw } from "lucide-react";
import { AchIcon } from "../achievements/AchIcon.tsx";
import { useState } from "react";
import { ACHIEVEMENT_TYPES, type AchievementType } from "@gt/core";
import { api, type Mutation } from "../../lib/api.ts";
import { actions, useRunAction } from "../../lib/actions.ts";
import { ago, useSyncGame } from "../achievements/sync.tsx";
import type { Achievement } from "../../lib/types.ts";
import { Button, EmptyState, Icon } from "../ui.tsx";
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

  const g = d.game;
  const { sync, busy: syncing } = useSyncGame();
  const mode = g.trackAchievements === true ? "always" : g.trackAchievements === false ? "never" : "auto";
  const setMode = (m: "auto" | "always" | "never") => {
    if (m === mode) return;
    const v = m === "auto" ? null : m === "always";
    void run(() => actions.updateGame(g.id, { trackAchievements: v }), `Achievements for ${g.title}: ${m === "auto" ? "automatic" : m === "always" ? "always tracked" : "not tracked"}.`);
  };
  const automaticOn = g.status === "playing" || g.status === "completed";
  const modeNote =
    mode === "always" ? "Synced from Steam every few hours, whatever the status."
    : mode === "never" ? "Never synced from Steam. You can still edit achievements by hand."
    : automaticOn ? "Synced from Steam every few hours while the game is playing or completed."
    : "Synced from Steam once the game is playing or completed.";

  const toggle = (a: Achievement) => {
    const on = a.status === "Locked";
    void run(
      () => api<Mutation<Achievement>>(`/api/achievements/${a.id}`, { method: "PATCH", json: { status: on ? "Unlocked" : "Locked", unlockedOn: on ? d.today : null } }),
      `${a.name} ${on ? "unlocked" : "locked again"}.`,
    );
  };

  return (
    <div className="dw-sec">
      <section className="ach-track" aria-label="Steam sync">
        <div className="ach-track-head">
          <h3 className="dw-h3" id="ach-track-h">Track achievements</h3>
          <div className="seg-ctl" role="group" aria-labelledby="ach-track-h">
            {([["auto", "Automatic"], ["always", "Always"], ["never", "Never"]] as const).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={mode === k} disabled={busy} onClick={() => setMode(k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="ach-track-row">
          <p className="dw-note">
            {g.steamAppId == null ? "This game isn't linked to a Steam app, so there's nothing to sync." : modeNote}{" "}
            {g.steamAppId != null ? `Last synced ${ago(g.achievementsSyncedAt)}.` : ""}
          </p>
          <Button icon={RefreshCw} disabled={syncing || g.steamAppId == null} onClick={() => void sync(g.id)}>
            {syncing ? "Syncing" : "Sync now"}
          </Button>
        </div>
      </section>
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
                <AchIcon a={a} />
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
