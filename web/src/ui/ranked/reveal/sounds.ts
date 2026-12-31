/** The sounds of the daily round, made here and now by the browser: no files. Quiet, and silent when switched off. */
import type { LevelId, Plan } from "./timeline";
import { SPREAD, START, YOURS } from "./timeline";

/** One step up for each half of the crowd that is gone, on a scale without a wrong note. */
const STEPS = [293.7, 329.6, 392, 440, 493.9, 587.3, 659.3, 784, 880];

export interface Sounds {
  /** Has to be called from a tap or a key once, or the browser stays silent. */
  wake(): void;
  /** Everything of one reveal, as far as it is known. `from`: how much of it is over already. */
  play(plan: Plan, from: number): void;
  /** Sent: a low soft tone, before anybody knows. */
  sent(): void;
  /** Ends what is still to come. */
  stop(): void;
  level(id: LevelId): void;
  wrong(): void; gold(): void; ten(): void; tick(): void; night(): void; chord(): void;
  /** Lets go of the loudspeaker. */
  end(): void;
}

/** `level`: how loud the page is, 0 to 1. `make` is for measuring: a place to play into that is not a loudspeaker. */
export function createSounds(level: () => number, make?: () => BaseAudioContext): Sounds {
  let audio: BaseAudioContext | null = null, out: GainNode | null = null, room: ConvolverNode | null = null;
  /** What was planned and can be taken back. */
  let ahead: GainNode[] = [];
  const ready = () => {
    if (!level() || (!make && typeof AudioContext === "undefined")) return null;
    if (!audio) {
      audio = make?.() ?? new AudioContext();
      out = audio.createGain();
      const soft = audio.createDynamicsCompressor();
      out.connect(soft).connect(audio.destination);
      // A cold clear night has a little echo.
      const length = Math.floor(audio.sampleRate * 1.6), air = audio.createBuffer(2, length, audio.sampleRate);
      for (let side = 0; side < 2; side++) { const data = air.getChannelData(side); for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3.2; }
      room = audio.createConvolver(); room.buffer = air;
      const wet = audio.createGain(); wet.gain.value = 0.22;
      room.connect(wet).connect(out);
    }
    // The page starts at 0.6, and there the sounds were weighed against each other.
    out!.gain.value = 0.42 * Math.min(1.4, level() / 0.6);
    if (audio.state === "suspended" && audio instanceof AudioContext) void audio.resume();
    return audio;
  };
  interface Tone { after?: number; long: number; loud?: number; shape?: OscillatorType; rise?: number; to?: number; group?: GainNode | null }
  const tone = (pitch: number, { after = 0, long, loud = 0.2, shape = "sine", rise = 0.006, to, group = null }: Tone) => {
    const a = ready();
    if (!a || after < -0.05) return;
    const at = a.currentTime + Math.max(0, after) + 0.005, voice = a.createOscillator(), level = a.createGain();
    voice.type = shape; voice.frequency.setValueAtTime(pitch, at);
    if (to) voice.frequency.exponentialRampToValueAtTime(to, at + long);
    level.gain.setValueAtTime(0.0001, at); level.gain.exponentialRampToValueAtTime(loud, at + rise); level.gain.exponentialRampToValueAtTime(0.0001, at + long);
    voice.connect(level); level.connect(group ?? out!); if (!group) level.connect(room!);
    voice.start(at); voice.stop(at + long + 0.05);
  };
  const bell = (pitch: number, after: number, long: number, loud: number) => { for (const [times, share, less] of [[1, 1, 1], [2.76, 0.35, 0.55], [5.4, 0.16, 0.3]] as const) tone(pitch * times, { after, long: long * less, loud: loud * share }); };
  /** Something that can be stopped: its own way out. */
  const group = () => { const a = ready(); if (!a) return null; const one = a.createGain(); one.connect(out!); one.connect(room!); ahead.push(one); return one; };

  const api: Sounds = {
    wake() { ready(); },
    sent() { tone(196, { long: 0.42, loud: 0.16, to: 147, rise: 0.02 }); },
    play(plan, from) {
      const a = ready();
      if (!a || plan.calm) return;
      const mine = group(), when = (ms: number) => (ms - from) / 1000;
      tone(587.3, { after: when(YOURS), long: 0.5, loud: 0.1, group: mine });
      // Everybody comes home: many small lamps.
      for (let i = 0; i < 9; i++) tone(STEPS[(i * 4) % 6]! * 2, { after: when(SPREAD.from + (i / 9) * (SPREAD.to - SPREAD.from)), long: 0.12, loud: 0.018, shape: "triangle", group: mine });
      plan.waves.forEach((wave, i) => {
        tone(STEPS[i]!, { after: when(wave.at), long: 0.24, loud: 0.085, shape: "triangle", group: mine });
        tone(STEPS[i]! / 4, { after: when(wave.at), long: 0.2, loud: 0.075, group: mine });
      });
      // Under it something holds its breath. It stops before the name, and that silence is the loudest moment.
      const last = plan.waves.at(-1)!.at, hum = a.createOscillator(), fifth = a.createOscillator(), level = a.createGain(), t0 = a.currentTime, end = t0 + Math.max(0.05, when(last + 140));
      hum.frequency.value = 73.4; fifth.frequency.value = 110;
      level.gain.setValueAtTime(0.0001, t0); level.gain.linearRampToValueAtTime(0.02, t0 + Math.max(0.02, when(START)));
      level.gain.linearRampToValueAtTime(0.02 + 0.005 * plan.waves.length, Math.max(t0 + 0.03, end - 0.08)); level.gain.linearRampToValueAtTime(0.0001, end);
      for (const voice of [hum, fifth]) { voice.connect(level); voice.start(t0); voice.stop(end + 0.05); }
      level.connect(mine ?? out!);
      if (plan.dawn !== null) {
        [293.7, 392, 493.9, 587.3, 784, 987.8, 1174.7].forEach((pitch, i) => bell(pitch, when(plan.dawn! + i * 85), 1.6, 0.062));
        for (const pitch of [146.8, 220, 293.7, 370]) tone(pitch, { after: when(plan.dawn), long: 3.4, loud: 0.04, rise: 1.1 });
      }
    },
    stop() {
      if (!audio) return;
      for (const one of ahead) { one.gain.setTargetAtTime(0, audio.currentTime, 0.015); setTimeout(() => one.disconnect(), 120); }
      ahead = [];
    },
    level(id) {
      if (id === "full") for (const pitch of [196, 246.9, 293.7]) tone(pitch, { long: 0.75, loud: 0.1, rise: 0.02 });
      if (id === "company") for (const [pitch, after] of [[220, 0], [293.7, 0.05], [440, 0.1]] as const) tone(pitch, { after, long: 0.8, loud: 0.1, rise: 0.015 });
      // An owl, twice, not too serious.
      if (id === "owls") { for (const [after, long] of [[0, 0.2], [0.27, 0.42]] as const) tone(415, { after, long, loud: 0.17, rise: 0.04, to: 370 }); bell(659.3, 0.62, 1, 0.07); }
      if (id === "last") { bell(1174.7, 0, 2.4, 0.112); bell(587.3, 0.02, 2, 0.06); bell(1760, 1.42, 0.9, 0.04); }
      if (id === "gem") bell(1568, 0, 2.2, 0.07);
    },
    wrong() { tone(180, { long: 0.13, loud: 0.3, shape: "triangle", to: 130 }); },
    gold() { tone(987.8, { long: 0.7, loud: 0.05, rise: 0.03 }); },
    ten() { tone(440, { long: 0.35, loud: 0.09, shape: "triangle" }); tone(659.3, { after: 0.1, long: 0.4, loud: 0.07, shape: "triangle" }); },
    tick() { tone(620, { long: 0.05, loud: 0.2, shape: "triangle", rise: 0.002 }); },
    night() { tone(220, { long: 0.7, loud: 0.13, to: 98, rise: 0.03 }); },
    chord() { [293.7, 370, 440, 587.3].forEach((pitch, i) => tone(pitch, { after: i * 0.07, long: 1.5, loud: 0.09, rise: 0.02 })); },
    end() { if (audio instanceof AudioContext) void audio.close(); audio = out = room = null; ahead = []; },
  };
  return api;
}
