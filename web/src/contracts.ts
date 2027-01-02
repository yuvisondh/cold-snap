/**
 * Shapes shared between modules. Positions are world metres: +x east, +y up, +z south.
 * Change this file only through the lead, because every module depends on it.
 */

/** A row of data/campus/places.json. */
export interface Place {
  /** Official building code, such as "ICT". */
  id: string;
  name: string;
  use: "academic" | "arts" | "athletics" | "food" | "library" | "residence" | "services";
  x: number;
  z: number;
  /** City building shapes this place occupies (ids in data/city/buildings.json). */
  shapes: string[];
  /** Other names people search for. */
  also: string[];
}

export interface Point {
  x: number;
  y: number;
  z: number;
}

/** The weather the whole campus shares, live or chosen by the player. */
export interface Weather {
  /** Air temperature and wind chill, in degrees Celsius. */
  temperature: number;
  feelsLike: number;
  /** Metres per second, and the compass direction it blows from in degrees. */
  windSpeed: number;
  windFrom: number;
  /** 0 to 1. */
  cloudCover: number;
  precipitation: "none" | "rain" | "snow";
  /** 0 to 1. */
  intensity: number;
  /** Metres of snow lying on the ground. */
  snowDepth: number;
  /** How wet the ground is, 0 to 1. */
  wetness: number;
}

export interface RouteOptions {
  /** Prefer connected buildings over the shortest outdoor walk. */
  preferIndoor: boolean;
  /** Never use a path the map marks as steps. */
  stepFree: boolean;
}

export interface RouteStep {
  kind: "outdoor" | "indoor" | "stairs";
  /** One plain instruction, such as "Go through Science B". */
  text: string;
  metres: number;
  seconds: number;
  points: Point[];
  /** Uses a guessed door or an indoor link that nobody has checked on site. */
  unsure?: boolean;
  /** Step-free walks only: has a part steeper than 1:12 that no other step-free way avoids. */
  steep?: boolean;
  /** Step-free walks only: goes over a ramp that is known to be steeper than 1:12. Its slope in percent. */
  ramp?: number;
}

export interface Route {
  metres: number;
  seconds: number;
  /** Share of the walking time spent indoors, 0 to 1. */
  indoorShare: number;
  steps: RouteStep[];
  /** Step-free walks only: passes a curb that nobody has checked for a lowered edge. */
  curbs?: boolean;
  /** Step-free walks only: goes over an edge of more than 5 cm at a door that no level door nearby avoids. */
  doorstep?: boolean;
  /** Step-free walks only: begins or ends at a door that is not in the map, and that nobody has checked on site. */
  unchecked?: boolean;
  /** Step-free walks only: this is no step-free way. None is known, and without stairs there is only this one, over a ramp steeper than 1:12. The steepest slope in percent. */
  ramp?: number;
}

export interface Departure {
  route: string;
  headsign: string;
  stopId: string;
  /** Unix time in milliseconds. */
  at: number;
  source: "live" | "estimated" | "scheduled";
}

export interface Vehicle {
  id: string;
  route: string;
  kind: "bus" | "train";
  x: number;
  z: number;
  /** Compass degrees, clockwise from north. */
  heading: number;
  source: "live" | "estimated";
}
