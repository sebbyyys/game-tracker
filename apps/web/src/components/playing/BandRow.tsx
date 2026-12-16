import { AlertCircle, Check, MoreHorizontal, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";
import { formatDuration } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useGameDrawer } from "../../router.tsx";
import { AddTime } from "../actions/AddTime.tsx";
import { EditPlaythroughDialog } from "../actions/EditPlaythroughDialog.tsx";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { Menu, MenuOpt } from "../Menu.tsx";
import { GameArt, Icon, Skel } from "../ui.tsx";
import { withSteamPlayed } from "./order.ts";
import { Bar, Pct, quietNote, TimeLeft, useShowTimeLeft, type PlayingItem } from "./parts.tsx";
import "../../styles/band.css";

/**
 * One game on the go in the dashboard's Now playing band: a single slim row with small art, title and target,
 * a thin progress bar, time left, and a "+" that opens the time presets in place. Time is mostly logged by Steam sync.
 * The Now playing page has its own layouts (PlayList, PlayPanes, PlayCards).
 */
export function BandRow({ item: raw, today, enter = false }: { item: PlayingItem; today: string; enter?: boolean }) {
  const item = withSteamPlayed(raw, today);
  const r = item.row;
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const ongoing = item.game.ongoing;
  const showLeft = useShowTimeLeft() && !ongoing;
  const [adding, setAdding] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [completing, setCompleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const frac = r.progress ?? 0;
  const pct = Math.round(frac * 100);
  const note = quietNote(r, ongoing);
  const open = () => drawer.open(r.gameId);
  return (
    <article className={`pr br${showLeft ? "" : " noleft"}${r.onHold ? " held" : ""}${adding ? " adding" : ""}`} aria-label={r.title}>
      <button type="button" className="pr-art" tabIndex={-1} aria-hidden="true" onClick={open}>
        <GameArt game={item.game} w={96} />
      </button>
      <div className="pr-main">
        <h3 className="pr-title" title={r.title}>
          <button type="button" onClick={open}>{r.title}</button>
        </h3>
        <span className={`br-sub${note ? " quiet" : ""}`} title={note ?? undefined}>
          {note ? <Icon icon={AlertCircle} /> : null}
          {showLeft ? r.target : ongoing ? [r.platform, "Ongoing"].filter(Boolean).join(", ") : r.platform ?? ""}
        </span>
      </div>
      <div className="pr-prog">
        {showLeft ? (
          <>
            <Bar title={r.title} frac={frac} pct={pct} enter={enter} head={false} />
            <span className="pct"><Pct pct={pct} /></span>
          </>
        ) : (
          <span className="pct played"><b>{formatDuration(r.playedMin)}</b> played</span>
        )}
      </div>
      {showLeft ? (
        <div className="pr-left">
          <TimeLeft minutes={r.hoursLeftMin} />
          <span>{r.hoursLeftMin == null ? "no target" : "left"}</span>
        </div>
      ) : null}
      <div className="pr-act">
        {adding ? (
          <>
            <AddTime playthroughId={r.playthroughId} title={r.title} compact startOpen onDone={() => setAdding(false)} />
            <button type="button" className="ibtn2" aria-label={`Close add time for ${r.title}`} onClick={() => setAdding(false)}><Icon icon={X} /></button>
          </>
        ) : (
          <button type="button" className="ibtn2 br-plus" aria-label={`Add time to ${r.title}`} title="Add time" onClick={() => setAdding(true)}><Icon icon={Plus} /></button>
        )}
        <button ref={setAnchor} type="button" className="ibtn2 pr-kebab" aria-label={`More actions for ${r.title}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
          <Icon icon={MoreHorizontal} />
        </button>
        <Menu anchor={anchor} open={menuOpen} onClose={() => setMenuOpen(false)} label={`Actions for ${r.title}`} align="end">
          <MenuOpt onSelect={() => { setMenuOpen(false); setCompleting(true); }}>
            <Icon icon={Check} /> Mark complete
          </MenuOpt>
          <MenuOpt onSelect={() => { setMenuOpen(false); setEditing(true); }}>
            <Icon icon={Pencil} /> Edit playthrough
          </MenuOpt>
          <MenuOpt onSelect={() => { setMenuOpen(false); void run(() => actions.toBacklog(r.gameId), `${r.title} moved back to the backlog.`); }}>
            Move back to backlog
          </MenuOpt>
        </Menu>
      </div>
      {completing ? <MarkCompleteDialog game={item.game} playthrough={item.playthrough} today={today} onClose={() => setCompleting(false)} /> : null}
      {editing ? <EditPlaythroughDialog game={item.game} playthrough={item.playthrough} today={today} onClose={() => setEditing(false)} /> : null}
    </article>
  );
}

/** Blanks at the final row height, for loading. */
export function BandRowSkeleton() {
  return (
    <div className="pr br sk" aria-hidden="true">
      <span className="pr-art"><Skel w={96} h={45} r={4} /></span>
      <div className="pr-main"><Skel w="50%" h={18} /></div>
      <div className="pr-prog"><Skel h={5} r={3} /></div>
      <div className="pr-left"><Skel w={70} h={22} style={{ marginLeft: "auto" }} /></div>
      <div className="pr-act"><Skel w={72} h={32} r={8} /></div>
    </div>
  );
}
