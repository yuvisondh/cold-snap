import { Mesh, MeshBasicNodeMaterial, RingGeometry, Vector3 } from "three/webgpu";
import { loadFronts, loadNavOrNone, type Nav } from "../nav";
import type { Module, World } from "../world/world";
import { PersonCamera } from "./camera";
import { Controls } from "./controls";
import { Figure, type Pose } from "./figure";
import { Flight } from "./flight";
import { footingOf, soundUnder, underOf } from "./footing";
import { Legs, type Ground, type JointAt } from "./legs";
import type { Obstacles } from "./obstacles";
import { Roofs } from "./roofs";
import { Follow } from "./route";
import { Stand } from "./stand";
import { STAND, strideLength, TICK, Walker, type Footing, type Input, type Limits } from "./walker";
import { doorsOutside, waysFrom } from "./ways";

/*
 * Player: physics, walking and camera. What other modules may import from here:
 *   onTick(fn)          60 calls per simulated second with the exact position. For the game.
 *   onStep(fn)          a foot landed: surface, strength 0 to 1.5, left foot or not. For sound.
 *   limits              { speed 0..1, sprint }: the interface writes the game's warmth penalty here.
 *   body                how to draw the person this frame. Set body.drawn = true to replace the stand-in figure.
 *   plantFeet(pose, out, at, jointAt)   puts the feet of the drawn pose on the steps or the snow below each of them.
 *   walkTo(points), stopWalking(), walking()   walks by itself; any movement key takes over.
 *   lockPointer()       hides the mouse to look around. Call it from a click.
 *   routeProgress(route, x, z)   distance along a route, the next turn, and whether the person left it.
 *
 * Solid things: the walls of buildings as they are drawn (data/campus/fronts.json, or the City's shape where a building
 * has no model), `world.solids` (see obstacles.ts for `userData.collider`) and `world.posts`. Nobody walks before those
 * walls are loaded. The feet stand on `world.heightAt` or on a solid mesh, or, wherever `world.indoor.floorAt(x, z, y)`
 * answers, on that floor alone. There only `world.solids` block, so rooms, tunnels and upper floors do not collide with
 * the outer walls or the lawn. Until interiors are loaded the ground is the floor of every building.
 */
export { routeProgress, type Progress } from "./route";
export { PACE, TICK, TOP_SPEED, strideLength, type Input } from "./walker";

export interface Tick {
  /** Counts up from 0 while the page is open. */
  n: number;
  x: number; y: number; z: number;
  heading: number;
  speed: number;
  indoors: boolean;
  /** The person was put here instead of walking here. */
  teleported: boolean;
  input: Input;
}

type TickListener = (tick: Tick) => void;
type StepListener = (surface: string, strength: number, left: boolean) => void;

export const limits: Limits = { speed: 1, sprint: true };

/**
 * `y` is the top of the snow or the ground, `sink` how deep the feet are in it, `distance` metres covered,
 * `visible` false when the camera is in the way.
 */
export const body: Pose & { distance: number; sink: number; visible: boolean; drawn: boolean } = {
  x: 0, y: 0, z: 0, heading: 0, speed: 0, stride: 0, distance: 0, leanSide: 0, leanForward: 0, air: 0, stumble: 0, sink: 0,
  visible: true, drawn: false,
};

const legs = new Legs();
let stand: Stand | null = null;
/** Seconds since the feet were last put down. */
let sincePlanted = 0;

/** Finishes the pose made from `body`: call once a frame, after its matrices are in `out` from `at` on. */
export function plantFeet({ leanForward, leanSide, drop }: Pick<Ground, "leanForward" | "leanSide" | "drop">, out: Float32Array, at: number, jointAt: JointAt): void {
  if (!stand) return;
  const { x, y, z, heading, stride, speed, air, sink } = body;
  legs.plant(out, at, jointAt, {
    x, z, base: y - sink, heading: (heading * Math.PI) / 180, slope: stand.pitch, leanForward, leanSide, drop, stride, pace: strideLength(speed),
    gait: air > 0.1 ? "air" : speed < 0.25 ? "still" : "moving", under: (px, pz, ahead, any) => stand!.under(px, pz, ahead, any),
  }, sincePlanted);
  sincePlanted = 0;
}

const tickers = new Set<TickListener>();
const steppers = new Set<StepListener>();
let follow: Follow | null = null;
let controls: Controls | null = null;

/** Returns a function that stops the calls. */
export function onTick(listener: TickListener): () => void {
  tickers.add(listener);
  return () => tickers.delete(listener);
}

/** Returns a function that stops the calls. */
export function onStep(listener: StepListener): () => void {
  steppers.add(listener);
  return () => steppers.delete(listener);
}

/** Walks the person along a line of points at a jog. Where the line goes up or down in one place it waits for the lift. */
export function walkTo(points: { x: number; y?: number; z: number }[]): void {
  follow = points.length > 1 ? new Follow(points) : null;
}

export function stopWalking(): void {
  follow = null;
}

export function walking(): boolean {
  return follow !== null;
}

export function lockPointer(): void {
  controls?.lock();
}

/** The station house. The vehicles module builds a real one with its own solid parts. */
const REPLACED = ["1371864"];

/** The person as the camera follows them: from the soles up. */
const feet = () => ({ ...body, y: body.y - body.sink });

export async function create(world: World): Promise<Module> {
  const { camera } = world;
  const input = (controls = new Controls(world.renderer.domElement, matchMedia("(any-pointer: coarse)").matches));
  const roofs = new Roofs(world.buildings);
  const footing = footingOf(world, roofs);
  const figure = new Figure(world.material);
  const marker = makeMarker();
  const walk = new Walk(world);
  const view = new PersonCamera(camera, () => walk.obstacles, underOf(footing));
  let ways: Nav | null = null;
  let flight: Flight | null = null;
  let flown: World["flyover"] = null;

  const { x, z, heading } = world.player;
  Object.assign(body, { x, y: world.heightAt(x, z), z, heading });
  view.snap(feet());

  // The physics engine is a large download, so the first pictures do not wait for it. By the first frame every
  // module exists, so `world.indoor` tells whether there are modelled interiors.
  let started = false;
  const start = () =>
    Promise.all([import("./obstacles"), loadNavOrNone(), loadFronts()])
      .then(async ([{ Obstacles }, nav, fronts]) => {
        ways = nav;
        const obstacles = await Obstacles.load(world, waysFrom(nav, world.places), REPLACED, world.indoor ? fronts : undefined);
        footing.doorsNear = doorsOutside(nav, world.places);
        const walker = new Walker(obstacles, footing);
        walker.onFoot = (strength, left) => {
          const surface = soundUnder(world, footing, walker);
          for (const listener of steppers) listener(surface, strength, left);
        };
        walk.begin(walker, obstacles, footing);
      })
      .catch((error: unknown) => console.error("Walking could not start", error));

  return {
    objects: [figure.group, marker],
    update(dt) {
      // The first frame can come with a time slightly below zero.
      dt = Math.max(dt, 0);
      if (!started) started = true, void start();
      const { settings } = world;
      const look = input.readLook(dt);
      look.turn *= settings.lookSpeed;
      look.tilt *= settings.lookSpeed;
      const tap = input.readTap();
      if (input.readViewKey()) settings.camera = settings.camera === "first" ? "third" : "first";
      const wish = input.read(view.yaw);

      if (world.flyover !== flown) {
        flown = world.flyover;
        flight = flown && new Flight(flown, { roofs, buildings: world.buildings, heightAt: (x, z) => world.terrain.heightAt(x, z) }, camera, settings.reducedMotion);
        input.readTouched();
      }

      if (world.teleport && walk.move(world.teleport)) {
        world.teleport = null;
        view.snap(feet());
      }
      if (!flight) {
        if (wish.push) follow = null;
        if (tap) walkToTap(tap);
      }
      if (walk.update(dt, flight ? STAND : wish)) view.snap({ ...feet(), heading: degrees(view.yaw) });
      sincePlanted += world.paused ? 0 : dt;
      world.player.heading = settings.camera === "first" ? degrees(view.yaw) : body.heading;

      if (flight && (input.readTouched() || !flight.update(dt, camera))) {
        flight = null;
        flown = world.flyover = null;
        view.snap(feet());
      }
      if (!flight) view.update(dt, feet(), look, { firstPerson: settings.camera === "first", calm: settings.reducedMotion, guided: follow !== null });

      body.visible = flight !== null || view.seesPerson;
      figure.group.visible = body.visible && !body.drawn;
      if (figure.group.visible) figure.update(body);
      if (!follow) marker.userData.shown = Math.max(0, marker.userData.shown - dt * 4);
      marker.visible = marker.userData.shown > 0;
      marker.scale.setScalar(0.6 + 0.4 * marker.userData.shown);
    },
  };

  /** Straight there when nothing is in between, otherwise along paths and through doors. */
  function lineTo({ x, z }: { x: number; z: number }): { x: number; z: number }[] {
    const from = { x: body.x, z: body.z };
    const far = Math.hypot(x - from.x, z - from.z);
    const [dx, dz] = [(x - from.x) / far, (z - from.z) / far];
    if (far < 1 || walk.obstacles!.clearance(from.x, body.y + 1, from.z, dx, 0, dz, far) > far - 0.6) return [from, { x, z }];
    const route = ways?.route(from, { x, z }, { preferIndoor: false, stepFree: false });
    return route ? route.steps.flatMap((s) => s.points) : [from, { x, z }];
  }

  /** Finds the ground under a tap and walks there. */
  function walkToTap({ x, y }: { x: number; y: number }): void {
    const from = camera.position;
    const direction = new Vector3(x, y, 0.5).unproject(camera).sub(from).normalize();
    const wall = walk.obstacles?.clearance(from.x, from.y, from.z, direction.x, direction.y, direction.z, 60) ?? 0;
    const at = new Vector3();
    for (let d = 1; d < 90; d += 0.25 + d * 0.01) {
      at.copy(from).addScaledVector(direction, Math.min(d, wall));
      if (d < wall && at.y > world.heightAt(at.x, at.z)) continue;
      walkTo(lineTo(at));
      marker.position.set(at.x, world.heightAt(at.x, at.z) + 0.05 + footing.snowAt(at.x, at.z), at.z);
      marker.userData.shown = 1;
      return;
    }
  }
}

/** Runs the walker at a fixed 60 steps a second and fills in the frames between. */
class Walk {
  obstacles: Obstacles | null = null;
  private walker: Walker | null = null;
  /** Where the person was last put, and the rooms there were then: the page replaces them once they have loaded. */
  private asked: { x: number; z: number; y?: number } | null = null;
  private rooms: World["indoor"] = null;
  private owed = 0;
  private ticks = 0;
  /** Feet and top of the snow after the last two ticks. */
  private before = { x: 0, y: 0, z: 0, sink: 0 };
  private now = { x: 0, y: 0, z: 0, sink: 0 };

  constructor(private readonly world: World) {}

  begin(walker: Walker, obstacles: Obstacles, footing: Footing): void {
    stand = new Stand(walker, footing);
    this.walker = walker;
    this.obstacles = obstacles;
    const { x, z, heading } = this.world.player;
    this.move({ x, z, heading });
  }

  /** Puts the person somewhere else. Returns false while the physics is still loading. */
  move({ x, z, heading, y }: { x: number; z: number; heading: number; y?: number }): boolean {
    const { walker } = this;
    if (!walker) return false;
    // A lift is part of the way.
    if (!follow?.waiting) follow = null;
    walker.place(x, z, heading, y);
    this.asked = { x, z, y };
    this.rooms = this.world.indoor;
    this.arrive();
    return true;
  }

  /** Shows the person at once where they are now. */
  private arrive(): void {
    this.owed = 0;
    stand!.tick();
    this.before = this.now = this.spot();
    this.report(STAND);
    this.show();
  }

  /** Returns true when the person had to be put into a room that has just loaded. */
  update(dt: number, wish: Input): boolean {
    const { walker } = this;
    if (!walker) return false;
    if (this.world.indoor !== this.rooms) {
      this.rooms = this.world.indoor;
      walker.roomsOpened(this.asked);
      if (walker.teleported) return this.arrive(), true;
    }
    if (this.world.paused) {
      walker.halt();
      this.owed = 0;
    } else {
      for (this.owed += dt; this.owed >= TICK; this.owed -= TICK) {
        const guide = follow?.next(walker.x, walker.z, walker.y);
        if (!guide) follow = null;
        this.tick(guide ?? wish);
        // One press is one jump.
        if (wish.jump) wish = { ...wish, jump: false };
      }
    }
    this.show();
    this.obstacles!.prepare();
    return false;
  }

  private tick(wish: Input): void {
    this.walker!.step(wish, limits);
    stand!.tick();
    this.before = this.now;
    this.now = this.spot();
    this.report(wish);
  }

  private spot(): { x: number; y: number; z: number; sink: number } {
    const { x, z } = this.walker!;
    return { x, y: stand!.y + stand!.rest, z, sink: stand!.sink };
  }

  private report(input: Input): void {
    const { x, y, z, heading, speed, indoors, teleported } = this.walker!;
    for (const listener of tickers) listener({ n: this.ticks, x, y, z, heading, speed, indoors, teleported, input });
    this.ticks++;
  }

  /** Copies the person between the last two ticks to `body` and `world.player`. */
  private show(): void {
    const { before, now } = this;
    const { heading, speed, stride, distance, leanSide, leanForward, air, stumble, indoors } = this.walker!;
    const t = this.owed / TICK;
    const x = before.x + (now.x - before.x) * t;
    const y = before.y + (now.y - before.y) * t;
    const z = before.z + (now.z - before.z) * t;
    const sink = before.sink + (now.sink - before.sink) * t;
    Object.assign(body, { x, y: y + sink, z, heading, speed, stride, distance, leanSide, leanForward, air, stumble, sink });
    Object.assign(this.world.player, { x, y, z, heading, speed, indoors });
  }
}

function degrees(radians: number): number {
  return (((radians * 180) / Math.PI) % 360 + 360) % 360;
}

/** The ring shown where someone tapped to walk. */
function makeMarker(): Mesh {
  const ring = new Mesh(
    new RingGeometry(0.34, 0.42, 40).rotateX(-Math.PI / 2),
    new MeshBasicNodeMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false }),
  );
  ring.userData.shown = 0;
  ring.visible = false;
  return ring;
}
