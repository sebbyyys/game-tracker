import { useNavigate } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDuration } from "@gt/core";
import { SECTIONS, STATUS_HUE, STATUS_LABEL, hueVars } from "../lib/nav.ts";
import { useGames } from "../lib/queries.ts";
import { toggleTheme } from "../lib/theme.ts";
import { useGameDrawer } from "../router.tsx";
import { Icon } from "./ui.tsx";

interface Item {
  key: string;
  group: string;
  label: string;
  hint?: string;
  hue?: Parameters<typeof hueVars>[0];
  icon?: (typeof SECTIONS)[number]["icon"];
  run: () => void;
}

/** Ctrl/⌘K: jump to a section, open any game, or run a command. */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const navigate = useNavigate();
  const drawer = useGameDrawer();
  const games = useGames();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setQ("");
      setSel(0);
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const needle = q.trim().toLowerCase();
    const sections: Item[] = SECTIONS.map((s) => ({
      key: `s${s.to}`,
      group: "Go to",
      label: s.label,
      hue: s.hue,
      icon: s.icon,
      run: () => void navigate({ to: s.to }),
    }));
    const commands: Item[] = [
      { key: "c-theme", group: "Commands", label: "Switch light / dark mode", run: toggleTheme },
      { key: "c-add", group: "Commands", label: "Add a game to the backlog", run: () => void navigate({ to: "/backlog", search: { add: 1 } as never }) },
      { key: "c-backup", group: "Commands", label: "Download a backup", run: () => void navigate({ to: "/settings" }) },
      { key: "c-pick", group: "Commands", label: "Pick a game for tonight", run: () => void navigate({ to: "/", search: { pick: 1 } as never }) },
      { key: "c-wrapped", group: "Commands", label: "See your year in games (Wrapped)", run: () => void navigate({ to: "/wrapped" }) },
      { key: "c-activity", group: "Commands", label: "Open the activity log", run: () => void navigate({ to: "/activity" }) },
    ];
    const gameItems: Item[] = (games.data ?? []).map((g) => ({
      key: `g${g.id}`,
      group: "Games",
      label: g.title,
      hint: `${STATUS_LABEL[g.status]}${g.hltbMainMin ? `, ${formatDuration(g.hltbMainMin)}` : ""}`,
      hue: STATUS_HUE[g.status],
      run: () => drawer.open(g.id),
    }));
    if (!needle) return [...sections, ...commands];
    const match = (s: string) => s.toLowerCase().includes(needle);
    return [...sections.filter((i) => match(i.label)), ...gameItems.filter((i) => match(i.label)).slice(0, 30), ...commands.filter((i) => match(i.label))];
  }, [q, games.data, navigate, drawer]);

  const run = (i: Item | undefined) => {
    if (!i) return;
    onClose();
    i.run();
  };

  let lastGroup = "";
  return (
    <dialog
      ref={ref}
      className="pal"
      aria-label="Search"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="pal-field">
        <Icon icon={Search} />
        <input
          autoFocus
          value={q}
          placeholder="Search games, sections and commands"
          aria-label="Search"
          aria-controls="pal-list"
          aria-activedescendant={items[sel] ? `pal-${items[sel].key}` : undefined}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((s) => Math.min(items.length - 1, s + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(items[sel]);
            }
          }}
        />
        <kbd>Esc</kbd>
      </div>
      <ul id="pal-list" className="pal-list" role="listbox">
        {items.length === 0 ? <li className="grp">No matches for “{q}”.</li> : null}
        {items.map((i, idx) => {
          const head = i.group !== lastGroup ? <li className="grp" key={`h${i.group}`}>{i.group}</li> : null;
          lastGroup = i.group;
          return [
            head,
            <li key={i.key}>
              <button
                id={`pal-${i.key}`}
                role="option"
                aria-selected={idx === sel}
                style={i.hue ? hueVars(i.hue) : undefined}
                onMouseMove={() => setSel(idx)}
                onClick={() => run(i)}
              >
                {i.icon ? <Icon icon={i.icon} /> : <span className="dot" style={{ background: i.hue ? "var(--h)" : "var(--text3)" }} />}
                <span className="tl">{i.label}</span>
                {i.hint ? <span className="muted">{i.hint}</span> : null}
              </button>
            </li>,
          ];
        })}
      </ul>
    </dialog>
  );
}
