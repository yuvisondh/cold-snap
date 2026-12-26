import { ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, NearestFilter, RGBAFormat } from "three/webgpu";
import { Break, cameraViewMatrix, float, floor, Fn, If, int, ivec2, Loop, mix, smoothstep, texture, vec2, vec4 } from "three/tsl";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { mapUv, type CampusMap } from "./campus";
import { perFrame, type Float, type Vec2, type Vec3 } from "./gpu";

type Lamp = World["lamps"][number];

/** Same ground as the light probes, in finder squares of 16 m and glow squares of 4 m. */
const WEST = -1120;
const NORTH = -430;
const SQUARE = 16;
const [COLS, ROWS] = [98, 55];
const FINE = 4;
const [WIDE, DEEP] = [390, 218];
/** The most lamps one surface answers to, and how far a lamp reaches. */
const MOST = 6;
const REACH = 34;

/**
 * Lamp light. Hundreds of lamps stand on campus but only a few reach any one place, so each square of ground keeps a
 * list of its nearest. A second, blurred map of light on the ground serves bounce light, far views and small devices.
 */
export class Lamps {
  private readonly list = map(COLS * MOST, ROWS * 2, false);
  private readonly glow = map(WIDE, DEEP, true);
  private readonly on = perFrame(0);
  private known = 0;

  constructor(private readonly campus: CampusMap, private readonly near: boolean) {}

  /** Lamps arrive while the world loads, so the lists follow their number. */
  update({ lamps }: World): void {
    if (lamps.length === this.known) return;
    this.known = lamps.length;
    this.on.value = lamps.length ? 1 : 0;
    this.sort(lamps);
  }

  private sort(lamps: Lamp[]): void {
    const list = (this.list.value.image as { data: Uint16Array }).data;
    const glow = (this.glow.value.image as { data: Uint16Array }).data;
    list.fill(0);
    const light = new Float32Array(WIDE * DEEP * 3);
    const squares: { lamp: Lamp; pull: number }[][] = Array.from({ length: COLS * ROWS }, () => []);
    for (const lamp of lamps) {
      const strength = Math.max(...lamp.colour);
      const [cx, cz] = [(lamp.x - WEST) / SQUARE, (lamp.z - NORTH) / SQUARE];
      const span = REACH / SQUARE + 0.75;
      for (let r = Math.max(0, Math.floor(cz - span)); r <= Math.min(ROWS - 1, cz + span); r++) {
        for (let c = Math.max(0, Math.floor(cx - span)); c <= Math.min(COLS - 1, cx + span); c++) {
          const away = Math.hypot(c + 0.5 - cx, r + 0.5 - cz);
          if (away < span) squares[r * COLS + c]!.push({ lamp, pull: strength / ((away * SQUARE) ** 2 + 60) });
        }
      }
      // Lamps hang about 5 m up; what matters here is only the pool of light under each.
      const [gx, gz] = [(lamp.x - WEST) / FINE, (lamp.z - NORTH) / FINE];
      for (let r = Math.max(0, Math.floor(gz - 8)); r <= Math.min(DEEP - 1, gz + 8); r++) {
        for (let c = Math.max(0, Math.floor(gx - 8)); c <= Math.min(WIDE - 1, gx + 8); c++) {
          const d2 = ((c + 0.5 - gx) ** 2 + (r + 0.5 - gz) ** 2) * FINE * FINE;
          const height = 5.5;
          const arriving = height / (d2 + height * height + FINE) ** 1.5 * Math.max(1 - d2 / REACH ** 2, 0);
          for (let k = 0; k < 3; k++) light[(r * WIDE + c) * 3 + k]! += lamp.colour[k]! * arriving;
        }
      }
    }
    squares.forEach((found, i) => {
      const [c, r] = [i % COLS, Math.floor(i / COLS)];
      found.sort((a, b) => b.pull - a.pull);
      found.slice(0, MOST).forEach(({ lamp }, k) => {
        const at = (r * 2 * COLS * MOST + c * MOST + k) * 4;
        // Kept as steps from the square's middle: small numbers stay exact in half precision.
        const place = [lamp.x - WEST - (c + 0.5) * SQUARE, lamp.y, lamp.z - NORTH - (r + 0.5) * SQUARE, 1];
        place.forEach((value, j) => (list[at + j] = DataUtils.toHalfFloat(value)));
        lamp.colour.forEach((value, j) => (list[at + COLS * MOST * 4 + j] = DataUtils.toHalfFloat(value)));
      });
    });
    for (let i = 0; i < WIDE * DEEP; i++) for (let k = 0; k < 3; k++) glow[i * 4 + k] = DataUtils.toHalfFloat(light[i * 3 + k]!);
    this.list.value.needsUpdate = this.glow.value.needsUpdate = true;
  }

  /** Lamp light arriving on the ground, blurred. */
  onGround(xz: Vec2): Vec3 {
    const spot = xz.sub(vec2(WEST, NORTH)).div(vec2(WIDE * FINE, DEEP * FINE));
    return this.glow.sample(spot).level(float(0)).rgb.mul(shared.night) as unknown as Vec3;
  }

  /** Adds each near lamp to a surface as a real light, highlights included. */
  shine(place: Vec3, normal: Vec3, add: (toLamp: Vec3, colour: Vec3) => void, flat: (light: Vec3) => void): void {
    (Fn as unknown as (run: () => void, type: string) => () => void)(() => {
      If(shared.night.mul(this.on).greaterThan(0.01), () => {
        const square = floor(place.xz.sub(vec2(WEST, NORTH)).div(SQUARE)).toVar();
        const away = (cameraViewMatrix.mul(vec4(place, 1)) as unknown as Vec3).z.negate();
        const known = square.x.greaterThanEqual(0).and(square.y.greaterThanEqual(0)).and(square.x.lessThan(COLS)).and(square.y.lessThan(ROWS));
        // Far off, the blurred map is enough: it fades in where the single lamps fade out.
        const single = this.near ? smoothstep(170, 120, away).toVar() : float(0);
        const pool = this.onGround(place.xz).mul(normal.y.mul(0.6).add(0.4).max(0));
        const above = place.y.sub(this.campus.map.sample(mapUv(place.xz)).level(float(0)).a);
        flat(pool.mul(smoothstep(7, 2, above)).mul(single.oneMinus()) as unknown as Vec3);
        if (!this.near) return;
        If(known.and(single.greaterThan(0)), () => {
          Loop({ start: 0, end: MOST, type: "int", condition: "<" }, ({ i }) => {
            const at = ivec2(int(square.x).mul(MOST).add(i), int(square.y).mul(2));
            const lamp = this.list.load(at).toVar();
            If(lamp.a.lessThan(0.5), () => Break());
            const source = lamp.xyz.add(vec4(square.x.add(0.5).mul(SQUARE).add(WEST), 0, square.y.add(0.5).mul(SQUARE).add(NORTH), 0).xyz).toVar();
            const way = source.sub(place).toVar();
            const d2 = way.dot(way).max(0.05).toVar();
            const d = d2.sqrt().toVar();
            const to = way.div(d).toVar();
            const facing = to.dot(normal).toVar();
            If(d.lessThan(REACH).and(facing.greaterThan(0)), () => {
              const colour = this.list.load(at.add(ivec2(0, 1))).rgb;
              const edge = d2.div(REACH * REACH);
              const fade = edge.mul(edge).oneMinus();
              // Lamp heads throw their light down and out, hardly up.
              const down = mix(float(0.12), float(1), smoothstep(-0.15, 0.2, to.y));
              // A building in between, seen on the height map, blocks the way.
              const wall = (share: number): Float => {
                const p = mix(place.add(normal.mul(1.2)), source, share);
                return smoothstep(1, -0.5, this.campus.map.sample(mapUv(p.xz)).level(float(0)).b.sub(p.y)) as unknown as Float;
              };
              const clear = wall(0.35).mul(wall(0.65));
              add(to.transformDirection(cameraViewMatrix) as unknown as Vec3, colour.mul(shared.night.mul(single).mul(down).mul(clear).mul(fade.mul(fade)).div(d2)) as unknown as Vec3);
            });
          });
        });
      });
    }, "void")();
  }

  dispose(): void {
    this.list.value.dispose();
    this.glow.value.dispose();
  }
}

function map(width: number, height: number, soft: boolean) {
  const made = new DataTexture(new Uint16Array(width * height * 4), width, height, RGBAFormat, HalfFloatType);
  made.minFilter = made.magFilter = soft ? LinearFilter : NearestFilter;
  made.wrapS = made.wrapT = ClampToEdgeWrapping;
  made.needsUpdate = true;
  return texture(made);
}
