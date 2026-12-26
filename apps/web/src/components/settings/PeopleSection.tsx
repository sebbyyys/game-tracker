import { Link } from "@tanstack/react-router";
import { MAX_NAME_LENGTH, nameKey } from "@gt/core";
import { usePeople } from "../../lib/queries.ts";
import { Section } from "./common.tsx";
import { NameRow, type NameKind } from "./NameRow.tsx";
import "../../styles/tags.css";

const PEOPLE: NameKind = { noun: "", api: "/api/people", maxLength: MAX_NAME_LENGTH, removeLabel: "Remove name" };

/** Settings → People: everyone you have played with; rename (or merge into another name) and remove. */
export function PeopleSection() {
  const people = usePeople();
  const list = people.data ?? [];
  return (
    <Section id="people" title="People" help="Who you played with, as named on your runs. Renaming someone to another name on the list merges them." fold={{ status: !people.data ? undefined : list.length === 0 ? "Nobody yet" : list.length === 1 ? "1 person" : `${list.length} people` }}>
      {people.isError ? (
        <p className="tg-err" role="alert">
          Couldn't load people. {(people.error as Error).message}
        </p>
      ) : people.isLoading ? (
        <p className="muted">Loading people…</p>
      ) : list.length === 0 ? (
        <p className="muted">Nobody yet. Add who you played with on a game's Runs tab, or when you mark it complete.</p>
      ) : (
        <ul className="tg-rows">
          {list.map((p) => (
            <NameRow
              key={nameKey(p.name)}
              tag={p}
              all={list}
              kind={PEOPLE}
              link={
                <Link to="/completed" search={{ with: p.name } as never} className="tg-link">
                  Show in completed
                </Link>
              }
            />
          ))}
        </ul>
      )}
    </Section>
  );
}
