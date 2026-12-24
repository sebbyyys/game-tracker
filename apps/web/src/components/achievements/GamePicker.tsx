import { useId, useMemo, useState } from "react";
import { useGameIndex } from "../../lib/queries.ts";
import { GameArt } from "../GameArt.tsx";

/** Searchable select over all games: type to filter, arrow keys and Enter to choose. */
export function GamePicker({ value, onChange, label = "Game", autoFocus, exclude }: { value: number | null; onChange: (id: number | null) => void; label?: string; autoFocus?: boolean; exclude?: number | readonly number[] }) {
  const games = useGameIndex();
  const id = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const selected = games.data?.find((g) => g.id === value) ?? null;
  const matches = useMemo(() => {
    const n = q.trim().toLowerCase();
    const out = new Set(typeof exclude === "number" ? [exclude] : exclude);
    return (games.data ?? []).filter((g) => !out.has(g.id) && (!n || g.title.toLowerCase().includes(n))).slice(0, 8);
  }, [games.data, q, exclude]);

  const choose = (gid: number) => {
    onChange(gid);
    setQ("");
    setOpen(false);
  };

  return (
    <div className="field gpick">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="inp"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-l`}
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={games.isLoading ? "Loading games…" : "Search your games"}
        value={open ? q : (selected?.title ?? q)}
        onFocus={() => {
          setOpen(true);
          setQ("");
        }}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setHi((h) => Math.min(h + 1, matches.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter" && open && matches[hi]) {
            e.preventDefault();
            choose(matches[hi]!.id);
          } else if (e.key === "Escape" && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {open ? (
        <ul id={`${id}-l`} role="listbox" className="gpick-list">
          {matches.length === 0 ? <li className="none">No game matches "{q}"</li> : null}
          {matches.map((g, i) => (
            <li key={g.id} role="option" aria-selected={g.id === value} className={i === hi ? "hi" : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(g.id)}>
              <GameArt game={g} w={40} />
              <span>{g.title}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
