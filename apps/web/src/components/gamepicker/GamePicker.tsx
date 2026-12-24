import { RefreshCw, Search, SearchX, ServerOff } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { EmptyState, Icon, Skel } from "../ui.tsx";
import { CandidateOption } from "./CandidateCard.tsx";
import { pickerHint } from "./hint.ts";
import { MIN_QUERY, useGameSearch } from "./queries.ts";
import type { Candidate } from "./types.ts";
import "../../styles/gamepicker.css";

/**
 * Search box plus rich result cards (picture, title, year, platforms, genres, rating, summary, lengths).
 * Type to search (debounced), Down / Up move through the cards, Enter or a click picks one.
 * What happens on a pick is up to the caller. `onManual` adds an "Enter details by hand" way out.
 */
export function GamePicker({
  initialQuery = "",
  onPick,
  onManual,
  autoFocus = true,
  label = "Search for a game",
  placeholder = "Search by title, like Hollow Knight",
}: {
  initialQuery?: string;
  onPick: (c: Candidate, source: "igdb" | "steam") => void;
  onManual?: () => void;
  autoFocus?: boolean;
  label?: string;
  placeholder?: string;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const [q, setQ] = useState(initialQuery);
  const [act, setAct] = useState(0);
  const s = useGameSearch(q);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const hint = pickerHint();
  const results = useMemo(() => (s.ready ? (s.query.data?.results ?? []) : []), [s.ready, s.query.data]);
  const source = s.query.data?.source;
  const active = results.length === 0 ? -1 : Math.min(act, results.length - 1);
  useEffect(() => setAct(0), [results]);
  useEffect(() => {
    if (active >= 0) listRef.current?.querySelector(`[id="${uid}-o${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, uid]);

  const key = (e: KeyboardEvent) => {
    if (results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAct((active + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setAct((active - 1 + results.length) % results.length);
    } else if (e.key === "Home" && e.ctrlKey) {
      e.preventDefault();
      setAct(0);
    } else if (e.key === "End" && e.ctrlKey) {
      e.preventDefault();
      setAct(results.length - 1);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const c = results[active];
      if (c && source) onPick(c, source);
    }
  };
  // Enter on a field inside a dialog form would submit it; with no result to pick it does nothing.
  const enterGuard = (e: KeyboardEvent) => {
    if (e.key === "Enter") e.preventDefault();
  };

  const manual = onManual ? (
    <button type="button" className="btn" onClick={onManual}>
      Enter details by hand
    </button>
  ) : undefined;

  let body;
  if (s.short) {
    body = (
      <>
        <p className="gp-hint">Type at least {MIN_QUERY} letters. Results show the cover, details and how long the game takes.</p>
        {hint && !q.trim() ? (
          <div className="gp-tries" role="group" aria-label="Titles to try">
            <span aria-hidden="true">Try</span>
            {hint.tries.map((t) => (
              <button
                key={t}
                type="button"
                className="btn sm"
                onClick={() => {
                  setQ(t);
                  inputRef.current?.focus(); // the button goes away: the arrow keys and Enter work from the box
                }}
              >
                {t}
              </button>
            ))}
          </div>
        ) : null}
      </>
    );
  } else if (s.loading) {
    body = (
      <div className="gp-list" aria-busy="true" aria-label="Searching">
        {[0, 1, 2].map((i) => (
          <div key={i} className="gp-card skel">
            <Skel w={64} h={86} r={8} />
            <div className="gp-body">
              <Skel w="55%" h={16} />
              <Skel w="35%" h={12} />
              <Skel w="90%" h={12} />
              <Skel w="70%" h={12} />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (s.unavailable) {
    body = (
      <EmptyState icon={ServerOff} title="Game search isn't available" action={manual}>
        {s.unavailable.message}
      </EmptyState>
    );
  } else if (s.failure) {
    body = (
      <EmptyState
        icon={SearchX}
        title={s.link ? "That link didn't work" : "The search didn't work"}
        action={
          <span className="gp-acts">
            <button type="button" className="btn" onClick={() => void s.query.refetch()}>
              <Icon icon={RefreshCw} size={14} /> Try again
            </button>
            {manual}
          </span>
        }
      >
        {s.failure.message}
      </EmptyState>
    );
  } else if (results.length === 0) {
    body = s.link ? (
      <EmptyState icon={SearchX} title="No game found for that link" action={manual}>
        {s.note ?? "Try searching by name instead, or enter the details yourself."}
      </EmptyState>
    ) : (
      <EmptyState icon={SearchX} title={`No matches for "${s.term}"`} action={manual}>
        Try fewer words or another spelling, or enter the details yourself.
      </EmptyState>
    );
  } else {
    body = (
      <>
        <ul ref={listRef} id={listId} role="listbox" aria-label="Matches" className="gp-list">
          {results.map((c, i) => (
            <CandidateOption key={`${c.igdbId ?? "s"}-${c.steamAppId ?? i}-${i}`} c={c} id={`${uid}-o${i}`} active={i === active} onHover={() => setAct(i)} onPick={() => source && onPick(c, source)} />
          ))}
        </ul>
        {s.link && s.note ? <p className="gp-note" role="status">{s.note}</p> : null}
        {!s.link && source === "steam" ? <p className="gp-note">Results come from Steam and Wikipedia, so lengths and some details are filled in after you add the game. Add IGDB keys on the server for them up front (Settings, Lookups and prices, lists what to set).</p> : null}
      </>
    );
  }

  return (
    <div className="gp">
      <div className="gp-search">
        <Icon icon={Search} size={15} />
        <input
          ref={inputRef}
          className="inp"
          type="search"
          role="combobox"
          aria-label={label}
          aria-expanded={results.length > 0}
          aria-controls={results.length > 0 ? listId : undefined}
          aria-activedescendant={active >= 0 ? `${uid}-o${active}` : undefined}
          aria-autocomplete="list"
          aria-describedby={`${uid}-how`}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={q}
          placeholder={placeholder}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => (results.length ? key(e) : enterGuard(e))}
        />
      </div>
      <p className="gp-note gp-how" id={`${uid}-how`}>{hint?.how ?? "Search by name, or paste a link from Steam, IGDB, GOG, Epic, Loaded or Wikipedia."}</p>
      <div className="gp-out" aria-live="polite">
        {body}
      </div>
    </div>
  );
}
