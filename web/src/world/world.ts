import { PerspectiveCamera, Scene, type Material, type Mesh, type Object3D, type WebGPURenderer } from "three/webgpu";
import buildingsUrl from "../../../data/city/buildings.json?url";
import surfacesUrl from "../../../data/city/surfaces.json?url";
import newerUrl from "../../../data/osm/surfaces.json?url";
import terrainUrl from "../../../data/city/terrain.bin?url";
import places from "../../../data/campus/places.json";
import type { Place, Point, Route, Weather } from "../contracts";
import type { Indoor } from "../interiors";
import type { Report } from "../weather/live";
import type { Building } from "./buildings";
import { GroundMap, type Surface } from "./ground";
import { Terrain, type Rect } from "./terrain";

/** The part of the terrain grid that is drawn and walked on. */
export const CAMPUS: Rect = { minX: -1248, maxX: 600, minZ: -744, maxZ: 848 };

/**
 * Everything modules share. Fields are plain values: read them in `update()` each frame.
 * Only the owner named beside a field may change it.
 */
export interface World {
  renderer: WebGPURenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  /** "phone" means smaller textures, fewer things and cheaper effects. */
  tier: "laptop" | "phone";
  terrain: Terrain;
  ground: GroundMap;
  buildings: Building[];
  surfaces: Surface[];
  places: Place[];
  /** Surface looks by name, such as "brick" or "metal#c8102e". Owner: materials. */
  material: (name: string) => Material;
  /** Height of the drawn ground, curbs, ramps and steps included, without snow. Plain terrain until streets loads. Owner: streets. */
  heightAt: (x: number, z: number) => number;
  /**
   * Gets a thing ready for the graphics chip, so that showing it does not hold up a frame. Resolves when it can be shown;
   * it need not be in the scene yet. Things in the scene that are hidden or out of view are done without asking.
   * Owner: lighting.
   */
  prepare(thing: Object3D): Promise<void>;
  /** Whether this machine cannot keep up, even with a less sharp picture: less than 20 pictures a second for 10 seconds. Owner: lighting. */
  slow: boolean;
  /**
   * How many pictures the light still needs after a jump of the hour or the weather. Each of them is several times the
   * usual work for the graphics chip. Owner: lighting.
   */
  settling: number;
  /** Whether the first page lies over the campus while the light and the view change below it. Owner: ui. */
  covered: boolean;
  /** Metres of snow lying on the ground at a point right now: deep on lawns, banked along curbs, none on cleared walks. Owner: streets. */
  snowAt: (x: number, z: number) => number;
  /** Metres of ploughed snow standing on the ground at a point right now, 0 where there is no heap. Owner: streets. */
  heapAt: (x: number, z: number) => number;
  /** Centres of marked parking stalls; heading is compass degrees of the car's nose. Owner: streets. */
  stalls: { x: number; z: number; heading: number }[];
  /** Simulated time, Unix milliseconds. Moves with real time unless the visitor changes it. Owner: ui. */
  time: number;
  /** Owner: weather. The interface asks for a change through `weatherWish`. */
  weather: Weather;
  /** Where the real weather came from and how old it is, or null before the first answer. Owner: weather. */
  weatherReport: Report | null;
  /** A weather the visitor picked, or null for Calgary's real weather. Owner: ui. */
  weatherWish: Weather | null;
  /** Where the person is standing (feet) and what they are doing. Owner: player. */
  player: Point & { heading: number; speed: number; indoors: boolean };
  /** Set to move the person somewhere; the player module clears it. */
  teleport: { x: number; z: number; heading: number; y?: number } | null;
  /** The route being shown, or null. Owner: ui. */
  route: Route | null;
  /** What the visitor chose. Owner: ui; the player module may switch `camera`. */
  settings: Settings;
  /** Set by ui to preview a route or building from the air. Second writer: player sets it to null when the flight ends. */
  flyover: Route | Place | null;
  /**
   * The campus as it is shown behind the first page: seen from `at` (x, z, metres above the ground) towards `look` (x, metres
   * above the ground, z). `share` goes from 1 to 0 while the camera flies from there to the person. Owner: ui.
   */
  opening: { at: number[]; look: number[]; share: number } | null;
  /**
   * The evening whose light lies behind the first page, whatever hour and weather it is: Unix milliseconds and clouds.
   * Null on the campus. `time` and `weather` stay real all the while; what shows light reads `shownLight`. Owner: ui.
   */
  evening: { time: number; cloudCover: number } | null;
  /** The whole campus stands still. Owner: ui. */
  paused: boolean;
  /** Floors and light of the modelled corridors, or null without them. Owner: interiors. */
  indoor: Indoor | null;
  /** Meshes people cannot walk through, besides terrain and City building shapes. Any module may add. */
  solids: Mesh[];
  /** Places to sit: the middle of the sitting surface, the compass direction a sitter faces, and whether a table is within reach. Any module may add. */
  seats: { x: number; y: number; z: number; heading: number; table: boolean }[];
  /** Upright round obstacles such as trunks and lamp posts: x, z, radius. Any module may add. */
  posts: [number, number, number][];
  /** What stands on the ground, seen from above: middle x and z, half its width and depth, its turn around y. People walk round it. Any module may add. */
  clutter: [x: number, z: number, wide: number, deep: number, turn: number][];
  /** Buses and cars on the roads right now, refilled every frame. Heading is compass degrees. Owner: vehicles. */
  traffic: { x: number; y: number; z: number; heading: number; length: number; width: number; speed: number }[];
  /** Trains right now, refilled every frame: the middle of the train on the rails, doors 0 shut to 1 open. Owner: vehicles. */
  trains: { id: string; x: number; y: number; z: number; heading: number; length: number; speed: number; doors: number }[];
  /** Vehicle doors that are open right now: outer edge of the threshold, heading when stepping out. Owner: vehicles. */
  doors: { id: string; vehicle: string; x: number; y: number; z: number; heading: number }[];
  /** University station's platform, or null before it loads. Owner: vehicles. */
  platform: Platform | null;
  /** People on a crossing or about to step onto one, for drivers to stop for; refilled every frame. Owner: crowd. */
  walkers: { x: number; z: number }[];
  /** The visitor and everybody within 90 m of them, for doors to open; refilled every frame. Owner: crowd. */
  people: { x: number; z: number }[];
  /** Lamp light sources. Colour is linear and includes strength: irradiance = colour / distance². Owner: streets. */
  lamps: { x: number; y: number; z: number; colour: [number, number, number] }[];
}

/** `a` runs along the platform towards downtown, `b` across it to the east; both in metres. */
export interface Platform {
  start: number;
  end: number;
  west: number;
  east: number;
  /** World position on the platform's surface. */
  point: (a: number, b: number) => Point;
  /** Lamps, benches and signs to walk round. */
  things: { a: number; b: number; radius: number }[];
  /** Taken up by the station house and the shelter. */
  closed: { a0: number; a1: number; b0: number; b1: number }[];
}

export interface Settings {
  quality: "auto" | "high" | "low";
  camera: "third" | "first";
  /** Volume, 0 to 1. */
  sound: number;
  reducedMotion: boolean;
  /** 1 is normal. */
  lookSpeed: number;
}

/** What every module folder's `create(world)` returns. */
export interface Module {
  /** Called once per frame, before drawing. `dt` is seconds, at most 0.1. */
  update?(dt: number): void;
  /** Draws the frame. Only the lighting module has this. */
  render?(): void;
  /** Extra scene objects, added by the engine. */
  objects?: Object3D[];
}

/** Hour and weather that sun, sky and air show: those of the first page's evening, and on the campus the real ones. Snow and leaves are always real. */
export function shownLight({ time, weather, evening }: Pick<World, "time" | "weather" | "evening">): { time: number; weather: Weather } {
  if (!evening) return { time, weather };
  return { time: evening.time, weather: { ...weather, cloudCover: evening.cloudCover, precipitation: "none", intensity: 0, windSpeed: Math.min(weather.windSpeed, 5) } };
}

const CLEAR_WINTER: Weather = {
  temperature: -8, feelsLike: -13, windSpeed: 3, windFrom: 290, cloudCover: 0.4,
  precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0,
};

export async function createWorld(renderer: WebGPURenderer, tier: World["tier"]): Promise<World> {
  const [heights, buildings, ...surveys] = await Promise.all([
    fetch(terrainUrl).then((r) => r.arrayBuffer()),
    fetch(buildingsUrl).then((r) => r.json() as Promise<Building[]>),
    fetch(surfacesUrl).then((r) => r.json() as Promise<Surface[]>),
    fetch(newerUrl).then((r) => r.json() as Promise<Surface[]>),
  ]);
  const surfaces = surveys.flat();
  const terrain = new Terrain(new Uint16Array(heights));
  return {
    renderer, tier, terrain, buildings, surfaces,
    scene: new Scene(),
    camera: new PerspectiveCamera(60, 1, 0.1, 20_000),
    ground: new GroundMap(surfaces, buildings, CAMPUS),
    places: places as Place[],
    material: () => { throw new Error("The materials module has not loaded yet"); },
    heightAt: (x, z) => terrain.heightAt(x, z),
    prepare: () => Promise.resolve(),
    slow: false,
    settling: 0,
    covered: false,
    snowAt: () => 0,
    heapAt: () => 0,
    stalls: [],
    time: Date.now(),
    weather: { ...CLEAR_WINTER },
    weatherReport: null,
    weatherWish: null,
    // The first thing a visitor sees: the tower, the library and all of Swann Mall.
    player: { x: 120, y: terrain.heightAt(120, 0), z: 0, heading: 250, speed: 0, indoors: false },
    teleport: null,
    route: null,
    settings: { quality: "auto", camera: "third", sound: 0.6, reducedMotion: false, lookSpeed: 1 },
    flyover: null, opening: null, evening: null,
    paused: false,
    indoor: null,
    solids: [],
    seats: [],
    posts: [],
    clutter: [],
    traffic: [],
    trains: [],
    doors: [],
    platform: null,
    walkers: [],
    people: [],
    lamps: [],
  };
}
