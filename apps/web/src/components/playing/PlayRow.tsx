import { AlertCircle, Check, MoreHorizontal, Pencil } from "lucide-react";
import { useState } from "react";
import { formatDuration } from "@gt/core";
import type { PlayingRow } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { lastPlayedText, shortDate } from "../../lib/dates.ts";
import type { Game, Playthrough, ViewGame } from "../../lib/types.ts";
import { useGameDrawer } from "../../router.tsx";
import { AddTime } from "../actions/AddTime.tsx";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { Menu, MenuOpt } from "../Menu.tsx";
import { BigDuration, GameArt, Icon, Skel } from "../ui.tsx";
import { EditPlaythroughDialog } from "./EditPlaythroughDialog.tsx";
import { useTween } from "./motion.tsx";

export interface PlayingItem {
  game: ViewGame;
  playthrough: Playthrough;
  row: PlayingRow;
}

/** After this many days without time logged, the row gets a quiet orange note. */
export const QUIET_AFTER_DAYS = 30;

/** Pace in words, e.g. "3h 20m a week". */
export const paceText = (r: PlayingRow) => (r.paceMinPerWeek == null ? "—" : `${formatDuration(Math.round(r.paceMinPerWeek))} a week`);

/** Why there's no estimated finish. */
export function noEstimateReason(r: PlayingRow): string {
  if (r.targetMin == null) return "no target time";
  if (r.daysActive == null) return "no start date";
  if (r.daysActive <= 0) return "started today";
  return "nothing logged yet";
}

/** The "not played for a while" note, or null. Counts from the last session, or from the start if nothing was ever logged. */
export function quietNote(r: PlayingRow): string | null {
  const days = r.daysSincePlayed ?? r.daysActive;
  if (days == null || days < QUIET_AFTER_DAYS) return null;
  return r.lastPlayedOn ? `Not played in ${days} days` : `No time logged in ${days} days`;
}

/** The big "time left" number: rolls to the new value when a session is added. */
function TimeLeft({ minutes }: { minutes: number | null }) {
  const v = useTween(minutes);
  return <b>{v == null ? "—" : <BigDuration minutes={Math.round(v)} />}</b>;
}

function Pct({ pct }: { pct: number }) {
  const v = useTween(pct);
  return <b>{Math.round(v ?? pct)}%</b>;
}

/** Progress track: the fill scales from the left (transform only) and a glowing head rides its end. */
function Bar({ title, frac, pct, enter }: { title: string; frac: number; pct: number; enter: boolean }) {
  const p = Math.max(0.012, Math.min(1, frac));
  return (
    <div className={`pbar${enter ? " enter" : ""}`} role="progressbar" aria-label={`Progress on ${title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span className="pbar-clip">
        <i className="pbar-fill" style={{ ["--p" as string]: p }} />
      </span>
      <b className="pbar-head" style={{ ["--p" as string]: p }} />
    </div>
  );
}

function AreaCell({ item, editing, onDone }: { item: PlayingItem; editing: boolean; onDone: () => void }) {
  const { run } = useRunAction();
  const cur = item.row.currentArea;
  const [val, setVal] = useState(cur ?? "");
  const save = async () => {
    onDone();
    const next = val.trim() || null;
    if (next === cur) return;
    await run(() => actions.updatePlaythrough(item.row.playthroughId, { currentArea: next }), `Updated the area for ${item.row.title}.`);
  };
  if (editing)
    return (
      <input
        className="area-inp"
        autoFocus
        value={val}
        aria-label={`Current area for ${item.row.title}`}
        placeholder="Where are you?"
        onChange={(e) => setVal(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
          if (e.key === "Escape") onDone();
        }}
      />
    );
  return <>{cur ?? <span className="none">—</span>}</>;
}

/**
 * One game on the go, for the dashboard band (`variant="band"`) and the Now playing page (`variant="page"`).
 * The same grid in both: art, title and meta, time left, progress, then the "+ time" chips and a menu.
 * The page adds a row of pace and finish facts. `enter` grows the progress bar in on mount (first visit only). Rows keep one height whatever the data, so lists don't jump.
 */
export function PlayRow({ item, today, variant, enter = false }: { item: PlayingItem; today: string; variant: "band" | "page"; enter?: boolean }) {
  const r = item.row;
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [completing, setCompleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editArea, setEditArea] = useState(false);
  const frac = r.progress ?? 0;
  const pct = Math.round(frac * 100);
  const note = quietNote(r);
  const page = variant === "page";
  const open = () => drawer.open(r.gameId);
  return (
    <article className={`pr ${variant}`} aria-label={r.title}>
      <button type="button" className="pr-art" tabIndex={-1} aria-hidden="true" onClick={open}>
        <GameArt game={item.game} w={page ? 144 : 112} />
      </button>
      <div className="pr-main">
        <h3 className="pr-title" title={r.title}>
          <button type="button" onClick={open}>
            {r.title}
          </button>
        </h3>
        <dl className="pr-meta">
          <div>
            <dt>Target</dt>
            <dd>{r.target}</dd>
          </div>
          <div>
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
          {page ? (
            <div className="area">
              <dt>Area</dt>
              <dd>
                <AreaCell item={item} editing={editArea} onDone={() => setEditArea(false)} />
              </dd>
            </div>
          ) : null}
        </dl>
      </div>
      <div className="pr-left">
        <TimeLeft minutes={r.hoursLeftMin} />
        <span>{r.hoursLeftMin == null ? "no target time" : "left"}</span>
      </div>
      <div className="pr-prog">
        <Bar title={r.title} frac={frac} pct={pct} enter={enter} />
        <span className="pct">
          <Pct pct={pct} /> of {r.targetMin == null ? "?" : formatDuration(r.targetMin)}
        </span>
      </div>
      {page ? (
        <dl className="pr-facts">
          <div>
            <dt>Played</dt>
            <dd>{formatDuration(r.playedMin)}</dd>
          </div>
          <div>
            <dt>Days active</dt>
            <dd>{r.daysActive ?? "—"}</dd>
          </div>
          <div>
            <dt>Pace</dt>
            <dd>{paceText(r)}</dd>
          </div>
          <div>
            <dt>Estimated finish</dt>
            <dd>{r.estFinish ? shortDate(r.estFinish, today) : <span className="none">{noEstimateReason(r)}</span>}</dd>
          </div>
        </dl>
      ) : null}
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
          {page ? (
            <MenuOpt onSelect={() => { setMenuOpen(false); setEditArea(true); }}>
              <Icon icon={Pencil} /> Set current area
            </MenuOpt>
          ) : null}
          <MenuOpt onSelect={() => { setMenuOpen(false); void run(() => actions.toBacklog(r.gameId), `${r.title} moved back to the backlog.`); }}>
            Move back to backlog
          </MenuOpt>
        </Menu>
      </div>
      {/* The dialogs read only id and title from the game, which a view row has. */}
      {completing ? <MarkCompleteDialog game={item.game as Game} playthrough={item.playthrough} today={today} onClose={() => setCompleting(false)} /> : null}
      {editing ? <EditPlaythroughDialog game={item.game} playthrough={item.playthrough} today={today} onClose={() => setEditing(false)} /> : null}
    </article>
  );
}

/** The same grid with blanks, for loading: keeps the row's final height. */
export function PlayRowSkeleton({ variant }: { variant: "band" | "page" }) {
  const page = variant === "page";
  return (
    <div className={`pr ${variant} sk`} aria-hidden="true">
      <span className="pr-art">
        <Skel w={page ? 144 : 112} h={page ? 67 : 52} r={4} />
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
      {page ? <div className="pr-facts"><Skel h={14} w="70%" /></div> : null}
      <div className="pr-act">
        <Skel w={240} h={32} r={8} />
      </div>
    </div>
  );
}
