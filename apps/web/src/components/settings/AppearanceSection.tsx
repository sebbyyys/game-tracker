import { setStyle, setTheme, useStyle, useTheme, type Style, type Theme } from "../../lib/theme.ts";
import { Section, SRow } from "./common.tsx";

const STYLES: [Style, string][] = [
  ["midnight", "Midnight"],
  ["classic", "Classic"],
];
const THEMES: [Theme, string][] = [
  ["dark", "Dark"],
  ["light", "Light"],
];

/** Look of the app. Both choices apply at once and are remembered in this browser only. */
export function AppearanceSection() {
  const style = useStyle();
  const theme = useTheme();
  return (
    <Section id="appearance" title="Appearance">
      <SRow title="Style" help="Midnight is the violet look with rounder panels. Classic is the original look.">
        <div className="seg-ctl" role="group" aria-label="Style">
          {STYLES.map(([v, label]) => (
            <button key={v} type="button" aria-pressed={style === v} onClick={() => setStyle(v)}>
              {label}
            </button>
          ))}
        </div>
      </SRow>
      <SRow title="Theme" help="Dark or light. It stays the same whichever style you pick.">
        <div className="seg-ctl" role="group" aria-label="Theme">
          {THEMES.map(([v, label]) => (
            <button key={v} type="button" aria-pressed={theme === v} onClick={() => setTheme(v)}>
              {label}
            </button>
          ))}
        </div>
      </SRow>
    </Section>
  );
}
