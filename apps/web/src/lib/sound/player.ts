/** Plays one sound at a time through the shared context. Silent where Web Audio is missing or blocked. */
import { audioBusy, audioContext, restAudio } from "../audio.ts";
import type { Style } from "../looks.ts";
import { playScore, SCORE } from "./score.ts";
import type { Moment } from "./prefs.ts";

/** The master gain of the sound now playing, so the next one can fade it out. */
let voice: GainNode | null = null;
/** How long to wait for a sleeping context. A browser that doesn't allow audio yet never answers. */
const WAKE_MS = 250;

/** The look that is on (read from the page, so this lazy chunk doesn't split looks.ts off the app's). */
const lookNow = (): Style => {
  const s = document.documentElement.dataset.style ?? "";
  return Object.hasOwn(SCORE, s) ? (s as Style) : "classic";
};

function fadeOut(c: AudioContext) {
  const v = voice;
  if (!v) return;
  voice = null;
  v.gain.setTargetAtTime(0, c.currentTime, 0.02);
  setTimeout(() => v.disconnect(), 200);
}

/** Play a moment's sound in the look that is on now, at `volume` (0 to 100). Dropped, never queued, if audio isn't allowed. */
export async function playSound(moment: Moment, volume: number): Promise<void> {
  const c = audioContext(); // made by a click or key press (lib/sound/cue.ts); without one there is nothing to play through
  if (!c) return;
  try {
    await Promise.race([c.resume(), new Promise((done) => setTimeout(done, WAKE_MS))]);
    if (c.state !== "running") return;
    fadeOut(c);
    const out = c.createGain();
    out.gain.value = (volume / 60) ** 2;
    out.connect(c.destination);
    voice = out;
    const look = lookNow();
    // A little longer than the sound, for the echo's tail.
    const ms = (playScore(c, out, look, moment, c.currentTime + 0.03) + 1.5) * 1000;
    audioBusy(ms);
    restAudio();
    setTimeout(() => {
      if (voice !== out) return;
      voice = null;
      out.disconnect();
    }, ms);
  } catch {
    /* blocked or broken audio: stay silent */
  }
}
