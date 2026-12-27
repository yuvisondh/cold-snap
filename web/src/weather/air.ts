import {
  DataTexture, DataUtils, HalfFloatType, LinearFilter, Matrix4, Mesh, NodeMaterial, PlaneGeometry, RedFormat, RepeatWrapping,
  RGBAFormat, RGFormat, Vector2, Vector3, Vector4, type Node,
} from "three/webgpu";
import {
  cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, float, Fn, hash, instanceIndex, ivec2, Loop, mix, mrt, positionGeometry,
  select, smoothstep, texture, textureLoad, uniform, uniformArray, varying, vec2, vec3, vec4,
} from "three/tsl";
import { seeded } from "../world/random";
import { shared } from "../world/shared";
import { chipOnly } from "../world/upload";
import type { World } from "../world/world";
import type { Cover } from "./cover";

export type F = Node<"float">;
export type V2 = Node<"vec2">;
export type V3 = Node<"vec3">;

/** Distances the wind has carried things are kept inside this many metres. Every box size divides it. */
export const LAP = 1152;
const LAMPS = 6;
/** Side of the fine ground window around the camera, and its cells, in metres. */
const WINDOW = 32;
const FINE = 0.25;

/** Repeating soft noise, four different patterns. */
function noiseTexture(size = 128): DataTexture {
  const random = seeded(11);
  const data = new Uint8Array(size * size * 4);
  const layers = [4, 8, 16, 32].flatMap((cells) => [0, 1, 2, 3].map(() => ({ cells, grid: Float32Array.from({ length: cells * cells }, random) })));
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (let i = 0; i < size * size; i++) {
    for (let channel = 0; channel < 4; channel++) {
      let sum = 0;
      for (let octave = 0; octave < 4; octave++) {
        const { cells, grid } = layers[octave * 4 + channel]!;
        const [x, y] = [((i % size) / size) * cells, (Math.floor(i / size) / size) * cells];
        const [c, r, u, v] = [Math.floor(x), Math.floor(y), ease(x % 1), ease(y % 1)];
        const at = (dc: number, dr: number) => grid[((r + dr) % cells) * cells + ((c + dc) % cells)]!;
        sum += ((at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v) * 0.5 ** octave;
      }
      data[i * 4 + channel] = (sum / 1.875) * 255;
    }
  }
  const map = new DataTexture(data, size, size, RGBAFormat);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}

/**
 * What all particles share: where the wind has carried them, what covers them, and the light on them.
 * Nothing is simulated step by step. Each particle's place follows from its number and a few
 * distances that the processor adds up, so the same shaders run on WebGPU and WebGL 2.
 */
export class Air {
  /** Seconds since start, and seconds the frame stands for. */
  readonly clock = uniform(0);
  readonly step = uniform(1 / 60);
  /** Metres the wind has carried the air, along x and z, and its present speed. */
  readonly travel = uniform(new Vector2());
  readonly wind = uniform(new Vector2(2, 1));
  readonly speed = uniform(2);
  /** The forecast wind itself, 10 m up, where nothing shelters. Only steam uses it. */
  readonly carried = uniform(new Vector2(2, 1));
  /** Turning angle of eddies: runs faster in stronger wind. */
  readonly stir = uniform(0);
  /** 1 for people who asked for less motion: fewer swirls. */
  readonly calm = uniform(0);
  /** Particles nearer than this fade out. */
  readonly near = uniform(0.4);
  /** Size of one pixel at one metre. */
  readonly pixel = uniform(0.0016);
  /** Snow lying on the ground, already multiplied by its cover. */
  readonly lying = uniform(0);
  readonly noise = texture(noiseTexture());

  readonly lastView = uniform(new Matrix4());
  readonly lastEye = uniform(new Vector3());
  private readonly lampAt = uniformArray(Array.from({ length: LAMPS }, () => new Vector4()), "vec4");
  private readonly lampColour = uniformArray(Array.from({ length: LAMPS }, () => new Vector4()), "vec4");
  private readonly roofMap: DataTexture;
  private readonly groundMap: DataTexture;
  private readonly pushMap: DataTexture;
  private readonly fineData = new Uint16Array((WINDOW / FINE) ** 2);
  private readonly fineMap = new DataTexture(this.fineData, WINDOW / FINE, WINDOW / FINE, RedFormat, HalfFloatType);
  private readonly fineCorner = uniform(new Vector2(1e6, 1e6));
  private filling = { x: 1e6, z: 1e6, row: 0, height: (_x: number, _z: number) => 0 };
  private lampClock = 0;

  constructor(private readonly world: World, private readonly cover: Cover) {
    const { cols, rows, wideCols, wideRows, roof, ground, push } = cover;
    const half = (values: Float32Array) => Uint16Array.from(values, (v) => DataUtils.toHalfFloat(v));
    this.roofMap = new DataTexture(half(roof), cols, rows, RedFormat, HalfFloatType);
    this.groundMap = new DataTexture(half(ground), wideCols, wideRows, RedFormat, HalfFloatType);
    this.pushMap = new DataTexture(Uint8Array.from(push, (v) => Math.round((v * 0.5 + 0.5) * 254)), wideCols, wideRows, RGFormat);
    for (const map of [this.groundMap, this.pushMap, this.fineMap]) map.magFilter = map.minFilter = LinearFilter;
    for (const map of [this.roofMap, this.groundMap, this.pushMap, this.fineMap]) {
      map.unpackAlignment = 1;
      map.needsUpdate = true;
    }
    for (const map of [this.roofMap, this.groundMap, this.pushMap]) chipOnly(map);
  }

  /** Adds up this frame's movement. `wind` is metres per second along world x and z. */
  update(dt: number, wind: Vector2): void {
    const { camera, renderer, player } = this.world;
    const speed = wind.length();
    this.clock.value += dt;
    this.step.value = Math.max(dt, 1 / 240);
    this.wind.value.copy(wind);
    this.speed.value = speed;
    this.stir.value = (this.stir.value + dt * (0.5 + 0.22 * speed)) % (Math.PI * 200);
    this.travel.value.set((this.travel.value.x + wind.x * dt) % LAP, (this.travel.value.y + wind.y * dt) % LAP);
    // Behind walls the cover map does the work; this clears the space right around someone indoors.
    this.near.value += ((player.indoors ? 6 : 0.4) - this.near.value) * Math.min(dt * 4, 1);
    this.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / renderer.domElement.height;
    // The camera still holds the last drawn frame here; it moves after this module.
    this.lastView.value.copy(camera.matrixWorldInverse);
    this.lastEye.value.setFromMatrixPosition(camera.matrixWorld);
    this.fillFineGround();
    this.lampClock -= dt;
    if (this.lampClock <= 0) this.chooseLamps();
  }

  /** Copies the drawn ground around the camera, curbs and steps included, a few rows per frame. */
  private fillFineGround(): void {
    const { camera, heightAt } = this.world;
    const size = WINDOW / FINE;
    const target = this.filling;
    const { x, z } = camera.position;
    const moved = Math.hypot(x - target.x - WINDOW / 2, z - target.z - WINDOW / 2) > 5;
    if (target.row >= size && (moved || target.height !== heightAt)) target.row = 0;
    if (target.row === 0) {
      if (!moved && target.height === heightAt) return;
      Object.assign(target, { x: Math.round(x) - WINDOW / 2, z: Math.round(z) - WINDOW / 2, height: heightAt });
    }
    const to = Math.min(target.row + 12, size);
    for (; target.row < to; target.row++) {
      for (let col = 0; col < size; col++) {
        this.fineNext[target.row * size + col] = DataUtils.toHalfFloat(target.height(target.x + (col + 0.5) * FINE, target.z + (target.row + 0.5) * FINE));
      }
    }
    if (target.row < size) return;
    this.fineData.set(this.fineNext);
    this.fineMap.needsUpdate = true;
    this.fineCorner.value.set(target.x, target.z);
  }
  private readonly fineNext = new Uint16Array(this.fineData.length);

  /** The brightest lamps near the camera light the flakes. */
  private chooseLamps(): void {
    this.lampClock = 0.25;
    const { camera, lamps } = this.world;
    const eye = camera.position;
    const best = lamps.map((lamp) => ({ lamp, d: (lamp.x - eye.x) ** 2 + (lamp.z - eye.z) ** 2 })).filter(({ d }) => d < 60 ** 2)
      .sort((a, b) => a.d - b.d).slice(0, LAMPS);
    for (let i = 0; i < LAMPS; i++) {
      const lamp = best[i]?.lamp;
      (this.lampAt.array![i] as Vector4).set(lamp?.x ?? 0, lamp?.y ?? 0, lamp?.z ?? 0, 0);
      (this.lampColour.array![i] as Vector4).set(...(lamp?.colour ?? [0, 0, 0]), 0);
    }
  }

  /** A fixed random number for this particle. Use a different `salt` for each purpose. */
  random(salt: number): F {
    return hash(instanceIndex.add(salt * 100_003)) as F;
  }

  /** Height of the roof over a point, or -100 without one. */
  roofAt(xz: V2): F {
    const { area, cell, cols, rows } = this.cover;
    const at = xz.sub(vec2(area.minX, area.minZ)).div(cell).floor().clamp(vec2(0, 0), vec2(cols - 1, rows - 1));
    return textureLoad(this.roofMap, ivec2(at)).r as F;
  }

  private terrainAt(xz: V2): F {
    // Ground samples sit on cell corners, half a cell before the middle of their texel.
    return texture(this.groundMap, this.wideUv(xz.add(this.cover.wide / 2) as V2)).level(float(0)).r as F;
  }

  private wideUv(xz: V2): V2 {
    const { area, wide, wideCols, wideRows } = this.cover;
    return xz.sub(vec2(area.minX, area.minZ)).div(vec2(wideCols * wide, wideRows * wide)) as V2;
  }

  /** Height of the highest surface at a point: whatever is lower is under a roof or in the ground. */
  topAt(xz: V2): F {
    return this.roofAt(xz).max(this.terrainAt(xz)) as F;
  }

  /** Height of the drawn ground with its snow: exact near the camera, plain terrain beyond. */
  groundAt(xz: V2): F {
    const inside = xz.sub(this.fineCorner).div(WINDOW);
    const fine = texture(this.fineMap, inside).level(float(0)).r;
    const edge = inside.sub(0.5).abs();
    return select(edge.x.max(edge.y).lessThan(0.48), fine, this.terrainAt(xz)).add(this.lying) as F;
  }

  /** How walls push the wind here: a direction along x and z, up to 1 long. */
  pushAt(xz: V2): V2 {
    return texture(this.pushMap, this.wideUv(xz)).level(float(0)).rg.mul(255 / 254).mul(2).sub(1) as V2;
  }

  /** 1 where the sun reaches this point, 0 in the shade of a building. */
  sunAt(at: V3): F {
    return Fn(() => {
      const open = float(1).toVar();
      for (const distance of [2.5, 8, 22]) {
        const spot = at.add(shared.sunDirection.mul(distance));
        open.mulAssign(select(this.roofAt(spot.xz).greaterThan(spot.y), 0, 1));
      }
      return open;
    })() as unknown as F;
  }

  /** Lamp light at this point, on its way to the camera. Strongest with the lamp behind it. */
  lampsAt(at: V3): V3 {
    return Fn(() => {
      const towards = at.sub(cameraPosition).normalize();
      const sum = vec3(0).toVar();
      Loop(LAMPS, ({ i }) => {
        const lamp = this.lampAt.element(i) as unknown as Node<"vec4">;
        const gap = lamp.xyz.sub(at);
        const square = gap.dot(gap).add(0.5);
        const behind = gap.normalize().dot(towards).max(0).pow(4).mul(1.5).add(0.5);
        sum.addAssign((this.lampColour.element(i) as unknown as Node<"vec4">).rgb.div(square).mul(behind).mul(shared.night));
      });
      return sum;
    })() as unknown as V3;
  }

  /** Light a small matt thing at this point sends to the camera, for a white thing. */
  lightAt(at: V3): V3 {
    // Small things glow when the sun is behind them.
    const glow = at.sub(cameraPosition).normalize().dot(shared.sunDirection).max(0).pow(5).mul(1.8).add(0.45);
    // Lit from every side, so a small thing gathers more sky than a flat one.
    const sky = mix(shared.groundLight, shared.skyLight, 0.7).mul(1.45);
    return sky.add(shared.sunColour.mul(glow).mul(this.sunAt(at))).add(this.lampsAt(at)).div(Math.PI) as unknown as V3;
  }
}

/** One draw call of small see-through cards, all placed by the graphics chip. */
export function cards(material: NodeMaterial, most: number): Mesh {
  const mesh = new Mesh(new PlaneGeometry(1, 1), material);
  mesh.count = most;
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.userData["weather"] = true;
  return mesh;
}

export function cardMaterial(): NodeMaterial {
  const material = new NodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  material.lights = false;
  // Empty corners must not write motion over what is behind them.
  material.alphaTest = 0.015;
  return material;
}

/** Turns a point and where it was a moment ago into motion for the anti-aliasing. */
export function motion(air: Air, now: V3, before: V3): ReturnType<typeof mrt> {
  const place = (view: Node<"mat4">, at: V3) => cameraProjectionMatrix.mul(view).mul(vec4(at, 1));
  const [a, b] = [varying(place(cameraViewMatrix as Node<"mat4">, now)), varying(place(air.lastView as unknown as Node<"mat4">, before))];
  return mrt({ velocity: vec4(a.xy.div(a.w).sub(b.xy.div(b.w)), 0, 0) });
}

export interface Card {
  /** Where the particle is, and where it was one frame ago. */
  at: V3;
  before: V3;
  /** Width in metres, and how see-through it is before size and speed thin it out. */
  size: F;
  alpha: F;
  colour: V3;
  /** Exposure time in seconds: how long a streak movement leaves. */
  shutter: F;
  /** How fast things under a pixel wide fade with distance: 2 is true to size, less keeps far ones visible. */
  fade: F;
}

/**
 * Draws a particle facing the camera and stretched along its movement. Things smaller than a pixel
 * are drawn a pixel wide and fainter, so distant snow never flickers.
 * Returns the card's own coordinates for shaping: x along the streak, y across, 1 at the edge.
 */
export function drawStreak(material: NodeMaterial, air: Air, card: Card): { shape: V2; stretch: F } {
  const eye = (cameraViewMatrix as Node<"mat4">).mul(vec4(card.at, 1)).xyz.toVar();
  const pixel = air.pixel.mul(eye.z.negate().max(0.05));
  const size = card.size.max(pixel.mul(1.3)).toVar();
  // Leave the camera's own turning out: it would smear everything.
  const carried = card.at.sub(card.before).div(air.step).sub(cameraPosition.sub(air.lastEye).div(air.step).clamp(-9, 9));
  const tail = (cameraViewMatrix as Node<"mat4">).mul(vec4(card.at.sub(carried.mul(card.shutter)), 1)).xyz;
  const drawn = tail.xy.mul(eye.z.div(tail.z.min(-0.05)));
  const along = eye.xy.sub(drawn).toVar();
  const length = along.length().min(size.mul(60)).toVar();
  const axis = select(length.greaterThan(1e-5), along.div(along.length().max(1e-6)), vec2(1, 0)).toVar();
  const corner = positionGeometry.xy;
  const place = eye.xy.sub(axis.mul(length).mul(0.5))
    .add(axis.mul(corner.x).mul(size.add(length)))
    .add(vec2(axis.y.negate(), axis.x).mul(corner.y).mul(size));
  const distance = eye.length();
  const thin = card.size.div(size).pow(card.fade).mul(size.div(size.add(length)).pow(0.55));
  const alpha = card.alpha.mul(thin).mul(distance.smoothstep(air.near, air.near.mul(2.2))).toVar();
  const behind = eye.z.greaterThan(-0.05).or(alpha.lessThan(0.004));
  material.vertexNode = select(behind, vec4(2, 2, 2, 1), cameraProjectionMatrix.mul(vec4(place, eye.z, 1)));
  material.colorNode = varying(card.colour);
  material.mrtNode = motion(air, card.at, card.before);
  const stretch = varying(length.div(size)) as unknown as F;
  const shape = varying(vec2(corner.x.mul(2).mul(length.div(size).add(1)), corner.y.mul(2))) as unknown as V2;
  // The caller multiplies its own outline in.
  material.opacityNode = varying(alpha);
  return { shape, stretch };
}

/** 1 below `from`, 0 above `to`, smooth between. (Shader languages leave smoothstep undefined with its edges swapped.) */
export const fade = (from: number, to: number, value: Node<"float">): F => smoothstep(from, to, value).oneMinus() as unknown as F;

/** The camera's forward direction. */
export const ahead = (cameraWorldMatrix as unknown as Node<"mat4">).mul(vec4(0, 0, -1, 0)).xyz.normalize() as V3;
