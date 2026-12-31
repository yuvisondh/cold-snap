import {
  BufferAttribute, BufferGeometry, DataTexture, DataUtils, FloatType, HalfFloatType, Mesh, NearestFilter, LinearFilter, RedFormat, RepeatWrapping, RGBAFormat,
  UnsignedByteType, Vector2, Vector3, Vector4, type MeshStandardNodeMaterial, type Node, type NodeMaterial,
} from "three/webgpu";
import {
  abs, attribute, clamp, float, floor, Fn, hash, If, int, ivec2, Loop, max, min, mix, normalLocal, positionPrevious, positionWorld, select, sin, smoothstep, sqrt, step, texture,
  textureLoad, uniform, uniformArray, vec2, vec3, vec4, varying,
} from "three/tsl";
import { shared } from "../world/shared";
import { CAMPUS, type World } from "../world/world";
import { DEEP, DIP, DIP_REACH, Heights, HIDE, HILLS, LIP, NOISE, NOISE_CELL, RAMP_REACH, RISE, RISE_REACH, SHOULDER, TILE, TRAIL, WALL, WIND, WINDOW } from "./heights";
import { sectorOf, SECTORS, sectorsSeen } from "./sectors";

type Float = Node<"float">;
type V2 = Node<"vec2">;
type V4 = Node<"vec4">;

/** Direction of all bands of dark pavers, from +x towards +z. */
const BANDS = (150.2 * Math.PI) / 180;
/** The round plaza in front of Science A: dark pavers without bands inside a pale concrete rim, as in photographs of about 2015. */
const PLAZA = { at: [96.4, -94.2] as const, radius: 9.5, rim: 0.3 };

/** As many walls beside sunken ways as the ground mesh follows at a time. */
const WALLS = 24;

/** Rings of ever larger cells around the camera. Each ring is `CELLS` cells wide. */
const CELLS = 128;

/**
 * The ground is one set of square rings centred on the camera, placed by the graphics card from
 * the same numbers the processor uses (see heights.ts). Vertices near a curb slide onto the curb
 * line, so the level changes exactly under the curb stones. Those near the walls of sunken ways slide into the wall.
 */
export function createGround(world: World, heights: Heights, frame: { x: number; z: number; cell: number }, tracks: [number, number, number, number][], fronts: [number, number, number, number][]) {
  const phone = world.tier === "phone";
  const cells = phone ? CELLS / 2 : CELLS;
  const first = phone ? 0.25 : 0.125;
  const rings = phone ? 8 : 9;

  const grid = new DataTexture(heights.grid, heights.cols, heights.rows, RedFormat, FloatType);
  grid.minFilter = grid.magFilter = NearestFilter;
  grid.needsUpdate = true;
  const noise = new DataTexture(heights.noise, NOISE, NOISE, RGBAFormat, UnsignedByteType);
  noise.wrapS = noise.wrapT = RepeatWrapping;
  noise.minFilter = noise.magFilter = LinearFilter;
  noise.needsUpdate = true;
  const across = (WINDOW / TILE) * heights.size;
  // Metres as half floats: road level, cleared area, wall (negative) or hole (positive), curb.
  const near = new DataTexture(new Uint16Array(across * across * 4), across, across, RGBAFormat, HalfFloatType);
  near.needsUpdate = true;
  near.wrapS = near.wrapT = RepeatWrapping;
  near.minFilter = near.magFilter = LinearFilter;

  const centre = uniform(new Vector2());
  const grow = uniform(1);
  const eye = uniform(new Vector2());

  const ease = (t: Float) => smoothstep(0, 1, t) as unknown as Float;

  /** B-spline height (x) and its slope along x and z (y, z), easing into hills beyond the City's grid. */
  const base = Fn(([p]: [V2]) => {
    const uv = p.sub(vec2(frame.x, frame.z)).div(frame.cell).toVar();
    const corner = uv.floor().toVar();
    const t = uv.sub(corner).toVar();
    const s = t.oneMinus().toVar();
    const w = [
      s.mul(s).mul(s).div(6),
      t.mul(t).mul(t.mul(3).sub(6)).add(4).div(6),
      s.mul(s).mul(s.mul(3).sub(6)).add(4).div(6),
      t.mul(t).mul(t).div(6),
    ].map((v) => v.toVar());
    const d = [
      s.mul(s).mul(-0.5),
      t.mul(t.mul(1.5).sub(2)),
      s.mul(s.mul(-1.5).add(2)),
      t.mul(t).mul(0.5),
    ].map((v) => v.toVar());
    const total = vec3(0).toVar();
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const at = ivec2(clamp(corner.add(vec2(i - 1, j - 1)), vec2(0), vec2(heights.cols - 1, heights.rows - 1)));
        const h = textureLoad(grid, at, int(0)).x;
        total.addAssign(vec3(w[i]!.x.mul(w[j]!.y), d[i]!.x.mul(w[j]!.y).div(frame.cell), w[i]!.x.mul(d[j]!.y).div(frame.cell)).mul(h));
      }
    }
    const edge = max(vec2(frame.x + frame.cell, frame.z + frame.cell).sub(p), p.sub(vec2(frame.x + (heights.cols - 2) * frame.cell, frame.z + (heights.rows - 2) * frame.cell)));
    const out = ease(max(edge, 0).length().div(HILLS) as unknown as Float).toVar();
    const hills = sin(p.x.div(310).add(p.y.div(530))).mul(5).add(sin(p.y.div(270).sub(p.x.div(610))).mul(4))
      .add(ease(p.y.negate().sub(900).div(2200) as unknown as Float).mul(45)).sub(ease(p.y.sub(700).div(2200) as unknown as Float).mul(45)).sub(3);
    return mix(total, vec3(hills, 0, 0), out);
  });

  /** How much of the detailed map to use: 1 near the person, 0 at the edge of the window. */
  const within = (p: V2): Float => {
    const away = abs(p.sub(eye));
    return smoothstep(110, 94, max(away.x, away.y)) as unknown as Float;
  };
  /** low, clear, wall or hole, curb. */
  const around = (p: V2): V4 => texture(near, p.div(WINDOW)).level(int(0)) as unknown as V4;
  const bumps = (p: V2): V4 => texture(noise, p.div(NOISE * NOISE_CELL)).level(int(0)).mul(2).sub(1) as unknown as V4;
  const fade = (t: Float): Float => t.oneMinus().clamp(0, 1).pow(2) as unknown as Float;

  /** The same sums as `kerb`, `uneven` and holes in heights.ts, for a fixed side of the curb. */
  const added = (p: V2, m: V4, road: Node<"bool">): Float => {
    const low = m.x;
    const clear = m.y;
    const wall = m.z.negate().clamp(0, WALL);
    const hole = max(m.z.negate().sub(DEEP), 0);
    const there = m.w.mul(2).clamp(0, 1);
    const full = m.w.mul(2).sub(1).max(0);
    const dip = there.mul(fade(max(low, 0).div(DIP_REACH) as unknown as Float)).mul(-DIP);
    const back = max(low.negate(), 0);
    const raised = fade(back.div(RISE_REACH) as unknown as Float).mul(RISE);
    const dropped = fade(back.div(RAMP_REACH) as unknown as Float).mul(LIP - DIP);
    const level = select(road, dip, there.mul(mix(dropped, raised, full)));
    const n = bumps(p);
    const lawn = clear.negate().div(0.18).clamp(0, 1);
    const tarmac = low.div(0.6).clamp(0, 1);
    const uneven = lawn.mul(n.x.mul(0.022).add(n.y.mul(0.03)).add(0.004))
      .add(lawn.oneMinus().mul(tarmac.oneMinus()).mul(n.z).mul(0.009))
      .add(tarmac.mul(n.y).mul(0.012))
      .mul(wall.div(1.5).clamp(0, 1));
    return level.add(uneven).sub(hole) as unknown as Float;
  };

  const hump = (t: Float) => t.mul(t).oneMinus().max(0).pow(2) as unknown as Float;
  /** Old tracks of people and animals across the lawns, and those that walking lines take, which share a channel with the curbs. */
  const trail = (p: V2, m: V4): Float => hump(bumps(p.mul(0.5) as unknown as V2).y.div(TRAIL) as unknown as Float)
    .mul(bumps(p.mul(0.13) as unknown as V2).w.mul(4).clamp(0, 1))
    .max(m.w.negate()) as unknown as Float;
  /** Stretches of a few metres where a bank was ploughed lately, against old ones that have sunk and gone smooth. */
  const freshly = (p: V2): Float => ease(bumps(p.mul(0.23) as unknown as V2).w.add(0.2).div(0.4) as unknown as Float);
  const openLawn = (m: V4): Float => ease(m.y.negate().sub(0.5) as unknown as Float);

  /** Metres of snow; the same sums as `lying` in heights.ts. The rim of the snow needs no `shaped` drifts and tracks. */
  const snowOn = (p: V2, m: V4, shaped = true): Float => {
    const snow = shared.snowDepth;
    const n = bumps(p);
    const low = m.x;
    const clear = m.y;
    const wall = m.z.negate().clamp(0, WALL);
    const hole = max(m.z.negate().sub(DEEP), 0);
    const clods = bumps(p.mul(3.1) as unknown as V2).w;
    const fresh = freshly(p);
    const edge = clear.add(n.w.mul(0.16)).add(n.y.mul(0.12)).add(fresh.mul(clods).mul(0.22));
    const drift = () => bumps(vec2(p.x.mul(WIND[0]).add(p.y.mul(WIND[1])).mul(0.35), p.y.mul(WIND[0]).sub(p.x.mul(WIND[1])).mul(1.4)) as unknown as V2).w;
    const track = shaped ? trail(p, m) : float(0);
    const shape = shaped ? openLawn(m).mul(drift().mul(0.28).sub(track.mul(0.4))) : float(0);
    const thin = ease(hole.div(SHOULDER) as unknown as Float).mul(ease(hole.oneMinus().sub(0.4).div(0.3) as unknown as Float)).mul(-0.6).add(1);
    const lawn = snow.mul(n.y.mul(0.22).add(0.95).add(shape)).mul(ease(edge.div(fresh.mul(0.55).sub(0.95)) as unknown as Float)).mul(ease(wall.div(1.4) as unknown as Float).mul(0.55).add(0.45)).mul(thin);
    const blocks = clods.mul(0.1).add(fresh.mul(0.7).mul(ease(clods.add(0.12).div(0.4) as unknown as Float).sub(0.4)));
    const pushed = sqrt(snow).mul(1.15).min(0.75).mul(fresh.mul(0.45).add(0.75)).mul(blocks.add(1));
    const walk = pushed.mul(0.28).mul(n.w.mul(0.5).add(0.7)).mul(hump(edge.negate().sub(0.6).add(fresh.mul(0.1)).div(fresh.mul(-0.2).add(0.75)) as unknown as Float)).mul(ease(low.negate().sub(0.4).div(0.8) as unknown as Float)).mul(track.mul(-0.85).add(1)).mul(thin);
    const full = m.w.mul(2).sub(1).max(0);
    const bank = pushed.mul(n.w.mul(0.55).add(0.75)).mul(hump(low.sub(0.25).sub(n.y.mul(0.25)).div(0.95) as unknown as Float)).mul(ease(full.mul(1.6).sub(0.5) as unknown as Float)).mul(track.mul(-0.6).add(1));
    const wedge = snow.mul(1.15).mul(ease(wall.div(0.05) as unknown as Float)).mul(ease(clear.div(0.3) as unknown as Float)).mul(ease(wall.div(n.w.mul(0.6).add(1.05)).oneMinus() as unknown as Float)).mul(ease(n.y.add(0.12).div(0.3) as unknown as Float)).mul(m.w.min(0).add(1));
    return max(lawn.add(walk).add(wedge), bank).sub(0.03) as unknown as Float;
  };

  /** Height of the snow sheet: it sinks to a film towards its rim, so that nothing there counts as a gap. The same step as `settled` in heights.ts. */
  const settled = (snow: Float): Float => max(snow, 0).mul(smoothstep(0.015, 0.08, snow)) as unknown as Float;

  /** Dirt and wear handed to the materials: openness, wear, dirt, and for the ground an extra low spot, for snow how freshly a plough has broken it. */
  const groundWear = varying(vec4(1, 0, 0, 0), "vGroundWear");
  const snowWear = varying(vec4(1, 0, 0, 0), "vSnowWear");
  /** The same sum as `crumbled` below, without its finest crumbs. Per vertex, because the ground has no room for another texture per pixel. */
  const groundSnow = varying(float(-1), "vGroundSnow");
  /** Grass is covered right up to the edge of a walk, where the bank is still too low to count. */
  const film = (m: V4): Float => shared.snowDepth.div(0.08).min(1).mul(0.06).mul(step(m.y, 0.03)) as unknown as Float;

  const walls = uniformArray(Array.from({ length: WALLS }, () => new Vector4()), "vec4");
  const wallCount = uniform(0, "int");
  /** Where the map tells the floor in front of a wall from the ground behind it without mixing the two, in metres from the front of the wall. */
  const diagonal = 1.42 * TILE / heights.size;
  const [before, behind] = [0.1 - diagonal, 0.1 + diagonal];

  const place = (snow: boolean) => Fn(() => {
    const spot = attribute("position", "vec3");
    const cell = spot.z.mul(grow).toVar();
    // The first points past the edge move on to it, the others go far below: the land beyond has its own mesh.
    const wide = spot.xy.mul(grow).add(centre).toVar();
    const p = wide.clamp(vec2(CAMPUS.minX, CAMPUS.minZ), vec2(CAMPUS.maxX, CAMPUS.maxZ)).toVar();
    const past = abs(wide.sub(p)).toVar();
    const under = step(cell.mul(0.999), max(past.x, past.y)).mul(20).toVar();
    const keep = within(p as unknown as V2).toVar();
    // Metres to the nearest wall front, negative before it, the nearest point on it, one clear of its corners and the way out of the wall.
    const beyond = float(99).toVar();
    const onto = vec2(0).toVar();
    const foot = vec2(0).toVar();
    const out = vec2(0).toVar();
    If(keep.greaterThan(0.5).and(cell.lessThan(3)), () => {
      Loop(wallCount, ({ i }) => {
        const wall = walls.element(i) as unknown as V4;
        const way = wall.zw.sub(wall.xy).toVar();
        const long = way.length().toVar();
        way.divAssign(long);
        const to = p.sub(wall.xy).toVar();
        const left = vec2(way.y, way.x.negate()).toVar();
        const on = way.mul(to.dot(way).clamp(0, long)).toVar();
        const away = to.sub(on).length().mul(select(to.dot(left).lessThan(0.15), -1, 1)).toVar();
        If(abs(away).lessThan(abs(beyond)), () => {
          beyond.assign(away);
          out.assign(left);
          onto.assign(wall.xy.add(on));
          // At a corner the map mixes two walls.
          foot.assign(wall.xy.add(way.mul(to.dot(way).clamp(min(long.mul(0.5), 0.4), max(long.mul(0.5), long.sub(0.4))))));
        });
      });
    });
    const m = around(p as unknown as V2).toVar();
    const reach = max(cell.mul(1.42), behind).toVar();
    // The nearest points on both sides move into the wall, so that the step from the floor to the high ground is hidden in it.
    const atWall = beyond.greaterThan(reach.negate()).and(beyond.lessThan(reach.add(0.3))).toVar();
    If(atWall, () => {
      const front = beyond.lessThan(0.15);
      m.assign(around(foot.add(out.mul(select(front, before, behind))) as unknown as V2));
      p.assign(onto.add(out.mul(select(front, 0.06, 0.24))));
    });
    const road = m.x.greaterThan(-0.075).toVar();
    // Slide vertices beside a curb onto its line: road side to the face, walk side to the back.
    If(atWall.not().and(keep.greaterThan(0.5)).and(m.w.greaterThan(0.04)).and(cell.lessThan(3)), () => {
      const low = m.x.toVar();
      const e = 0.25;
      const gx = around(p.add(vec2(e, 0)) as unknown as V2).x.sub(around(p.sub(vec2(e, 0)) as unknown as V2).x);
      const gz = around(p.add(vec2(0, e)) as unknown as V2).x.sub(around(p.sub(vec2(0, e)) as unknown as V2).x);
      const uphill = vec2(gx, gz).toVar();
      const steep = uphill.length().toVar();
      const slide = float(0).toVar();
      If(road.and(low.lessThan(cell.mul(1.5).sub(0.12).max(cell.mul(0.5)))), () => { slide.assign(low.add(0.01)); });
      If(road.not().and(low.greaterThan(cell.mul(-0.5).sub(0.14))), () => { slide.assign(low.add(0.14)); });
      If(steep.greaterThan(0.02), () => {
        p.subAssign(uphill.div(steep).mul(slide));
        m.assign(around(p as unknown as V2));
      });
    });
    const b = base(p as unknown as V2).toVar();
    const here = (q: V2, mm: V4): Float => {
      const h = added(q, mm, road as unknown as Node<"bool">);
      return (snow ? h.add(settled(snowOn(q, mm))).add(0.0015) : h) as unknown as Float;
    };
    const height = here(p as unknown as V2, m as unknown as V4).mul(keep).toVar();
    // Slope of the small shapes, measured one cell away.
    const e = max(cell, snow ? 0.18 : 0.25).toVar();
    const px = p.add(vec2(e, 0)).toVar();
    const pz = p.add(vec2(0, e)).toVar();
    const sx = here(px as unknown as V2, around(px as unknown as V2)).mul(keep).sub(height).div(e);
    const sz = here(pz as unknown as V2, around(pz as unknown as V2)).mul(keep).sub(height).div(e);
    // Across a wall the step is no slope.
    const level = step(e.add(reach).add(0.3), abs(beyond));
    normalLocal.assign(vec3(b.y.add(sx.mul(level)).negate(), 1, b.z.add(sz.mul(level)).negate()).normalize());
    if (snow) {
      const low = m.x;
      const clear = m.y;
      const dirt = smoothstep(-1.1, 0.7, low).mul(smoothstep(0.02, 0.2, m.w)).mul(bumps(p as unknown as V2).w.mul(0.2).add(0.42));
      // Boots leave marks along the rim of a walk and where tracks cut through the bank, not on the bank itself.
      const trodden = smoothstep(0.3, 0.05, clear.negate().add(bumps(p as unknown as V2).w.mul(0.15))).mul(0.8).max(trail(p as unknown as V2, m as unknown as V4).mul(smoothstep(0, 0.2, clear.negate())).mul(0.75));
      const banked = max(hump(clear.negate().sub(0.5).div(0.75) as unknown as Float).mul(step(low, -0.4)).mul(step(m.z.negate(), DEEP)), hump(low.sub(0.25).div(1.1) as unknown as Float).mul(smoothstep(0.02, 0.2, m.w)));
      snowWear.assign(vec4(1, trodden, dirt.mul(keep), freshly(p as unknown as V2).mul(banked).mul(keep)));
      // Beyond the detailed map the ground itself turns white, so sink out of sight.
      height.assign(select(keep.lessThan(0.02), height.sub(0.25), height));
    } else {
      const low = m.x;
      const gutter = smoothstep(0.9, 0.1, low).mul(smoothstep(-0.02, 0.02, low)).mul(m.w.mul(2).clamp(0, 1)).mul(keep);
      const hole = max(m.z.negate().sub(DEEP), 0).div(0.03).min(1).mul(low.greaterThan(0.5).select(1, 0)).mul(keep);
      // Feet pack the snow in the middle of a walk: darker, thinner and sanded, wandering a little.
      const n = bumps(p as unknown as V2);
      const track = smoothstep(0.45, 1.05, m.y.add(n.w.mul(0.3)).add(n.y.mul(0.25))).mul(smoothstep(-0.2, -0.5, low)).mul(shared.snowCover).mul(keep);
      groundSnow.assign(mix(float(-1), snowOn(p as unknown as V2, m as unknown as V4).max(film(m as unknown as V4)).add(bumps(p.mul(1.7) as unknown as V2).w.mul(0.0225)), keep));
      // Grass gives way under feet that leave the walks. Near a wall the number only keeps blown snow off a door, and the slab there ends in a clean line.
      const path = max(m.w.negate(), 0).mul(smoothstep(0.4, 0.3, m.y)).mul(smoothstep(1.2, 1.55, m.z.negate())).mul(0.8);
      groundWear.assign(vec4(1, max(track.mul(1.1), path), max(gutter.mul(0.8), track.mul(0.4)), max(gutter.mul(0.55), hole)));
    }
    const world3 = vec3(p.x, b.x.add(height).sub(under), p.y).toVar();
    positionPrevious.assign(world3);
    return world3;
  })();

  /**
   * Metres of snow per pixel, below 0 where none lies: the grid is too coarse for its thin rim. Crumbs of several sizes break the line.
   * They cut only what is thinner than 13 mm, where the sheet has sunk to a film; a cut through thicker snow leaves a dark step.
   */
  const crumbled = Fn(() => {
    const p = positionWorld.xz as unknown as V2;
    const crumbs = bumps(p.mul(5.3) as unknown as V2).x.mul(0.5).add(bumps(p.yx.mul(17.9) as unknown as V2).w.mul(0.3)).add(bumps(p.mul(1.7) as unknown as V2).w.mul(0.5));
    const m = around(p).toVar();
    return select(m.y.lessThan(HIDE), snowOn(p, m as unknown as V4, false).max(film(m as unknown as V4)).add(crumbs.max(-0.25).mul(0.045)).sub(0.002), -1);
  });

  /**
   * No ground inside buildings: rooms bring their own floors, some below street level. And none over
   * the railway beyond the detailed map, where the trench under the rails is not drawn.
   */
  const rails = uniformArray(tracks.map((t) => new Vector4(...t)), "vec4");
  // All tracks lie in one narrow band, so most pixels need a single test.
  const ends = tracks.flatMap(([ax, az, bx, bz]) => [new Vector2(ax, az), new Vector2(bx, bz)]).sort((a, b) => a.y - b.y);
  const along = ends.at(-1)!.clone().sub(ends[0]!).normalize();
  const sides = ends.map((e) => (e.x - ends[0]!.x) * along.y - (e.y - ends[0]!.y) * along.x);
  const [left, right] = [Math.min(...sides) - 3, Math.max(...sides) + 3];
  const there = Fn(() => {
    const p = positionWorld.xz as unknown as V2;
    const yes = float(1).toVar();
    const side = p.x.sub(ends[0]!.x).mul(along.y).sub(p.y.sub(ends[0]!.y).mul(along.x));
    If(within(p).greaterThan(0.5), () => {
      yes.assign(select(around(p).y.lessThan(HIDE), 1, 0));
    }).ElseIf(side.greaterThan(left).and(side.lessThan(right)), () => {
      Loop(tracks.length, ({ i }) => {
        const rail = rails.element(i) as unknown as V4;
        const way = rail.zw.sub(rail.xy).toVar();
        const to = p.sub(rail.xy).toVar();
        const t = to.dot(way).div(way.dot(way)).clamp(0, 1);
        yes.mulAssign(step(2.8, to.sub(way.mul(t)).length()));
      });
    });
    return yes.greaterThan(0.5);
  });

  /**
   * Paved courts: x is dark instead of pale stone, y the flush concrete strip where paving meets a
   * lawn. For all ground: z is metres from the edge of the paving, negative in the lawn, and w how far
   * that is known, fading out with the detailed map. One grid of 0.6 x 0.3 m pavers covers the campus. Bands are 2 to 4 rows wide,
   * in stretches of 7.8 m, and end straight, as in photographs.
   */
  const lay = Fn(() => {
    const p = positionWorld.xz as unknown as V2;
    const [c, s] = [Math.cos(BANDS), Math.sin(BANDS)];
    const u = p.x.mul(c).add(p.y.mul(s));
    const v = p.y.mul(c).sub(p.x.mul(s)).toVar();
    const pixel = p.fwidth().length().mul(0.6).max(0.004).toVar();
    const edge = (d: Float): Float => smoothstep(pixel.mul(-0.5), pixel.mul(0.5), d) as unknown as Float;
    const chance = (seed: Float): Float => hash(seed) as unknown as Float;
    // Swann Mall is one stretch wide, so its bands run right across. On the walk north of it all bands of a stretch end
    // at one line, in the courts west of it each band ends where it likes.
    const band = floor(v.div(1.8)).add(4000).toVar();
    const along = u.add(44.4).div(7.8).toVar();
    const stretch = floor(along.add(step(0, along).mul(floor(chance(band).mul(13)).div(13)))).toVar();
    const seed = band.add(stretch.add(400).mul(8000)).toVar();
    const inside = v.sub(band.sub(4000).mul(1.8)).sub(floor(chance(seed).mul(3)).mul(0.3));
    const wide = floor(chance(seed.add(3)).mul(3)).add(2).mul(0.3);
    const there = max(step(0.12, chance(seed.add(5))), step(abs(stretch.add(1)), 0.5));
    const dark = edge(inside as unknown as Float).mul(edge(wide.sub(inside) as unknown as Float)).mul(there);
    const m = around(p).toVar();
    const round = p.sub(vec2(...PLAZA.at)).length().toVar();
    const plain = edge(float(PLAZA.radius).sub(round) as unknown as Float).toVar();
    const rim = plain.mul(edge(round.sub(PLAZA.radius - PLAZA.rim) as unknown as Float));
    const strip = edge(m.y.oneMinus().sub(0.7) as unknown as Float).mul(step(0.5, m.z.negate())).mul(step(m.z.negate(), DEEP)).mul(within(p)).max(rim);
    // Finer than a pixel, bands become their average.
    const [sx, sz] = [abs(p.x.sub(eye.x)), abs(p.y.sub(eye.y))];
    // Beside a wall the map already leads into the building. There the edge goes on to the wall as it runs a little further out.
    const wall = m.z.negate().toVar();
    const paved = m.y.toVar();
    const sure = smoothstep(0.25, 0.45, wall).toVar();
    If(wall.lessThan(0.62), () => {
      const e = 0.25;
      const x = around(p.sub(vec2(e, 0)) as unknown as V2).z.sub(around(p.add(vec2(e, 0)) as unknown as V2).z);
      const z = around(p.sub(vec2(0, e)) as unknown as V2).z.sub(around(p.add(vec2(0, e)) as unknown as V2).z);
      const away = vec2(x, z).toVar();
      const long = away.length().toVar();
      // Under a roof all distances are 0.
      If(long.greaterThan(0.1), () => {
        paved.assign(around(p.add(away.div(long).mul(float(0.62).sub(wall))) as unknown as V2).y);
        sure.assign(1);
      });
    });
    const known = smoothstep(94, 74, max(sx, sz)).mul(sure);
    return vec4(mix(mix(dark, 0.46, smoothstep(0.7, 2, pixel)), 1, plain), strip, paved.clamp(-2, 2), known);
  });

  const materialFor = (name: string, snow: boolean): NodeMaterial => {
    const material = world.material(name).clone() as MeshStandardNodeMaterial & { wearNode?: unknown; layNode?: unknown; snowNode?: unknown };
    material.positionNode = place(snow) as never;
    material.wearNode = snow ? snowWear : groundWear;
    if (!snow) {
      material.maskNode = there() as never;
      material.layNode = lay();
      // Trodden slush turns white in the last centimetres before the sheet begins. A cleared road gives -0.03.
      material.snowNode = smoothstep(-0.012, 0.004, groundSnow).mul(step(0.004, shared.snowDepth));
    }
    // No depth offset here: at a flat angle it lifts the sheet by a whole pixel row, 24 mm along the view at 5 m, and contact shade draws that as a dark line.
    else material.maskNode = crumbled().greaterThan(0) as never;
    return material;
  };

  /** The innermost ring and, as a second mesh, the others, of which each camera draws only the slices it sees. */
  const aroundCamera = (rings: number, material: NodeMaterial): Mesh[] => {
    const { position, index } = ringGrid(cells, first, rings);
    const points = new BufferAttribute(new Float32Array(position), 3);
    const [inner, ...slices] = index as [number[], ...number[][]];
    // Half the circle comes twice, so that any run of slices up to half a circle is one piece of the list.
    const round = [...slices, ...slices.slice(0, SECTORS / 2)];
    const starts = [0];
    for (const list of round) starts.push(starts.at(-1)! + list.length);
    return [inner, round.flat()].map((list, i) => {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", points);
      geometry.setAttribute("normal", points);
      geometry.setIndex(list);
      const mesh = new Mesh(geometry, material);
      mesh.matrixAutoUpdate = mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      if (i) {
        const hole = (cells / 2) * first;
        mesh.onBeforeRender = (_renderer, _scene, camera) => {
          const [from, count] = sectorsSeen(camera, centre.value.x, centre.value.y, hole * grow.value, 3 / cells);
          geometry.setDrawRange(starts[from]!, starts[from + count]! - starts[from]!);
        };
      }
      return mesh;
    });
  };
  const ground = aroundCamera(rings, materialFor("ground", false));
  // Raised snow stops where the detailed map stops.
  const snowRings = Math.min(rings, Math.round(Math.log2(128 / (first * cells / 2))) + 1);
  const snow = aroundCamera(snowRings, materialFor("snow", true));

  // ---- moving along with the camera

  /** Which square of the campus each part of the window shows; "" is plain lawn, for squares still being made. */
  const loaded = new Map<number, string>();
  const tilesAcross = WINDOW / TILE;
  const n = heights.size;
  // One square on its way to the graphics card, instead of the whole window each time.
  const square = new DataTexture(new Uint16Array(n * n * 4), n, n, RGBAFormat, HalfFloatType);
  const lawn = new Uint16Array(n * n * 4);
  [-4, -1.6, -1.6, 0].forEach((v, k) => { for (let i = k; i < lawn.length; i += 4) lawn[i] = DataUtils.toHalfFloat(v); });
  /** Finished squares from the worker that are not on the graphics card yet. */
  const waiting = new Map<string, Uint16Array>();
  const corner = new Vector2();
  const at = new Vector3();
  let lying = true;

  function show(slot: number, name: string, floats: Uint16Array): void {
    loaded.set(slot, name);
    (square.image as { data: Uint16Array }).data = floats;
    square.needsUpdate = true;
    world.renderer.copyTextureToTexture(square, near, null, corner.set((slot % tilesAcross) * n, Math.floor(slot / tilesAcross) * n));
  }

  /** Takes a finished square from the worker. */
  function receive(col: number, row: number, numbers: Int16Array, floats: Uint16Array): void {
    heights.keep(col, row, numbers);
    waiting.set(`${col},${row}`, floats);
  }

  /** Moves the grid, and returns the squares that have to be made, closest first. */
  function update(): [number, number][] {
    world.camera.getWorldPosition(at);
    const close = fronts.map((w) => [Math.max(Math.min(w[0], w[2]) - at.x, at.x - Math.max(w[0], w[2]), Math.min(w[1], w[3]) - at.z, at.z - Math.max(w[1], w[3])), w] as const)
      .filter(([far]) => far < 110).sort((a, b) => a[0] - b[0]).slice(0, WALLS);
    close.forEach(([, w], i) => (walls.array![i] as Vector4).set(...w));
    wallCount.value = close.length;
    const altitude = Math.max(at.y - heights.base(at.x, at.z), 0);
    const step = 2 ** Math.max(0, Math.floor(Math.log2(Math.max(altitude, 1) / 7)));
    grow.value = Math.min(step, 16);
    const snap = 2 * grow.value;
    centre.value.set(Math.round(at.x / snap) * snap, Math.round(at.z / snap) * snap);
    eye.value.set(at.x, at.z);

    const [c, r] = [Math.floor(at.x / TILE), Math.floor(at.z / TILE)];
    const missing: [number, number, number][] = [];
    // A few squares per frame; the closest nine at once, because people stand on them.
    let budget = 3;
    for (let j = -4; j < 4; j++) {
      for (let i = -4; i < 4; i++) {
        const [col, row] = [Math.round(at.x / TILE) + i, Math.round(at.z / TILE) + j];
        const slot = (((row % tilesAcross) + tilesAcross) % tilesAcross) * tilesAcross + (((col % tilesAcross) + tilesAcross) % tilesAcross);
        const name = `${col},${row}`;
        if (loaded.get(slot) === name && heights.tile(col, row)) continue;
        const far = Math.max(Math.abs(col - c), Math.abs(row - r));
        const floats = waiting.get(name);
        if (!floats) {
          missing.push([far, col, row]);
          // Something from another place would show there.
          if (loaded.get(slot) !== "" && loaded.get(slot) !== name) show(slot, "", lawn);
        } else if (far < 2 || budget-- > 0) {
          show(slot, name, floats);
          waiting.delete(name);
        }
      }
    }
    if (waiting.size > 80) waiting.delete(waiting.keys().next().value!);

    const covered = shared.snowDepth.value > 0.004 && grow.value < 4;
    if (covered !== lying) for (const mesh of snow) mesh.visible = lying = covered;
    return missing.sort((a, b) => a[0] - b[0]).map(([, col, row]) => [col, row]);
  }
  return { objects: [...ground, ...snow], update, receive };
}

/** Points (x, z, cell size) and triangles of the rings: the innermost first, then the others by slice of the circle. */
export function ringGrid(cells: number, first: number, rings: number): { position: number[]; index: number[][] } {
  const position: number[] = [];
  const index: number[][] = Array.from({ length: SECTORS + 1 }, () => []);
  const half = cells / 2;
  for (let ring = 0; ring < rings; ring++) {
    const h = first * 2 ** ring;
    const start = position.length / 3;
    const hole = ring === 0 ? 0 : half / 2;
    for (let r = -half; r <= half; r++) {
      for (let c = -half; c <= half; c++) {
        // On the outer rim, in-between points fall onto the next ring's points and take its cell
        // size, so both rings place them alike and no crack can open.
        const rim = Math.max(Math.abs(r), Math.abs(c)) === half && ring < rings - 1;
        const cc = rim && c % 2 ? c - Math.sign(c) : c;
        const rr = rim && r % 2 ? r - Math.sign(r) : r;
        position.push(cc * h, rr * h, rim ? h * 2 : h);
      }
    }
    const wide = cells + 1;
    for (let r = -half; r < half; r++) {
      for (let c = -half; c < half; c++) {
        if (hole && r >= -hole && r < hole && c >= -hole && c < hole) continue;
        const a = start + (r + half) * wide + c + half;
        const list = index[ring ? sectorOf(c + 0.5, r + 0.5) + 1 : 0]!;
        // Alternate the diagonal so slopes look the same in every direction.
        if ((r + c) & 1) list.push(a, a + wide, a + 1, a + 1, a + wide, a + wide + 1);
        else list.push(a, a + wide, a + wide + 1, a, a + wide + 1, a + 1);
      }
    }
  }
  return { position, index };
}