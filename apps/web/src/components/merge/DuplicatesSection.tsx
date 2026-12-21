import { useQuery } from "@tanstack/react-query";
import { Merge } from "lucide-react";
import { useState } from "react";
import { GameArt, Icon } from "../ui.tsx";
import { Section } from "../settings/common.tsx";
import { api } from "../../lib/api.ts";
import { STATUS_LABEL } from "../../lib/nav.ts";
import type { Game } from "../../lib/types.ts";
import { infoLines, MergeDialog, type MergeInfo } from "./MergeDialog.tsx";
import "../../styles/merge.css";

interface Side {
  game: Game;
  info: MergeInfo;
}
interface Pair {
  match: "same" | "similar";
  a: Side;
  b: Side;
}

const weight = (s: Side) => s.info.runs + s.info.completions + s.info.achievements + s.info.timeKeys;

function SideView({ s }: { s: Side }) {
  const lines = infoLines(s.info);
  return (
    <div className="dup-side">
      <GameArt game={s.game} w={72} />
      <div className="dup-txt">
        <span className="dup-title">{s.game.title}</span>
        <span className="dup-meta">
          {STATUS_LABEL[s.game.status]}
          {s.game.releaseYear ? `, ${s.game.releaseYear}` : ""}
        </span>
        <span className="dup-meta">{lines.length ? lines.join("; ") : "No history yet"}</span>
      </div>
    </div>
  );
}

export function DuplicatesSection() {
  const q = useQuery({ queryKey: ["data", "duplicates"], queryFn: () => api<{ items: Pair[] }>("/api/games/duplicates") });
  const [open, setOpen] = useState<Pair | null>(null);
  const items = q.data?.items ?? [];
  return (
    <Section id="duplicates" title="Possible duplicates" help="Games with the same title, or titles that differ only in accents or punctuation. Merging moves the history of one onto the other.">
      {items.length === 0 ? (
        <p className="muted st-none">{q.isLoading ? "Looking…" : "No duplicates found."}</p>
      ) : (
        <ul className="dup-list">
          {items.map((p) => (
            <li key={`${p.a.game.id}:${p.b.game.id}`} className="dup-row">
              <SideView s={p.a} />
              <SideView s={p.b} />
              <div className="dup-act">
                <span className="dup-kind">{p.match === "same" ? "Same title" : "Similar title"}</span>
                <button type="button" className="btn" onClick={() => setOpen(p)} aria-label={`Merge ${p.a.game.title} and ${p.b.game.title}`}>
                  <Icon icon={Merge} />
                  Merge
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <MergeDialog
          aId={open.a.game.id}
          bId={open.b.game.id}
          defaultKeep={weight(open.b) > weight(open.a) ? open.b.game.id : open.a.game.id}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </Section>
  );
}
