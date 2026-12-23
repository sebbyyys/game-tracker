/** The "Get started" card at the top of the dashboard on a new install: a few first steps, and a way out. */
import { Link } from "@tanstack/react-router";
import { Check, Plus, Upload } from "lucide-react";
import { useState } from "react";
import { allDone, startTicked } from "../../lib/firstDay.ts";
import { api, type Mutation } from "../../lib/api.ts";
import { actions, useRunAction } from "../../lib/actions.ts";
import { keys, queryClient, useSettings, useStats } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import type { LookupItem, SetupState, SetupStep, SetupView } from "../../lib/types.ts";
import { GoalEditor } from "../dashboard/ExtraGoals.tsx";
import { Dialog } from "../Dialog.tsx";
import { openAddGame } from "../editor/store.ts";
import { Icon } from "../ui.tsx";
import "../../styles/get-started.css";

const change = (json: { hidden?: true; keep?: number[] }) => api<SetupState>("/api/setup", { method: "PATCH", json });

async function hide() {
  try {
    queryClient.setQueryData<SetupState>(keys.setup, await change({ hidden: true }));
  } catch (e) {
    toast((e as Error).message, { tone: "error" });
  }
}

const WORDS: Record<SetupStep["id"], { name: string; why: string; done: string }> = {
  games: { name: "Add your games", why: "One at a time, or a whole list at once.", done: "Your own games are in." },
  steam: { name: "Connect Steam", why: "Brings in play time and achievements on its own.", done: "Steam is connected." },
  goal: { name: "Set your goal for the year", why: "How many games you want to finish.", done: "Your goal is set." },
  examples: { name: "Clear the example games", why: "Some games here are made-up examples, to show how things look.", done: "" },
};

export function GetStarted({ setup }: { setup: SetupView }) {
  const stats = useStats().data;
  const settings = useSettings().data;
  const [clearing, setClearing] = useState(false);
  const done = allDone(setup.steps);
  const steamLeft = setup.steps.some((s) => s.id === "steam" && !s.done);

  const acts = (id: SetupStep["id"]) => {
    if (id === "games")
      return (
        <>
          <button type="button" className="btn primary" onClick={() => openAddGame({ status: "backlog" })}>
            <Icon icon={Plus} />
            Add a game
          </button>
          <Link to="/settings" hash="import" className="btn">
            <Icon icon={Upload} />
            Import a list
          </Link>
        </>
      );
    if (id === "steam")
      return (
        <Link to="/settings" hash="steam" className="btn">
          Set up Steam
        </Link>
      );
    if (id === "goal") return stats ? <GoalEditor stats={stats} settings={settings} label="Set goal" confirm /> : null;
    return (
      <button type="button" className="btn" onClick={() => setClearing(true)}>
        Clear examples
      </button>
    );
  };

  return (
    <section className="pn getstart" aria-labelledby="getstart-h">
      <div className="ph">
        <h2 id="getstart-h">{done ? "You're set up" : "Get started"}</h2>
        {done ? null : (
          <button type="button" className="btn ghost getstart-hide" onClick={() => void hide()}>
            Hide this
          </button>
        )}
      </div>
      {done ? (
        <div className="getstart-done">
          <p>That's everything.{steamLeft ? " You can connect Steam in Settings whenever you like." : ""}</p>
          <button type="button" className="btn primary" onClick={() => void hide()}>
            Close
          </button>
        </div>
      ) : (
        <ul className="getstart-list">
          {setup.steps.map((s) => (
            <li key={s.id} className="getstart-step" data-step={s.id} data-done={s.done || undefined}>
              <span className="getstart-mark" aria-hidden="true">
                {s.done ? <Icon icon={Check} size={14} /> : null}
              </span>
              <div className="getstart-text">
                <h3>
                  {WORDS[s.id].name}
                  {s.optional ? <span className="getstart-opt"> (optional)</span> : null}
                  {s.done ? <span className="vh">, done</span> : null}
                </h3>
                <p>{s.done ? WORDS[s.id].done : WORDS[s.id].why}</p>
              </div>
              {s.done ? null : <div className="getstart-acts">{acts(s.id)}</div>}
            </li>
          ))}
        </ul>
      )}
      {clearing ? <ClearExamples setup={setup} onClose={() => setClearing(false)} /> : null}
    </section>
  );
}

/** Which example games go to the trash. The ones you've changed start unticked. */
function ClearExamples({ setup, onClose }: { setup: SetupView; onClose: () => void }) {
  const { run, busy } = useRunAction();
  // The list as it was when the dialog opened, so it doesn't empty itself while the delete is going through.
  const [{ examples, exampleLookupIds }] = useState(() => setup);
  const [ticked, setTicked] = useState(() => new Set(startTicked(examples)));
  const n = ticked.size;
  const toggle = (id: number) =>
    setTicked((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  /** Delete the ticked games and the example lookup titles the usual way (so Undo brings all of it back), and remember the rest as kept. */
  const confirm = async () => {
    const gone = examples.filter((g) => ticked.has(g.id)).map((g) => g.id);
    const kept = examples.filter((g) => !ticked.has(g.id)).map((g) => g.id);
    if (!gone.length) {
      try {
        queryClient.setQueryData<SetupState>(keys.setup, await change({ keep: kept }));
        onClose();
      } catch (e) {
        toast((e as Error).message, { tone: "error" });
      }
      return;
    }
    await run(
      async () => {
        const games = await actions.bulkDelete(gone);
        const also: number[] = [];
        for (const id of exampleLookupIds) also.push((await api<Mutation<LookupItem>>(`/api/lookup/${id}`, { method: "DELETE" })).activityId);
        if (kept.length) await change({ keep: kept });
        return { ...games, thenUndo: also };
      },
      (r) => `Removed ${r.count} example ${r.count === 1 ? "game" : "games"}.`,
    );
    onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Clear the example games?"
      width={480}
      onSubmit={() => void confirm()}
      footer={
        <>
          <button type="button" className="btn ghost" data-autofocus onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={`btn ${n ? "danger" : "primary"}`} disabled={busy}>
            {n ? `Remove ${n} ${n === 1 ? "game" : "games"}` : "Keep them all"}
          </button>
        </>
      }
    >
      <p className="getstart-say">Ticked games go to the trash. You can undo this straight afterwards, or later from the activity log.</p>
      <ul className="getstart-ex">
        {examples.map((g) => (
          <li key={g.id}>
            <label className="check">
              <input type="checkbox" className="cb" checked={ticked.has(g.id)} onChange={() => toggle(g.id)} />
              <span>{g.title}</span>
            </label>
            {g.changed ? <span className="getstart-note">You've changed this one</span> : null}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
