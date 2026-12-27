import { ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, RGFormat, Vector2, type WebGPURenderer } from "three/webgpu";
import { Fn, int, max, mix, smoothstep, texture, uv, vec2, vec4 } from "three/tsl";
import { buildingGeometry } from "../world/buildings";
import { chipOnly } from "../world/upload";
import { CAMPUS, type World } from "../world/world";
import { Pass, perFrame, swappable, target, type Float, type Vec2, type Vec3 } from "./gpu";

/** Metres per cell of the campus height map. */
const CELL = 2;
export const COLS = (CAMPUS.maxX - CAMPUS.minX) / CELL;
export const ROWS = (CAMPUS.maxZ - CAMPUS.minZ) / CELL;
const SIZE = vec2(CAMPUS.maxX - CAMPUS.minX, CAMPUS.maxZ - CAMPUS.minZ);

/** Ground and roof heights per cell, and how much of the cell is paved. */
export interface Heights {
  ground: Float32Array;
  top: Float32Array;
  paved: Float32Array;
}

export function measure({ terrain, buildings, ground: kinds }: Pick<World, "terrain" | "buildings" | "ground">): Heights {
  const ground = new Float32Array(COLS * ROWS);
  const paved = new Float32Array(COLS * ROWS);
  for (let r = 0, i = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++, i++) {
      const [x, z] = [CAMPUS.minX + (c + 0.5) * CELL, CAMPUS.minZ + (r + 0.5) * CELL];
      ground[i] = terrain.heightAt(x, z);
      paved[i] = kinds.kindAt(x, z) === "grass" ? 0 : 1;
    }
  }
  const top = ground.slice();
  const geometry = buildingGeometry(buildings);
  raise(top, geometry.getAttribute("position").array as Float32Array);
  geometry.dispose();
  return { ground, top, paved };
}

/** Lifts every cell whose centre lies under a triangle to the height of that triangle. Vertical walls cover no centre. */
export function raise(top: Float32Array, p: ArrayLike<number>): void {
  for (let i = 0; i < p.length; i += 9) {
    const [ax, ay, az] = [(p[i]! - CAMPUS.minX) / CELL - 0.5, p[i + 1]!, (p[i + 2]! - CAMPUS.minZ) / CELL - 0.5];
    const [bx, by, bz] = [(p[i + 3]! - CAMPUS.minX) / CELL - 0.5, p[i + 4]!, (p[i + 5]! - CAMPUS.minZ) / CELL - 0.5];
    const [cx, cy, cz] = [(p[i + 6]! - CAMPUS.minX) / CELL - 0.5, p[i + 7]!, (p[i + 8]! - CAMPUS.minZ) / CELL - 0.5];
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-6) continue;
    const [left, right] = [Math.max(0, Math.ceil(Math.min(ax, bx, cx))), Math.min(COLS - 1, Math.floor(Math.max(ax, bx, cx)))];
    const [north, south] = [Math.max(0, Math.ceil(Math.min(az, bz, cz))), Math.min(ROWS - 1, Math.floor(Math.max(az, bz, cz)))];
    for (let r = north; r <= south; r++) {
      for (let c = left; c <= right; c++) {
        const v = ((c - ax) * (cz - az) - (cx - ax) * (r - az)) / area;
        const w = ((bx - ax) * (r - az) - (c - ax) * (bz - az)) / area;
        if (v < 0 || w < 0 || v + w > 1) continue;
        const height = ay + (by - ay) * v + (cy - ay) * w;
        const at = r * COLS + c;
        if (height > top[at]!) top[at] = height;
      }
    }
  }
}

/** Where a world position falls on the campus maps. */
export const mapUv = (xz: Vec2): Vec2 => xz.sub(vec2(CAMPUS.minX, CAMPUS.minZ)).div(SIZE);

/**
 * The campus from above, for everything that has to be cheap and work at any distance: far shadows, sun beams, bounce
 * light and reflections. One texture: red and green are the heights above which the sun is half hidden and fully
 * visible, blue is the roof or ground height, alpha the ground height.
 */
export class CampusMap {
  private readonly heights: DataTexture;
  private readonly made = target("campus map", COLS, ROWS);
  private readonly work = ["a", "b"].map((name) => target(`sun height ${name}`, COLS, ROWS, { format: RGFormat }));
  private readonly source;
  private readonly stride = perFrame(new Vector2());
  private readonly drop = perFrame(new Vector2());
  private readonly begin: Pass;
  private readonly double: Pass;
  private readonly finish: Pass;
  readonly map = texture(this.made.texture);
  /** Red: ground height, green: top height, blue: share of the cell that is paved. */
  readonly plan;

  constructor(world: World) {
    const { ground, top, paved } = measure(world);
    const data = new Uint16Array(COLS * ROWS * 4);
    for (let i = 0; i < ground.length; i++) {
      data[i * 4] = DataUtils.toHalfFloat(ground[i]!);
      data[i * 4 + 1] = DataUtils.toHalfFloat(top[i]!);
      data[i * 4 + 2] = DataUtils.toHalfFloat(paved[i]!);
      data[i * 4 + 3] = DataUtils.toHalfFloat(1);
    }
    const heights = (this.heights = chipOnly(new DataTexture(data, COLS, ROWS, RGBAFormat, HalfFloatType)));
    heights.magFilter = heights.minFilter = LinearFilter;
    heights.wrapS = heights.wrapT = ClampToEdgeWrapping;
    heights.needsUpdate = true;
    this.plan = texture(heights);

    // Each pass doubles how far towards the sun a cell has looked: nine passes reach a kilometre.
    this.source = swappable(this.work[0]!.texture);
    const behind = Fn(([place]: [Vec2]) => this.plan.sample(place.add(this.stride)).g);
    this.begin = new Pass("sun height begin", vec4(vec2(behind(uv())).sub(this.drop), 0, 1));
    this.double = new Pass("sun height double", vec4(max(this.source.sample(uv()).rg, this.source.sample(uv().add(this.stride)).rg.sub(this.drop)), 0, 1));
    this.finish = new Pass("campus map finish", vec4(this.source.sample(uv()).rg, this.plan.sample(uv()).gr));
  }

  /** Works out which heights the sun reaches. Call when it has moved. */
  shine(renderer: WebGPURenderer, sun: readonly number[]): void {
    const flat = Math.hypot(sun[0]!, sun[2]!) || 1e-6;
    const height = Math.atan2(sun[1]!, flat);
    // The sun is wider than a point: its top edge clears a roof before its bottom edge does.
    const [upper, lower] = [Math.tan(Math.max(height + 0.008, 0.004)), Math.tan(Math.max(height - 0.008, 0.002))];
    const reach = (cells: number) => {
      this.stride.value.set(((sun[0]! / flat) * cells) / COLS, ((sun[2]! / flat) * cells) / ROWS);
      this.drop.value.set(cells * CELL * upper, cells * CELL * lower);
    };
    reach(1.5);
    this.begin.run(renderer, this.work[0]!);
    for (let k = 0; k < 9; k++) {
      reach(2 ** k);
      this.source.value = this.work[k % 2]!.texture;
      this.double.run(renderer, this.work[(k + 1) % 2]!);
    }
    this.source.value = this.work[1]!.texture;
    this.finish.run(renderer, this.made);
  }

  /** Share of the sun visible from a world position, 0 to 1. Leave about 2.5 m between the position and any wall. */
  readonly sunAt = Fn(([place]: [Vec3]): Float => {
    const edge = this.map.sample(mapUv(place.xz)).level(int(0));
    const lit = place.y.add(0.4).sub(edge.r).div(edge.g.sub(edge.r).add(0.3)).saturate();
    // Beyond the map nothing is known, so nothing is shaded.
    const rim = mapUv(place.xz).sub(0.5).abs();
    return mix(lit, 1, smoothstep(0.47, 0.5, max(rim.x, rim.y)));
  }) as unknown as (place: Vec3) => Float;

  dispose(): void {
    this.heights.dispose();
    for (const each of [this.made, ...this.work]) each.dispose();
  }
}
