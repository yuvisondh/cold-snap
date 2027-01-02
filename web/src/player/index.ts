import { smoothstep, uv } from "three/tsl";
import { CircleGeometry, Mesh, MeshBasicNodeMaterial, RingGeometry, Vector3 } from "three/webgpu";
import { loadFronts, loadNavOrNone, type Nav } from "../nav";
import type { Module, World } from "../world/world";
import { PersonCamera } from "./camera";
import { Controls } from "./controls";
import { Figure } from "./figure";
import { Flight } from "./flight";
import { footingOf, soundUnder, underOf } from "./footing";
import type { Ground, JointAt } from "./legs";
import { Roofs } from "./roofs";
import { Follow, isLift } from "./route";
import { leads, lying, RING, tapped } from "./tap";
import { body, Walk } from "./walk";
import { clamp, STAND, turn, Walker } from "./walker";
import { doorsOutside, waysFrom } from "./ways";

/*
 * Player: physics, walking and camera. What other modules may import from here:
 *   onStep(fn)          a foot landed: surface, strength 0 to 1.5, left foot or not. For sound.
 *   body                how to draw the person this frame. Set body.drawn = true to replace the stand-in figure.
 *   plantFeet(pose, out, at, jointAt)   puts the feet of the drawn pose on the steps or the snow below each of them.
 *   walkTo(points), stopWalking(), walking()   walks by itself; any movement key takes over.
 *   stuck()             whether the last of these walks ended because it got no further.
 *   face(heading)       turns the person and the view gently to a compass heading; any look or movement ends that.
 *   lockPointer()       hides the mouse to look around. Call it from a click.
 *   routeProgress(route, x, z, y)   distance along a route, the next turn, and whether the person left it.
 *
 * Solid things: the walls of buildings as they are drawn (data/campus/fronts.json, or the City's shape where a building
 * has no model), `world.solids` (see obstacles.ts for `userData.collider`) and `world.posts`. Nobody walks before those
 * walls are loaded. The feet stand on `world.heightAt` or on a solid mesh, or, wherever `world.indoor.floorAt(x, z, y)`
 * answers, on that floor alone. There only `world.solids` block, so rooms, tunnels and upper floors do not collide with
 * the outer walls or the lawn. Until interiors are loaded the ground is the floor of every building.
 */
export { routeProgress, type Progress } from "./route";
export { PACE, TICK, TOP_SPEED, strideLength, type Input } from "./walker";

type StepListener = (surface: string, strength: number, left: boolean) => void;

export { body };

const steppers = new Set<StepListener>();
let walk: Walk | null = null;
let controls: Controls | null = null;

/** Finishes the pose made from `body`: call once a frame, after its matrices are in `out` from `at` on. */
export function plantFeet(pose: Pick<Ground, "leanForward" | "leanSide" | "drop">, out: Float32Array, at: number, jointAt: JointAt): void {
  walk?.plant(pose, out, at, jointAt);
}

/** Returns a function that stops the calls. */
export function onStep(listener: StepListener): () => void {
  steppers.add(listener);
  return () => steppers.delete(listener);
}

/** The line that the page last had the person walked along. */
let led: Follow | null = null;

/** Walks the person along a line of points at a jog. Where the line goes up or down in one place it waits for the lift. */
export function walkTo(points: { x: number; y?: number; z: number }[]): void {
  if (walk) walk.follow = led = points.length > 1 ? new Follow(points) : null;
}

export function stopWalking(): void {
  if (walk) walk.follow = null;
}

export function walking(): boolean {
  return !!walk?.follow;
}

export function stuck(): boolean {
  return !!led?.stuck;
}

/** Where the person is turning by themselves, in compass degrees. */
let facing: number | null = null;

export function face(heading: number): void {
  facing = heading;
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
  const walking = (walk = new Walk(world));
  const view = new PersonCamera(camera, () => walking.obstacles, underOf(footing));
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
        walking.begin(walker, obstacles, footing);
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
      let wish = input.read(view.yaw);
      if (facing !== null) {
        const away = turn(degrees(view.yaw), facing), turned = Math.abs(turn(body.heading, facing)) < 3;
        if (wish.push || look.turn || walking.follow || (turned && Math.abs(away) < 1)) facing = null;
        else {
          look.turn = clamp(away * 1.6, -80, 80) * (Math.PI / 180) * dt * (settings.reducedMotion ? 0.6 : 1);
          // The lightest of steps turns the body, and leads nowhere.
          if (!turned) wish = { ...STAND, angle: Math.round((facing / 360) * 256) & 255, push: 1, pace: 0 };
        }
      }

      if (world.flyover !== flown) {
        flown = world.flyover;
        flight = flown && new Flight(flown, { roofs, buildings: world.buildings, heightAt: (x, z) => world.terrain.heightAt(x, z) }, camera, settings.reducedMotion);
        input.readTouched();
      }

      if (world.teleport && walking.move(world.teleport)) {
        world.teleport = null;
        view.snap(feet());
      }
      if (!flight) {
        if (wish.push) walking.follow = null;
        if (tap) walkToTap(tap);
      }
      if (walking.update(dt, flight ? STAND : wish)) view.snap({ ...feet(), heading: degrees(view.yaw) });
      world.player.heading = settings.camera === "first" ? degrees(view.yaw) : body.heading;

      if (flight && (input.readTouched() || !flight.update(dt, camera))) {
        flight = null;
        flown = world.flyover = null;
        view.snap(feet());
      }
      if (!flight) view.update(dt, feet(), look, { firstPerson: settings.camera === "first", calm: settings.reducedMotion, guided: walking.follow !== null });

      body.visible = flight !== null || view.seesPerson;
      figure.group.visible = body.visible && !body.drawn;
      if (figure.group.visible) figure.update(body);
      if (!walking.follow) marker.userData.shown = Math.max(0, marker.userData.shown - dt * 4);
      marker.visible = marker.userData.shown > 0;
      marker.scale.setScalar(0.6 + 0.4 * marker.userData.shown);
    },
  };

  /** Straight there when nothing is in between and the floor leads there, otherwise along paths and through doors, as far as the first lift. */
  function lineTo(to: { x: number; y: number; z: number; room: boolean }): { x: number; z: number }[] {
    const from = { x: body.x, y: body.y, z: body.z };
    const straight = [from, to].map(({ x, z }) => ({ x, z }));
    const far = Math.hypot(to.x - from.x, to.z - from.z);
    const [dx, dz] = [(to.x - from.x) / far, (to.z - from.z) / far];
    const free = far < 1 || walking.obstacles!.clearance(from.x, body.y + 1, from.z, dx, 0, dz, far) > far - 0.6;
    if (free && (!(to.room || walking.obstacles!.indoors) || leads(from, to, footing))) return straight;
    if (ways) ways.rooms = world.indoor;
    const route = ways?.route(from, to, { preferIndoor: false, stepFree: false });
    if (!route) return straight;
    const lift = route.steps.findIndex(isLift);
    return route.steps.slice(0, lift < 0 ? undefined : lift).flatMap(({ points }) => points.map(({ x, z }) => ({ x, z })));
  }

  /** Finds the floor or the ground under a tap and walks there. */
  function walkToTap({ x, y }: { x: number; y: number }): void {
    const { obstacles } = walking;
    if (!obstacles) return;
    const from = camera.position;
    const direction = new Vector3(x, y, 0.5).unproject(camera).sub(from).normalize();
    const wall = obstacles.clearance(from.x, from.y, from.z, direction.x, direction.y, direction.z, 60);
    const at = tapped(from, direction, wall, obstacles.indoors, underOf(footing), footing.heightAt);
    if (!at) return;
    walkTo(lineTo(at));
    const { east, south, up } = lying(at, footing);
    marker.position.set(at.x, at.y + up + (at.room ? 0 : footing.snowAt(at.x, at.z)), at.z);
    marker.quaternion.setFromUnitVectors(UP, new Vector3(-east, 1, -south).normalize());
    marker.userData.shown = 1;
  }
}

function degrees(radians: number): number {
  return (((radians * 180) / Math.PI) % 360 + 360) % 360;
}

const UP = new Vector3(0, 1, 0);

/** The ring shown where someone tapped to walk, on a soft shadow, so that it stands out on snow and sunlit paving too. */
function makeMarker(): Mesh {
  const ring = new Mesh(
    new RingGeometry(RING - 0.08, RING, 40).rotateX(-Math.PI / 2),
    new MeshBasicNodeMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false }),
  );
  ring.renderOrder = 1;
  const shade = new MeshBasicNodeMaterial({ color: 0x0b1016, transparent: true, depthWrite: false });
  shade.opacityNode = smoothstep(0.34, 0.5, uv().sub(0.5).length()).oneMinus().mul(0.55);
  ring.add(new Mesh(new CircleGeometry(RING + 0.22, 40).rotateX(-Math.PI / 2), shade));
  ring.userData.shown = 0;
  ring.visible = false;
  return ring;
}
