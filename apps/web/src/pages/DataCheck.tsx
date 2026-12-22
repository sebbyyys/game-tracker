import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, Merge } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { DATA_CHECKS, formatDuration, type DataCheckGame, type DataCheckId, type DataCheckResult, type DataDateKind, type DataFinding, type DataIssue } from "@gt/core";
import { useEditGame } from "../components/editor/store.ts";
import { MergeDialog } from "../components/merge/MergeDialog.tsx";
import { EmptyState, ErrorState, GameArt, Icon, PageHead, Panel, Skeleton } from "../components/ui.tsx";
import { useRunAction } from "../lib/actions.ts";
import { api, type Mutation } from "../lib/api.ts";
import { shortDate } from "../lib/dates.ts";
import { STATUS_LABEL } from "../lib/nav.ts";
import "../styles/merge.css";
import "../styles/data-check.css";

/** A long group shows this many until "Show all". */
const FIRST = 10;

const toSettings = (hash: string, label: string) => (
  <Link to="/settings" hash={hash} className="dchk-link">
    {label}
  </Link>
);

const GROUPS: Record<DataCheckId, { title: string; why: string; more?: () => ReactNode }> = {
  length: {
    title: "No main-story length",
    why: "Owned games in your backlog without one add nothing to your backlog hours, so it reads low.",
    more: () => toSettings("sources", "Fill in missing details automatically"),
  },
  duplicate: {
    title: "Possible duplicates",
    why: "The same game twice splits its history and counts twice in your totals.",
    more: () => toSettings("duplicates", "Duplicates in Settings"),
  },
  order: { title: "Finish date before start date", why: "These dates give a run a negative length and put it in the wrong order." },
  future: { title: "Dates in the future", why: "A day that hasn't happened yet puts a game in the wrong place in your history and stats." },
  hours: { title: "Far more hours than expected", why: "Over three times the 100% length is often a typo, or a game left running. If it never ends, mark it as ongoing." },
  nohours: { title: "Finished with no hours", why: "These runs are missing from your hours played and your pace." },
  platform: {
    title: "No platform",
    why: "Filtering or sorting by platform can't place these games.",
    more: () => (
      <>
        <Link to="/backlog" className="dchk-link">
          Set several in Backlog
        </Link>
        <Link to="/completed" className="dchk-link">
          Set several in Completed
        </Link>
      </>
    ),
  },
  year: {
    title: "No release year",
    why: "Sorting by year and the release era figures can't place these games.",
    more: () => toSettings("sources", "Fill in missing details automatically"),
  },
};

const DATE_LABEL: Record<DataDateKind, string> = {
  added: "Added on",
  started: "Start date",
  finished: "Finish date",
  ended: "End date",
  lastPlayed: "Last played on",
  session: "Session on",
  unlocked: "Achievement unlocked on",
};

function issueText(i: DataIssue): string {
  switch (i.kind) {
    case "order":
      return `${i.run}: started ${shortDate(i.startedOn)}, ended ${shortDate(i.endedOn)}`;
    case "future":
      return `${DATE_LABEL[i.what]} ${shortDate(i.date)}`;
    case "hours":
      return `${i.run}: ${formatDuration(i.runMin)} played, 100% takes ${formatDuration(i.fullMin)}`;
    case "nohours":
      return i.endedOn ? `${i.run}: finished ${shortDate(i.endedOn)}` : `${i.run}: finished`;
  }
}

/** What is wrong, or for a missing value where the game is. */
function detail(f: DataFinding): string {
  const first = f.issues[0];
  if (!first) return STATUS_LABEL[f.game.status];
  return f.issues.length > 1 ? `${issueText(first)}, and ${f.issues.length - 1} more` : issueText(first);
}

function Game({ game, sub, onOpen }: { game: DataCheckGame; sub: string; onOpen: () => void }) {
  return (
    <button type="button" className="dchk-open" onClick={onOpen}>
      <GameArt game={game} w={46} />
      <span className="dchk-txt">
        <span className="dchk-title">{game.title}</span>
        <span className="dchk-sub">{sub}</span>
      </span>
    </button>
  );
}

function Rows({ items, label, children }: { items: DataFinding[]; label: string; children: (f: DataFinding) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="dchk-list" aria-label={label}>
        {(all ? items : items.slice(0, FIRST)).map(children)}
      </ul>
      {items.length > FIRST ? (
        <button type="button" className="btn dchk-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      ) : null}
    </>
  );
}

export function DataCheckPage() {
  const q = useQuery({ queryKey: ["data", "check"], queryFn: () => api<DataCheckResult>("/api/data/check") });
  const edit = useEditGame();
  const { run, busy } = useRunAction();
  const [merging, setMerging] = useState<DataFinding | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  // After the shell's own title effect, which doesn't know this page.
  useEffect(() => {
    const t = setTimeout(() => (document.title = "Check my data · Game Tracker"));
    return () => clearTimeout(t);
  }, []);

  const mark = (f: DataFinding, fine: boolean) =>
    void run(
      () => api<Mutation<unknown>>("/api/data/check/fine", { method: "POST", json: { key: f.key, fine } }),
      fine ? `Marked ${f.game.title} as fine.` : `Showing ${f.game.title} again.`,
    );

  const row = (f: DataFinding, hidden: boolean) => (
    <li key={f.key} className={`dchk-row${f.other ? " pair" : ""}`}>
      <div className="dchk-games">
        {f.other ? (
          <>
            <Game game={f.game} sub={STATUS_LABEL[f.game.status]} onOpen={() => edit(f.game.id, f.section)} />
            <Game game={f.other} sub={`${STATUS_LABEL[f.other.status]}, ${f.match === "same" ? "same title" : "similar title"}`} onOpen={() => edit(f.other!.id, f.section)} />
          </>
        ) : (
          <Game game={f.game} sub={hidden ? `${GROUPS[f.check].title}. ${detail(f)}` : detail(f)} onOpen={() => edit(f.game.id, f.section)} />
        )}
      </div>
      <div className="dchk-act">
        {f.other && !hidden ? (
          <button type="button" className="btn" aria-label={`Merge ${f.game.title} and ${f.other.title}`} onClick={() => setMerging(f)}>
            <Icon icon={Merge} />
            Merge
          </button>
        ) : null}
        <button type="button" className="btn ghost" disabled={busy} aria-label={`${hidden ? "Show again" : "This is fine"}: ${f.game.title}`} onClick={() => mark(f, !hidden)}>
          {hidden ? "Show again" : "This is fine"}
        </button>
      </div>
    </li>
  );

  const data = q.data;
  const checked = data ? `Checked ${data.checked.toLocaleString("en-GB")} ${data.checked === 1 ? "game" : "games"}.` : "";
  return (
    <>
      <PageHead title="Check my data" sub="Things that look missing or wrong. Nothing changes unless you change it." />
      {q.isError && !data ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : !data ? (
        <Panel className="dchk">
          <Skeleton rows={6} height={44} gap={8} />
        </Panel>
      ) : (
        <div className="dchk">
          {data.findings.length === 0 ? (
            <Panel>
              <EmptyState icon={CheckCircle2} title="Everything looks right">
                {checked}
              </EmptyState>
            </Panel>
          ) : (
            <p className="dchk-sum">{checked}</p>
          )}
          {DATA_CHECKS.map((id) => {
            const items = data.findings.filter((f) => f.check === id);
            const g = GROUPS[id];
            return items.length ? (
              <Panel key={id} title={g.title} aside={<span className="num">{items.length.toLocaleString("en-GB")}</span>}>
                <p className="dchk-why">{g.why}</p>
                {g.more ? <p className="dchk-more">{g.more()}</p> : null}
                <Rows items={items} label={g.title}>
                  {(f) => row(f, false)}
                </Rows>
              </Panel>
            ) : null;
          })}
          {data.hidden.length ? (
            <Panel title="Marked as fine" aside={<span className="num">{data.hidden.length.toLocaleString("en-GB")}</span>}>
              <p className="dchk-why">These stay hidden until the values behind them change.</p>
              <button type="button" className="btn dchk-all" aria-expanded={showHidden} onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? "Hide them" : "Show them"}
              </button>
              {showHidden ? (
                <Rows items={data.hidden} label="Marked as fine">
                  {(f) => row(f, true)}
                </Rows>
              ) : null}
            </Panel>
          ) : null}
        </div>
      )}
      {merging?.other ? <MergeDialog aId={merging.game.id} bId={merging.other.id} onClose={() => setMerging(null)} /> : null}
    </>
  );
}
