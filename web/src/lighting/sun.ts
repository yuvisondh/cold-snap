import { Body, Equator, Horizon, Illumination, MakeTime, Observer, SiderealTime } from "astronomy-engine";

/** University of Calgary, 1111 m above the sea. */
export const LATITUDE = 51.078;
export const LONGITUDE = -114.13;
const HERE = new Observer(LATITUDE, LONGITUDE, 1111);

export interface SkyBody {
  /** Degrees above the horizon, bent by the air as the eye sees it. */
  elevation: number;
  /** Degrees clockwise from north. */
  azimuth: number;
  /** World direction towards it: +x east, +y up, +z south. */
  direction: [number, number, number];
}

export function worldDirection(elevation: number, azimuth: number): [number, number, number] {
  const e = (elevation * Math.PI) / 180;
  const a = (azimuth * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

function locate(body: Body, time: number): SkyBody {
  const when = MakeTime(new Date(time));
  const { ra, dec } = Equator(body, when, HERE, true, true);
  const { altitude, azimuth } = Horizon(when, HERE, ra, dec, "normal");
  return { elevation: altitude, azimuth, direction: worldDirection(altitude, azimuth) };
}

export const sunAt = (time: number): SkyBody => locate(Body.Sun, time);

/** `lit` is the bright share of the disc, 0 at new moon and 1 at full moon. */
export function moonAt(time: number): SkyBody & { lit: number } {
  return { ...locate(Body.Moon, time), lit: Illumination(Body.Moon, MakeTime(new Date(time))).phase_fraction };
}

/** How far the stars have turned around the pole, in radians. */
export const starTurn = (time: number): number =>
  ((SiderealTime(MakeTime(new Date(time))) + LONGITUDE / 15) / 12) * Math.PI;
