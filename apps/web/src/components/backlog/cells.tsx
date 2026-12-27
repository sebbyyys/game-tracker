import { ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { actions, useRunAction } from "../../lib/actions.ts";
import type { BacklogRow, ViewGame } from "../../lib/types.ts";
import { Menu, MenuOpt } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import { PRIORITY_OPTIONS, PriorityLabel, priorityColor, priorityValue, type PriorityOption } from "./shared.tsx";
import { CompletedIcon, StartIcon } from "../icons/OwnIcon.tsx";

export interface Row {
  game: ViewGame;
  row: BacklogRow;
}

/** The priority options, with H / M / L / N hotkeys like the mockup. */
export function PriorityOptions({ onPick, current }: { onPick: (v: PriorityOption) => void; current?: string | null }) {
  const keys: Record<string, PriorityOption> = { h: "High", m: "Medium", l: "Low", n: "Not set" };
  return (
    <div
      onKeyDown={(e: KeyboardEvent) => {
        const v = keys[e.key.toLowerCase()];
        if (v && !e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          onPick(v);
        }
      }}
    >
      {PRIORITY_OPTIONS.map((p) => (
        <MenuOpt key={p} checked={current === undefined ? undefined : (current ?? "Not set") === p} onSelect={() => onPick(p)}>
          <PriorityLabel priority={priorityValue(p)} />
          <kbd className="k">{p[0]}</kbd>
        </MenuOpt>
      ))}
    </div>
  );
}

/** What a row trigger opened: a game's priority menu or its actions menu, anchored to the clicked button. */
export interface RowPop {
  kind: "prio" | "row";
  game: ViewGame;
  anchor: HTMLElement;
}
export type OpenRowPop = (kind: RowPop["kind"], game: ViewGame, anchor: HTMLElement) => void;

/**
 * Priority as a coloured dot and word; click to change it in place. A plain button: the one shared menu lives in `RowMenus`.
 * `long` is the word in a line of text ("High priority"), coloured and without the dot.
 */
export function PriorityTrigger({ game, onOpen, long = false }: { game: ViewGame; onOpen: OpenRowPop; long?: boolean }) {
  const label = game.priority ?? "Not set";
  const c = priorityColor(game.priority);
  return (
    <button
      type="button"
      className={`prio${c ? "" : " unset"}${long ? " prio-word" : ""}`}
      style={c ? ({ "--c": c } as CSSProperties) : undefined}
      aria-haspopup="menu"
      aria-label={`Priority ${label} for ${game.title}, change`}
      onClick={(e) => onOpen("prio", game, e.currentTarget)}
    >
      {long ? (game.priority ? `${label} priority` : "No priority") : label}
    </button>
  );
}

/** The row's "more" button: one glyph (three dots drawn with a shadow), no SVG. */
export function KebabTrigger({ game, onOpen }: { game: ViewGame; onOpen: OpenRowPop }) {
  return (
    <button type="button" className="ibtn2 kebab" aria-label={`More actions for ${game.title}`} aria-haspopup="menu" onClick={(e) => onOpen("row", game, e.currentTarget)}>
      <span className="kdots" aria-hidden="true" />
    </button>
  );
}

/**
 * The single priority / row-actions menu for the whole table, mounted once and anchored to whichever trigger was clicked.
 * `pop` keeps the last target while the menu leaves, `open` says whether it is showing.
 */
export function RowMenus({
  pop,
  open,
  onClose,
  onStart,
  onEdit,
  onLog,
  onFinish,
}: {
  pop: RowPop | null;
  open: boolean;
  onClose: () => void;
  onStart: (g: ViewGame) => void;
  onEdit: (id: number) => void;
  /** The row menu also logs time (owned games); on phones it completes too. */
  onLog?: (g: ViewGame) => void;
  onFinish?: (g: ViewGame) => void;
}) {
  const { run } = useRunAction();
  if (!pop) return null;
  const { game, anchor, kind } = pop;
  if (kind === "prio")
    return (
      <Menu anchor={anchor} open={open} onClose={onClose} label={`Priority for ${game.title}`}>
        <div className="mh">Priority</div>
        <PriorityOptions
          current={game.priority}
          onPick={(v) => {
            onClose();
            anchor.focus();
            if ((game.priority ?? "Not set") === v) return;
            void run(() => actions.updateGame(game.id, { priority: priorityValue(v) }), `Priority of ${game.title} set to ${v.toLowerCase()}.`);
          }}
        />
      </Menu>
    );
  return (
    <Menu anchor={anchor} open={open} onClose={onClose} label={`Actions for ${game.title}`} align="end">
      <MenuOpt
        onSelect={() => {
          onClose();
          onStart(game);
        }}
      >
        <Icon icon={StartIcon} /> Start playing
      </MenuOpt>
      {onLog && game.owned ? (
        <MenuOpt
          onSelect={() => {
            onClose();
            onLog(game);
          }}
        >
          <Icon icon={Plus} /> Log time
        </MenuOpt>
      ) : null}
      {onFinish ? (
        <MenuOpt
          onSelect={() => {
            onClose();
            onFinish(game);
          }}
        >
          <Icon icon={CompletedIcon} /> Mark complete
        </MenuOpt>
      ) : null}
      <MenuOpt
        onSelect={() => {
          onClose();
          onEdit(game.id);
        }}
      >
        <Icon icon={Pencil} /> Edit
      </MenuOpt>
      <MenuOpt
        onSelect={() => {
          onClose();
          void run(() => actions.deleteGame(game.id), `${game.title} deleted.`);
        }}
      >
        <Icon icon={Trash2} /> Delete
      </MenuOpt>
    </Menu>
  );
}

/** A button that opens a Menu; the menu body is passed as a function so it can close itself. */
export function MenuButton({ label, menuLabel, children, icon = true }: { label: string; menuLabel: string; children: (close: () => void) => React.ReactNode; icon?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={ref} type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label}
        {icon ? <Icon icon={ChevronDown} /> : null}
      </button>
      <Menu anchor={ref.current} open={open} onClose={() => setOpen(false)} label={menuLabel}>
        {children(() => setOpen(false))}
      </Menu>
    </>
  );
}
