import { cleanTag, tagKey, MAX_TAG_LENGTH } from "@gt/core";
import { useState } from "react";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useTags } from "../../lib/queries.ts";
import type { ViewGame } from "../../lib/types.ts";
import { MenuButton } from "../backlog/cells.tsx";
import { MenuOpt } from "../Menu.tsx";
import { plural, q, tagOptions } from "./helpers.ts";
import "../../styles/tags.css";

/** "Add tag" and "Remove tag" for the selected games in the bulk-edit bar. */
export function BulkTags({ games }: { games: ViewGame[] }) {
  const { run } = useRunAction();
  const ids = games.map((g) => g.id);
  const n = plural(ids.length, "game", "games");
  const add = (tag: string) => run(() => actions.bulkUpdate(ids, { addTags: [tag] }), `Added tag ${q(tag)} to ${n}.`);
  const remove = (tag: string, count: number) => run(() => actions.bulkUpdate(ids, { removeTags: [tag] }), `Removed tag ${q(tag)} from ${plural(count, "game", "games")}.`);
  const present = tagOptions(games);
  return (
    <>
      <MenuButton label="Add tag" menuLabel="Add tag">
        {(close) => (
          <AddBody
            n={n}
            games={games}
            onAdd={(t) => {
              close();
              void add(t);
            }}
          />
        )}
      </MenuButton>
      <MenuButton label="Remove tag" menuLabel="Remove tag">
        {(close) => (
          <>
            <div className="mh">Remove from {n}</div>
            {present.length === 0 ? (
              <div className="tg-note">None of the selected games have tags.</div>
            ) : (
              <div className="tg-menu-list">
                {present.map((o) => (
                  <MenuOpt
                    key={tagKey(o.name)}
                    onSelect={() => {
                      close();
                      void remove(o.name, o.count);
                    }}
                  >
                    {o.name}
                    <span className="ct2">{o.count}</span>
                  </MenuOpt>
                ))}
              </div>
            )}
          </>
        )}
      </MenuButton>
    </>
  );
}

function AddBody({ n, games, onAdd }: { n: string; games: ViewGame[]; onAdd: (t: string) => void }) {
  const tags = useTags();
  const [text, setText] = useState("");
  const typed = cleanTag(text);
  // Suggest known tags that aren't on every selected game yet.
  const all = games.length;
  const hasCount = new Map(tagOptions(games).map((o) => [tagKey(o.name), o.count]));
  const suggestions = (tags.data ?? [])
    .filter((t) => (hasCount.get(tagKey(t.name)) ?? 0) < all)
    .filter((t) => !typed || tagKey(t.name).includes(tagKey(typed)))
    .slice(0, 8);
  return (
    <>
      <div className="mh">Add to {n}</div>
      <form
        className="tg-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed) onAdd(typed);
        }}
      >
        <input className="inp" value={text} maxLength={MAX_TAG_LENGTH} onChange={(e) => setText(e.target.value)} placeholder="New or existing tag" aria-label="Tag to add" autoComplete="off" />
        <button className="btn" disabled={!typed}>
          Add
        </button>
      </form>
      {suggestions.length ? (
        <div className="tg-menu-list">
          {suggestions.map((t) => (
            <MenuOpt key={tagKey(t.name)} onSelect={() => onAdd(t.name)}>
              {t.name}
              <span className="ct2">{t.count}</span>
            </MenuOpt>
          ))}
        </div>
      ) : null}
    </>
  );
}
