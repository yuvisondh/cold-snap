import {
  BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, GreaterDepth, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SRGBColorSpace,
  type Object3D,
} from "three/webgpu";
import { abs, attribute, cameraPosition, float, floor, fract, max, min, mix, mod, positionWorld, smoothstep, step, texture, uniform, vec3 } from "three/tsl";
import type { Point, Route } from "../contracts";
import { outlineOf, placeById } from "../game";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { font } from "./fonts";
import { GhostRunner, overlayLight } from "./ghost";
import { ghosts, goalId } from "./race";
import { saved, state } from "./state";

/*
 * Marks drawn in the world: the route on the ground, the finish around a building, its sign and the ghosts.
 * All of them use `overlayLight`, so they read in any weather and at night.
 */
const colour = (hex: string) => { const { r, g, b } = new Color(hex); return vec3(r, g, b); };
const BLUE = colour("#0b57ff");
const ORANGE = colour("#ff5a00");
const WHITE = vec3(1, 1, 1);
const INK = vec3(0.012, 0.016, 0.02);

const HALF = 0.5;
/** Metres between points, so the line follows bumps and stairs. */
const GRAIN = 0.7;
const KINDS = { outdoor: 0, indoor: 1, stairs: 2 };

/** A flat ribbon along a list of points. `data` is metres along, side (-1 to 1) and a number of your choice. */
function ribbon(points: { x: number; y: number; z: number; along: number; kind: number; out?: [number, number] }[], half: number): BufferGeometry {
  const position: number[] = [], data: number[] = [], index: number[] = [];
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const [nx, nz] = p.out ?? [-(b.z - a.z) / length, (b.x - a.x) / length];
    for (const side of [-1, 1]) {
      position.push(p.x + nx * side * half, p.y, p.z + nz * side * half);
      data.push(p.along, side, p.kind);
    }
    if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("data", new Float32BufferAttribute(data, 3));
  geometry.setIndex(index);
  return geometry;
}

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
    return { ...p, y: height, along, kind: KINDS[s.kind] };
  }));
  return ribbon(points, HALF);
}

/** How far the person has come along the line, so the part behind them fades. */
const passed = uniform(-100);
const flow = uniform(0);

function routeMaterial(behindWalls: boolean): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const data = attribute<"vec3">("data", "vec3");
  const along = data.x, side = abs(data.y);
  const inside = step(0.5, data.z).mul(step(data.z, 1.5));
  const stairs = step(1.5, data.z);
  // Arrow heads every five metres, sliding slowly the way to go.
  const arrow = fract(along.sub(flow).add(side.mul(0.75)).div(5));
  const head = step(arrow, 0.085).mul(step(side, 0.6));
  const edge = smoothstep(0.7, 0.78, side);
  // Inside the line is broken, and stairs are bars, so the kinds differ without colour.
  const dash = step(fract(along.div(1.6)), 0.68);
  const bars = step(fract(along.div(0.5)), 0.55);
  const paint = mix(mix(BLUE, ORANGE, inside), INK, stairs);
  material.colorNode = mix(paint, WHITE, max(edge, head)).mul(overlayLight).mul(1.15);
  const shape = min(mix(float(1), dash, inside), mix(float(1), bars, stairs));
  const ahead = smoothstep(-0.5, 1.5, along.sub(passed));
  const opacity = shape.mul(mix(float(0.12), 0.92, ahead));
  material.opacityNode = opacity;
  if (behindWalls) {
    // Seen through walls: only the part inside, and not so close that it covers the person.
    material.opacityNode = opacity.mul(step(0.5, data.z)).mul(smoothstep(8, 16, cameraPosition.distance(positionWorld))).mul(0.4);
    material.depthFunc = GreaterDepth;
  }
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
          position.push(x, world.heightAt(x, z), z);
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
  material.colorNode = mix(INK, WHITE, checks).mul(overlayLight).mul(1.1);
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

  draw(code: string, race: boolean): void {
    const key = `${code}${race}`;
    if (this.shown === key) return;
    this.shown = key;
    const g = this.canvas.getContext("2d")!;
    g.clearRect(0, 0, 512, 256);
    g.font = font(150);
    const wide = Math.min(490, g.measureText(code).width + 96);
    const left = 256 - wide / 2;
    g.fillStyle = race ? "#0a1217" : "#0a46bf";
    g.beginPath();
    g.roundRect(left, 8, wide, 178, 22);
    g.moveTo(226, 184); g.lineTo(256, 246); g.lineTo(286, 184);
    g.fill();
    g.strokeStyle = "#fff";
    g.lineWidth = 6;
    g.beginPath();
    g.roundRect(left + 12, 20, wide - 24, 154, 13);
    g.stroke();
    g.fillStyle = "#fff";
    g.textAlign = "center";
    g.fillText(code, 256, 149, wide - 60);
    this.image.needsUpdate = true;
  }
}

export class Marks {
  readonly objects: Object3D[];
  private readonly line = new Mesh(new BufferGeometry(), routeMaterial(false));
  private readonly lineBehind = new Mesh(new BufferGeometry(), routeMaterial(true));
  private readonly finish = new Mesh(new BufferGeometry(), finishMaterial());
  private readonly sign = new GoalSign();
  private readonly runners = ["#ffffff", "#a9d2ff", "#ffc9a3"].map((c) => new GhostRunner(c));
  private route: Route | null = null;
  private goal: string | null = null;
  private roof = 0;

  constructor(private readonly world: World) {
    this.objects = [this.line, this.lineBehind, this.finish, this.sign.mesh, ...this.runners.map((r) => r.mesh)];
    for (const o of this.objects) { o.visible = false; o.frustumCulled = false; }
    this.line.renderOrder = 2;
    this.lineBehind.renderOrder = 1;
  }

  /** `along` is metres walked on the route. */
  update(dt: number, along: number): void {
    const { world } = this;
    if (world.route !== this.route) {
      this.route = world.route;
      this.line.geometry.dispose();
      if (this.route?.steps.length) this.line.geometry = this.lineBehind.geometry = routeGeometry(this.route, world);
      this.line.visible = this.lineBehind.visible = !!this.route?.steps.length;
    }
    passed.value = along;
    if (!saved.reducedMotion) flow.value = (flow.value + dt * 1.2) % 5;
    // Snow covers the ground, and the paint lies on top of it.
    const lift = 0.05 + shared.snowDepth.value;
    this.line.position.y = this.lineBehind.position.y = lift;
    this.finish.position.y = lift;

    const racing = goalId();
    const goal = racing ?? (state.route ? state.to?.id ?? null : null);
    if (goal !== this.goal) {
      this.goal = goal;
      this.finish.geometry.dispose();
      const band = racing ? finishGeometry(racing, world) : null;
      if (band) this.finish.geometry = band;
      this.finish.visible = band !== null;
      const at = goal ? placeById(goal) : null;
      const shapes = at?.shapes ?? [];
      const top = Math.max(0, ...world.buildings.filter((b) => shapes.includes(b.id)).flatMap((b) => b.faces.flat().map((p) => p[1])));
      this.roof = at ? Math.max(4, top - world.heightAt(at.x, at.z)) : 0;
    }
    const spot = goal ? placeById(goal) : null;
    const { mesh } = this.sign;
    mesh.visible = !!spot;
    if (spot) {
      this.sign.draw(spot.id === "STATION" ? "C-Train" : spot.id, !!racing);
      mesh.position.set(spot.x, world.heightAt(spot.x, spot.z) + this.roof + 2, spot.z);
      const far = mesh.position.distanceTo(world.camera.position);
      // The same size on screen from anywhere, but never huge up close.
      mesh.scale.setScalar(Math.max(1.5, Math.min(26, far * 0.055)));
      mesh.quaternion.copy(world.camera.quaternion);
    }

    const running = ghosts();
    this.runners.forEach((runner, i) => {
      const g = running[i];
      if (g) runner.place(g.x, g.y, g.z, g.heading, dt);
      else runner.mesh.visible = false;
    });
  }
}
