import { Link } from "@tanstack/react-router";
import { MAX_TAG_LENGTH, tagKey } from "@gt/core";
import { useTags } from "../../lib/queries.ts";
import { Section } from "./common.tsx";
import { NameRow, type NameKind } from "./NameRow.tsx";
import "../../styles/tags.css";

const TAGS: NameKind = { noun: "tag", api: "/api/tags", maxLength: MAX_TAG_LENGTH, removeLabel: "Remove tag" };

/** Settings → Tags: every tag with its game count; rename (or merge into another tag) and remove. */
export function TagsSection() {
  const tags = useTags();
  const list = tags.data ?? [];
  return (
    <Section id="tags" title="Tags" help="Labels you put on games, like co-op or comfort. Renaming a tag to the name of another one merges them." fold={{ status: !tags.data ? undefined : list.length === 0 ? "No tags" : list.length === 1 ? "1 tag" : `${list.length} tags` }}>
      {tags.isError ? (
        <p className="tg-err" role="alert">
          Couldn't load tags. {(tags.error as Error).message}
        </p>
      ) : tags.isLoading ? (
        <p className="muted">Loading tags…</p>
      ) : list.length === 0 ? (
        <p className="muted">No tags yet. Add one in a game's Details tab, or select games in the Backlog and use Add tag.</p>
      ) : (
        <ul className="tg-rows">
          {list.map((t) => (
            <NameRow
              key={tagKey(t.name)}
              tag={t}
              all={list}
              kind={TAGS}
              link={
                <Link to="/backlog" search={{ tag: t.name } as never} className="tg-link">
                  Show in backlog
                </Link>
              }
            />
          ))}
        </ul>
      )}
    </Section>
  );
}
