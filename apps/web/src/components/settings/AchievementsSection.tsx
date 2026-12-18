import { setShowHidden, useShowHidden } from "../achievements/hidden.ts";
import { Section, SRow } from "./common.tsx";

/** How achievements read on this device. Remembered in this browser only. */
export function AchievementsSection() {
  const on = useShowHidden();
  return (
    <Section id="achievements" title="Achievements">
      <SRow title="Show hidden achievement descriptions" help="Steam hides what some achievements ask for until you unlock them. When off, a description we have is blurred until you press Reveal.">
        <label className="check">
          <input type="checkbox" role="switch" checked={on} onChange={(e) => setShowHidden(e.target.checked)} />
          Show hidden achievement descriptions
        </label>
      </SRow>
    </Section>
  );
}
