import { Play } from "lucide-react";
import { useEffect, useRef } from "react";
import { wakeAudio } from "../../lib/audio.ts";
import { loadSounds } from "../../lib/sound/cue.ts";
import { MOMENTS, setSoundPrefs, useSoundPrefs, type Moment } from "../../lib/sound/prefs.ts";
import { IconButton } from "../ui.tsx";
import { SRow } from "./common.tsx";
import "../../styles/sound-settings.css";

const LABELS: Record<Moment, string> = {
  finish: "Finish a game",
  ach: "Earn an achievement",
  rare: "Earn a rare achievement",
  goal: "Reach a goal",
  start: "Start a game",
  log: "Log time",
};

/** Play one now (this click is what lets the browser make a sound). */
const play = (m: Moment) => {
  wakeAudio();
  void loadSounds()
    .then((s) => s.preview(m))
    .catch(() => {});
};

/** The app's sounds: a switch, and with it on, how loud and for which moments. Kept in this browser only. */
export function SoundSettings() {
  const { on, volume, moments } = useSoundPrefs();
  const range = useRef<HTMLInputElement>(null);
  // The browser's own "change" comes when the slider is let go (or a key moves it); React's onChange comes all the way there.
  useEffect(() => {
    const el = range.current;
    if (!el) return;
    const released = () => play("ach");
    el.addEventListener("change", released);
    return () => el.removeEventListener("change", released);
  }, [on]);
  return (
    <>
      <SRow title="Sounds" help="Short sounds when you finish a game, log time and the like. This is for this device only, and each style has its own sounds.">
        <label className="check">
          <input
            type="checkbox"
            role="switch"
            checked={on}
            onChange={(e) => {
              setSoundPrefs({ on: e.target.checked });
              if (e.target.checked) play("ach"); // so you hear what you turned on
            }}
          />
          Play sounds
        </label>
      </SRow>
      {on ? (
        <div className="snd">
          <div className="snd-vol">
            <label>
              Volume
              <input ref={range} type="range" min={0} max={100} value={volume} onChange={(e) => setSoundPrefs({ volume: Number(e.target.value) })} />
            </label>
            <span className="num" aria-hidden="true">
              {volume}
            </span>
          </div>
          <ul className="snd-list" aria-label="Sounds to play">
            {MOMENTS.map((m) => (
              <li key={m}>
                <label className="check">
                  <input type="checkbox" checked={moments[m]} onChange={(e) => setSoundPrefs({ moments: { ...moments, [m]: e.target.checked } })} />
                  {LABELS[m]}
                </label>
                <IconButton icon={Play} label={`Play ${LABELS[m]}`} onClick={() => play(m)} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
