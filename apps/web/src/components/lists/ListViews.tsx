import { GripVertical, X } from "lucide-react";
import { useId } from "react";
import type { ListEntry, ListGame } from "@gt/core";
import { statusOf } from "../../lib/nav.ts";
import type { Placed } from "../../lib/listViews.ts";
import { useEnrich } from "../../lib/queries.ts";
import { useDragReorder } from "../../lib/useDragReorder.ts";
import { CoverArt } from "../completed/CoverWall.tsx";
import { PlatformLabel } from "../platforms/PlatformIcon.tsx";
import { GameArt, Icon, IconButton, Pill } from "../ui.tsx";
import { Gallery } from "../views/Gallery.tsx";
import "../../styles/completed.css"; // the gallery's portrait covers

type Entry = Placed<ListEntry>;

/** What every view of a list is given. */
export interface ViewProps {
  label: string;
  /** What is shown, in the order shown. */
  entries: Entry[];
  /** How many games the list has, shown or not. */
  total: number;
  numbered: boolean;
  /** Only your own order, with every game shown, can be rearranged. */
  movable: boolean;
  onMove: (gameId: number, to: number) => void;
  onOpen: (gameId: number) => void;
  onRemove: (game: ListGame) => void;
}

const useMoves = <W extends HTMLElement>({ entries, movable, onMove }: ViewProps, items: string) =>
  useDragReorder<W>({ items, ids: entries.map((e) => e.game.id), onMove: movable ? onMove : undefined, rootClass: "ach-dragging" });

function Grip({ entry, total, moves, className = "lst-grip" }: { entry: Entry; total: number; moves: Pick<ReturnType<typeof useDragReorder>, "startDrag" | "gripKey">; className?: string }) {
  return (
    <button
      type="button"
      className={className}
      data-grip={entry.game.id}
      aria-label={`Move ${entry.game.title}, position ${entry.n} of ${total}`}
      aria-description="Drag, or press the arrow keys to move it."
      title="Drag to reorder, or use the arrow keys"
      onPointerDown={(e) => {
        e.stopPropagation(); // a finger resting on the grip is not a long press on the game
        moves.startDrag(e, entry.game.id);
      }}
      onKeyDown={(e) => moves.gripKey(e, entry.game.id)}
    >
      <Icon icon={GripVertical} />
    </button>
  );
}

const Remove = ({ game, onRemove }: { game: ListGame; onRemove: (game: ListGame) => void }) => <IconButton icon={X} label={`Remove ${game.title} from this list`} className="lst-x" onClick={() => onRemove(game)} />;

const Score = ({ score }: { score: number | null }) => (
  <span className="lst-score">
    {score == null ? (
      <span className="muted">Not scored</span>
    ) : (
      <>
        <b>{score}</b>/10
      </>
    )}
  </span>
);

const Status = ({ game }: { game: ListGame }) => {
  const { hue, label } = statusOf(game);
  return <Pill hue={hue}>{label}</Pill>;
};

/** One line per game: the plain list. */
export function ListRows(props: ViewProps) {
  const { label, entries, total, numbered, movable, onOpen, onRemove } = props;
  const moves = useMoves<HTMLOListElement>(props, ".lst-item");
  return (
    <ol className={`lst-items${numbered ? " numbered" : ""}`} ref={moves.wrap} aria-label={label}>
      {entries.map((it) => (
        <li key={it.game.id} className={`lst-item${moves.drag?.id === it.game.id ? " dragging" : ""}${moves.dropClass(it.game.id)}`}>
          {movable ? <Grip entry={it} total={total} moves={moves} /> : null}
          {numbered ? <span className="lst-num">{it.n}</span> : null}
          <button type="button" className="lst-open" data-game-id={it.game.id} onClick={() => onOpen(it.game.id)}>
            <GameArt game={it.game} w={64} />
            <span className="lst-txt">
              <span className="lst-title">{it.game.title}</span>
              <span className="lst-sub">
                <Status game={it.game} />
                {it.game.releaseYear ? <span>{it.game.releaseYear}</span> : null}
              </span>
              {it.note ? <span className="lst-why">{it.note}</span> : null}
            </span>
          </button>
          <Score score={it.game.score} />
          <Remove game={it.game} onRemove={onRemove} />
        </li>
      ))}
    </ol>
  );
}

/** For reading a list as an article: a bigger cover, the facts and the whole note. */
export function ListDetails(props: ViewProps) {
  const { label, entries, total, numbered, movable, onOpen, onRemove } = props;
  const portraits = useEnrich().data?.enabled === true;
  const moves = useMoves<HTMLOListElement>(props, ".lst-item");
  return (
    <ol className={`lst-details${numbered ? " numbered" : ""}`} ref={moves.wrap} aria-label={label}>
      {entries.map((it) => (
        <li key={it.game.id} className={`lst-item${moves.drag?.id === it.game.id ? " dragging" : ""}${moves.dropClass(it.game.id)}`}>
          {movable ? <Grip entry={it} total={total} moves={moves} /> : null}
          {numbered ? <span className="lst-num">{it.n}</span> : null}
          {/* The title is the button; the cover opens the game too, for the mouse and the finger. */}
          <button type="button" className="lst-dcover" tabIndex={-1} aria-hidden="true" data-game-id={it.game.id} onClick={() => onOpen(it.game.id)}>
            <span className="cw-art">
              <CoverArt game={it.game} portraits={portraits} />
            </span>
          </button>
          <div className="lst-dhead">
            <h2 className="lst-dtitle">
              <button type="button" className="lst-open" data-game-id={it.game.id} onClick={() => onOpen(it.game.id)}>
                <span className="lst-title">{it.game.title}</span>
              </button>
            </h2>
            <div className="lst-sub">
              {it.game.releaseYear ? <span>{it.game.releaseYear}</span> : null}
              {it.game.platform ? <PlatformLabel name={it.game.platform} /> : null}
              <Status game={it.game} />
              <Score score={it.game.score} />
            </div>
          </div>
          {it.note ? <p className="lst-why">{it.note}</p> : null}
          <Remove game={it.game} onRemove={onRemove} />
        </li>
      ))}
    </ol>
  );
}

/** A grid of tall covers, made of the gallery's cover cards. */
export function ListCovers(props: ViewProps) {
  const { label, entries, total, numbered, movable, onOpen, onRemove } = props;
  const id = useId();
  const portraits = useEnrich().data?.enabled === true;
  const moves = useMoves<HTMLDivElement>(props, ".gl-page > .gl > .gl-row > .gl-card");
  const noteId = (e: Entry) => (e.note ? `${id}-n${e.game.id}` : undefined);
  return (
    <div className="lst-covers" ref={moves.wrap}>
      <Gallery<Entry>
        items={entries}
        getId={(e) => e.game.id}
        gameId={(e) => e.game.id}
        label={label}
        scroll="page"
        minCardWidth={140}
        onOpen={(e) => onOpen(e.game.id)}
        art={(e) => e.game}
        title={(e) => e.game.title}
        name={(e) => `${numbered ? `${e.n}. ` : ""}${e.game.title}, ${statusOf(e.game).label}, ${e.game.score == null ? "not scored" : `scored ${e.game.score} out of 10`}`}
        describedBy={noteId}
        className={(e) => `${moves.drag?.id === e.game.id ? "dragging" : ""}${moves.dropClass(e.game.id)}`}
        actions={(e) => (
          <>
            {movable ? <Grip entry={e} total={total} moves={moves} className="ibtn2 lst-cgrip" /> : null}
            <Remove game={e.game} onRemove={onRemove} />
          </>
        )}
        cover={(e) => (
          <>
            <span className="cw-art">
              <CoverArt game={e.game} portraits={portraits} />
              <span className="cw-info">
                <span className="cw-info-t">{e.game.title}</span>
                <span className="cw-more">
                  <span>{e.game.score == null ? "Not scored" : `Scored ${e.game.score}/10`}</span>
                  {e.note ? (
                    <span className="lst-cnote" id={noteId(e)}>
                      {e.note}
                    </span>
                  ) : null}
                </span>
              </span>
              {numbered ? <span className="cw-mark lst-cnum">{e.n}</span> : null}
            </span>
            <span className="cw-cap">{e.game.title}</span>
          </>
        )}
      />
    </div>
  );
}
