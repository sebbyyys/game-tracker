import { useQueryClient } from "@tanstack/react-query";
import { MAX_TAGS_PER_GAME, MAX_TAG_LENGTH, MOOD_TAGS, normalizeTags, tagKey } from "@gt/core";
import { X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { actions } from "../../lib/actions.ts";
import { useTags } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import { PopupList } from "../PopupList.tsx";
import { Icon } from "../ui.tsx";
import { q } from "./helpers.ts";
import "../../styles/tags.css";

/** Chip input for a game's tags. Enter or comma adds, Backspace on an empty box removes the last, changes save at once. */
export function TagEditor({ gameId, title, tags }: { gameId: number; title: string; tags: string[] }) {
  const qc = useQueryClient();
  const known = useTags();
  const [list, setList] = useState(tags);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const inflight = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const sug = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const closeSug = useCallback(() => {
    setOpen(false);
    setActive(-1);
  }, []);
  const key = JSON.stringify(tags);
  useEffect(() => {
    if (inflight.current === 0) setList(tags);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next: string[]) => {
    const before = list;
    let clean: string[];
    try {
      clean = normalizeTags(next);
    } catch (e) {
      setErr((e as Error).message);
      return false;
    }
    const added = clean.filter((t) => !before.some((b) => tagKey(b) === tagKey(t)));
    const removed = before.filter((b) => !clean.some((t) => tagKey(t) === tagKey(b)));
    if (!added.length && !removed.length) return true;
    setErr(null);
    setList(clean);
    inflight.current++;
    try {
      const m = await actions.updateGame(gameId, { tags: clean });
      await qc.invalidateQueries({ queryKey: ["data"] });
      const msg =
        added.length === 1 && !removed.length
          ? `Added tag ${q(added[0]!)} to ${title}.`
          : removed.length === 1 && !added.length
            ? `Removed tag ${q(removed[0]!)} from ${title}.`
            : `Updated tags on ${title}.`;
      toast(msg, { activityId: m.activityId });
      return true;
    } catch (e) {
      setList(before);
      setErr((e as Error).message);
      return false;
    } finally {
      inflight.current--;
    }
  };

  const commit = (parts: string[]) => {
    const add = parts.map((p) => p.trim()).filter(Boolean);
    if (add.length) void save([...list, ...add]);
  };

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    const t = (e.nativeEvent as InputEvent).inputType;
    // Picking a suggestion from the browser's list replaces the text in one go.
    if ((t === undefined || t === "insertReplacementText") && (known.data ?? []).some((k) => k.name === v)) {
      setText("");
      return commit([v]);
    }
    setOpen(true);
    setActive(-1);
    if (v.includes(",")) {
      const parts = v.split(",");
      setText(parts.pop() ?? "");
      return commit(parts);
    }
    setText(v);
  };

  const pickTag = (name: string) => {
    setText("");
    closeSug();
    commit([name]);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = shown.length;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n) {
      e.preventDefault();
      if (!showList) return setOpen(true);
      setActive(active < 0 ? (e.key === "ArrowDown" ? 0 : n - 1) : (active + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
    } else if (e.key === "Escape" && showList) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      closeSug();
    } else if (e.key === "Enter" && showList && active >= 0 && shown[active]) {
      e.preventDefault();
      pickTag(shown[active]!.name);
    } else if (e.key === "Enter") {
      e.preventDefault();
      setText("");
      closeSug();
      commit([text]);
    } else if (e.key === "Tab") {
      closeSug();
    } else if (e.key === "Backspace" && text === "" && list.length) {
      e.preventDefault();
      void save(list.slice(0, -1));
    }
  };

  // Your tags first, then the starter mood tags nobody uses yet.
  const base = known.data ?? [];
  const withMoods = [...base, ...MOOD_TAGS.filter((m) => !base.some((k) => tagKey(k.name) === m)).map((name) => ({ name, count: 0 }))];
  const suggestions = withMoods.filter((k) => !list.some((t) => tagKey(t) === tagKey(k.name)));
  const needle = text.trim().toLowerCase();
  const shown = needle ? suggestions.filter((k) => k.name.toLowerCase().includes(needle)) : suggestions;
  const showList = open && shown.length > 0 && !input.current?.disabled;
  const hint = err ?? (list.length >= MAX_TAGS_PER_GAME ? `This is the most tags a game can have (${MAX_TAGS_PER_GAME}).` : "Press Enter or a comma to add a tag. Backspace removes the last.");
  return (
    <div className="field span2">
      <label htmlFor="df-tags">Tags</label>
      <div ref={box} className={`tg-edit${err ? " bad" : ""}`} onClick={(e) => e.target === e.currentTarget && input.current?.focus()}>
        <ul className="tg-chips" aria-label="Tags on this game">
          {list.map((t) => (
            <li className="tg" key={tagKey(t)}>
              <span>{t}</span>
              <button type="button" className="tg-x" aria-label={`Remove tag ${t}`} onClick={() => void save(list.filter((x) => x !== t))}>
                <Icon icon={X} />
              </button>
            </li>
          ))}
        </ul>
        <input
          ref={input}
          id="df-tags"
          role="combobox"
          aria-expanded={showList}
          aria-autocomplete="list"
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && active >= 0 ? `${listId}-o${active}` : undefined}
          value={text}
          maxLength={MAX_TAG_LENGTH + 1}
          placeholder={list.length ? "" : "Add a tag"}
          autoComplete="off"
          aria-describedby="df-tags-h"
          aria-invalid={err ? true : undefined}
          disabled={list.length >= MAX_TAGS_PER_GAME}
          onChange={onChange}
          onKeyDown={onKey}
          onFocus={() => text.trim() && setOpen(true)}
          onBlur={(e) => {
            if (sug.current?.contains(e.relatedTarget as Node)) return;
            closeSug();
            if (text.trim()) {
              const t = text;
              setText("");
              commit([t]);
            }
          }}
        />
      </div>
      {showList ? (
        <PopupList anchor={box} listRef={sug} id={listId} label="Tag suggestions" onClose={closeSug} layoutKey={shown.length}>
          {shown.map((k, i) => (
            <div key={k.name} id={`${listId}-o${i}`} role="option" aria-selected={i === active} className={`opt cbx-opt${i === active ? " act" : ""}`} onClick={() => pickTag(k.name)} onMouseMove={() => active !== i && setActive(i)}>
              <span className="cbx-t">{k.name}</span>
            </div>
          ))}
        </PopupList>
      ) : null}
      <span id="df-tags-h" className={`hint${err ? " bad" : ""}`} aria-live="polite">
        {hint}
      </span>
    </div>
  );
}
