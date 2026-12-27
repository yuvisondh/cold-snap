import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial, PlaneGeometry, type Node } from "three/webgpu";
import { cameraProjectionMatrix, cameraViewMatrix, instancedBufferAttribute, mix, mrt, mx_noise_float, positionGeometry, smoothstep, varying, vec2, vec3, vec4 } from "three/tsl";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import type { Actor } from "./renderer";

/** Clouds at once. The visitor comes first. */
export const MOST = 14;
const NEAR = 15;
/** Seconds from one breath to the next, walking and running, and how long a cloud hangs. */
const [CALM, QUICK, HANGS] = [3.4, 1.5, 1.1];

/** How much of what lies behind it the thickest part of a cloud covers, at this many degrees. */
export const cover = (temperature: number): number => 0.15 * Math.min(Math.max((5 - temperature) / 13, 0), 1);

interface Puff {
  x: number; y: number; z: number;
  /** Which way it was blown. */
  dx: number; dz: number;
  start: number;
  /** Lamp light where it began. */
  red: number; green: number; blue: number;
  /** Where the person was a frame ago. */
  lastX: number; lastZ: number;
  gone: boolean;
}

/** A faint wisp in front of the faces of the visitor and of people nearby when it is cold. One draw. */
export class Breath {
  readonly mesh: Mesh;
  /** Middle of each cloud and its age from 0 to 1. */
  private readonly at = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
  /** Which way it was blown along x and z, a number of its own, and how dense it is. */
  private readonly blown = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
  /** Light of the lamps around it, for a white thing. */
  private readonly lit = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
  private readonly puffs = new Map<number, Puff>();
  private clock = 0;
  private count = 0;

  constructor(private readonly world: World) {
    const geometry = new InstancedBufferGeometry();
    const flat = new PlaneGeometry(1, 1);
    geometry.setIndex(flat.index);
    geometry.setAttribute("position", flat.getAttribute("position"));
    geometry.setAttribute("at", this.at);
    geometry.instanceCount = 0;
    const at = instancedBufferAttribute(this.at, "vec4") as unknown as Node<"vec4">;
    const blown = instancedBufferAttribute(this.blown, "vec4") as unknown as Node<"vec4">;
    const lit = instancedBufferAttribute(this.lit, "vec4") as unknown as Node<"vec4">;
    const age = at.w;
    const material = new NodeMaterial();
    Object.assign(material, { transparent: true, depthWrite: false, lights: false, fog: false });

    // It widens quickly at first, and is longer the way it was blown.
    const corner = positionGeometry.xy;
    const eye = cameraViewMatrix.mul(vec4(at.xyz, 1)).xyz.toVar();
    const along = cameraViewMatrix.mul(vec4(blown.x, 0, blown.y, 0)).xy.toVar();
    const axis = along.add(vec2(1e-4, 0)).normalize().toVar();
    const size = age.sqrt().mul(0.34).add(0.06);
    const spread = axis.mul(corner.x.mul(along.length().mul(0.7).add(1))).add(vec2(axis.y.negate(), axis.x).mul(corner.y)).mul(size);
    material.vertexNode = cameraProjectionMatrix.mul(vec4(eye.add(vec3(spread, 0)), 1));

    // Lit by the sky and by lamps: it is too thin to show the sun. Most lamp light goes straight on through the mist.
    material.colorNode = varying(mix(shared.groundLight, shared.skyLight, 0.75).add(lit.xyz.mul(shared.night.mul(0.25))).div(Math.PI));
    const strength = varying(blown.w.mul(smoothstep(0, 0.1, age)).mul(smoothstep(0.3, 1, age).oneMinus()).mul(eye.length().smoothstep(0.3, 0.9)));
    const place = varying(vec3(corner.mul(2.6), blown.z.mul(40).add(age.mul(0.9))));
    const [slow, fast] = [mx_noise_float(place).toVar(), mx_noise_float(place.mul(2.3)).toVar()];
    const torn = smoothstep(-0.9, 0.35, slow.add(fast.mul(0.5)));
    // The noise pulls the outline apart as it ages, or each would show as a ball. Nothing reaches the edge of the card.
    const from = varying(corner.mul(2)).toVar();
    const middle = from.add(vec2(slow, fast).mul(varying(age)).mul(0.9)).length().pow(2).oneMinus().max(0).pow(1.5);
    material.opacityNode = strength.mul(middle).mul(torn).mul(smoothstep(0.7, 1, from.length()).oneMinus());
    // Beside its colour every point writes how it moves, which is with the person, and how much of its light comes from all around.
    material.mrtNode = mrt({ velocity: vec4(0, 0, 0.5, 0) });
    material.alphaTest = 0.015;
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
  }

  update(dt: number, visitor: Actor, people: readonly Actor[]): void {
    this.clock += dt;
    this.count = 0;
    const dense = cover(this.world.weather.temperature);
    if (dense > 0) {
      if (!this.world.player.indoors) this.breathe(visitor, dt, dense);
      for (const person of people) this.breathe(person, dt, dense);
    } else if (this.puffs.size) this.puffs.clear();
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    this.at.needsUpdate = this.blown.needsUpdate = this.lit.needsUpdate = true;
  }

  private breathe({ pose, row, seed, shown }: Actor, dt: number, dense: number): void {
    const { camera } = this.world;
    if (this.count >= MOST || !shown || (pose.x - camera.position.x) ** 2 + (pose.z - camera.position.z) ** 2 > NEAR ** 2) return;
    let puff = this.puffs.get(row);
    if (!puff) this.puffs.set(row, (puff = { x: 0, y: 0, z: 0, dx: 0, dz: 0, red: 0, green: 0, blue: 0, start: this.clock - HANGS - seed * (CALM - HANGS), lastX: pose.x, lastZ: pose.z, gone: true }));
    const moved = Math.hypot(pose.x - puff.lastX, pose.z - puff.lastZ);
    puff.lastX = pose.x;
    puff.lastZ = pose.z;
    if (moved > 1) puff.gone = true;
    if (this.clock - puff.start > (moved > 2.5 * dt ? QUICK : CALM)) {
      const a = (pose.heading * Math.PI) / 180 - pose.look;
      const reach = 0.14 + pose.leanForward * 1.5;
      puff.dx = Math.sin(a);
      puff.dz = -Math.cos(a);
      puff.x = pose.x + puff.dx * reach;
      puff.y = pose.y + pose.height * (pose.sex === "f" ? 1.53 : 1.62);
      puff.z = pose.z + puff.dz * reach;
      puff.start = this.clock;
      this.light(puff);
      puff.gone = false;
    }
    const seconds = this.clock - puff.start;
    if (puff.gone || seconds >= HANGS) return;
    // Blown out for a hand's width or two, then it drifts with the wind and rises a little.
    const out = 0.26 * (1 - Math.exp(-3.5 * seconds)), drift = seconds * seconds * 0.12;
    this.at.setXYZW(this.count, puff.x + puff.dx * out + shared.wind.value.x * drift, puff.y - out * 0.15 + seconds * 0.07, puff.z + puff.dz * out + shared.wind.value.y * drift, seconds / HANGS);
    this.lit.setXYZ(this.count, puff.red, puff.green, puff.blue);
    this.blown.setXYZW(this.count++, puff.dx, puff.dz, seed, dense);
  }

  /** Adds up the lamps within 20 m. Once for each breath is enough. */
  private light(puff: Puff): void {
    puff.red = puff.green = puff.blue = 0;
    for (const { x, y, z, colour } of this.world.lamps) {
      const square = (x - puff.x) ** 2 + (y - puff.y) ** 2 + (z - puff.z) ** 2 + 0.5;
      if (square > 400) continue;
      puff.red += colour[0] / square;
      puff.green += colour[1] / square;
      puff.blue += colour[2] / square;
    }
  }
}
