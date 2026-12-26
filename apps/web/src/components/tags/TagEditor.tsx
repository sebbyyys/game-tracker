import { useQueryClient } from "@tanstack/react-query";
import { MAX_TAGS_PER_GAME, MAX_TAG_LENGTH, MOOD_TAGS, normalizeTags, tagKey } from "@gt/core";
import { useEffect, useRef, useState } from "react";
import { actions } from "../../lib/actions.ts";
import { useTags } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import { ChipInput } from "./ChipInput.tsx";
import { q } from "./helpers.ts";

/** Chip input for a game's tags. Enter or comma adds, Backspace on an empty box removes the last, changes save at once. */
export function TagEditor({ gameId, title, tags }: { gameId: number; title: string; tags: string[] }) {
  const qc = useQueryClient();
  const known = useTags();
  const [list, setList] = useState(tags);
  const [err, setErr] = useState<string | null>(null);
  const inflight = useRef(0);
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

  // Your tags first, then the starter mood tags nobody uses yet.
  const base = (known.data ?? []).map((k) => k.name);
  const withMoods = [...base, ...MOOD_TAGS.filter((m) => !base.some((k) => tagKey(k) === m))];
  return (
    <ChipInput
      id="df-tags"
      label="Tags"
      list={list}
      keyOf={tagKey}
      known={withMoods}
      onChange={save}
      maxLength={MAX_TAG_LENGTH}
      max={MAX_TAGS_PER_GAME}
      chipsLabel="Tags on this game"
      removeLabel={(t) => `Remove tag ${t}`}
      suggestionsLabel="Tag suggestions"
      placeholder="Add a tag"
      hint={err ?? (list.length >= MAX_TAGS_PER_GAME ? `This is the most tags a game can have (${MAX_TAGS_PER_GAME}).` : "Press Enter or a comma to add a tag. Backspace removes the last.")}
      error={err}
    />
  );
}
