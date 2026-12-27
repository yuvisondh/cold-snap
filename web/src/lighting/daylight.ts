import type { Weather } from "../contracts";
import { Atmosphere, dustPhase, rowElevation, SKY_COLS, SKY_ROWS, type Rgb } from "./atmosphere";
import { moonAt, starTurn, sunAt, type SkyBody } from "./sun";

/** Sunlight in space, in scene units: about 4 is left after the long way through winter noon air. */
const SPACE: Rgb = [5.5, 5.55, 5.9];
const DUSK_TOP: Rgb = [0.62, 1.18, 1.35];
const DUSK_RIM: Rgb = [1.05, 1.05, 0.6];
/** Photographs open up the shade a little; this does the same by strengthening the sky against the sun. */
const SKY_LIFT = 1.5;
/** How many times stronger than the sky the sun on open ground may look before shade is opened up. A summer noon has 6 to 8. */
const CONTRAST = 3.1;
/** The full moon, brighter than life so that snow and paths stay readable. */
const MOON: Rgb = [0.000038, 0.00004, 0.000047];
/** Downtown lies to the south-east and lights the sky there. */
/** Hazy air near the horizon by day. */
const PALE: Rgb = [0.95, 1, 1.1];
/** Colours of the night: the dark-adapted sky, street light seen on low cloud, and downtown on the horizon. */
const NIGHT_BLUE: Rgb = [0.17, 0.42, 1.2];
const CLOUD_GLOW: Rgb = [0.86, 0.86, 1.04];
const CITY_GLOW: Rgb = [1, 0.66, 0.4];
const CITY = 129;
const DUST = 0.78;

/** Everything about natural light at one moment. Colours are linear and before exposure. */
export interface Daylight {
  sun: SkyBody;
  moon: SkyBody & { lit: number };
  /** The body that casts shadows. */
  source: SkyBody;
  /** Light from that body on a surface facing it, with no cloud in the way. */
  clearSun: Rgb;
  /** The same as other modules see it: gone when the sky is fully covered. */
  sunColour: Rgb;
  /** Light on open flat ground from the whole sky, and light coming back up from the ground. */
  skyLight: Rgb;
  groundLight: Rgb;
  /** Average brightness of the sky close to the horizon. */
  haze: Rgb;
  /** Sky brightness that clouds receive, and sunlight at the height of low and of high clouds, which outlasts sunset. */
  cloudShade: Rgb;
  lowCloudSun: Rgb;
  highCloudSun: Rgb;
  /** 0 by day, 1 when lamps are on. */
  night: number;
  /** How strongly the eye has opened for the dark; multiplies all natural light. */
  opening: number;
  /** Times the sky light that surfaces get, 1 while the sun is low or behind cloud. Snow opens the shade by itself. */
  fill: number;
  /** First guess for exposure; the image fine-tunes it. */
  exposure: number;
  starTurn: number;
}

const smooth = (low: number, high: number, x: number) => {
  const t = Math.min(Math.max((x - low) / (high - low), 0), 1);
  return t * t * (3 - 2 * t);
};
const luminance = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const map = (f: (i: number) => number): Rgb => [f(0), f(1), f(2)];

export class Sky {
  /** Sky brightness by direction without dust, then the dust part before its phase function. See SKY_COLS. */
  readonly air = new Float32Array(SKY_COLS * SKY_ROWS * 4);
  readonly dust = new Float32Array(SKY_COLS * SKY_ROWS * 4);
  private readonly atmosphere = new Atmosphere();

  /** Works out the light for a moment and fills both tables. About 10 ms, so use `steps` while the site is running. */
  at(time: number, weather: Weather): Daylight {
    const steps = this.steps(time, weather);
    for (let step = steps.next(); ; step = steps.next()) if (step.done) return step.value;
  }

  /** The same work in small pieces: one sky row per step. The tables are only complete at the end. */
  *steps(time: number, weather: Weather): Generator<void, Daylight> {
    const { air, dust, atmosphere } = this;
    const sun = sunAt(time);
    const moon = moonAt(time);
    // The moon takes over the shadows once the last twilight colour is gone.
    const moonlight = moon.lit ** 1.5 * smooth(-4, -9, sun.elevation) * smooth(-1, 4, moon.elevation);
    const source = sun.elevation > -7 || moonlight === 0 ? sun : moon;

    air.fill(0);
    dust.fill(0);
    for (let row = 0; row < SKY_ROWS; row++) {
      if (sun.elevation > -19) atmosphere.addRow(row, sun.direction, SKY_LIFT, air, dust);
      if (moonlight > 0) atmosphere.addRow(row, moon.direction, (MOON[1] / SPACE[1]) * moonlight, air, dust);
      yield;
    }
    // Three colours stand in for the whole spectrum, which turns dusk purple. This brings back its blue top and golden rim.
    const dusk = smooth(5, -3, sun.elevation);
    for (let i = 0; i < air.length; i += 4) {
      const [row, col] = [Math.floor(i / 4 / SKY_COLS), (i / 4) % SKY_COLS];
      const facing = 0.5 + 0.5 * Math.cos((col / SKY_COLS) * 2 * Math.PI - (sun.azimuth * Math.PI) / 180);
      const rim = Math.exp(-rowElevation(row) / 0.16) * facing * facing;
      for (let c = 0; c < 3; c++) {
        const tint = 1 + dusk * (DUSK_TOP[c]! * (1 - rim) + DUSK_RIM[c]! * rim - 1);
        air[i + c]! *= SPACE[c]! * tint;
        dust[i + c]! *= SPACE[c]!;
      }
    }

    // By day the long path near the horizon mixes to white. Three colours leave it green.
    const pale = smooth(2, 10, sun.elevation);
    for (let i = 0; i < air.length; i += 4) {
      const part = 0.8 * pale * Math.exp(-rowElevation(Math.floor(i / 4 / SKY_COLS)) / 0.3);
      for (const table of [air, dust]) {
        const grey = luminance([table[i]!, table[i + 1]!, table[i + 2]!]);
        for (let c = 0; c < 3; c++) table[i + c]! += (grey * PALE[c]! - table[i + c]!) * part;
      }
    }

    const sunThrough = atmosphere.sunlight(sun.elevation);
    const moonThrough = atmosphere.sunlight(moon.elevation);
    const direct = source === sun ? map((c) => SPACE[c]! * sunThrough[c]!) : map((c) => MOON[c]! * moonThrough[c]! * moonlight);

    // Light on open ground under a clear sky: the measure everything else hangs on.
    const { flat, rim } = this.gather(source.direction);
    const height = Math.max(source.direction[1], 0);
    const clear = map((c) => direct[c]! * height + flat[c]!);

    // Cloud cover takes light away in total, but first adds bright white cloud. Kasten and Czeplak 1980.
    const cover = weather.cloudCover;
    const kept = 1 - 0.75 * cover ** 3.4;
    const white = luminance(clear) * kept * (0.3 + 0.7 * cover * cover);
    const covered: Rgb = [white * 0.96, white, white * 1.07];
    const overcast = smooth(0.8, 1, cover);

    const opening = (Math.min(luminance(clear) * kept, 0.5) / 0.5 + 1e-4) ** -0.75;
    const night = smooth(1.5, -5, sun.elevation);

    // Night sky: deep blue high up, as eyes see it in the dark, with the city's warm dome low on the horizon and over
    // downtown. Cloud throws city light back, and snow on the ground doubles it.
    const snow = Math.min(weather.snowDepth / 0.05, 1);
    const dome = night * 0.0085;
    const thrown = night * 0.0085 * cover * cover * (1 + 0.6 * snow);
    for (let row = 0; row < SKY_ROWS; row++) {
      const low = Math.exp(-rowElevation(row) / 0.13);
      for (let col = 0; col < SKY_COLS; col++) {
        const towards = Math.cos(((col / SKY_COLS) * 360 - CITY) * (Math.PI / 180));
        const warm = night * low * (0.008 + 0.034 * Math.max(towards, 0) ** 3);
        const at = (row * SKY_COLS + col) * 4;
        for (let c = 0; c < 3; c++) {
          // Under closed cloud no sun reaches the air below it, so sunset colours go grey.
          air[at + c]! += ((covered[c]! / Math.PI) * 0.85 - air[at + c]!) * overcast;
          dust[at + c]! *= 1 - overcast;
          air[at + c] = air[at + c]! * opening + dome * NIGHT_BLUE[c]! + thrown * CLOUD_GLOW[c]! + warm * CITY_GLOW[c]!;
          dust[at + c]! *= opening;
        }
      }
    }
    const city = map((c) => Math.PI * (dome * 1.5 * NIGHT_BLUE[c]! + thrown * CLOUD_GLOW[c]! + night * 0.0016 * CITY_GLOW[c]!));

    const aloft = (height: number): Rgb => {
      if (source === moon) return clearSun;
      const t = atmosphere.sunlight(sun.elevation, height);
      return map((c) => SPACE[c]! * t[c]! * opening * (1 - 0.94 * overcast * smooth(12, 2, sun.elevation)));
    };
    const clearSun = map((c) => direct[c]! * opening);
    const skyLight = map((c) => (flat[c]! * (1 - cover) + covered[c]! * cover) * opening + city[c]!);
    const sunColour = map((c) => clearSun[c]! * (1 - overcast));
    const fill = 1 + Math.max((luminance(sunColour) * height) / luminance(skyLight) / CONTRAST - 1, 0) * (1 - night) * (1 - 0.8 * snow);
    const albedo = 0.17 + 0.55 * snow;
    // Sun on the ground, less what broken cloud blocks on average.
    const groundLight = map((c) => albedo * (skyLight[c]! + sunColour[c]! * height * (1 - 0.7 * cover)));
    const haze = map((c) => (rim[c]! * (1 - 0.8 * cover) + (covered[c]! / Math.PI) * 0.8 * cover) * opening + city[c]! / Math.PI);

    // At night the lamps set the level: a snowy lawn under one is white, and all beyond stays dark.
    // White snow comes out a little under full white, bare ground near middle grey.
    const seen = (luminance(skyLight) + luminance(sunColour) * Math.max(height, 0.25) * (1 - 0.5 * cover)) / Math.PI;
    const exposure = Math.min(0.62 / (seen + 0.028) ** 0.72, 6.5 - 3 * night) * (1 - 0.12 * snow) * (1 + 0.65 * overcast * (1 - night)) * (1 + 0.35 * (1 - snow) * (1 - night));

    return {
      sun, moon, source, clearSun, sunColour, skyLight, groundLight, haze, night, opening, fill, exposure,
      cloudShade: map((c) => ((flat[c]! * 0.75 + covered[c]! * 0.6) / Math.PI) * opening + city[c]! / Math.PI),
      lowCloudSun: aloft(2),
      highCloudSun: aloft(6),
      starTurn: starTurn(time),
    };
  }

  /** Clear-sky light on flat ground, and the average brightness near the horizon. */
  private gather(source: readonly number[]): { flat: Rgb; rim: Rgb } {
    const flat: Rgb = [0, 0, 0];
    const rim: Rgb = [0, 0, 0];
    let rims = 0;
    for (let row = 0; row < SKY_ROWS - 1; row++) {
      const [low, high] = [rowElevation(row), rowElevation(row + 1)];
      // Exact share of a flat surface's view taken by this ring.
      const share = (Math.PI * (Math.sin(high) ** 2 - Math.sin(low) ** 2)) / SKY_COLS;
      const isRim = low > 0.01 && low < 0.12;
      for (let col = 0; col < SKY_COLS; col++) {
        const azimuth = (col / SKY_COLS) * 2 * Math.PI;
        const towards = (Math.sin(azimuth) * source[0]! - Math.cos(azimuth) * source[2]!) * Math.cos(low) + Math.sin(low) * source[1]!;
        const phase = dustPhase(towards, DUST);
        const at = (row * SKY_COLS + col) * 4;
        for (let c = 0; c < 3; c++) {
          const light = this.air[at + c]! + this.dust[at + c]! * phase;
          flat[c]! += light * share;
          if (isRim) rim[c]! += light;
        }
        if (isRim) rims++;
      }
    }
    return { flat, rim: map((c) => rim[c]! / rims) };
  }
}
