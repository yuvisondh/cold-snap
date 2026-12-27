import {
  BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SRGBColorSpace, Vector2,
  type Object3D,
} from "three/webgpu";
import { abs, attribute, float, floor, fract, max, mix, mod, positionWorld, sin, smoothstep, step, texture, uniform, vec3 } from "three/tsl";
import type { Point, Route } from "../contracts";
import { outlineOf, placeById } from "../game";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { font } from "./fonts";
import { GhostRunner, overlayLight } from "./ghost";
import { ghosts, goalDoor, goalId } from "./race";
import { saved, state } from "./state";

/*
 * Marks drawn in the world: the route on the ground, the finish around a building, its sign and the ghosts.
 * All of them use `overlayLight`, so they read in any weather and at night.
 */
const colour = (hex: string) => { const { r, g, b } = new Color(hex); return vec3(r, g, b); };
const ICE = colour("#3a6c84");
const EMBER = colour("#b0592c");
const SNOW = colour("#fbf9f4");
const SPRUCE = colour("#22372f");

const PALE = colour("#dcebee");
/** The blue of the way on the panels at night. */
const DUSK = colour("#8fbdd6");

/** Half the ribbon's width: a line as wide as a hand, and a soft edge that sets it off from the ground. */
const HALF = 0.3;
/** Metres of the way that show ahead of the person. */
const REACH = 16;
/** Metres between points, so the line follows bumps and stairs. */
const GRAIN = 0.7;
const KINDS = { outdoor: 0, indoor: 1, stairs: 2 };

/** A flat ribbon along a list of points. `data` is metres along, side (-1 to 1), the kind of step and whether the ground is light. */
function ribbon(points: { x: number; y: number; z: number; along: number; kind: number; light: number }[], half: number): BufferGeometry {
  const position: number[] = [], data: number[] = [], index: number[] = [];
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = -(b.z - a.z) / length, nz = (b.x - a.x) / length;
    for (const side of [-1, 1]) {
      position.push(p.x + nx * side * half, p.y, p.z + nz * side * half);
      data.push(p.along, side, p.kind, p.light);
    }
    if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("data", new Float32BufferAttribute(data, 4));
  geometry.setIndex(index);
  return geometry;
}

/** Ground that is light by itself. Lawns and asphalt are dark. */
const LIGHT = ["concrete", "sidewalk", "gravel"];

/** Extra points so no gap is longer than GRAIN, with corners cut round. */
function dense(points: Point[]): Point[] {
  const out: Point[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / GRAIN));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  if (points.length) out.push(points.at(-1)!);
  for (let round = 0; round < 3; round++) {
    for (let i = 1; i < out.length - 1; i++) {
      const [a, b, c] = [out[i - 1]!, out[i]!, out[i + 1]!];
      out[i] = { x: (a.x + 2 * b.x + c.x) / 4, y: (a.y + 2 * b.y + c.y) / 4, z: (a.z + 2 * b.z + c.z) / 4 };
    }
  }
  return out;
}

function routeGeometry(route: Route, world: World): BufferGeometry {
  let along = 0;
  let last: Point | null = null;
  let height = 0;
  const points = route.steps.flatMap((s) => dense(s.points).map((p) => {
    if (last) along += Math.hypot(p.x - last.x, p.z - last.z);
    last = p;
    const ground = world.heightAt(p.x, p.z);
    // Bridges have the route's own height. Inside, the floor is found by following it from the door.
    const deck = p.y - ground > 1 ? p.y : ground;
    height = (s.kind === "outdoor" ? null : world.indoor?.floorAt(p.x, p.z, height || ground)) ?? deck;
    return { ...p, y: height + (s.kind === "indoor" ? 0 : world.snowAt(p.x, p.z)), along, kind: KINDS[s.kind], light: Number(LIGHT.includes(world.ground.kindAt(p.x, p.z))) };
  }));
  return ribbon(points, HALF);
}

/** How far the person has come along the line, where they stand, and how far ahead of them it shows. */
const passed = uniform(0);
const feet = uniform(new Vector2());
const reach = uniform(REACH);
const flow = uniform(0);

function routeMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const data = attribute<"vec4">("data", "vec4");
  const along = data.x, side = abs(data.y);
  const inside = step(0.5, data.z).mul(step(data.z, 1.5));
  const stairs = step(1.5, data.z);
  // Inside the line is broken, and stairs are bars, so the kinds differ without colour.
  const gaps = mix(mix(float(1), step(fract(along.div(1.6)), 0.68), inside), step(fract(along.div(0.5)), 0.55), stairs);
  // From the air the whole width is needed.
  const core = max(smoothstep(0.42, 0.3, side), step(REACH + 1, reach)).mul(gaps);
  const edge = smoothstep(1, 0.3, side);
  // Dark on snow and concrete, pale on grass, asphalt and at night, each with a soft edge of the other. Wet concrete is darker, so there the edge would glow.
  const pale = max(max(smoothstep(0.02, 0.08, shared.snowDepth), data.w).oneMinus(), shared.night);
  const paint = mix(mix(mix(ICE, PALE, pale), DUSK, shared.night), EMBER, inside);
  const rim = mix(mix(SNOW, SPRUCE, pale), SNOW, inside);
  material.colorNode = mix(rim, paint, core).mul(overlayLight).mul(mix(float(1.1), 1.15, shared.night));
  // A slow swell runs the way to go.
  const swell = sin(along.sub(flow).mul(Math.PI / 3)).mul(0.16).add(0.8);
  const ahead = along.sub(passed);
  const near = smoothstep(-0.2, 0.6, ahead).mul(smoothstep(0.45, 1.3, positionWorld.xz.distance(feet)));
  material.opacityNode = max(core.mul(swell), edge.mul(mix(shared.wetness.mul(-0.12).add(0.2), 0.4, pale))).mul(near).mul(smoothstep(reach, reach.mul(0.5), ahead));
  return material;
}

/** A checkered band around the building: reach any part of it and you have arrived. */
function finishGeometry(id: string, world: World): BufferGeometry | null {
  const place = placeById(id);
  if (!place || !place.shapes.length || id === "STATION") return null;
  const position: number[] = [], data: number[] = [], index: number[] = [];
  for (const ring of outlineOf(place)) {
    const loop = ring.map(([x, z]) => ({ x: x!, z: z! }));
    if (Math.hypot(loop[0]!.x - loop.at(-1)!.x, loop[0]!.z - loop.at(-1)!.z) < 0.01) loop.pop();
    const turn = Math.sign(loop.reduce((sum, p, i) => { const q = loop[(i + 1) % loop.length]!; return sum + p.x * q.z - q.x * p.z; }, 0)) || 1;
    let along = 0;
    loop.forEach((p, i) => {
      const q = loop[(i + 1) % loop.length]!;
      const length = Math.hypot(q.x - p.x, q.z - p.z);
      if (length < 0.3) return;
      const out = { x: ((q.z - p.z) / length) * turn, z: (-(q.x - p.x) / length) * turn };
      const n = Math.ceil(length / 2.5);
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        for (const [side, off] of [[0, 0.25], [1, 1.45]] as const) {
          const x = p.x + (q.x - p.x) * t + out.x * off, z = p.z + (q.z - p.z) * t + out.z * off;
          position.push(x, world.heightAt(x, z) + world.snowAt(x, z), z);
          data.push(along + length * t, side, 0);
        }
        const v = position.length / 3;
        if (k) index.push(v - 4, v - 3, v - 2, v - 2, v - 3, v - 1);
      }
      along += length;
    });
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("data", new Float32BufferAttribute(data, 3));
  geometry.setIndex(index);
  return geometry;
}

function finishMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: 2 });
  const data = attribute<"vec3">("data", "vec3");
  const checks = mod(floor(data.x.div(0.6)).add(floor(data.y.mul(1.999))), 2);
  material.colorNode = mix(SPRUCE, SNOW, checks).mul(overlayLight).mul(1.1);
  material.opacityNode = float(0.95);
  return material;
}

/** The sign over the goal, always the right way round and seen through buildings. */
class GoalSign {
  readonly mesh: Mesh;
  private readonly canvas = document.createElement("canvas");
  private readonly image: CanvasTexture;
  private shown = "";

  constructor() {
    this.canvas.width = 512;
    this.canvas.height = 256;
    this.image = new CanvasTexture(this.canvas);
    this.image.colorSpace = SRGBColorSpace;
    const material = new MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false });
    const pixel = texture(this.image);
    material.colorNode = pixel.rgb.mul(overlayLight).mul(1.25);
    material.opacityNode = pixel.a;
    this.mesh = new Mesh(new PlaneGeometry(2, 1).translate(0, 0.5, 0), material);
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  draw(code: string): void {
    if (this.shown === code) return;
    this.shown = code;
    const g = this.canvas.getContext("2d")!;
    g.clearRect(0, 0, 512, 256);
    g.font = font(118);
    const wide = Math.min(490, g.measureText(code).width + 96);
    const left = 256 - wide / 2;
    g.fillStyle = "#2f5d4c";
    g.beginPath();
    g.roundRect(left, 8, wide, 172, 86);
    g.moveTo(232, 178); g.lineTo(256, 238); g.lineTo(280, 178);
    g.fill();
    g.fillStyle = "#fbf9f4";
    g.textAlign = "center";
    g.fillText(code, 256, 138, wide - 70);
    this.image.needsUpdate = true;
  }
}

export class Marks {
  readonly objects: Object3D[];
  private readonly line = new Mesh(new BufferGeometry(), routeMaterial());
  private readonly finish = new Mesh(new BufferGeometry(), finishMaterial());
  private readonly sign = new GoalSign();
  private readonly runners = ["#1d5a45", "#2b6684", "#b0531f"].map((c) => new GhostRunner(c));
  private route: Route | null = null;
  private goal: string | null = null;
  /** Height of the goal's highest roof. */
  private top = 0;
  /** The snow the marks were laid on. */
  private depth = 0;

  constructor(private readonly world: World) {
    this.objects = [this.line, this.finish, this.sign.mesh, ...this.runners.map((r) => r.mesh)];
    for (const o of this.objects) { o.visible = false; o.frustumCulled = false; }
    this.line.renderOrder = 2;
    this.line.position.y = this.finish.position.y = 0.03;
  }

  /** `along` is metres walked on the route. */
  update(dt: number, along: number): void {
    const { world } = this;
    // The marks lie on top of the snow, so they are laid again when it falls or melts.
    const snowed = Math.abs(this.depth - shared.snowDepth.value) > 0.01;
    if (snowed) this.depth = shared.snowDepth.value;
    if (world.route !== this.route || (snowed && this.route)) {
      this.route = world.route;
      this.line.geometry.dispose();
      if (this.route?.steps.length) this.line.geometry = routeGeometry(this.route, world);
      this.line.visible = !!this.route?.steps.length;
    }
    passed.value = along;
    feet.value.set(world.player.x, world.player.z);
    reach.value = world.flyover ? 1e5 : REACH;
    if (!saved.reducedMotion) flow.value = (flow.value + dt * 1.5) % 6;

    const racing = goalId();
    const goal = racing ?? (state.route ? state.to?.id ?? null : null);
    if (goal !== this.goal || (snowed && racing)) {
      this.goal = goal;
      this.finish.geometry.dispose();
      const band = racing ? finishGeometry(racing, world) : null;
      if (band) this.finish.geometry = band;
      this.finish.visible = band !== null;
      const at = goal ? placeById(goal) : null;
      const shapes = at?.shapes ?? [];
      const top = Math.max(0, ...world.buildings.filter((b) => shapes.includes(b.id)).flatMap((b) => b.faces.flat().map((p) => p[1])));
      this.top = at ? Math.max(world.heightAt(at.x, at.z) + 4, top) : 0;
    }
    const spot = goal ? placeById(goal) : null;
    const { mesh } = this.sign;
    mesh.visible = !!spot;
    if (spot) {
      this.sign.draw(spot.id === "STATION" ? "C-Train" : spot.id);
      // It stands over the door the way leads to, above the roof from afar and lower from close by, so that it stays in the picture on a narrow phone.
      const { x, z } = (racing ? goalDoor() : state.route?.steps.at(-1)?.points.at(-1)) ?? spot;
      const { position: eye } = world.camera;
      mesh.position.set(x, Math.max(world.heightAt(x, z) + 3, Math.min(this.top + 2, eye.y + Math.hypot(x - eye.x, z - eye.z) * 0.16)), z);
      const far = mesh.position.distanceTo(eye);
      // The same size on screen from anywhere, but never huge up close.
      mesh.scale.setScalar(Math.max(1.5, Math.min(26, far * 0.055)));
      mesh.quaternion.copy(world.camera.quaternion);
    }

    const running = ghosts();
    this.runners.forEach((runner, i) => {
      const g = running[i];
      if (g) runner.place(g.x, g.y, g.z, g.heading, dt, world.player);
      else runner.mesh.visible = false;
    });
  }
}
