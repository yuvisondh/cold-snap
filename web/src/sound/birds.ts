import type { Weather } from "../contracts";
import type { Mixer } from "./mixer";
import { calgary } from "./scene";

/** Where and when the listener is. */
export interface Here {
  x: number;
  z: number;
  rightEast: number;
  rightSouth: number;
  time: number;
  night: number;
  wind: number;
  inside: number;
  /** Foliage near, as in Around. */
  green: number;
  weather: Weather;
}

type Kind = "feebee" | "dee" | "sparrow" | "robin" | "magpie" | "crow" | "geese";
/** Level in dB(A) at 10 m, how many times one bird calls, and the seconds between calls. */
const CALLS: Record<Kind, { level: number; times: number; rest: number }> = {
  feebee: { level: 56, times: 5, rest: 4.5 }, dee: { level: 53, times: 3, rest: 5 }, sparrow: { level: 52, times: 5, rest: 3 }, robin: { level: 57, times: 3, rest: 4 },
  magpie: { level: 58, times: 2, rest: 5 }, crow: { level: 62, times: 2, rest: 7 }, geese: { level: 60, times: 2, rest: 4.5 },
};
const KINDS = Object.keys(CALLS) as Kind[];
/** At most this many birds take turns. */
const SINGERS = 2;

/** How often each kind calls in each month, January first. Calgary's common birds; the numbers are estimates. */
const YEAR: Record<Kind, number[]> = {
  feebee: [0.3, 0.6, 1, 1, 0.9, 0.6, 0.35, 0.15, 0.1, 0.05, 0.05, 0.1],
  dee: [1, 0.9, 0.7, 0.5, 0.4, 0.4, 0.5, 0.7, 0.9, 1, 1, 1],
  sparrow: [0.5, 0.6, 0.9, 1, 1, 1, 1, 0.9, 0.7, 0.6, 0.5, 0.5],
  robin: [0, 0, 0.2, 0.9, 1, 1, 0.8, 0.3, 0.1, 0.05, 0, 0],
  magpie: [0.6, 0.6, 0.7, 0.7, 0.6, 0.6, 0.6, 0.7, 0.8, 0.8, 0.7, 0.6],
  crow: [0.05, 0.05, 0.4, 0.5, 0.5, 0.4, 0.4, 0.5, 0.6, 0.5, 0.1, 0.05],
  geese: [0.03, 0.03, 0.25, 0.25, 0.1, 0.06, 0.05, 0.1, 0.3, 0.4, 0.2, 0.03],
};

interface Singer { kind: Kind; x: number; z: number; left: number; wait: number }

/** One bird at a time calls from a fixed spot, a few times, then another one from elsewhere. Long gaps belong to it. */
export class Birds {
  private readonly singers: Singer[] = Array.from({ length: SINGERS }, () => ({ kind: "dee", x: 0, z: 0, left: 0, wait: 0 }));
  /** Until the next bird starts, in units of its rate. */
  private next = 0.4;

  constructor(private readonly mixer: Mixer, private readonly random: () => number) {}

  update(dt: number, here: Here): void {
    const { random } = this;
    const { month } = calgary(here.time);
    this.next -= dt * this.rate(here, month);
    if (this.next < 0) {
      this.next = 0.25 - Math.log(1 - random() * 0.98);
      const free = this.singers.find((s) => s.left === 0);
      if (free) this.begin(free, here, month);
    }
    for (const singer of this.singers) {
      if (singer.left === 0) continue;
      singer.wait -= dt;
      if (singer.wait > 0) continue;
      singer.left--;
      const { level, rest } = CALLS[singer.kind];
      const [dx, dz] = [singer.x - here.x, singer.z - here.z];
      const away = Math.max(Math.hypot(dx, dz), 5);
      const side = ((dx * here.rightEast + dz * here.rightSouth) / away) * 0.85;
      const long = this.mixer.play(singer.kind, "far", {
        level: level - 20 * Math.log10(away / 10) + 3 * (random() - 0.5), pan: side, rate: 0.97 + 0.06 * random(), cut: 1800 + 13_000 * Math.exp(-away / 70), rank: 2,
      });
      singer.wait = long + rest * (0.5 + random());
    }
  }

  /** New birds a second. */
  private rate({ night, wind, inside, green, weather }: Here, month: number): number {
    if (night > 0.6 || inside > 0.5) return 0;
    const season = month >= 4 && month <= 7 ? 1 : month === 3 || month === 8 || month === 9 ? 0.7 : 0.45;
    const calm = wind > 9 ? 0.4 : 1;
    const dry = weather.precipitation === "none" ? 1 : 0.25;
    const warm = weather.temperature < -18 ? 0.35 : 1;
    return ((0.3 + 0.7 * Math.min(green, 1)) * season * calm * dry * warm) / 9;
  }

  private begin(singer: Singer, { x, z, green }: Here, month: number): void {
    const { random } = this;
    // Chickadees and robins need trees, sparrows and magpies do not.
    const weight = (kind: Kind) => YEAR[kind][month - 1]! * (kind === "feebee" || kind === "dee" || kind === "robin" ? Math.min(0.15 + green, 1) : 0.6);
    let pick = random() * KINDS.reduce((sum, kind) => sum + weight(kind), 0);
    const kind = KINDS.find((k) => (pick -= weight(k)) <= 0) ?? "sparrow";
    const [turn, away] = [random() * 6.283, kind === "geese" ? 60 + 60 * random() : kind === "crow" ? 40 + 60 * random() : 14 + 40 * random()];
    singer.kind = kind;
    singer.x = x + Math.cos(turn) * away, singer.z = z + Math.sin(turn) * away;
    singer.left = 1 + Math.floor(random() * CALLS[kind].times);
    singer.wait = 0;
  }
}
