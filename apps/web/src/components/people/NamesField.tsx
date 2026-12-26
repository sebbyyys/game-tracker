import { MAX_NAME_LENGTH, MAX_PEOPLE_PER_RUN, nameKey, normalizeNames } from "@gt/core";
import { useEffect, useId, useState } from "react";
import { usePeople } from "../../lib/queries.ts";
import { ChipInput } from "../tags/ChipInput.tsx";

/**
 * "Played with": the tag chips, for the names on one run, suggesting the ones used before. `onChange` gets the whole new
 * list; a save that answers false (or throws) puts the old one back.
 */
export function NamesField({ names, onChange, className }: { names: readonly string[]; onChange: (next: string[]) => unknown; className?: string }) {
  const id = useId();
  const people = usePeople();
  const [list, setList] = useState<string[]>([...names]);
  const [err, setErr] = useState<string | null>(null);
  const key = JSON.stringify(names);
  useEffect(() => setList([...names]), [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = async (next: string[]) => {
    let clean: string[];
    try {
      clean = normalizeNames(next);
    } catch (e) {
      return setErr((e as Error).message);
    }
    setErr(null);
    if (JSON.stringify(clean) === JSON.stringify(list)) return;
    const before = list;
    setList(clean);
    if ((await onChange(clean)) === false) setList(before);
  };

  return (
    <ChipInput
      id={`${id}-with`}
      className={className}
      label="Played with"
      list={list}
      keyOf={nameKey}
      known={(people.data ?? []).map((p) => p.name)}
      onChange={change}
      maxLength={MAX_NAME_LENGTH}
      max={MAX_PEOPLE_PER_RUN}
      chipsLabel="Played with"
      removeLabel={(n) => `Remove ${n}`}
      suggestionsLabel="Names used before"
      placeholder="Add a name"
      hint={err ?? (list.length >= MAX_PEOPLE_PER_RUN ? `This is the most names a run can have (${MAX_PEOPLE_PER_RUN}).` : "Press Enter or a comma to add a name. Backspace removes the last.")}
      error={err}
    />
  );
}
