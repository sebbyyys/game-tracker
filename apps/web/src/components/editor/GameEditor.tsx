import { Pencil } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { completionNames, isWishlist } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import type { Playthrough, ViewGame } from "../../lib/types.ts";
import type { DrawerData } from "../drawer/shared.tsx";
import { TagEditor } from "../tags/TagEditor.tsx";
import { Icon, Skeleton } from "../ui.tsx";
import { EditPriceDialog } from "../wishlist/EditPriceDialog.tsx";
import { TargetEditor } from "../wishlist/TargetEditor.tsx";
import { useWishlistItem } from "../wishlist/queries.ts";
import { ArtGroup } from "./ArtGroup.tsx";
import { CompletionFields } from "./CompletionSection.tsx";
import { GameSection, gameValuesOf, type GameSave } from "./GameSection.tsx";
import { PlayFields } from "./PlaySection.tsx";
import type { EditorSection } from "./store.ts";
import { AchievementsIcon } from "../icons/OwnIcon.tsx";
import "../../styles/editor.css";

const LABELS: Record<EditorSection, string> = { game: "Game", play: "Play", completion: "Completion", prices: "Prices", achievements: "Achievements", runs: "Runs" };

/**
 * The one editor for an existing game. Sections always come in the same order (Game, Play, Completion, Prices, Achievements)
 * and the ones that don't apply to the game's status are left out. Each field saves when you leave it, with an Undo toast.
 * `section` scrolls to a section when the editor opens or when a different one is asked for.
 */
export function GameEditor({ d, section, nonce, onOpenAchievements }: { d: DrawerData; section: EditorSection | null; nonce?: number; onOpenAchievements: () => void }) {
  const g = d.game;
  const { run } = useRunAction();
  const save: GameSave = (patch, message) => run(() => actions.updateGame(g.id, patch), message);
  const playItem = g.status === "playing" && d.playing ? { game: g as ViewGame, playthrough: d.playing.playthrough as Playthrough, row: d.playing.row } : null;
  const c = d.latest;
  const cRun = d.detail.playthroughs.find((p) => p.id === c?.playthroughId);
  const sections: EditorSection[] = ["game", ...(g.status === "playing" ? (["play"] as const) : []), ...(c ? (["completion"] as const) : []), ...(!g.owned ? (["prices"] as const) : []), "achievements"];

  useEffect(() => {
    if (!section) return;
    // Wait a frame so the tab's content is in the page before scrolling to it.
    const id = requestAnimationFrame(() => {
      const el = document.getElementById(`ed-sec-${section}`) ?? document.getElementById("ed-sec-game");
      el?.scrollIntoView({ block: "start", behavior: "auto" });
      el?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [section, nonce]);

  const jump = (s: EditorSection) => {
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(`ed-sec-${s}`)?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
    document.getElementById(`ed-sec-${s}`)?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
  };

  return (
    <div className="dw-sec ed-editor">
      {sections.length > 2 ? (
        <nav className="ed-jump" aria-label="Sections of the editor">
          {sections.map((s) => (
            <button key={s} type="button" className="chip" onClick={() => jump(s)}>
              {LABELS[s]}
            </button>
          ))}
        </nav>
      ) : null}

      <Section id="game" title="Game">
        <GameSection
          values={gameValuesOf(g)}
          wishlist={isWishlist(g)}
          save={save}
          tags={<TagEditor gameId={g.id} title={g.title} tags={g.tags ?? []} />}
          art={<ArtGroup d={d} />}
        />
      </Section>

      {g.status === "playing" ? (
        <Section id="play" title="Play">
          {playItem ? <PlayFields item={playItem} today={d.today} /> : <Skeleton rows={4} height={40} />}
        </Section>
      ) : null}

      {c ? (
        <Section id="completion" title="Completion" sub={d.detail.completions.length > 1 ? `The latest of ${d.detail.completions.length} completions.` : undefined}>
          <CompletionFields
            title={g.title}
            today={d.today}
            rating={d.completed?.row ? { label: d.completed.row.ratingLabel, stars: d.completed.row.stars } : null}
            values={{ startedOn: c.startedOn, completedOn: c.completedOn, playedMin: c.playedMin, score: c.score, hundredPercent: !!c.hundredPercent, recommend: c.recommend, notes: c.notes, storyOn: c.storyOn ?? null, storyMin: c.storyMin ?? null, playedWith: completionNames(c, d.detail.playthroughs) }}
            run={cRun?.sessions.length ? { runMin: c.playedMin ?? Math.max(0, cRun.playedMin - cRun.clockStartMin), sessions: cRun.sessions } : undefined}
            save={async (patch, message) => (await run(() => actions.updateCompletion(c.id, patch), message)) !== undefined}
          />
        </Section>
      ) : null}

      {!g.owned ? (
        <Section id="prices" title="Prices">
          <PricesFields gameId={g.id} />
        </Section>
      ) : null}

      <Section id="achievements" title="Achievements">
        <div className="ed-ach">
          <p className="dw-note">
            {d.achievements.length ? `${d.achievements.length} tracked for this game.` : "Nothing tracked for this game yet."} Achievements have their own tab, with the list, the progress and the sync.
          </p>
          <button type="button" className="btn" onClick={onOpenAchievements}>
            <Icon icon={AchievementsIcon} small />
            Open achievements
          </button>
        </div>
      </Section>
      <p className="dw-note">Each field saves when you leave it or press Enter, and every save has an Undo. Status ({g.status}) changes with Start playing, Mark complete and Move to backlog.</p>
    </div>
  );
}

function Section({ id, title, sub, children }: { id: EditorSection; title: string; sub?: string; children: ReactNode }) {
  return (
    <section id={`ed-sec-${id}`} className="ed-sec" aria-labelledby={`ed-h-${id}`}>
      <h3 id={`ed-h-${id}`} className="dw-h3 ed-h3" tabIndex={-1}>
        {title}
      </h3>
      {sub ? <p className="dw-note">{sub}</p> : null}
      {children}
    </section>
  );
}

/** The price part of a wishlist game's editor: the alert price and your own price. The full price view is on Overview. */
function PricesFields({ gameId }: { gameId: number }) {
  const q = useWishlistItem(gameId);
  const [editing, setEditing] = useState(false);
  if (q.isPending) return <Skeleton rows={2} height={40} />;
  const item = q.data;
  if (!item) return <p className="dw-note">No price is tracked for this game yet. It appears here once the server has checked it.</p>;
  return (
    <div className="ed-prices">
      <TargetEditor item={item} idPrefix="wl-tgte" />
      <div>
        <button type="button" className="btn" onClick={() => setEditing(true)}>
          <Icon icon={Pencil} />
          Set price by hand
        </button>
      </div>
      {editing ? <EditPriceDialog item={item} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}
