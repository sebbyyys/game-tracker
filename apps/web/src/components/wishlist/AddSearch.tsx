import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type RefObject } from "react";
import { ApiError, BASE } from "../../lib/api.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { toast } from "../../lib/undo.ts";
import { initials } from "../../lib/art.ts";
import { useArtRetry } from "../../lib/artRetry.ts";
import { useOpenGame } from "../../router.tsx";
import { pickerHint } from "../gamepicker/hint.ts";
import { Icon } from "../ui.tsx";
import { DuplicateGameError, searchOptions, wishlistAdd, wishlistKey, type SearchResult, type WishlistAddBody } from "./queries.ts";

const MIN = 2;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

type Option = { kind: "result"; key: string; result: SearchResult } | { kind: "title"; key: string };

const platformsText = (p: string[]) => (p.length <= 4 ? p.join(", ") : `${p.slice(0, 4).join(", ")} and ${p.length - 4} more`);

/**
 * Search IGDB (through this app's server) and add a game to the wishlist. Debounced, keyboard driven:
 * type, Down / Up to move, Enter adds, Esc closes. "Add by title" works without IGDB.
 */
export function AddSearch({ inputRef, autoFocus = false }: { inputRef: RefObject<HTMLInputElement | null>; autoFocus?: boolean }) {
  const id = useId();
  const qc = useQueryClient();
  const openGame = useOpenGame();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [act, setAct] = useState(0);
  const [adding, setAdding] = useState(false);
  const term = q.trim();
  const dq = useDebounced(term, 300);
  const searching = dq.length >= MIN;
  const query = useQuery({ ...searchOptions(dq), enabled: searching });
  const settled = term === dq && (!searching || !query.isFetching);
  const failure = query.error instanceof ApiError ? query.error : query.error ? new ApiError((query.error as Error).message, 0, "http") : null;
  const unavailable = failure?.status === 503;
  const results = useMemo(() => (searching && term === dq ? (query.data ?? []) : []), [query.data, searching, term, dq]);

  const options = useMemo<Option[]>(() => {
    const out: Option[] = results.map((r, i) => ({ kind: "result", key: `r${r.igdbId ?? `n${i}`}`, result: r }));
    if (term) out.push({ kind: "title", key: "title" });
    return out;
  }, [results, term]);
  // Highlight the first match when results arrive, or "Add by title" when there are none.
  useEffect(() => setAct(0), [results, term]);
  const active = Math.min(act, options.length - 1);

  const finish = () => {
    setQ("");
    setOpen(false);
    setAct(0);
  };
  const add = async (body: WishlistAddBody, title: string) => {
    setAdding(true);
    try {
      const m = await wishlistAdd(body);
      await invalidateData(qc);
      toast(`Added ${m.result.title} to your wishlist.`, { activityId: m.activityId });
      finish();
      // The server checks the new game's price in the background; look again shortly.
      setTimeout(() => void qc.invalidateQueries({ queryKey: wishlistKey }), 6000);
    } catch (e) {
      if (e instanceof DuplicateGameError) {
        toast(`${title} is already in your tracker.`, { tone: "error", action: { label: "Open game", run: () => openGame(e.gameId) } });
        finish();
      } else toast((e as Error).message, { tone: "error" });
    } finally {
      setAdding(false);
    }
  };
  const choose = (o: Option | undefined) => {
    if (!o || adding) return;
    if (o.kind === "title") return void add({ title: term }, term);
    const r = o.result;
    if (r.alreadyInTracker) {
      toast(`${r.title} is already in your tracker.`, { action: { label: "Open game", run: () => openGame(r.alreadyInTracker!.gameId) } });
      finish();
      return;
    }
    void add(r.igdbId != null ? { igdbId: r.igdbId } : { title: r.title, year: r.year }, r.title);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!term) return;
      e.preventDefault();
      setOpen(true);
      setAct((a) => Math.max(0, Math.min(options.length - 1, Math.min(a, options.length - 1) + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (term && settled) choose(options[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  const listId = `${id}-list`;
  const demo = pickerHint() != null; // the public demo searches its own short list
  const where = demo ? "the demo's games" : "IGDB";
  const showList = open && term.length > 0;
  return (
    <div
      className="wl-add"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <Icon icon={Search} />
      <input
        ref={inputRef}
        className="inp"
        type="search"
        role="combobox"
        aria-label="Search for a game to add"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && options[active] ? `${id}-${options[active]!.key}` : undefined}
        placeholder="Search for a game to add"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {showList ? (
        <div className="wl-pop">
          {term.length < MIN ? (
            <p className="wl-note" role="status">
              Keep typing to search {where}, or add it as typed.
            </p>
          ) : !settled || query.isFetching ? (
            <p className="wl-note" role="status">
              Searching {where}…
            </p>
          ) : unavailable ? (
            <p className="wl-note" role="status">
              {/ENRICH/i.test(failure!.message)
                ? "Outside lookups are turned off on this server, so search isn't available. "
                : "Search needs IGDB_CLIENT_ID and IGDB_CLIENT_SECRET in the server's .env (free Twitch app keys). "}
              You can still add the game by title.
            </p>
          ) : failure ? (
            <p className="wl-note" role="alert">
              {failure.status === 502 ? "IGDB couldn't be reached right now. " : `${failure.message} `}
              <button type="button" className="btn sm" onMouseDown={(e) => e.preventDefault()} onClick={() => void query.refetch()}>
                Try again
              </button>
            </p>
          ) : results.length === 0 ? (
            <p className="wl-note" role="status">
              {demo ? "This demo doesn’t know" : "IGDB has nothing for"} “{term}”.
            </p>
          ) : null}
          <ul id={listId} role="listbox" aria-label="Search results">
            {options.map((o, i) => (
              <li
                key={o.key}
                id={`${id}-${o.key}`}
                role="option"
                aria-selected={i === active}
                className={`wl-opt${o.kind === "title" ? " by-title" : ""}`}
                onMouseMove={() => i !== active && setAct(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
              >
                {o.kind === "title" ? (
                  <>
                    <span className="wl-ico">
                      <Icon icon={Plus} />
                    </span>
                    <span className="wl-ot">
                      <span className="wl-ot-t">Add “{term}” by title</span>
                      <span className="wl-ot-s">Doesn't need IGDB. Art and price are looked up from the title.</span>
                    </span>
                  </>
                ) : (
                  <>
                    <Cover id={o.result.coverImageId} title={o.result.title} />
                    <span className="wl-ot">
                      <span className="wl-ot-t">
                        <span className="t">{o.result.title}</span>
                        {o.result.year ? <span className="muted">{o.result.year}</span> : null}
                      </span>
                      {o.result.platforms.length ? <span className="wl-ot-s">{platformsText(o.result.platforms)}</span> : null}
                    </span>
                    {o.result.alreadyInTracker ? (
                      <span className="wl-in" title="Selecting it opens the game">
                        In tracker
                      </span>
                    ) : null}
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function Cover({ id, title }: { id: string | null; title: string }) {
  const src = id ? `${BASE}/api/igdb/cover/${encodeURIComponent(id)}` : null;
  const retry = useArtRetry(src ? [src] : []);
  if (!src || retry.failed(src)) return <span className="wl-cover ph" aria-hidden="true">{initials(title)}</span>;
  return <img className="wl-cover" src={src} alt="" width={36} height={48} loading="lazy" decoding="async" onLoad={() => retry.loaded(src)} onError={() => retry.fail(src)} />;
}
