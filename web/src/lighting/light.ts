import { Color, Vector2, Vector3 } from "three/webgpu";
import { uniform } from "three/tsl";

/** Shader values that only the lighting folder needs. The public ones are in world/shared.ts. */
export const light = {
  /** The real sun and moon. `shared.sunDirection` is whichever of them casts shadows. */
  sun: uniform(new Vector3(0, 1, 0)),
  moon: uniform(new Vector3(0, 1, 0)),
  moonLit: uniform(0),
  /** How strongly the eye has opened for the dark. */
  opening: uniform(1),
  /** Radians the stars have turned around the pole. */
  starTurn: uniform(0),
  /** Sunlight before cloud. */
  clearSun: uniform(new Color()),
  lowCloudSun: uniform(new Color()),
  highCloudSun: uniform(new Color()),
  cloudShade: uniform(new Color()),
  /** Share of the sky covered, 0 to 1, and the chinook arch, 0 or 1 with a slow change between. */
  cover: uniform(0),
  arch: uniform(0),
  /** Metres the clouds have drifted along world x and z. */
  drift: uniform(new Vector2()),
  /** Light lost per metre in the general haze and in the layer hugging the ground. */
  haze: uniform(0.0001),
  groundHaze: uniform(0),
  /** Counts frames, for patterns that change over time and average out. */
  frame: uniform(0),
};
