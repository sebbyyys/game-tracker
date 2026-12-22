import { useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { api, type Mutation } from "../../lib/api.ts";
import { useCounting, type CountOption, type Counting, type CountRef } from "../../lib/time.ts";
import { toast } from "../../lib/undo.ts";
import { Select } from "../Select.tsx";
import "../../styles/time-sources.css";

/** What a source can see, shown when a game has both a Prism and a Minecraft server source. */
export const KIND_SEES: Record<string, string> = {
  prism: "All Minecraft played on that PC, including single-player and other servers.",
  mcserver: "Only time on your server, but from any device.",
};
export const prismAndServer = (options: CountOption[]) => options.some((o) => o.kind === "prism") && options.some((o) => o.kind === "mcserver");

const nameOf = (c: Counting, from: CountRef | null) => c.options.find((o) => o.from === from)?.name ?? "nothing";

/** "Time comes from": Automatic (naming what that is now) or one of the sources that apply to the game. */
export function TimeFromSelect({ gameId, title, data, label }: { gameId: number; title: string; data: Counting; label: string }) {
  const qc = useQueryClient();
  const choose = async (v: string) => {
    const from = v === "auto" || v === "steam" ? v : Number(v);
    try {
      const m = await api<Mutation<Counting>>(`/api/time/games/${gameId}`, { method: "PUT", json: { from } });
      await qc.invalidateQueries({ queryKey: ["data"] });
      toast(`Time for ${title} now comes from ${nameOf(m.result, m.result.counting)}.`, m.activityId ? { activityId: m.activityId } : {});
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  return (
    <Select
      className="ts-from"
      aria-label={label}
      value={String(data.choice)}
      onChange={(v) => void choose(v)}
      options={[{ value: "auto", label: `Automatic (${nameOf(data, data.automatic)})` }, ...data.options.map((o) => ({ value: String(o.from), label: o.name }))]}
    />
  );
}

export function PrismVsServer({ options }: { options: CountOption[] }) {
  if (!prismAndServer(options)) return null;
  return (
    <ul className="ts-sees">
      {options.filter((o) => KIND_SEES[o.kind]).map((o) => <li key={String(o.from)}><b>{o.name}:</b> {KIND_SEES[o.kind]}</li>)}
    </ul>
  );
}

/** The game panel's control. Nothing is shown for a game with fewer than two sources. */
export function GameTimeFrom({ gameId, title }: { gameId: number; title: string }) {
  const q = useCounting(gameId);
  const headingId = useId();
  if (!q.data || q.data.options.length < 2) return null;
  return (
    <div className="ts-game" role="group" aria-labelledby={headingId}>
      <span id={headingId} className="ts-game-l">Time comes from</span>
      <TimeFromSelect gameId={gameId} title={title} data={q.data} label="Time comes from" />
      <p className="ts-game-note">Only one source adds time, so nothing is counted twice. Changing it affects new time only.</p>
      <PrismVsServer options={q.data.options} />
    </div>
  );
}
