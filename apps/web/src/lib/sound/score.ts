/**
 * The sounds themselves: one set of six for each look, made with Web Audio (no files). The notes, instruments, echo and
 * measured levels are the ones the user chose by ear; don't retune them.
 */
import type { Style } from "../looks.ts";
import type { Moment } from "./prefs.ts";

/** [start in seconds, midi note, length in seconds, strength] */
export type Note = [number, number, number, number];

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

interface ToneOptions {
  /** Glide to this frequency. */
  to?: number;
  glide?: number;
  /** Attack in seconds. */
  a?: number;
  /** Hold level, then fade over the second half. */
  flat?: boolean;
}

function tone(c: BaseAudioContext, to: AudioNode, type: OscillatorType | PeriodicWave, f: number, t: number, d: number, v: number, o: ToneOptions = {}) {
  const s = c.createOscillator();
  const g = c.createGain();
  if (typeof type === "string") s.type = type as OscillatorType; // PeriodicWave is an empty interface, so TS can't narrow
  else s.setPeriodicWave(type);
  s.frequency.setValueAtTime(f, t);
  if (o.to) s.frequency.exponentialRampToValueAtTime(o.to, t + (o.glide || d));
  const a = o.a || 0.004;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(v, t + a);
  if (o.flat) {
    g.gain.setValueAtTime(v, t + d * 0.55);
    g.gain.linearRampToValueAtTime(0, t + d);
  } else {
    g.gain.exponentialRampToValueAtTime(v * 0.001, t + d);
    g.gain.linearRampToValueAtTime(0, t + d + 0.01);
  }
  s.connect(g).connect(to);
  s.start(t);
  s.stop(t + d + 0.03);
}

/** A short burst of filtered noise (the piano's hammer). */
function hiss(c: BaseAudioContext, to: AudioNode, t: number, d: number, v: number, f: number, q = 1) {
  const n = Math.ceil(c.sampleRate * d);
  const b = c.createBuffer(1, n, c.sampleRate);
  const x = b.getChannelData(0);
  let r = 7;
  for (let i = 0; i < n; i++) {
    r = (r * 16807) % 2147483647;
    x[i] = (r / 1073741823 - 1) * (1 - i / n) ** 3;
  }
  const s = c.createBufferSource();
  const l = c.createBiquadFilter();
  const g = c.createGain();
  s.buffer = b;
  l.type = "bandpass";
  l.frequency.value = f;
  l.Q.value = q;
  g.gain.value = v;
  s.connect(l).connect(g).connect(to);
  s.start(t);
}

/** A pulse wave of the given width, as old handhelds made. */
function pulse(c: BaseAudioContext, w: number): PeriodicWave {
  const n = 24;
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 1; i < n; i++) b[i] = (2 / (i * Math.PI)) * Math.sin(Math.PI * i * w);
  return c.createPeriodicWave(b, a);
}

type Instrument = (c: BaseAudioContext, to: AudioNode, midi: number, t: number, d: number, v: number) => void;

const INSTRUMENTS: Record<Style, Instrument> = {
  /** Bells. */
  classic(c, to, m, t, d, v) {
    const f = hz(m);
    tone(c, to, "sine", f, t, d, v);
    tone(c, to, "sine", f * 2, t, d * 0.6, v * 0.28);
    tone(c, to, "sine", f * 3.01, t, d * 0.28, v * 0.12);
    tone(c, to, "sine", f * 5.4, t, 0.05, v * 0.06);
  },
  /** Glass. */
  midnight(c, to, m, t, d, v) {
    const f = hz(m);
    tone(c, to, "sine", f, t, d, v, { a: 0.012 });
    tone(c, to, "sine", f * 1.004, t, d, v * 0.5, { a: 0.012 });
    tone(c, to, "sine", f * 2.756, t, d * 0.35, v * 0.16);
    tone(c, to, "sine", f * 5.404, t, d * 0.14, v * 0.07);
  },
  /** Soft piano. */
  lamplight(c, to, m, t, d, v) {
    const f = hz(m);
    const l = c.createBiquadFilter();
    l.type = "lowpass";
    l.frequency.setValueAtTime(Math.min(5200, f * 7), t);
    l.frequency.exponentialRampToValueAtTime(f * 1.6, t + d * 0.6);
    l.connect(to);
    tone(c, l, "triangle", f, t, d, v, { a: 0.007 });
    tone(c, l, "sine", f * 2.002, t, d * 0.6, v * 0.35, { a: 0.007 });
    tone(c, l, "sine", f * 0.999, t, d, v * 0.4, { a: 0.007 });
    hiss(c, to, t, 0.035, v * 0.5, 420, 0.8);
  },
  /** 8-bit. */
  handheld(c, to, m, t, d, v) {
    const l = c.createBiquadFilter();
    l.type = "lowpass";
    l.frequency.value = 6500;
    l.connect(to);
    tone(c, l, pulse(c, 0.25), hz(m), t, d, v, { a: 0.002, flat: true });
  },
};

/** Notes one after another, `step` apart. */
const run = (ms: number[], step: number, d: number, v = 1, at = 0): Note[] => ms.map((m, i) => [at + i * step, m, d, v]);
/** Notes together, or rolled. */
const chord = (ms: number[], at: number, d: number, v: number, roll = 0): Note[] => ms.map((m, i) => [at + i * roll, m, d, v]);

export const SCORE: Record<Style, Record<Moment, Note[]>> = {
  classic: {
    finish: [...run([67, 72, 76], 0.11, 0.5, 0.8), ...chord([72, 76, 79, 84], 0.33, 1.5, 0.62)],
    ach: [[0, 79, 0.35, 0.8], [0.1, 84, 0.8, 1]],
    rare: [...run([79, 83, 86, 91], 0.075, 0.5, 0.75), [0.3, 95, 1, 0.7], [0.3, 86, 1, 0.5]],
    goal: [...chord([65, 69, 72], 0, 0.5, 0.6), ...chord([67, 71, 74], 0.24, 0.5, 0.65), ...chord([72, 76, 79, 84], 0.48, 1.6, 0.7)],
    start: [[0, 72, 0.2, 0.8], [0.08, 79, 0.35, 0.8]],
    log: [[0, 84, 0.13, 1]],
  },
  midnight: {
    finish: [[0, 62, 1.6, 0.6], ...run([69, 74, 78, 81], 0.13, 1.1, 0.7, 0.05), ...chord([76, 86], 0.62, 1.6, 0.6)],
    ach: [[0, 81, 0.8, 0.8], [0.12, 88, 1, 0.8]],
    rare: [[0, 78, 0.8, 0.7], [0.1, 83, 0.8, 0.7], [0.2, 88, 0.8, 0.7], [0.34, 93, 1.2, 0.7]],
    goal: [...chord([62, 69], 0, 1.3, 0.6), ...chord([64, 71], 0.32, 1.2, 0.6), ...chord([66, 74, 78], 0.64, 1.6, 0.6), [0.84, 81, 1.5, 0.6], [1, 88, 1.4, 0.5]],
    start: [[0, 74, 0.4, 0.7], [0.1, 81, 0.5, 0.7]],
    log: [[0, 86, 0.22, 1]],
  },
  lamplight: {
    finish: [[0, 48, 1.8, 0.7], ...run([60, 64, 67, 71], 0.12, 1, 0.7, 0.06), ...chord([72, 76], 0.58, 1.6, 0.75, 0.03)],
    ach: [[0, 67, 0.6, 0.8], [0.11, 72, 1, 0.9], [0.11, 64, 1, 0.5]],
    rare: [...run([67, 71, 74, 79], 0.09, 0.8, 0.75), ...chord([76, 83], 0.4, 1.3, 0.7, 0.04)],
    goal: [...chord([53, 60, 65, 69], 0, 0.8, 0.55, 0.02), ...chord([55, 62, 67, 71], 0.36, 0.8, 0.55, 0.02), ...chord([48, 60, 64, 67, 72], 0.72, 1.7, 0.6, 0.03)],
    start: [[0, 60, 0.35, 0.8], [0.1, 67, 0.5, 0.8]],
    log: [[0, 64, 0.2, 1]],
  },
  handheld: {
    finish: [...run([60, 64, 67, 72, 64, 67, 72, 76], 0.06, 0.06), [0.48, 79, 0.1, 1], [0.6, 76, 0.1, 1], [0.72, 84, 0.5, 1], [0.72, 72, 0.5, 0.6]],
    ach: [...run([72, 79], 0.06, 0.06), [0.12, 84, 0.22, 1]],
    rare: [...run([72, 76, 79, 84, 88, 91], 0.045, 0.045), [0.27, 96, 0.09, 0.8], [0.38, 91, 0.09, 0.8], [0.49, 96, 0.28, 0.8]],
    goal: [[0, 67, 0.09, 1], [0.12, 67, 0.09, 1], [0.24, 67, 0.09, 1], [0.36, 72, 0.24, 1], [0.36, 64, 0.24, 0.6], [0.62, 69, 0.1, 1], [0.74, 74, 0.1, 1], [0.86, 79, 0.5, 1], [0.86, 71, 0.5, 0.6]],
    start: [...run([60, 67, 72], 0.05, 0.05)],
    log: [[0, 76, 0.05, 1]],
  },
};

/** Levels measured so the four sets sound equally loud. */
export const TRIM: Record<Style, Record<Moment, number>> = {
  classic: { finish: 0.0788, ach: 0.1085, rare: 0.0819, goal: 0.0698, start: 0.1194, log: 0.1145 },
  midnight: { finish: 0.066, ach: 0.0803, rare: 0.0757, goal: 0.0699, start: 0.0707, log: 0.0613 },
  lamplight: { finish: 0.0698, ach: 0.0782, rare: 0.067, goal: 0.0612, start: 0.0778, log: 0.0778 },
  handheld: { finish: 0.0545, ach: 0.0764, rare: 0.0735, goal: 0.0637, start: 0.0821, log: 0.0852 },
};

/** [delay, feedback, wet] for the looks that echo. The log tick stays dry. */
export const ECHO: Partial<Record<Style, [number, number, number]>> = { midnight: [0.19, 0.34, 0.42] };

/** How long a sound lasts, in seconds. */
export function soundLength(look: Style, id: Moment): number {
  return Math.max(...SCORE[look][id].map((n) => n[0] + n[2])) + (ECHO[look] && id !== "log" ? 0.45 : 0.03);
}

/** Schedule one sound into `to`, starting at `t`. Returns its length. */
export function playScore(c: BaseAudioContext, to: AudioNode, look: Style, id: Moment, t: number): number {
  const g = c.createGain();
  g.gain.value = TRIM[look][id];
  g.connect(to);
  const echo = ECHO[look];
  if (echo && id !== "log") {
    const [dt, fb, wet] = echo;
    const d = c.createDelay(1);
    const f = c.createGain();
    const w = c.createGain();
    const l = c.createBiquadFilter();
    d.delayTime.value = dt;
    f.gain.value = fb;
    w.gain.value = wet;
    l.type = "lowpass";
    l.frequency.value = 2600;
    g.connect(d);
    d.connect(l).connect(f).connect(d);
    l.connect(w).connect(to);
  }
  for (const [a, m, d, v] of SCORE[look][id]) INSTRUMENTS[look](c, g, m, t + a, d, v);
  return soundLength(look, id);
}
