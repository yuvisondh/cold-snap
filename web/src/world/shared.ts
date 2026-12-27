import { Color, DataTexture, Vector2, Vector3 } from "three/webgpu";
import { texture, uniform } from "three/tsl";

/**
 * Values every material and effect reads, so the whole campus reacts together.
 * One writer each: lighting writes the light, nature writes `straw`, weather writes the rest.
 */
export const shared = {
  /** Points towards the sun, or the moon at night. */
  sunDirection: uniform(new Vector3(0.5, 0.33, 0.8).normalize()),
  /** Direct light, linear, brightness included. */
  sunColour: uniform(new Color(4.2, 3.4, 2.4)),
  /** Light from the open sky above and bounced light from the ground below. */
  skyLight: uniform(new Color(0.75, 1, 1.4)),
  groundLight: uniform(new Color(0.35, 0.31, 0.25)),
  /** Colour distant things fade into. */
  haze: uniform(new Color(0.62, 0.68, 0.74)),
  /** 0 by day, 1 when lamps and windows are lit. */
  night: uniform(0),
  /** How covered the open ground is, 0 to 1, and how deep in metres. */
  snowCover: uniform(0),
  snowDepth: uniform(0),
  /** 0 dry, 1 soaked with full puddles. */
  wetness: uniform(0),
  /** Metres per second along world x and z, the way the wind blows to. */
  wind: uniform(new Vector2(2, 1)),
  /** 0 bare branches, 1 full summer leaves. */
  leaves: uniform(0),
  /** 0 green, 1 full autumn colour. */
  autumn: uniform(0),
  /** Long prairie grass: 0 green, 1 straw. */
  straw: uniform(0),
  /** Morning mist over low lawns, 0 (nearly always) to 1. Only lighting draws it, inside its haze. */
  mist: uniform(0),
  /**
   * Over CAMPUS, north up: red and green are the way mist drifts along x and z (0.5 is still, full is 1),
   * blue is how much gathers there. A single empty point until mist first appears.
   */
  mistMap: texture(new DataTexture(new Uint8Array([128, 128, 0, 255]), 1, 1)),
};
