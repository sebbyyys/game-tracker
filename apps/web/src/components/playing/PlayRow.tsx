import { AlertCircle, Check, MoreHorizontal, Pencil } from "lucide-react";
import { useState } from "react";
import { formatDuration } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { lastPlayedText } from "../../lib/dates.ts";
import { useGameDrawer } from "../../router.tsx";
import { AddTime } from "../actions/AddTime.tsx";
import { EditPlaythroughDialog } from "../actions/EditPlaythroughDialog.tsx";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { Menu, MenuOpt } from "../Menu.tsx";
import { GameArt, Icon, Skel } from "../ui.tsx";
import { Bar, Pct, quietNote, TimeLeft, useShowTimeLeft, type PlayingItem } from "./parts.tsx";

/**
 * One game on the go, for the dashboard's Now playing band: art, title and meta, time left (unless hidden in Settings),
 * progress, then the "+ time" chips and a menu. `enter` grows the progress bar in on mount (first visit only).
 * Rows keep one height whatever the data, so lists don't jump. The Now playing page has its own layouts (PlayList, PlayPanes, PlayCards).
 */
export function PlayRow({ item, today, enter = false }: { item: PlayingItem; today: string; enter?: boolean }) {
  const r = item.row;
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const showLeft = useShowTimeLeft();
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [completing, setCompleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const frac = r.progress ?? 0;
  const pct = Math.round(frac * 100);
  const note = quietNote(r);
  const open = () => drawer.open(r.gameId);
  return (
    <article className={`pr band${showLeft ? "" : " noleft"}${r.onHold ? " held" : ""}`} aria-label={r.title}>
      <button type="button" className="pr-art" tabIndex={-1} aria-hidden="true" onClick={open}>
        <GameArt game={item.game} w={112} />
      </button>
      <div className="pr-main">
        <h3 className="pr-title" title={r.title}>
          <button type="button" onClick={open}>
            {r.title}
          </button>
        </h3>
        <dl className="pr-meta">
          {showLeft ? (
            <div>
              <dt>Target</dt>
              <dd>{r.target}</dd>
            </div>
          ) : null}
          <div className="plat">
            <dt>Platform</dt>
            <dd>{r.platform ?? "—"}</dd>
          </div>
          <div className={note ? "quiet" : undefined} title={note ?? undefined}>
            <dt>Last played</dt>
            <dd>
              {note ? <Icon icon={AlertCircle} /> : null}
              {lastPlayedText(r, today)}
            </dd>
          </div>
        </dl>
      </div>
      {showLeft ? (
        <div className="pr-left">
          <TimeLeft minutes={r.hoursLeftMin} />
          <span>{r.hoursLeftMin == null ? "no target time" : "left"}</span>
        </div>
      ) : null}
      <div className="pr-prog">
        {showLeft ? (
          <>
            <Bar title={r.title} frac={frac} pct={pct} enter={enter} />
            <span className="pct">
              <Pct pct={pct} /> of {r.targetMin == null ? "?" : formatDuration(r.targetMin)}
            </span>
          </>
        ) : (
          <span className="pct played">
            <b>{formatDuration(r.playedMin)}</b> played
          </span>
        )}
      </div>
      <div className="pr-act">
        <AddTime playthroughId={r.playthroughId} title={r.title} compact />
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
      {/* The dialogs read only id and title from the game, which a view row has. */}
      {completing ? <MarkCompleteDialog game={item.game} playthrough={item.playthrough} today={today} onClose={() => setCompleting(false)} /> : null}
      {editing ? <EditPlaythroughDialog game={item.game} playthrough={item.playthrough} today={today} onClose={() => setEditing(false)} /> : null}
    </article>
  );
}

/** The same grid with blanks, for loading: keeps the row's final height. */
export function PlayRowSkeleton() {
  return (
    <div className="pr band sk" aria-hidden="true">
      <span className="pr-art">
        <Skel w={112} h={52} r={4} />
      </span>
      <div className="pr-main">
        <Skel w="55%" h={22} />
        <Skel w="75%" h={14} style={{ marginTop: 10 }} />
      </div>
      <div className="pr-left">
        <Skel w={88} h={26} style={{ marginLeft: "auto" }} />
      </div>
      <div className="pr-prog">
        <Skel h={6} r={3} />
      </div>
      <div className="pr-act">
        <Skel w={240} h={32} r={8} />
      </div>
    </div>
  );
}
