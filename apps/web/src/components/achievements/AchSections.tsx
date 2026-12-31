import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { pluralize } from "@gt/core";
import { Icon } from "../ui.tsx";
import { needsHeadings, type Section, type SectionId } from "./achSections.ts";

/** By game and Grid: Playing, Completed and the backlog ones apart, each with a heading that folds it away. */
export function AchSections<T>({ kind, sections, isOpen, onToggle, children }: { kind: "list" | "cards"; sections: Section<T>[]; isOpen: (id: SectionId) => boolean; onToggle: (id: SectionId) => void; children: (section: Section<T>) => ReactNode }) {
  const headed = needsHeadings(sections);
  return (
    <div className={`ach-secs ${kind}`}>
      {sections.map((s) => {
        const open = !headed || isOpen(s.id);
        return (
          <section key={s.id} className={`ach-sec${open ? " open" : ""}`} data-section={s.id} aria-label={s.label}>
            {headed ? (
              <h2 className="ach-sec-h">
                <button type="button" aria-expanded={open} aria-controls={`ach-sec-${s.id}`} onClick={() => onToggle(s.id)}>
                  <Icon icon={ChevronDown} />
                  <span className="ach-sec-name">{s.label}</span>
                  <span className="ach-sec-n num">{pluralize(s.games.length, "game")}</span>
                </button>
              </h2>
            ) : null}
            <div id={`ach-sec-${s.id}`} className="ach-sec-body" hidden={!open}>
              {open ? children(s) : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}
