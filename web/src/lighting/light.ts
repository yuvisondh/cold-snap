import { Color, Vector2, Vector3, Vector4 } from "three/webgpu";
import { renderGroup } from "three/tsl";
import { shared } from "../world/shared";
import { perFrame } from "./gpu";

// These reach every material once per frame, not object by object.
for (const each of Object.values(shared)) each.setGroup(renderGroup);

/** Shader values that only the lighting folder needs. The public ones are in world/shared.ts. */
export const light = {
  /** The real sun and moon. `shared.sunDirection` is whichever of them casts shadows. */
  sun: perFrame(new Vector3(0, 1, 0)),
  moon: perFrame(new Vector3(0, 1, 0)),
  moonLit: perFrame(0),
  /** How strongly the eye has opened for the dark. */
  opening: perFrame(1),
  /** How much more sky light surfaces get than is physically there, so that shade in strong sun stays open as in a photograph. */
  fill: perFrame(1),
  /** Radians the stars have turned around the pole. */
  starTurn: perFrame(0),
  /** Sunlight before cloud. */
  clearSun: perFrame(new Color()),
  lowCloudSun: perFrame(new Color()),
  highCloudSun: perFrame(new Color()),
  cloudShade: perFrame(new Color()),
  /** Share of the sky covered, 0 to 1, and the chinook arch, 0 or 1 with a slow change between. */
  cover: perFrame(0),
  arch: perFrame(0),
  /** Metres the clouds have drifted along world x and z. */
  drift: perFrame(new Vector2()),
  /** Light lost per metre in the general haze and in the layer hugging the ground. */
  haze: perFrame(0.0001),
  groundHaze: perFrame(0),
  /** Light at the person's place inside a building (rgb), and the share of sky light that gets in (a). Off while a is negative. */
  indoor: perFrame(new Vector4(0, 0, 0, -1)),
  /** Counts frames, for patterns that change over time and average out. */
  frame: perFrame(0),
};
