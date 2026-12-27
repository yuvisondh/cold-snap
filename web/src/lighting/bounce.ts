import { CustomBlending, OneFactor, Vector3, type WebGPURenderer } from "three/webgpu";
import { Break, float, floor, Fn, fract, If, Loop, luminance, max, mix, select, texture, uv, vec2, vec3, vec4 } from "three/tsl";
import { shared } from "../world/shared";
import { mapUv, type CampusMap } from "./campus";
import type { Cover } from "./cover";
import { aside, Pass, perFrame, swappable, target, type Float, type Vec2, type Vec3, type Vec4 } from "./gpu";
import type { Lamps } from "./lamps";
import type { SkyView } from "./sky";

/** Metres between probes, and their heights above the ground. */
const GAP = 4;
const HEIGHTS = [1, 4.5, 13, 32] as const;
const BASE = float(0);
/** Directions in one full look around. */
const LOOKS = 64;

/**
 * Light that has already hit something: sky seen between buildings, sun thrown back by snow and walls. A grid of probes
 * looks around over the campus height map, one direction per frame, and lights itself from its own last result, so light
 * bounces on. A baked version only has to offer the same `at`.
 */
export class Bounce {
  // The part of campus with places to walk, and room around it.
  private readonly cols = 408;
  private readonly rows = 218;
  private readonly corner = vec2(-1120, -430);
  private readonly seen;
  private readonly adding;
  private readonly shown;
  private readonly direction = perFrame(new Vector3());
  private readonly started = perFrame(0);
  private readonly lookPass: Pass;
  private readonly addPass: Pass;
  private readonly showPass: Pass;
  private readonly shownMap;
  private look = 0;
  /** How many full looks are still needed until the light has settled. */
  private owed = 3;

  constructor(private readonly campus: CampusMap, private readonly cover: Cover, private readonly sky: SkyView, private readonly lamps: Lamps) {
    const { cols, rows } = this;
    this.seen = target("probe look", cols * 2, rows * 2);
    this.adding = target("probes next", cols * 3, rows * 4);
    this.shown = target("probes", cols * 3, rows * 4);
    this.shownMap = swappable(this.shown.texture);

    this.lookPass = new Pass("probe look", this.lookAround());
    this.addPass = new Pass("probe add", this.add());
    Object.assign(this.addPass.material, { blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, transparent: true });
    this.showPass = new Pass("probe show", this.fill());
  }

  /** What a probe sees in this frame's direction: colour, and whether the probe stands in the open at all. */
  private lookAround() {
    const { cols, rows, campus } = this;
    return Fn(() => {
      const quarter = floor(uv().mul(2));
      const layer = quarter.x.add(quarter.y.mul(2)).toVar();
      const cell = floor(fract(uv().mul(2)).mul(vec2(cols, rows))).add(0.5);
      const xz = this.corner.add(cell.mul(GAP)).toVar();
      const spot = campus.map.sample(mapUv(xz)).level(BASE).toVar();
      const height = select(layer.lessThan(0.5), HEIGHTS[0], select(layer.lessThan(1.5), HEIGHTS[1], select(layer.lessThan(2.5), HEIGHTS[2], HEIGHTS[3])));
      const eye = vec3(xz.x, spot.a.add(height), xz.y).toVar();
      // A probe right against a wall would call its whole surroundings dark, so it stands aside for the next one out.
      const crowd = spot.b.toVar();
      for (const [x, z] of [[-1.7, 0], [1.7, 0], [0, -1.7], [0, 1.7]] as const) crowd.assign(crowd.max(campus.map.sample(mapUv(xz.add(vec2(x, z)))).level(BASE).b));
      const open = crowd.lessThan(eye.y.add(0.3)).select(1, 0).toVar();
      const d = this.direction;
      const colour = vec3(0).toVar();
      If(open.greaterThan(0.5), () => {
        colour.assign(this.sky.soft(d, float(0.62)));
        // Steps grow with distance, uneven from probe to probe so that no rings appear.
        const travelled = fract(cell.x.mul(0.7548).add(cell.y.mul(0.5698))).mul(0.5).add(1).toVar();
        const before = vec3(eye).toVar();
        Loop(16, () => {
          const p = eye.add(d.mul(travelled)).toVar();
          const under = campus.map.sample(mapUv(p.xz)).level(BASE).toVar();
          const roof = this.cover.above(p.xz as unknown as Vec2).toVar();
          If(p.y.greaterThan(roof).and(before.y.lessThan(roof)), () => {
            // The underside of a canopy sends back what the ground below it gives.
            const below = vec3(p.x, roof.sub(0.5), p.z);
            colour.assign(mix(this.open(vec3(0, -1, 0)).mul(0.3), this.at(below, vec3(0, -1, 0)).rgb, this.started).mul(0.4 / Math.PI));
            Break();
          });
          before.assign(p);
          If(p.y.lessThan(under.b), () => {
            colour.assign(this.surface(eye.add(d.mul(travelled.mul(0.8))), p, under, d));
            Break();
          });
          travelled.mulAssign(1.36);
        });
      });
      return vec4(colour.min(20).mul(open), open);
    })();
  }

  /** Light leaving whatever a ray struck. Low things are ground, tall things are walls. */
  private surface(before: Vec3, p: Vec3, under: Vec4, d: Vec3): Vec3 {
    const wall = under.b.sub(max(p.y, under.a)).greaterThan(1.2).toVar();
    const paved = this.campus.plan.sample(mapUv(p.xz)).level(BASE).b;
    const lawn = mix(vec3(0.2, 0.165, 0.09), vec3(0.12, 0.185, 0.05), shared.leaves);
    const bare = mix(lawn, vec3(0.27, 0.265, 0.255), paved);
    const ground = mix(bare, vec3(0.74, 0.76, 0.8), shared.snowCover.mul(paved.mul(-0.45).add(1)));
    const normal = select(wall, vec3(d.x.negate(), 0, d.z.negate()).add(vec3(0, 0.0001, 0)).normalize(), vec3(0, 1, 0)).toVar();
    const albedo = select(wall, vec3(0.36, 0.32, 0.27), ground);
    const place = vec3(before.x, max(before.y, under.a.add(0.3)), before.z).toVar();
    const sun = shared.sunColour.mul(this.campus.sunAt(place)).mul(normal.dot(shared.sunDirection).max(0));
    const around = mix(this.open(normal).mul(0.5), this.at(place, normal).rgb, this.started);
    const windows = vec3(1, 0.78, 0.55).mul(shared.night.mul(select(wall, 0.012, 0)));
    const pools = this.lamps.onGround(p.xz).mul(select(wall, 0.35, 1));
    return albedo.mul(sun.add(around).add(pools)).div(Math.PI).add(windows) as unknown as Vec3;
  }

  private add() {
    return Fn(() => {
      const at = uv().mul(vec2(3, 4));
      const block = floor(at.x);
      const layer = floor(at.y);
      const quarter = vec2(layer.mod(2), floor(layer.div(2)));
      const seen = texture(this.seen.texture).sample(fract(at).add(quarter).div(2)).level(BASE).toVar();
      const light = seen.rgb.div(LOOKS);
      const d = this.direction;
      const grey = luminance(light);
      return select(block.lessThan(0.5), vec4(light, seen.a.div(LOOKS)), select(block.lessThan(1.5), vec4(light.mul(d.y), grey.mul(d.x)), vec4(grey.mul(d.z), 0, 0, 0)));
    })();
  }

  /** Probes inside walls take a faint copy of their neighbours, so that a surface always finds something to read. */
  private fill() {
    const next = texture(this.adding.texture);
    return Fn(() => {
      const own = next.sample(uv()).level(BASE).toVar();
      const block = floor(uv().x.mul(3));
      const dot = vec2(1 / (this.cols * 3), 1 / (this.rows * 4));
      const valid = next.sample(vec2(fract(uv().x.mul(3)).div(3), uv().y)).level(BASE).a;
      If(valid.lessThan(0.5), () => {
        for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
          const place = uv().add(dot.mul(vec2(x, y)));
          // A neighbour must belong to the same block of the atlas.
          own.addAssign(next.sample(place).level(BASE).mul(select(floor(place.x.mul(3)).equal(block), 0.004, 0)));
        }
      });
      // The last block has room to spare: whether a low roof hides the probes above from the ones below.
      const xz = this.corner.add(vec2(fract(uv().x.mul(3)).mul(this.cols), fract(uv().y.mul(4)).mul(this.rows)).mul(GAP));
      const headroom = this.cover.above(xz as unknown as Vec2).sub(this.campus.map.sample(mapUv(xz)).level(BASE).a);
      own.g.assign(select(block.greaterThan(1.5), headroom.lessThan(HEIGHTS[1] + 0.7).select(1, 0), own.g));
      return own;
    })();
  }

  /** Light on a surface under an open sky: more from the bright side of the sky, less from the dark one. */
  private open(normal: Vec3): Vec3 {
    const even = mix(shared.groundLight, shared.skyLight, normal.y.mul(0.5).add(0.5));
    return mix(even, this.sky.soft(normal, float(1.1)).mul(Math.PI), 0.6) as unknown as Vec3;
  }

  /** Bounced and sky light arriving on a surface (rgb), and that light as a share of an open field's (a). */
  at(place: Vec3, normal: Vec3): Vec4 {
    const { cols, rows, campus } = this;
    return Fn(() => {
      const p = place.add(normal.mul(2)).toVar();
      const grid = p.xz.sub(this.corner).div(GAP).toVar();
      const inside = grid.min(vec2(cols, rows).sub(grid)).toVar();
      const h = p.y.sub(campus.map.sample(mapUv(p.xz)).level(BASE).a).max(0).toVar();
      const share = inside.x.min(inside.y).div(8).saturate().mul(float(1).sub(h.sub(HEIGHTS[3]).div(24)).saturate()).toVar();
      const free = this.open(normal).toVar();
      const result = vec3(0).toVar();
      result.assign(free);
      If(share.greaterThan(0), () => {
        const level = select(h.lessThan(HEIGHTS[1]), h.sub(HEIGHTS[0]).div(HEIGHTS[1] - HEIGHTS[0]), select(h.lessThan(HEIGHTS[2]), h.sub(HEIGHTS[1]).div(HEIGHTS[2] - HEIGHTS[1]).add(1), h.sub(HEIGHTS[2]).div(HEIGHTS[3] - HEIGHTS[2]).add(2))).clamp(0, 2.999).toVar();
        const spot = grid.clamp(vec2(0.5), vec2(cols - 0.5, rows - 0.5)).toVar();
        const read = (block: number, layer: Float) =>
          this.shownMap.sample(vec2(spot.x.add(block * cols).div(cols * 3), spot.y.add(layer.mul(rows)).div(rows * 4))).level(BASE);
        If(level.lessThan(1), () => {
          level.mulAssign(read(2, float(0)).g.oneMinus());
        });
        const [low, up] = [floor(level).toVar(), fract(level).toVar()];
        const block = (i: number) => mix(read(i, low), read(i, low.add(1)), up);
        const [a, b, c] = [block(0).toVar(), block(1).toVar(), block(2).toVar()];
        const known = a.a.max(1e-5);
        const flat = a.rgb.div(known).toVar();
        const grey = luminance(flat).max(1e-5);
        // Up and down keep their colours, blue sky against warm ground. Sideways only the strength changes.
        const side = b.a.mul(normal.x).add(c.r.mul(normal.z)).div(known).mul(2).div(grey);
        const lit = flat.mul(side.add(1).max(0.2)).add(b.rgb.div(known).mul(normal.y).mul(2)).max(flat.mul(0.12)).mul(Math.PI);
        result.assign(mix(free, mix(free.mul(0.35), lit, a.a.mul(400).saturate()), share.mul(this.started)));
      });
      return vec4(result, luminance(result).div(luminance(free).max(1e-5)));
    })() as unknown as Vec4;
  }

  /** The light has changed: look around again. `far` when it changed a lot. */
  refresh(far: boolean): void {
    this.owed = Math.max(this.owed, far ? 3 : 1);
  }

  /** Looks in the next few directions. */
  update(renderer: WebGPURenderer, looks: number): void {
    aside(renderer, () => {
      for (let i = 0; i < looks && this.owed > 0; i++) {
        // Evenly spread directions, visited in a scattered order.
        const k = (this.look * 37) % LOOKS;
        const y = 1 - (2 * k + 1) / LOOKS;
        const r = Math.sqrt(1 - y * y);
        this.direction.value.set(Math.cos(k * 2.39996) * r, y, Math.sin(k * 2.39996) * r);
        this.lookPass.run(renderer, this.seen);
        this.addPass.run(renderer, this.adding, this.look > 0);
        if (++this.look < LOOKS) continue;
        this.look = 0;
        this.showPass.run(renderer, this.shown);
        this.started.value = 1;
        this.owed--;
      }
    });
  }

  dispose(): void {
    for (const each of [this.seen, this.adding, this.shown]) each.dispose();
  }
}
