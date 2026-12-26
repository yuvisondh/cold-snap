import { DataTexture, LinearFilter, LinearMipmapLinearFilter, type Node, RGFormat } from "three/webgpu";
import {
  Break, cameraViewMatrix, dFdx, dFdy, float, floor, Fn, fract, hash, If, int, Loop, max, mix, normalWorldGeometry, positionView, positionViewDirection, positionWorld,
  reflector, sin, smoothstep, step, texture, time, uniform, vec2, vec3, vec4,
} from "three/tsl";
import type { Building } from "../world/buildings";
import type { Surface } from "../world/ground";
import { shared } from "../world/shared";
import type { Rect, Terrain } from "../world/terrain";
import { connect, local, out, SNOW, SurfaceMaterial, surfaceWear, type F, type Sampler, type V2, type V3 } from "./surface";
import { LAYERS, type LayerName } from "./textures";

// --- Maps of the whole campus, painted from City data when the page loads. ---

const WIDTH = 2048;
/** One in three larger concrete plazas is laid with pavers. A guess: the City data does not say which. */
const isPaved = (s: Surface, i: number) => s.kind === "concrete" && area(s.rings[0]!) > 120 && (i * 2654435761) % 3 === 0;

const area = (ring: [number, number][]) =>
  Math.abs(ring.reduce((sum, [x, z], i) => { const [a, b] = ring[(i + 1) % ring.length]!; return sum + x * b - a * z; }, 0) / 2);

export interface Maps {
  /** Asphalt, concrete, pavers, gravel. */
  cover: DataTexture;
  /** Low spots, closeness to paths, closeness to buildings. */
  around: DataTexture;
  /** Direction across the nearest path, in 16 steps of a half turn, so slabs lie square to their edges. */
  across: DataTexture;
  /** See `laneMap`. */
  lanes: DataTexture;
}

export function paintMaps(surfaces: Surface[], buildings: Building[], terrain: Terrain, roads: RoadLine[], rect: Rect): Maps {
  const scale = WIDTH / (rect.maxX - rect.minX);
  const height = Math.round((rect.maxZ - rect.minZ) * scale);
  const paint = (draw: (fill: (colour: string, rings: (readonly number[])[][], z: number) => void) => void) => {
    const context = new OffscreenCanvas(WIDTH, height).getContext("2d", { willReadFrequently: true })!;
    draw((colour, rings, z) => {
      context.fillStyle = colour;
      context.beginPath();
      for (const ring of rings) {
        ring.forEach((p, i) => context[i ? "lineTo" : "moveTo"]((p[0]! - rect.minX) * scale, (p[z]! - rect.minZ) * scale));
        context.closePath();
      }
      context.fill("evenodd");
    });
    return context.getImageData(0, 0, WIDTH, height).data;
  };
  const hard = paint((fill) => surfaces.forEach((s, i) => {
    if (s.kind === "water") return;
    fill(s.kind === "gravel" ? "#000" : s.kind === "road" || s.kind === "paved" ? "#f00" : isPaved(s, i) ? "#00f" : "#0f0", s.rings, 1);
  }));
  const loose = paint((fill) => {
    for (const s of surfaces) fill(s.kind === "gravel" ? "#f00" : s.kind === "path" || s.kind === "sidewalk" ? "#0f0" : "#000", s.rings, 1);
    for (const b of buildings) for (const face of b.faces) fill("#00f", [face], 2);
  });

  const count = WIDTH * height;
  const cover = new Uint8Array(count * 4);
  for (let channel = 0; channel < 4; channel++) {
    const plane = new Float32Array(count);
    const from = channel === 3 ? loose : hard;
    const at = channel === 3 ? 0 : channel;
    for (let i = 0; i < count; i++) plane[i] = from[i * 4 + at]!;
    // Two small blurs turn the edge into a slope about two metres wide; the shader cuts it sharp again.
    box(plane, WIDTH, height, 1);
    box(plane, WIDTH, height, 1);
    for (let i = 0; i < count; i++) cover[i * 4 + channel] = plane[i]!;
  }

  const [w, h] = [WIDTH / 2, height >> 1];
  const cell = 2 / scale;
  const planes = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)] as const;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const j = (y * 2 * WIDTH + x * 2) * 4;
      planes[0][i] = terrain.heightAt(rect.minX + (x + 0.5) * cell, rect.minZ + (y + 0.5) * cell);
      planes[1][i] = loose[j + 1]! * 1.6;
      planes[2][i] = loose[j + 2]!;
    }
  }
  // Low spots: how far the ground lies below its surroundings, 128 is level, 0.25 m deep is full.
  const level = planes[0].slice();
  box(level, w, h, 4);
  box(level, w, h, 4);
  for (let i = 0; i < level.length; i++) planes[0][i] = 128 + (level[i]! - planes[0][i]!) * 510;
  for (const plane of [planes[1], planes[1], planes[2], planes[2]]) box(plane, w, h, 1);
  const around = new Uint8Array(w * h * 4);
  planes.forEach((plane, c) => { for (let i = 0; i < w * h; i++) around[i * 4 + c] = Math.min(255, Math.max(0, plane[i]!)); });
  const lanes = new DataTexture(laneMap(roads, rect, w, h), w, h, RGFormat);
  lanes.magFilter = lanes.minFilter = LinearFilter;
  lanes.needsUpdate = true;
  return { cover: map(cover, WIDTH, height), around: map(around, w, h), across: directions(cover, w, h), lanes };
}

/** Finds which way path edges run around each cell, from the slopes of the concrete and paver cover. */
function directions(cover: Uint8Array, w: number, h: number): DataTexture {
  const [even, odd] = [new Float32Array(w * h), new Float32Array(w * h)];
  const at = (x: number, y: number) => { const j = (y * 2 * w * 2 + x * 2) * 4; return cover[j + 1]! + cover[j + 2]!; };
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const [gx, gy] = [at(x + 1, y) - at(x - 1, y), at(x, y + 1) - at(x, y - 1)];
      even[y * w + x] = gx * gx - gy * gy;
      odd[y * w + x] = 2 * gx * gy;
    }
  }
  const angle = new Uint8Array(w * h * 4);
  for (const plane of [even, odd]) for (let i = 0; i < 2; i++) box(plane, w, h, 2);
  for (let i = 0; i < w * h; i++) angle[i * 4] = ((Math.round((Math.atan2(odd[i]!, even[i]!) / 2 / Math.PI) * 16) + 16) % 16) * 16;
  const texture = new DataTexture(angle, w, h);
  texture.needsUpdate = true;
  return texture;
}

/** A row of data/osm/roads.json. */
export interface RoadLine {
  kind: string;
  service?: string;
  oneway?: boolean;
  lanes?: number;
  points: [x: number, z: number][];
}

export const LANE = 3.5;
const REACH = 8;

/**
 * Where wheels run, from the mapped road lines. Red: metres across the road, counted so that lanes start at multiples
 * of `LANE` (128 is 0, 12 steps per metre). Green: how lane-like the place is. Open parts of parking lots have none.
 */
export function laneMap(roads: RoadLine[], rect: Rect, width: number, height: number): Uint8Array {
  const cell = (rect.maxX - rect.minX) / width;
  const best = new Float32Array(width * height).fill(REACH);
  const data = new Uint8Array(width * height * 2).fill(128);
  for (let i = 1; i < data.length; i += 2) data[i] = 0;
  for (const { kind, service, oneway, lanes, points } of roads) {
    if (kind === "track") continue;
    const count = lanes ?? (kind === "service" ? 1 : oneway ? (kind === "secondary" || kind === "motorway" ? 2 : 1) : 2);
    const shift = count % 2 ? LANE / 2 : 0;
    const strength = service === "parking_aisle" ? 0.55 : kind === "service" ? 0.8 : 1;
    for (let p = 1; p < points.length; p++) {
      const [[ax, az], [bx, bz]] = [points[p - 1]!, points[p]!];
      const [dx, dz] = [bx - ax, bz - az];
      const length = Math.hypot(dx, dz);
      if (!length) continue;
      const range = (a: number, b: number, from: number, limit: number) =>
        [Math.max(0, Math.floor((Math.min(a, b) - REACH - from) / cell)), Math.min(limit - 1, Math.ceil((Math.max(a, b) + REACH - from) / cell))] as const;
      const [x0, x1] = range(ax, bx, rect.minX, width);
      const [y0, y1] = range(az, bz, rect.minZ, height);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const [px, pz] = [rect.minX + (x + 0.5) * cell - ax, rect.minZ + (y + 0.5) * cell - az];
          const along = (px * dx + pz * dz) / length;
          // Past the end of the whole line there is no road; at a bend the nearest corner counts.
          if ((along < 0 && p === 1) || (along > length && p === points.length - 1)) continue;
          const beyond = Math.max(0, -along, along - length);
          const side = (px * dz - pz * dx) / length;
          const far = Math.hypot(side, beyond);
          const i = y * width + x;
          if (far >= best[i]!) continue;
          best[i] = far;
          data[i * 2] = 128 + (Math.sign(side) * far + shift) * 12;
          data[i * 2 + 1] = 255 * strength * Math.min(1, Math.max(0, (count * LANE) / 2 + 1 - far));
        }
      }
    }
  }
  return data;
}

/** Mean over a square of 2 * reach + 1 cells, in place. */
export function box(plane: Float32Array, width: number, height: number, reach: number): void {
  const line = new Float32Array(Math.max(width, height));
  const pass = (start: number, stride: number, count: number) => {
    let sum = 0;
    for (let i = 0; i < count; i++) line[i] = plane[start + i * stride]!;
    const get = (i: number) => line[Math.min(Math.max(i, 0), count - 1)]!;
    for (let i = -reach; i <= reach; i++) sum += get(i);
    for (let i = 0; i < count; i++) {
      plane[start + i * stride] = sum / (2 * reach + 1);
      sum += get(i + reach + 1) - get(i - reach);
    }
  };
  for (let y = 0; y < height; y++) pass(y * width, 1, width);
  for (let x = 0; x < width; x++) pass(x, width, height);
}

function map(data: Uint8Array, width: number, height: number): DataTexture {
  const texture = new DataTexture(data, width, height);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

// --- Lawn colour, shared by the ground and the grass blades that stand on it. ---

const SUMMER = vec3(0.066, 0.12, 0.02);
const STRAW = vec3(0.2, 0.165, 0.06);
const CLOVER = vec3(0.036, 0.088, 0.02);
const WINTER = vec3(0.25, 0.2, 0.11);

export function lawnColour(tex: Sampler, xz: V2): V3 {
  const broad = tex.noise(xz, 41).toVar();
  const mid = tex.noise(xz.yx, 11.3).toVar();
  const near = tex.noise(xz, 3.9).toVar();
  const patch = broad.r.mul(0.6).add(mid.g.mul(0.4)).toVar();
  // Dry straw lingers in patches in summer; a little green survives the winter.
  const green = shared.leaves.mul(1.12).sub(smoothstep(0.55, 0.85, patch).mul(0.35)).add(smoothstep(0.3, 0.12, patch).mul(0.18)).clamp(0, 1);
  // Lush and thin growth change every few metres, with clover in the damp spots and yellow where it is dry.
  const growth = mid.r.mul(0.55).add(near.r.mul(0.45)).toVar();
  const lush = SUMMER.mul(mix(vec3(0.62, 0.7, 0.62), vec3(1.42, 1.28, 1.3), smoothstep(0.28, 0.72, growth))).toVar();
  lush.assign(mix(lush, CLOVER.mul(near.a.mul(0.5).add(0.78)), smoothstep(0.55, 0.63, near.g.mul(0.6).add(broad.g.mul(0.4))).mul(0.75)));
  lush.assign(mix(lush, STRAW, smoothstep(0.52, 0.72, mid.g.mul(0.55).add(near.r.mul(0.2)).add(broad.r.mul(0.25))).mul(0.6)));
  const dry = WINTER.mul(mix(vec3(0.72, 0.7, 0.68), vec3(1.2, 1.2, 1.16), growth));
  return mix(dry, lush, green);
}

// --- The ground. ---

export interface Mirror {
  /** Moves the reflecting plane under the camera and switches it off when nothing is wet. */
  place(y: number, on: boolean): void;
}

export function groundMaterial(tex: Sampler, maps: Maps, rect: Rect, laptop: boolean): { material: SurfaceMaterial; mirror: Mirror } {
  const mirror = laptop ? reflector({ resolutionScale: 0.5, bounces: false }) : null;
  const mirrorOn = uniform(0);
  if (mirror) {
    mirror.target.rotateX(-Math.PI / 2);
    const base = mirror.reflector as unknown as { updateBefore(frame: unknown): unknown };
    const draw = base.updateBefore.bind(base);
    base.updateBefore = (frame) => (mirrorOn.value > 0 ? draw(frame) : undefined);
  }

  const colourNode = Fn(() => {
    const xz = positionWorld.xz.toVar();
    const wear = surfaceWear().toVar();
    const spot = xz.sub(vec2(rect.minX, rect.minZ)).div(vec2(rect.maxX - rect.minX, rect.maxZ - rect.minZ));
    const cover = texture(maps.cover, spot).toVar();
    const around = texture(maps.around, spot).toVar();
    // Beyond the maps there is only grass; without this their last row would smear to the horizon.
    const inside = smoothstep(0, 0.015, spot.x.min(spot.y).min(spot.x.oneMinus()).min(spot.y.oneMinus())).toVar();
    cover.mulAssign(inside);
    around.assign(mix(vec4(0.5, 0, 0, 0), around, inside));
    const plain = normalWorldGeometry.toVar();
    const away = positionView.length().toVar();
    const [dx, dy] = [dFdx(xz).toVar(), dFdy(xz).toVar()];
    const broad = tex.noise(xz, 37).toVar();
    const mid = tex.noise(xz.yx, 7.3).toVar();
    const fine = tex.noise(xz, 1.7).toVar();
    const vast = tex.noise(xz.yx, 113).toVar();

    // --- Which surface is where. Slopes about 2 m wide are cut into sharp, ragged edges. ---
    const ragged = mid.g.sub(0.5).mul(0.045).add(fine.g.sub(0.5).mul(0.05)).toVar();
    const cut = (x: F, softness = 0.02): F => { const e = max(x.fwidth().mul(0.75), softness); return smoothstep(e.negate(), e, x); };
    // Slabs and pavers turn with their path.
    const angle = texture(maps.across, spot).level(int(0)).r.mul(255 / 256 * Math.PI).toVar();
    const turn = (v: V2): V2 => vec2(v.x.mul(angle.cos()).add(v.y.mul(angle.sin())), v.y.mul(angle.cos()).sub(v.x.mul(angle.sin())));
    const [laid, lx, ly] = [turn(xz).toVar(), turn(dx).toVar(), turn(dy).toVar()];
    const paved = cover.r.add(cover.g).add(cover.b).add(cover.a);
    // Feet cut corners: where two paths meet, bare earth reaches further into the lawn.
    const trodden = smoothstep(0.42, 0.95, around.g.mul(0.95).add(mid.r.sub(0.5).mul(0.8)).add(broad.g.sub(0.5).mul(0.7)).add(wear.g.mul(0.9))).toVar();
    const shore = float(0.5).sub(paved).toVar();
    If(shore.abs().lessThan(0.2), () => {
      // Tufts hang over the edge and gaps show between them.
      const tuft = tex.layer("turf", xz.mul(0.8), dx.mul(0.8), dy.mul(0.8)).a;
      shore.addAssign(tuft.sub(0.5).mul(0.13).add(fine.r.sub(0.5).mul(0.09)).mul(cover.r.mul(-0.5).add(1)));
    });
    const lawn = cut(shore.add(ragged.mul(float(1).sub(cover.r.mul(0.6)))), 0.018).toVar();
    const isConcrete = cut(cover.g.sub(cover.r)).toVar();
    const isPaver = cut(cover.b.sub(max(cover.r, cover.g))).toVar();
    const isGravel = cut(cover.a.sub(max(cover.r, cover.g, cover.b)).add(ragged)).toVar();
    const isRoad = smoothstep(0.55, 0.85, cover.r).toVar();
    // Wheels keep to two tracks in each lane, a little unsteadily. Away from mapped lanes there are none.
    const [wheels, between] = [float(0).toVar(), float(0).toVar()];
    If(isRoad.greaterThan(0.01), () => {
      const drive = texture(maps.lanes, spot).level(int(0)).toVar();
      const lane = fract(drive.r.mul(255).sub(128).div(12).add(broad.r.sub(0.5).mul(0.9)).div(LANE)).sub(0.5).abs().mul(LANE).toVar();
      const used = drive.g.mul(inside).mul(isRoad).mul(mid.r.mul(0.6).add(0.7)).clamp(0, 1).toVar();
      wheels.assign(smoothstep(0.42, 0.12, lane.sub(0.8).abs()).mul(used));
      between.assign(smoothstep(0.5, 0.1, lane).mul(used));
    });

    const colour = vec3(0.1).toVar();
    const slopes = vec2(0.5).toVar();
    const height = float(0.5).toVar();
    const rough = float(0.9).toVar();
    const porous = float(0.7).toVar();

    const loose = (name: LayerName, at: V2, drift: F, gx: V2, gy: V2) => {
      const [index, size] = LAYERS[name];
      return tex.loose(int(index), at.div(size), drift, gx.div(size), gy.div(size));
    };
    const lay = (amount: F, body: () => { colour: V3; slopes: V2; height: F; rough: F; porous: F }) => {
      If(amount.greaterThan(0.004), () => {
        const s = body();
        colour.assign(mix(colour, s.colour, amount));
        slopes.assign(mix(slopes, s.slopes, amount));
        height.assign(mix(height, s.height, amount));
        rough.assign(mix(rough, s.rough, amount));
        porous.assign(mix(porous, s.porous, amount));
      });
    };
    const hard = lawn.oneMinus();

    lay(hard.mul(float(1).sub(max(isConcrete, isPaver, isGravel))), () => {
      const grain = loose("asphalt", xz, mid.r, dx, dy).toVar();
      const cracks = tex.layer("masks", xz.add(broad.gr.mul(2)).div(1.7), dx.div(1.7), dy.div(1.7)).toVar();
      // Resurfaced strips and square repairs, each with its own age.
      const block = xz.div(vec2(23, 17)).add(vec2(broad.g, broad.r).mul(0.05));
      const age = hash(floor(block.x).add(floor(block.y).mul(71)).add(9000)).toVar();
      const inPatch = fract(xz.div(vec2(11.3, 13.7)).add(age.mul(7)));
      const lot = hash(floor(xz.x.div(11.3)).add(floor(xz.y.div(13.7)).mul(133)).add(5000));
      const edge = fine.g.sub(0.5).mul(0.012);
      const repair = step(0.7, lot).mul(step(0.3, inPatch.x.add(edge))).mul(step(inPatch.x.add(edge), 0.62)).mul(step(0.35, inPatch.y.add(edge))).mul(step(inPatch.y.add(edge), 0.55)).toVar();
      const base = mix(vec3(0.082, 0.08, 0.077), vec3(0.135, 0.13, 0.122), age.mul(0.6).add(broad.r.mul(0.5))).toVar();
      base.assign(mix(base, vec3(0.05, 0.05, 0.051), repair));
      // Wheels polish and darken; oil drips between them.
      const lane = wheels.mul(0.8).add(smoothstep(0.35, 0.75, tex.noise(xz, 61).g).mul(0.35)).clamp(0, 1).toVar();
      const oil = smoothstep(0.7, 0.9, mid.g.mul(0.7).add(fine.r.mul(0.35))).mul(isRoad).mul(between.mul(0.7).add(0.3));
      base.mulAssign(mix(float(1), float(0.8), lane.mul(isRoad)).mul(oil.mul(-0.4).add(1)));
      const crack = cracks.r.max(cracks.a).mul(smoothstep(0.35, 0.6, age.add(broad.g).mul(0.6))).mul(repair.oneMinus()).toVar();
      const seal = cracks.g.mul(step(0.35, age)).mul(smoothstep(0.38, 0.46, broad.g)).mul(repair.oneMinus()).toVar();
      const tone = base.mul(grain.r.mul(2).sub(1).mul(repair.mul(-0.4).add(1)).add(1));
      return {
        colour: mix(mix(tone, vec3(0.028), crack.mul(0.85)), vec3(0.03, 0.03, 0.031), seal),
        slopes: mix(grain.gb, vec2(0.5), seal.mul(0.9)),
        height: grain.a.mul(0.5).add(0.3).sub(crack.mul(0.4)).add(seal.mul(0.2)),
        rough: mix(float(0.88), float(0.42), seal).sub(lane.mul(isRoad).mul(0.1)),
        porous: mix(float(0.85), float(0.2), seal),
      };
    });

    lay(hard.mul(isConcrete), () => {
      const grain = loose("concrete", laid, mid.r, lx, ly).toVar();
      const cracks = tex.layer("masks", xz.yx.add(broad.rg), dx.yx, dy.yx).toVar();
      // Poured slabs, 1.5 m square: every slab cured a little differently, some have sunk.
      const slab = laid.div(1.5);
      const lot = hash(floor(slab.x).add(floor(slab.y).mul(311)).add(40000)).toVar();
      const from = fract(slab).sub(0.5).abs().mul(-1).add(0.5).mul(1.5);
      const gap = from.x.min(from.y).add(fine.g.sub(0.5).mul(0.004));
      const pixel = xz.fwidth().length().mul(0.6);
      const joint = smoothstep(pixel.add(0.006), 0.002, gap).mul(float(0.012).div(pixel.add(0.012))).toVar();
      const chip = smoothstep(0.035, 0.012, gap.add(mid.g.mul(0.03))).mul(smoothstep(0.6, 0.75, fine.r));
      const crack = cracks.a.mul(step(0.74, lot)).toVar();
      const base = vec3(0.4, 0.375, 0.335).mul(lot.mul(0.22).add(0.89)).mul(broad.r.mul(0.3).add(0.85)).mul(grain.r.mul(2));
      const stain = smoothstep(0.6, 0.85, mid.r.mul(0.6).add(broad.g.mul(0.5)));
      return {
        colour: base.mul(stain.mul(-0.2).add(1)).mul(joint.mul(-0.72).add(1)).mul(crack.mul(-0.7).add(1)).mul(chip.mul(-0.25).add(1)),
        slopes: grain.gb.add(vec2(lot.sub(0.5), fract(lot.mul(17)).sub(0.5)).mul(0.012)),
        height: grain.a.mul(0.35).add(0.5).sub(joint.mul(0.5)).sub(chip.mul(0.25)),
        rough: float(0.86), porous: float(0.75),
      };
    });

    lay(hard.mul(isPaver), () => {
      const coord = laid.toVar();
      if (laptop) relief(tex, "paver", coord, lx, ly, away, 0.009, turn);
      const grain = tex.layer("paver", coord, lx, ly).toVar();
      // Bands of light and dark stone, as in the MacEwan plaza.
      const band = smoothstep(0.02, 0, fract(coord.x.div(9.6)).sub(0.5).abs().sub(0.25)).toVar();
      const tone = mix(vec3(0.33, 0.3, 0.265), vec3(0.17, 0.16, 0.155), band).mul(broad.r.mul(0.35).add(0.83));
      const moss = smoothstep(0.42, 0.2, grain.a).mul(smoothstep(0.55, 0.75, mid.g));
      return {
        colour: mix(tone.mul(grain.r.mul(2)), vec3(0.09, 0.1, 0.04), moss.mul(0.6)),
        slopes: grain.gb, height: grain.a, rough: float(0.8), porous: float(0.8),
      };
    });

    lay(hard.mul(isGravel), () => {
      const coord = xz.toVar();
      if (laptop) relief(tex, "gravel", coord, dx, dy, away, 0.022, (v) => v);
      const grain = tex.layer("gravel", coord, dx, dy).toVar();
      const packed = smoothstep(0.4, 0.7, broad.g);
      const stones = vec3(0.27, 0.245, 0.21).mul(grain.r.mul(2)).mul(mid.r.mul(0.35).add(0.8));
      return {
        colour: mix(stones, vec3(0.23, 0.195, 0.15).mul(fine.r.mul(0.4).add(0.8)), packed.mul(0.55).mul(smoothstep(0.75, 0.35, grain.a))),
        slopes: mix(grain.gb, vec2(0.5), packed.mul(0.4)), height: grain.a, rough: float(0.94), porous: float(0.8),
      };
    });

    lay(lawn, () => {
      const blades = loose("turf", xz, mid.g, dx, dy).toVar();
      const earth = tex.layer("soil", xz, dx, dy).toVar();
      // Bare earth on shortcuts, at building walls and in odd patches; blades thin out towards it.
      const thin = max(trodden, smoothstep(0.55, 0.95, around.b.mul(1.4).add(mid.g.sub(0.5).mul(0.5))).mul(0.8), smoothstep(0.66, 0.92, broad.g.mul(0.6).add(mid.g.mul(0.45))).mul(0.62));
      const bare = smoothstep(-0.3, 0.3, thin.sub(0.56).add(earth.a.sub(blades.a).mul(0.7))).toVar();
      const grass = lawnColour(tex, xz).mul(blades.r.mul(2).pow(1.2)).mul(thin.mul(-0.2).add(1));
      const soil = vec3(0.175, 0.14, 0.1).mul(earth.r.mul(2)).mul(broad.r.mul(0.5).add(0.75));
      return {
        colour: mix(grass, soil, bare),
        slopes: mix(blades.gb.sub(0.5).mul(1.1).add(0.5), earth.gb, bare),
        height: mix(blades.a.mul(0.7).add(0.3), earth.a.mul(0.5), bare),
        rough: float(0.95), porous: mix(float(0.45), float(0.9), bare),
      };
    });

    // Soil and pebbles kicked out of the lawn lie along its edge, thinner further out.
    const strewn = smoothstep(0.02, 0.1, fine.a.mul(0.5).add(mid.a.mul(0.3)).add(mid.r.mul(0.25)).sub(0.62).add(smoothstep(-0.3, 0, shore).mul(0.24))).mul(hard).mul(smoothstep(-0.32, -0.2, shore)).toVar();
    colour.assign(mix(colour, vec3(0.16, 0.13, 0.095).mul(fine.g.mul(0.9).add(0.55)), strewn.mul(0.85)));
    height.addAssign(strewn.mul(0.15));

    // Grit and salt left by winter, along gutters and road edges.
    const grit = wear.b.max(isRoad.mul(around.g).mul(0.35)).mul(smoothstep(0.35, 0.75, fine.r.mul(0.6).add(mid.g.mul(0.5)))).toVar();
    colour.assign(mix(colour, vec3(0.24, 0.215, 0.18).mul(fine.a.mul(0.5).add(0.75)), grit.mul(hard).mul(0.7)));

    const bend = vec2(slopes.sub(0.5).mul(2)).toVar();
    const shine = vec3(0).toVar();
    const mirrored = float(0).toVar();

    // --- Water: fills low spots first, soaks a ring around itself, freezes in the cold. ---
    // Pools are few and wide: they need a real dip. A finer edge would break them into chips.
    const basin = around.r.sub(0.5).clamp(-0.3, 0.25).mul(0.8).add(broad.r.mul(0.62)).add(vast.g.mul(0.24)).add(mid.r.mul(0.09)).add(wear.a.mul(0.5)).add(isRoad.mul(0.03)).toVar();
    const waterline = basin.add(shared.wetness.mul(0.2)).sub(0.785).add(height.sub(0.5).mul(-0.022)).sub(lawn.mul(0.24)).sub(isGravel.mul(0.06)).toVar();
    const puddle = smoothstep(0, 0.012, waterline).mul(smoothstep(0.03, 0.2, shared.wetness)).toVar();
    // Drying starts on high grains far from the pools; joints, cracks and shores stay dark longest.
    const shoreline = smoothstep(-0.1, -0.012, waterline.add(fine.g.sub(0.5).mul(0.05))).toVar();
    const dryness = shared.wetness.mul(1.5).sub(0.35).add(basin.sub(0.55).mul(1.1)).add(float(0.55).sub(height).mul(0.5)).add(mid.g.sub(0.5).mul(0.5));
    const damp = smoothstep(0, 0.45, dryness).mul(0.82).max(shoreline.mul(smoothstep(0.02, 0.2, shared.wetness))).mul(wear.r).toVar();
    colour.mulAssign(mix(float(1), mix(float(0.82), float(0.38), porous), damp));
    rough.assign(mix(rough, mix(float(0.35), float(0.5), porous), damp.mul(0.8)));

    // --- Snow: whole on lawns, packed grey on paths, tracks down to the asphalt on roads. ---
    const flakes = tex.layer("snow", xz).toVar();
    const wide = tex.layer("snow", xz.yx.mul(0.23)).toVar();
    const walked = hard.mul(max(isRoad.mul(0.95), isConcrete.mul(0.8), isPaver.mul(0.76), 0.55)).max(wear.g.mul(0.9)).add(trodden.mul(lawn).mul(0.45)).clamp(0, 1).toVar();
    const lying = shared.snowCover.mul(wear.r.mul(1.2).sub(0.2).clamp(0, 1));
    const amount = lying.mul(1.42).sub(walked.mul(0.88)).sub(wheels.mul(hard).mul(0.34)).sub(mid.r.mul(0.32).add(broad.g.mul(0.22)).add(fine.g.mul(0.1))).sub(height.mul(mix(float(0.3), float(0.08), smoothstep(0.02, 0.12, shared.snowDepth)))).toVar();
    const snow = smoothstep(0, 0.13, amount).mul(puddle.mul(local.frozen.oneMinus()).oneMinus()).toVar();
    // Trodden snow is lumpy, thin, and grey with sand.
    const tread = fine.g.sub(0.5).mul(1.6).add(mid.g.sub(0.5));
    const slush = walked.mul(smoothstep(0.2, 0.75, mid.g.mul(0.6).add(fine.r.mul(0.5)).add(shared.wetness.mul(0.25)))).toVar();
    const dirty = slush.mul(0.5).add(walked.mul(0.16)).add(isRoad.mul(0.3).add(wheels.mul(0.25)).mul(hard)).add(wear.b.mul(0.5)).clamp(0, 0.85).toVar();
    const white = SNOW.mul(flakes.r.mul(2)).mul(wide.a.mul(0.08).add(0.95));
    const packed = mix(white, vec3(0.3, 0.27, 0.235).mul(fine.a.mul(0.5).add(0.75)), dirty);
    colour.assign(mix(colour, packed, snow));
    rough.assign(mix(rough, mix(float(0.7), float(0.4), slush.mul(shared.wetness).add(slush.mul(0.35)).clamp(0, 1)), snow));
    // Wind ripples only here and there; elsewhere the cover is soft and nearly flat.
    const windy = smoothstep(0.5, 0.72, broad.g).mul(0.75).add(0.25).toVar();
    const drift = flakes.gb.sub(0.5).mul(0.7).add(wide.gb.sub(0.5).mul(0.5)).mul(windy).add(mid.rg.sub(0.5).mul(0.05)).add(vec2(tread.mul(0.22), fine.r.sub(0.5).mul(0.35)).mul(walked));
    bend.assign(mix(bend, drift, snow));

    // Frost whitens blades and stones that see the open sky.
    const rime = local.frost.mul(smoothstep(0.4, 0.8, height.mul(0.6).add(mid.a.mul(0.35)).add(broad.r.mul(0.2)))).mul(lawn.mul(0.5).add(0.14)).mul(wear.r).mul(snow.oneMinus());
    colour.assign(mix(colour, SNOW, rime));

    // --- The puddle surface itself. ---
    const open = puddle.mul(snow.oneMinus()).toVar();
    If(open.greaterThan(0.003), () => {
      const ice = local.frozen;
      // Wind pushes small ripples along; two copies of the pattern fade in and out so it never stretches.
      const flow = shared.wind.mul(0.05).add(mid.gr.sub(0.5).mul(0.1)).toVar();
      const beat = time.mul(0.55);
      const [p1, p2] = [fract(beat), fract(beat.add(0.5))];
      const w1 = tex.layer("snow", xz.mul(3.1).sub(flow.mul(p1).mul(5)), dx.mul(3.1), dy.mul(3.1)).gb;
      const w2 = tex.layer("snow", xz.yx.mul(2.7).sub(flow.mul(p2).mul(5)).add(3.3), dx.yx.mul(2.7), dy.yx.mul(2.7)).gb;
      const breeze = smoothstep(0.5, 9, shared.wind.length()).mul(0.34).add(0.03);
      const ripple = mix(w1, w2, p1.sub(0.5).abs().mul(2)).sub(0.5).mul(breeze).toVar();
      ripple.addAssign(raindrops(xz, dx, dy).mul(local.rain));
      const frozenBend = slopes.sub(0.5).mul(0.25).add(wide.gb.sub(0.5).mul(0.3));
      const surface = mix(ripple, frozenBend, ice).toVar();
      const fractures = tex.layer("masks", xz.mul(1.9), dx.mul(1.9), dy.mul(1.9)).b;
      // Shallow water shows the ground through it; deeper water is brown with silt.
      const deep = smoothstep(0, 0.16, waterline).toVar();
      const under = mix(colour.mul(0.72), vec3(0.036, 0.034, 0.028), deep.mul(0.75));
      const sheet = mix(vec3(0.2, 0.235, 0.26), vec3(0.45, 0.49, 0.52), smoothstep(0.35, 0.8, mid.g)).mul(fractures.mul(0.5).add(0.85));
      colour.assign(mix(colour, mix(under, mix(under, sheet, 0.55), ice), open));
      rough.assign(mix(rough, mix(float(0.05), mid.r.mul(0.25).add(0.1), ice), open));
      bend.assign(mix(bend, surface, open));

      if (mirror) {
        // The mirror picture replaces the sky reflection wherever something stands in it.
        const facing = positionViewDirection.dot(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz).clamp(0, 1);
        const fresnel = facing.oneMinus().pow(5).mul(0.98).add(0.02);
        const seen = mirror.sample(mirror.uvNode!.add(surface.mul(0.09).div(away.mul(0.12).add(1)))) as unknown as Node<"vec4">;
        const near = smoothstep(90, 45, away).mul(mirrorOn).mul(open).toVar();
        mirrored.assign(seen.a.mul(near));
        shine.assign(seen.rgb.mul(seen.a).mul(fresnel).mul(near).mul(mix(float(1), float(0.45), ice)));
      }
    });

    const n = vec3(plain.x.add(bend.x), plain.y, plain.z.add(bend.y)).normalize();
    out.normal.assign(cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize());
    out.rough.assign(rough.clamp(0.04, 1));
    out.metal.assign(0);
    out.open.assign(wear.r.mul(0.25).add(0.75).mul(mix(height.mul(0.35).add(0.65), float(1), snow.max(open))));
    out.glow.assign(shine);
    // Blades shade each other, so a lawn hardly mirrors the sky; without this it turns grey a few metres away.
    out.gloss.assign(mirrored.oneMinus().mul(mix(float(1), float(0.12), lawn.mul(snow.oneMinus()).mul(open.oneMinus()).mul(damp.mul(-0.5).add(1)))));
    out.scatter.assign(vec4(vec3(0.5, 0.7, 1).mul(snow).mul(0.55), 0));
    return colour.clamp(0.012, 0.85);
  })();

  const material = connect(new SurfaceMaterial(), colourNode, { glow: true, scatter: true });
  material.specularIntensityNode = out.gloss;
  return {
    material,
    mirror: {
      place(y, on) {
        mirrorOn.value = on && mirror ? 1 : 0;
        mirror?.target.position.setY(y);
        mirror?.target.updateMatrixWorld();
      },
    },
  };
}

/** Shifts `coord` along the line of sight so stones and joints have real depth near the viewer. */
function relief(tex: Sampler, layer: "paver" | "gravel", coord: V2, dx: V2, dy: V2, away: F, depth: number, turn: (v: V2) => V2): void {
  If(away.lessThan(9), () => {
    const view = positionViewDirection.transformDirection(cameraViewMatrix.transpose() as never) as unknown as V3;
    const steps = 8;
    const drop = turn(view.xz).div(view.y.max(0.2)).mul(depth / steps).mul(smoothstep(9, 4, away)).negate().toVar();
    const line = float(1).toVar();
    Loop(steps, () => {
      If(tex.layer(layer, coord, dx, dy).a.greaterThanEqual(line), () => { Break(); });
      (coord as V2 & { addAssign(v: V2): void }).addAssign(drop);
      line.subAssign(1 / steps);
    });
  });
}

/** Rings spreading from falling drops, as surface slopes. */
function raindrops(xz: V2, dx: V2, dy: V2): V2 {
  const total = vec2(0).toVar();
  const reach = smoothstep(0.03, 0.008, dx.length().max(dy.length()));
  for (const [size, shift] of [[0.21, 0], [0.33, 11.7]] as const) {
    const p = xz.div(size).add(shift);
    const id = floor(p);
    const luck = hash(id.x.add(id.y.mul(229)).add(60000));
    const beat = fract(time.mul(0.9).add(luck));
    const centre = vec2(fract(luck.mul(13.3)), fract(luck.mul(37.7))).mul(0.4).add(0.3);
    const d = fract(p).sub(centre);
    const r = d.length();
    const ring = sin(r.sub(beat.mul(0.45)).mul(62)).mul(smoothstep(0.07, 0, r.sub(beat.mul(0.45)).abs())).mul(beat.oneMinus());
    total.addAssign(d.div(r.max(0.01)).mul(ring).mul(0.35));
  }
  return total.mul(reach);
}
