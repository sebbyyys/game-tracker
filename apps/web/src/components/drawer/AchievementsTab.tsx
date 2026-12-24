import { RefreshCw, Search } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { ACHIEVEMENT_TYPES, type AchievementType } from "@gt/core";
import { api, type Mutation } from "../../lib/api.ts";
import { actions, useRunAction } from "../../lib/actions.ts";
import { ago, useSyncGame } from "../achievements/sync.tsx";
import { ImportListDialog } from "../achievements/ImportListDialog.tsx";
import { TargetRow } from "../achievements/TargetRow.tsx";
import { NoMatches } from "../NoMatches.tsx";
import { openAchievementsView, useTargetActions } from "../achievements/targetActions.ts";
import { drawerSections, filterList, progressLine, targetCounts, type TargetFilter } from "../achievements/targets.ts";
import type { Achievement } from "../../lib/types.ts";
import { Button, EmptyState, Icon } from "../ui.tsx";
import type { DrawerData } from "./shared.tsx";
import { Select, strOptions } from "../Select.tsx";
import "../../styles/ach-targets.css";

const CHIPS: [TargetFilter, string][] = [["going", "Going for"], ["locked", "Locked"], ["unlocked", "Unlocked"], ["all", "All"]];

function Section({ id, title, count, note, action, children }: { id: string; title: string; count: number; note?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={`tg-sec tg-sec-${id}`} aria-labelledby={`tg-h-${id}`}>
      <div className="tg-sec-head">
        <h3 className="dw-h3" id={`tg-h-${id}`}>{title} <span className="num tg-count">{count}</span></h3>
        {note ? <span className="dw-note">{note}</span> : null}
        {action ? <span className="tg-sec-act">{action}</span> : null}
      </div>
      {children}
    </section>
  );
}

export function AchievementsTab({ d }: { d: DrawerData }) {
  const { run, busy } = useRunAction();
  const list = d.achievements;
  const tg = useTargetActions();
  const [filter, setFilter] = useState<TargetFilter>("all");
  const [q, setQ] = useState("");
  const [importing, setImporting] = useState(false);
  const counts = useMemo(() => targetCounts(list), [list]);
  const sections = useMemo(() => drawerSections(list), [list]);
  const shown = useMemo(() => filterList(list, filter, q), [list, filter, q]);
  const chipCounts = useMemo(() => targetCounts(filterList(list, "all", q)), [list, q]);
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
    : automaticOn ? "Synced from Steam every few hours while the game is playing or completed, and soon after you play it."
    : "Synced from Steam soon after you play it, and about once a month otherwise.";

  const rows = (items: Achievement[], wrap = true) => {
    const li = items.map((a) => (
      <TargetRow key={a.id} a={a} today={d.today} busy={busy || tg.busy} onTarget={(x) => void tg.setTarget(x, !x.target)} onUnlock={(x) => void tg.setUnlocked(x, x.status === "Locked", d.today)} />
    ));
    return wrap ? <ul className="dw-ach tg-list">{li}</ul> : li;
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
          <p className="dw-note tg-progress" aria-live="polite">
            {progressLine(counts)}{" "}
            <button type="button" className="rowlink" onClick={() => openAchievementsView(g.id)}>Open full view</button>
          </p>
          <div className="tg-bar">
            <div className="tg-chips" role="group" aria-label="Show achievements">
              {CHIPS.map(([k, label]) => (
                <button key={k} type="button" className={`tg-chip${chipCounts[k] === 0 ? " is-zero" : ""}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                  {label} <b className="num">{chipCounts[k]}</b>
                </button>
              ))}
            </div>
            <label className="tg-q">
              <Icon icon={Search} />
              <input className="inp" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search achievements" aria-label="Search achievements" autoComplete="off" data-filter-search />
            </label>
          </div>
          {filter === "all" && !q.trim() ? (
            <>
              <Section id="going" title="Going for" count={sections.going.length} note={counts.going ? `${counts.targetsDone} of ${counts.going} done` : undefined}
                action={counts.going ? <button type="button" className="btn ghost sm" disabled={tg.busy} onClick={() => void tg.setGameTargets(g.id, { target: false }, "Cleared {n} targets.")}>Clear targets</button> : undefined}>
                {sections.going.length ? rows(sections.going) : <p className="dw-note tg-empty">Nothing yet. Press the star on an achievement to go for it.</p>}
              </Section>
              <Section id="locked" title="Locked" count={sections.locked.length}
                action={sections.locked.length ? <button type="button" className="btn ghost sm" disabled={tg.busy} onClick={() => void tg.setGameTargets(g.id, { target: true, onlyLocked: true }, "Going for {n} more.")}>Go for all locked</button> : undefined}>
                {sections.locked.length ? rows(sections.locked) : <p className="dw-note tg-empty">No other locked achievements.</p>}
              </Section>
              <Section id="unlocked" title="Unlocked" count={sections.unlocked.length}>
                {sections.unlocked.length ? rows(sections.unlocked) : <p className="dw-note tg-empty">Nothing unlocked yet.</p>}
              </Section>
            </>
          ) : shown.length ? (
            rows(shown)
          ) : filter === "going" && counts.going === 0 && !q.trim() ? (
            <p className="dw-note tg-empty">No targets yet. Press the star on an achievement to go for it.</p>
          ) : (
            <NoMatches onClear={() => { setQ(""); setFilter("all"); }} />
          )}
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
        <h3 className="dw-h3" style={{ display: "flex", alignItems: "center" }}>
          Add achievement
          <button type="button" className="btn ghost sm" style={{ marginLeft: "auto" }} onClick={() => setImporting(true)}>Import list…</button>
        </h3>
        <div className="dw-add-row">
          <div className="field grow">
            <label htmlFor="aa-name">Name</label>
            <input id="aa-name" className="inp" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="aa-type">Type</label>
            <Select id="aa-type" value={type} onChange={(v) => setType(v as AchievementType)} options={strOptions(ACHIEVEMENT_TYPES)} />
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
      <ImportListDialog open={importing} gameId={d.game.id} gameTitle={d.game.title} onClose={() => setImporting(false)} />
    </div>
  );
}
