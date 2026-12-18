import { useState } from "react";
import { DEFAULT_ACCENT, PRESETS, parseHex, type AccentPrefs } from "../../lib/accent.ts";
import { setAccentPrefs, setStyle, setTheme, useAccentPrefs, useStyle, useTheme, type Style, type Theme } from "../../lib/theme.ts";
import "../../styles/accent.css";
import { Section, SRow } from "./common.tsx";

const STYLES: [Style, string][] = [
  ["midnight", "Midnight"],
  ["classic", "Classic"],
];
const THEMES: [Theme, string][] = [
  ["dark", "Dark"],
  ["light", "Light"],
];

const ADVANCED: { key: keyof AccentPrefs; label: string; help: string; fallback: string }[] = [
  { key: "bg", label: "Background tint", help: "The page and the sidebar.", fallback: "#0B0B0E" },
  { key: "surface", label: "Surface tint", help: "Panels, inputs and menus.", fallback: "#15151C" },
  { key: "playing", label: "Playing", help: "Blue by default.", fallback: "#6FB3F2" },
  { key: "done", label: "Completed and success", help: "Green by default.", fallback: "#4ADE80" },
  { key: "goal", label: "Goals and stars", help: "Yellow by default.", fallback: "#F2B84B" },
  { key: "warn", label: "Warnings", help: "Orange by default.", fallback: "#F4A272" },
  { key: "danger", label: "Errors", help: "Red by default.", fallback: "#F59A96" },
];

/** A colour picker plus a hex field. Typing only applies once the hex is complete. */
function ColourField({ label, value, fallback, onChange }: { label: string; value: string | undefined; fallback: string; onChange: (hex: string) => void }) {
  const shown = value ?? fallback;
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <span className="ac-field">
      <input type="color" className="ac-color" aria-label={label} value={shown.toLowerCase()} onChange={(e) => onChange(e.currentTarget.value)} />
      <input
        className="inp ac-hex"
        aria-label={`${label} hex`}
        value={draft ?? shown.toUpperCase()}
        maxLength={7}
        spellCheck={false}
        onChange={(e) => {
          setDraft(e.target.value);
          const hex = parseHex(e.target.value);
          if (hex) onChange(hex);
        }}
        onBlur={() => setDraft(null)}
      />
    </span>
  );
}

/** Look of the app. Style and theme apply at once; accent colours are Midnight-only. All are remembered in this browser only. */
export function AppearanceSection() {
  const style = useStyle();
  const theme = useTheme();
  const prefs = useAccentPrefs();
  const set = (patch: Partial<Record<keyof AccentPrefs, string | undefined>>) => setAccentPrefs({ ...prefs, ...patch });
  const current = prefs.accent ?? DEFAULT_ACCENT;
  const hasAny = Object.keys(prefs).length > 0;
  return (
    <Section id="appearance" title="Appearance">
      <SRow title="Style" help="Midnight is the look with rounder panels and a colour you can change. Classic is the original look.">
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
      {style === "midnight" ? (
        <SRow title="Accent colour" help="The main colour of buttons, selections, links and the calendar. Text colours adjust themselves to stay readable.">
          <div className="ac">
            <div className="ac-swatches" role="group" aria-label="Accent colour">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="ac-sw"
                  style={{ background: p.hex }}
                  aria-label={p.label}
                  aria-pressed={current.toUpperCase() === p.hex.toUpperCase()}
                  title={p.label}
                  onClick={() => set({ accent: p.id === "violet" ? undefined : p.hex })}
                />
              ))}
            </div>
            <ColourField label="Custom accent" value={current} fallback={DEFAULT_ACCENT} onChange={(hex) => set({ accent: hex })} />
            <details className="ac-adv">
              <summary>Advanced colours</summary>
              <div className="ac-adv-list">
                {ADVANCED.map((a) => (
                  <div key={a.key} className="ac-adv-row">
                    <div className="ac-adv-t">
                      <b>{a.label}</b>
                      <span>{a.help}</span>
                    </div>
                    <ColourField label={a.label} value={prefs[a.key]} fallback={a.fallback} onChange={(hex) => set({ [a.key]: hex })} />
                    <button type="button" className="btn sm ghost" disabled={!prefs[a.key]} aria-label={`Reset ${a.label.toLowerCase()}`} onClick={() => set({ [a.key]: undefined })}>
                      Reset
                    </button>
                  </div>
                ))}
              </div>
            </details>
            <div>
              <button type="button" className="btn sm" disabled={!hasAny} onClick={() => setAccentPrefs({})}>
                Reset all to Midnight defaults
              </button>
            </div>
          </div>
        </SRow>
      ) : (
        <SRow title="Accent colour" help="Accent colours are part of the Midnight style. Switch to Midnight to change them." children={null} />
      )}
    </Section>
  );
}
