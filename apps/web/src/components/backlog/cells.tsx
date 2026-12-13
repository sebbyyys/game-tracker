import { ChevronDown, MoreHorizontal, Play, Pencil, Trash2 } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { actions, useRunAction } from "../../lib/actions.ts";
import type { BacklogRow, Game } from "../../lib/types.ts";
import { Menu, MenuOpt } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import { PRIORITY_OPTIONS, PriorityLabel, priorityValue, type PriorityOption } from "./shared.tsx";

export interface Row {
  game: Game;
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

/** Priority as a coloured dot and word; click to change it in place. */
export function PriorityCell({ game }: { game: Game }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const { run } = useRunAction();
  const label = game.priority ?? "Not set";
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`prio${game.priority ? "" : " unset"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Priority ${label} for ${game.title}, change`}
        onClick={() => setOpen((o) => !o)}
      >
        <PriorityLabel priority={game.priority} />
      </button>
      <Menu anchor={ref.current} open={open} onClose={() => setOpen(false)} label={`Priority for ${game.title}`}>
        <div className="mh">Priority</div>
        <PriorityOptions
          current={game.priority}
          onPick={(v) => {
            setOpen(false);
            ref.current?.focus();
            if ((game.priority ?? "Not set") === v) return;
            void run(() => actions.updateGame(game.id, { priority: priorityValue(v) }), `Priority of ${game.title} set to ${v.toLowerCase()}.`);
          }}
        />
      </Menu>
    </>
  );
}

/** Kebab menu at the end of each row: Start playing, Edit, Delete. */
export function RowMenu({ game, onStart, onEdit }: { game: Game; onStart: () => void; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const { run } = useRunAction();
  return (
    <>
      <button ref={ref} type="button" className="ibtn2 kebab" aria-label={`More actions for ${game.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon icon={MoreHorizontal} />
      </button>
      <Menu anchor={ref.current} open={open} onClose={() => setOpen(false)} label={`Actions for ${game.title}`} align="end">
        <MenuOpt
          onSelect={() => {
            setOpen(false);
            onStart();
          }}
        >
          <Icon icon={Play} /> Start playing
        </MenuOpt>
        <MenuOpt
          onSelect={() => {
            setOpen(false);
            onEdit();
          }}
        >
          <Icon icon={Pencil} /> Edit
        </MenuOpt>
        <MenuOpt
          onSelect={() => {
            setOpen(false);
            void run(() => actions.deleteGame(game.id), `${game.title} deleted.`);
          }}
        >
          <Icon icon={Trash2} /> Delete
        </MenuOpt>
      </Menu>
    </>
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
