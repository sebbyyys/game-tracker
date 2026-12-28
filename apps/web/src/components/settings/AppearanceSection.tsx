import { useState } from "react";
import { DEFAULT_ACCENT, PRESETS, parseHex, type AccentPrefs } from "../../lib/accent.ts";
import { CLASSIC_PRESETS, PALETTES, SHELLS, type LookPrefs, type Preset } from "../../lib/lookColours.ts";
import { setOpenIn, useOpenIn, type OpenIn } from "../../lib/openGames.ts";
import { setContrast, setLookPrefs, setTheme, useContrast, useLookPrefs, useStyle, useTheme, type Contrast, type Theme } from "../../lib/theme.ts";
import "../../styles/accent.css";
import { setArtTintOn, useArtTintOn } from "../playing/useArtTint.ts";
import { Section, SRow } from "./common.tsx";
import { LookPicker } from "./LookPicker.tsx";
import { SoundSettings } from "./SoundSettings.tsx";

const THEMES: [Theme, string][] = [
  ["dark", "Dark"],
  ["light", "Light"],
];

const CONTRASTS: [Contrast, string][] = [
  ["auto", "Automatic"],
  ["standard", "Standard"],
  ["high", "High"],
];

const OPEN_IN: [OpenIn, string][] = [
  ["middle", "In the middle"],
  ["side", "At the side"],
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

/** A row of round colour buttons. `paint` draws a button that is not one colour. */
function Swatches({ label, presets, current, onPick }: { label: string; presets: readonly (Preset & { paint?: string })[]; current: string; onPick: (p: Preset) => void }) {
  return (
    <div className="ac-swatches" role="group" aria-label={label}>
      {presets.map((p) => (
        <button key={p.id} type="button" className="ac-sw" style={{ background: p.paint ?? p.hex }} aria-label={p.label} aria-pressed={current.toUpperCase() === p.hex.toUpperCase()} title={p.label} onClick={() => onPick(p)} />
      ))}
    </div>
  );
}

function Reset({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <div>
      <button type="button" className="btn" disabled={disabled} onClick={onClick}>
        Reset colours for this look
      </button>
    </div>
  );
}

/** No accent at all: the look as it has always been. */
const ORIGINAL = { id: "original", label: "Original", hex: "", paint: "linear-gradient(135deg, #fff 50%, #000 50%)" };

function ClassicColours() {
  const accent = useLookPrefs("classic").accent;
  const neutral = useTheme() === "light" ? "#1D1A17" : "#FFFFFF"; // Original's main button
  return (
    <SRow title="Accent colour" help="A highlight on the main button, the current page, selected rows, Now playing and the calendar. Status colours stay as they are.">
      <div className="ac">
        <Swatches label="Accent colour" presets={[ORIGINAL, ...CLASSIC_PRESETS]} current={accent ?? ""} onPick={(p) => setLookPrefs("classic", { accent: p.hex || undefined })} />
        <ColourField label="Custom accent" value={accent} fallback={neutral} onChange={(hex) => setLookPrefs("classic", { accent: hex })} />
        <Reset disabled={!accent} onClick={() => setLookPrefs("classic", {})} />
      </div>
    </SRow>
  );
}

function MidnightColours() {
  const prefs = useLookPrefs("midnight");
  const set = (patch: Partial<Record<keyof AccentPrefs, string | undefined>>) => setLookPrefs("midnight", { ...prefs, ...patch });
  const current = prefs.accent ?? DEFAULT_ACCENT;
  return (
    <SRow title="Accent colour" help="The main colour of buttons, selections, links and the calendar. Text colours adjust themselves to stay readable.">
      <div className="ac">
        <Swatches label="Accent colour" presets={PRESETS} current={current} onPick={(p) => set({ accent: p.id === "violet" ? undefined : p.hex })} />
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
        <Reset disabled={Object.keys(prefs).length === 0} onClick={() => setLookPrefs("midnight", {})} />
      </div>
    </SRow>
  );
}

const GLOWS: { id: "full" | "soft" | "off"; label: string }[] = [
  { id: "full", label: "Full" },
  { id: "soft", label: "Soft" },
  { id: "off", label: "Off" },
];

function LamplightColours() {
  const prefs = useLookPrefs("lamplight");
  const set = (patch: LookPrefs) => setLookPrefs("lamplight", { ...prefs, ...patch });
  const own = prefs.mode === "own";
  const current = prefs.accent ?? PALETTES.lamplight.accent;
  return (
    <>
      <SRow title="Room colour" help="The room takes its colour from the cover of the game you are playing, or from one you choose.">
        <div className="ac">
          <div className="seg-ctl" role="group" aria-label="Room colour">
            <button type="button" aria-pressed={!own} onClick={() => set({ mode: undefined })}>
              Colour follows the game
            </button>
            <button type="button" aria-pressed={own} onClick={() => set({ mode: "own" })}>
              My own colour
            </button>
          </div>
          {own ? (
            <>
              <Swatches label="Lamp colour" presets={PALETTES.lamplight.presets} current={current} onPick={(p) => set({ accent: p.hex })} />
              <ColourField label="Custom lamp colour" value={current} fallback={PALETTES.lamplight.accent} onChange={(hex) => set({ accent: hex })} />
            </>
          ) : null}
          <Reset disabled={!own && !prefs.accent} onClick={() => setLookPrefs("lamplight", { glow: prefs.glow })} />
        </div>
      </SRow>
      <SRow title="Room light" help="The soft glow behind the page.">
        <div className="seg-ctl" role="group" aria-label="Room light">
          {GLOWS.map((g) => (
            <button key={g.id} type="button" aria-pressed={(prefs.glow ?? "full") === g.id} onClick={() => set({ glow: g.id === "full" ? undefined : g.id })}>
              {g.label}
            </button>
          ))}
        </div>
      </SRow>
    </>
  );
}

function HandheldColours() {
  const prefs = useLookPrefs("handheld");
  const set = (patch: LookPrefs) => setLookPrefs("handheld", { ...prefs, ...patch });
  const shell = prefs.shell ?? SHELLS[0]!.hex;
  const button = prefs.accent ?? PALETTES.handheld.accent;
  return (
    <>
      <SRow title="Shell colour" help="The colour of the plastic. Only the colour changes: dark and light keep their own brightness.">
        <div className="ac">
          <Swatches label="Shell colour" presets={SHELLS} current={shell} onPick={(p) => set({ shell: p.hex })} />
          <ColourField label="Custom shell colour" value={shell} fallback={SHELLS[0]!.hex} onChange={(hex) => set({ shell: hex })} />
        </div>
      </SRow>
      <SRow title="Button colour" help="The keys that log and confirm. Their labels adjust to stay readable.">
        <div className="ac">
          <Swatches label="Button colour" presets={PALETTES.handheld.presets} current={button} onPick={(p) => set({ accent: p.hex })} />
          <ColourField label="Custom button colour" value={button} fallback={PALETTES.handheld.accent} onChange={(hex) => set({ accent: hex })} />
          <Reset disabled={Object.keys(prefs).length === 0} onClick={() => setLookPrefs("handheld", {})} />
        </div>
      </SRow>
    </>
  );
}

/** Classic and Midnight only: Lamplight and Handheld take their colours from the game their own way. */
function ArtTintRow() {
  const on = useArtTintOn();
  return (
    <SRow title="Tint Now playing with each game's art" help="A soft wash of each picture's colour behind its game, in Classic and Midnight. This is for this device only.">
      <label className="check">
        <input type="checkbox" role="switch" checked={on} onChange={(e) => setArtTintOn(e.target.checked)} />
        Tint with the art
      </label>
    </SRow>
  );
}

/** Look of the app. Style, theme and colours apply at once. Each look keeps its own colours; all of it lives in this browser only. */
export function AppearanceSection() {
  const style = useStyle();
  const theme = useTheme();
  const contrast = useContrast();
  const openIn = useOpenIn(style);
  return (
    <Section id="appearance" title="Appearance">
      <div className="lp-row">
        <h3>Style</h3>
        <p>How the app looks. Each style keeps its own colours, and your games and settings stay the same.</p>
        <LookPicker style={style} theme={theme} />
      </div>
      <SRow title="Theme" help="Dark or light. It stays the same whichever style you pick.">
        <div className="seg-ctl" role="group" aria-label="Theme">
          {THEMES.map(([v, label]) => (
            <button key={v} type="button" aria-pressed={theme === v} onClick={() => setTheme(v)}>
              {label}
            </button>
          ))}
        </div>
      </SRow>
      <SRow title="Contrast" help="High gives stronger text, borders round things and no washes of colour. Automatic follows your device's contrast setting.">
        <div className="seg-ctl" role="group" aria-label="Contrast">
          {CONTRASTS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={contrast === id} onClick={() => setContrast(id)}>
              {label}
            </button>
          ))}
        </div>
      </SRow>
      {style === "classic" || style === "midnight" ? <ArtTintRow /> : null}
      <SRow title="Open games" help="Where a game's details appear. Each style remembers its own choice. On phones they always open from the bottom.">
        <div className="seg-ctl" role="group" aria-label="Open games">
          {OPEN_IN.map(([v, label]) => (
            <button key={v} type="button" aria-pressed={openIn === v} onClick={() => setOpenIn(style, v)}>
              {label}
            </button>
          ))}
        </div>
      </SRow>
      {style === "midnight" ? (
        <MidnightColours />
      ) : style === "lamplight" ? (
        <LamplightColours />
      ) : style === "handheld" ? (
        <HandheldColours />
      ) : (
        <ClassicColours />
      )}
      <SoundSettings />
    </Section>
  );
}
