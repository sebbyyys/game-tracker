import { AlertCircle, BookOpen, Check, MoreHorizontal, Pencil, StickyNote } from "lucide-react";
import { useState } from "react";
import { formatDuration, runLengthText } from "@gt/core";
import { lastPlayedText } from "../../lib/dates.ts";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useGameDrawer } from "../../router.tsx";
import { useEditGame } from "../editor/store.ts";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { StoryDialog } from "../actions/StoryDialog.tsx";
import { storyAction, storyText } from "../../lib/story.ts";
import { Menu, MenuOpt } from "../Menu.tsx";
import { GameArt, Icon, Skel } from "../ui.tsx";
import { withSteamPlayed } from "./order.ts";
import { Bar, Pct, quietNote, TimeLeft, useShowProgress, type PlayingItem } from "./parts.tsx";
import "../../styles/band.css";
import { joinMeta, PlatformLabel } from "../platforms/PlatformIcon.tsx";
import { DropIcon, PauseIcon } from "../icons/OwnIcon.tsx";

/**
 * One game on the go in the dashboard's "Also playing" panel: a tile with its art, the time played, when it was last
 * played and, with progress towards game length on, a thin bar and the time left. A click opens the game; the rest of
 * what you can do with it is behind the tile's menu. The Now playing page has its own layouts.
 */
export function BandRow({ item: raw, today, enter = false }: { item: PlayingItem; today: string; enter?: boolean }) {
  const item = withSteamPlayed(raw, today);
  const r = item.row;
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const ongoing = item.game.ongoing;
  const progress = useShowProgress();
  const showProgress = progress && !ongoing;
  // With progress off, the game's length is only written out.
  const length = progress ? null : runLengthText(item.playthrough, item.game);
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [completing, setCompleting] = useState(false);
  const [story, setStory] = useState(false);
  const editGame = useEditGame();
  const frac = r.progress ?? 0;
  const pct = Math.round(frac * 100);
  const note = quietNote(r, ongoing);
  const open = () => drawer.open(r.gameId);
  const storyTime = storyText(item.playthrough.storyMin);
  const last = lastPlayedText(r, today);
  return (
    <article className={`pr br${r.onHold ? " held" : ""}`} aria-label={r.title} data-game-id={r.gameId}>
      <button type="button" className="pr-art" tabIndex={-1} aria-hidden="true" onClick={open}>
        <GameArt game={item.game} />
      </button>
      <div className="pr-main">
        <h3 className="pr-title" title={r.title}>
          <button type="button" onClick={open}>{r.title}</button>
        </h3>
        <span className={`br-line${showProgress ? "" : " pct played"}`}>
          <b>{formatDuration(r.playedMin)}</b> played{storyTime ? `, ${storyTime.toLowerCase()}` : ""}
        </span>
        {note ? (
          <span className="br-line quiet"><Icon icon={AlertCircle} />{note}</span>
        ) : (
          <span className="br-line">{r.onHold ? "On hold" : last.charAt(0).toUpperCase() + last.slice(1)}</span>
        )}
        <span className="br-sub">
          {showProgress ? r.target : <span className="br-len">{joinMeta([r.platform ? <PlatformLabel name={r.platform} /> : null, ongoing ? "Ongoing" : r.platform ? length?.replace(/^A/, "a") : length])}</span>}
        </span>
      </div>
      {showProgress ? (
        <div className="pr-prog">
          <Bar title={r.title} frac={frac} pct={pct} enter={enter} head={false} />
          <span className="pct"><Pct pct={pct} /></span>
          <span className="pr-left">
            <TimeLeft minutes={r.hoursLeftMin} />
            <span>{r.hoursLeftMin == null ? "no target" : "left"}</span>
          </span>
        </div>
      ) : null}
      <div className="pr-act">
        <button ref={setAnchor} type="button" className="ibtn2 pr-kebab" aria-label={`More actions for ${r.title}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
          <Icon icon={MoreHorizontal} />
        </button>
        <Menu anchor={anchor} open={menuOpen} onClose={() => setMenuOpen(false)} label={`Actions for ${r.title}`} align="end">
          <MenuOpt onSelect={() => { setMenuOpen(false); setCompleting(true); }}>
            <Icon icon={Check} /> Mark complete
          </MenuOpt>
          <MenuOpt onSelect={() => { setMenuOpen(false); setStory(true); }}>
            <Icon icon={BookOpen} /> {storyAction(item.playthrough)}
          </MenuOpt>
          <MenuOpt onSelect={() => { setMenuOpen(false); editGame(r.gameId, "note"); }}>
            <Icon icon={StickyNote} /> Add note
          </MenuOpt>
          <MenuOpt onSelect={() => { setMenuOpen(false); editGame(r.gameId, "play"); }}>
            <Icon icon={Pencil} /> Edit details
          </MenuOpt>
          <MenuOpt onSelect={() => { setMenuOpen(false); void run(() => actions.endRun(r.gameId, "shelved"), `${r.title} shelved. Start it again to continue the run.`); }}>
            <Icon icon={PauseIcon} /> Shelve run
          </MenuOpt>
          <MenuOpt onSelect={() => { setMenuOpen(false); void run(() => actions.endRun(r.gameId, "dropped"), `${r.title} dropped. Start it again to continue the run.`); }}>
            <Icon icon={DropIcon} /> Drop run
          </MenuOpt>
          <MenuOpt onSelect={() => { setMenuOpen(false); void run(() => actions.toBacklog(r.gameId), `${r.title} moved back to the backlog.`); }}>
            Move back to backlog
          </MenuOpt>
        </Menu>
      </div>
      {completing ? <MarkCompleteDialog game={item.game} playthrough={item.playthrough} playedMin={item.row.playedMin} today={today} onClose={() => setCompleting(false)} /> : null}
      {story ? <StoryDialog game={item.game} playthrough={item.playthrough} today={today} onClose={() => setStory(false)} /> : null}
    </article>
  );
}

/** Blanks at the final tile size, for loading. */
export function BandRowSkeleton() {
  return (
    <div className="pr br sk" aria-hidden="true">
      <span className="pr-art"><Skel w="100%" h={120} r={8} /></span>
      <div className="pr-main"><Skel w="70%" h={18} /><Skel w="50%" h={14} /></div>
    </div>
  );
}
