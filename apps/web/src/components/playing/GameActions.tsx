import { BookOpen, Check, ChevronDown, ExternalLink, Info, Pencil, SlidersHorizontal } from "lucide-react";
import { useRef, useState } from "react";
import { useGameDrawer } from "../../router.tsx";
import { actions, useRunAction } from "../../lib/actions.ts";
import { setPinned, usePinned } from "../../lib/pin.ts";
import { storyAction } from "../../lib/story.ts";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { StoryDialog } from "../actions/StoryDialog.tsx";
import { useEditGame } from "../editor/store.ts";
import { DropIcon, PauseIcon, PinIcon, StartIcon, TimeIcon } from "../icons/OwnIcon.tsx";
import { Menu, MenuOpt } from "../Menu.tsx";
import { TimerButton } from "../time/TimerButton.tsx";
import { Icon } from "../ui.tsx";
import type { Facts } from "./facts.tsx";
import type { PlayingItem } from "./parts.tsx";

/**
 * The buttons for one game on the go, in one order everywhere: Log time, the timer, Play on Steam, Mark complete, More.
 * `full` is the top of the List layout, where this is all there is. Without it (two panes, cards) the editor sits right
 * below and already has Mark complete, the story, editing and the ends of a run, so they are not repeated here.
 */
export function GameActions({
  item,
  today,
  f,
  full = false,
  onPin,
  quick,
}: {
  item: PlayingItem;
  today: string;
  f: Facts;
  full?: boolean;
  /** Called before the pin changes, so the caller can keep this game in place. */
  onPin?: () => void;
  /** The quick editor under the top card. */
  quick?: { open: boolean; toggle: () => void };
}) {
  const { row: r, game, playthrough } = item;
  const drawer = useGameDrawer();
  const edit = useEditGame();
  const { run } = useRunAction();
  const pinned = usePinned() === r.gameId;
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"log" | "done" | "story" | null>(null);
  // Focus goes back to More first, so whatever opens next returns it there.
  const pick = (act: () => void) => {
    setMenu(false);
    more.current?.focus();
    act();
  };
  const links: [string, string | null][] = [
    ["Steam", f.steamAppId ? `https://store.steampowered.com/app/${f.steamAppId}` : null],
    ["Backloggd", f.backloggd],
    ["HowLongToBeat", f.hltb],
  ];
  return (
    <>
      <button type="button" className="btn primary" onClick={() => setDialog("log")}>
        <Icon icon={TimeIcon} small /> Log time
      </button>
      <TimerButton gameId={r.gameId} title={r.title} />
      {game.steamAppId ? (
        <a className="btn" href={`steam://run/${game.steamAppId}`}>
          <Icon icon={StartIcon} small /> Play on Steam
        </a>
      ) : null}
      {full ? (
        <button type="button" className="btn" onClick={() => setDialog("done")}>
          <Icon icon={Check} /> Mark complete
        </button>
      ) : null}
      <button ref={more} type="button" className="btn pl-actmore" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((o) => !o)}>
        More <Icon icon={ChevronDown} />
      </button>
      <Menu anchor={more.current} open={menu} onClose={() => setMenu(false)} label={`More for ${r.title}`}>
        {/* Twelve items at the most: on a short screen (a phone on its side) they scroll. */}
        <div className="pl-moremenu">
          {quick ? (
            <MenuOpt onSelect={() => pick(quick.toggle)}>
              <Icon icon={SlidersHorizontal} /> {quick.open ? "Close quick edit" : "Quick edit"}
            </MenuOpt>
          ) : null}
          {full ? (
            <MenuOpt onSelect={() => pick(() => edit(r.gameId, "play"))}>
              <Icon icon={Pencil} /> Edit
            </MenuOpt>
          ) : null}
          <MenuOpt onSelect={() => pick(() => drawer.open(r.gameId))}>
            <Icon icon={Info} /> Details
          </MenuOpt>
          {full ? (
            <MenuOpt onSelect={() => pick(() => setDialog("story"))}>
              <Icon icon={BookOpen} /> {storyAction(playthrough)}
            </MenuOpt>
          ) : null}
          <button type="button" className="opt" role="menuitemcheckbox" aria-checked={pinned} onClick={() => pick(() => (onPin?.(), setPinned(pinned ? null : r.gameId)))}>
            <Icon icon={PinIcon} small /> Pin to top
            {pinned ? <Icon icon={Check} className="k" /> : null}
          </button>
          {full ? (
            <>
              <div className="mh">This run</div>
              <MenuOpt onSelect={() => pick(() => void run(() => actions.endRun(r.gameId, "shelved"), `${r.title} shelved. Start it again to continue the run.`))}>
                <Icon icon={PauseIcon} small /> Shelve
              </MenuOpt>
              <MenuOpt onSelect={() => pick(() => void run(() => actions.endRun(r.gameId, "dropped"), `${r.title} dropped. Start it again to continue the run.`))}>
                <Icon icon={DropIcon} small /> Drop
              </MenuOpt>
              <MenuOpt onSelect={() => pick(() => void run(() => actions.toBacklog(r.gameId), `${r.title} moved back to the backlog.`))}>Back to backlog</MenuOpt>
            </>
          ) : null}
          <div className="mh">Open on</div>
          {links.map(([name, href]) =>
            href ? (
              <a key={name} className="opt" role="menuitem" href={href} target="_blank" rel="noreferrer noopener" aria-label={`${name} page for ${r.title}`} onClick={() => setMenu(false)}>
                {name}
                <Icon icon={ExternalLink} className="k" />
              </a>
            ) : null,
          )}
        </div>
      </Menu>
      {dialog === "log" ? <LogTimeDialog playthroughId={playthrough.id} title={r.title} onClose={() => setDialog(null)} /> : null}
      {dialog === "done" ? <MarkCompleteDialog game={game} playthrough={playthrough} playedMin={r.playedMin} today={today} onClose={() => setDialog(null)} /> : null}
      {dialog === "story" ? <StoryDialog game={game} playthrough={playthrough} today={today} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
