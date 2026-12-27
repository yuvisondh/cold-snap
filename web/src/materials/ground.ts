import {
  Break, cameraPosition, cameraViewMatrix, dFdx, dFdy, float, floor, Fn, fract, hash, If, int, Loop, max, mix, normalWorldGeometry, positionView, positionViewDirection, positionWorld,
  sin, select, smoothstep, step, time, vec2, vec3, vec4,
} from "three/tsl";
import { shared } from "../world/shared";
import type { Rect } from "../world/terrain";
import type { Textures } from "./load";
import { LANE } from "./maps";
import { connect, local, out, SNOW, SurfaceMaterial, surfaceLay, surfaceSnow, surfaceWear, type F, type Sampler, type V2, type V3 } from "./surface";
import { LAYERS, type LayerName } from "./textures";

// --- Lawn colour, shared by the ground and the grass blades that stand on it. ---

const SUMMER = vec3(0.066, 0.12, 0.02);
export const STRAW = vec3(0.2, 0.165, 0.06);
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
  lush.assign(mix(lush, STRAW, smoothstep(0.52, 0.72, mid.g.mul(0.55).add(near.r.mul(0.2)).add(broad.r.mul(0.25))).mul(0.42)));
  const dry = WINTER.mul(mix(vec3(0.72, 0.7, 0.68), vec3(1.2, 1.2, 1.16), growth));
  return mix(dry, lush, green);
}

// --- The ground. ---

/** Rows of pavers run 150.2 degrees from +x towards +z, measured on photographs of the courts. */
const COURSE = { x: Math.cos((150.2 * Math.PI) / 180), y: Math.sin((150.2 * Math.PI) / 180) };
// #c9c6bf and #5b5d60 in sunny photographs. The surfaces themselves are darker: weathered concrete returns about 40 % of the light.
const PALE = vec3(0.4, 0.387, 0.355);
const CHARCOAL = vec3(0.082, 0.085, 0.091);

/** Across the bands the mowers leave. */
const MOWN = { x: Math.cos(0.45), y: Math.sin(0.45) };

export function groundMaterial(tex: Sampler, maps: Textures, rect: Rect, laptop: boolean): SurfaceMaterial {
  const colourNode = Fn(() => {
    const xz = positionWorld.xz.toVar();
    const wear = surfaceWear().toVar();
    const spot = xz.sub(vec2(rect.minX, rect.minZ)).div(vec2(rect.maxX - rect.minX, rect.maxZ - rect.minZ));
    const cover = maps.cover.sample(spot).toVar();
    const around = maps.around.sample(spot).toVar();
    // Beyond the maps there is only grass; without this their last row would smear to the horizon. Up to their edge they
    // count in full, because the land beyond campus carries its roads on from there.
    const inside = smoothstep(-0.001, 0, spot.x.min(spot.y).min(spot.x.oneMinus()).min(spot.y.oneMinus())).toVar();
    cover.mulAssign(inside);
    around.assign(mix(vec4(0.5, 0, 0, 0.5), around, inside));
    const plain = normalWorldGeometry.toVar();
    const away = positionView.length().toVar();
    const [dx, dy] = [dFdx(xz).toVar(), dFdy(xz).toVar()];
    const broad = tex.noise(xz, 37).toVar();
    const mid = tex.noise(xz.yx, 7.3).toVar();
    const fine = tex.noise(xz, 1.7).toVar();
    const vast = tex.noise(xz.yx, 113).toVar();

    // --- Which surface is where. Slopes about 2 m wide are cut into sharp, ragged edges. ---
    const ragged = mid.g.sub(0.5).mul(0.045).add(fine.g.sub(0.5).mul(0.05)).toVar();
    const cut = (x: F, softness = 0.02, slope: F = x): F => { const e = max(slope.fwidth().mul(0.75), softness); return smoothstep(e.negate(), e, x); };
    // Slabs and pavers turn with their path.
    const way = (p: V2): F => maps.across.sample(p.sub(vec2(rect.minX, rect.minZ)).div(vec2(rect.maxX - rect.minX, rect.maxZ - rect.minZ))).level(int(0)).r.mul(255 / 256 * Math.PI) as unknown as F;
    const turned = (v: V2, by: F): V2 => vec2(v.x.mul(by.cos()).add(v.y.mul(by.sin())), v.y.mul(by.cos()).sub(v.x.mul(by.sin())));
    const angle = way(xz).toVar();
    // Where two directions meet, slabs of the one with the larger number stay whole and the others are cut along their joints.
    const ways = [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]].map(([x, z]) => way(xz.add(vec2(x!, z!))).toVar());
    If(ways.reduce((far, a) => far.max(a.sub(angle).abs()) as unknown as F, float(0) as F).greaterThan(0.001), () => {
      const first = float(-1).toVar();
      for (const a of [angle, ...ways]) {
        const middle = turned(floor(turned(xz, a).div(1.5)).add(0.5).mul(1.5), a.negate() as unknown as F);
        first.assign(first.max(select(way(middle).sub(a).abs().lessThan(0.001), a, -1)));
      }
      angle.assign(select(first.lessThan(0), angle, first));
    });
    const turn = (v: V2): V2 => turned(v, angle);
    const [laid, lx, ly] = [turn(xz).toVar(), turn(dx).toVar(), turn(dy).toVar()];
    const paved = cover.r.add(cover.g).add(cover.b).add(cover.a);
    // Feet cut corners: where two paths meet, bare earth reaches into the lawn. Along a straight edge `around.g` is about 0.8.
    const trodden = smoothstep(0.76, 1.12, around.g.mul(0.95).add(mid.r.sub(0.5).mul(0.5)).add(broad.g.sub(0.5).mul(0.4)).add(wear.g.mul(0.9))).toVar();
    const strip = surfaceLay().toVar();
    // How far into the lawn, in steps of about 2 m, below 0 on paving. Near the camera streets knows the exact edge of paving, but not of gravel.
    const shore = mix(float(0.5).sub(paved), strip.z.mul(-0.5), strip.w.mul(smoothstep(0.5, 0.35, cover.a))).toVar();
    const slope = shore.toVar();
    // Poured concrete, pavers and curbs end in a clean line. Gravel frays into the lawn, and so do corners that feet have cut.
    const frayed = max(smoothstep(0.35, 0.1, max(cover.r, cover.g, cover.b)), smoothstep(0.3, 0.9, trodden), 0.08).toVar();
    If(shore.abs().lessThan(0.2), () => {
      // Tufts hang over the edge and gaps show between them.
      const tuft = tex.layer("turf", xz.mul(0.8), dx.mul(0.8), dy.mul(0.8)).a;
      shore.addAssign(tuft.sub(0.5).mul(0.13).add(fine.r.sub(0.5).mul(0.09)).mul(frayed));
    });
    shore.addAssign(ragged.mul(frayed));
    const lawn = cut(shore, 0.006, slope).toVar();
    const isConcrete = cut(cover.g.sub(cover.r)).toVar();
    const isPaver = cut(cover.b.sub(max(cover.r, cover.g))).toVar();
    // Paved courts end in a flush strip of plain concrete.
    isConcrete.assign(isConcrete.max(isPaver.mul(strip.y)));
    isPaver.mulAssign(strip.y.oneMinus());
    const isGravel = cut(cover.a.sub(max(cover.r, cover.g, cover.b)).add(ragged)).toVar();
    const isRoad = smoothstep(0.55, 0.85, cover.r).toVar();
    // Tall prairie grass and planted beds, both only where there is lawn otherwise.
    const planted = around.a.sub(0.5).mul(2).add(ragged.mul(1.6)).toVar();
    // The long grass starts 0.8 m inside its outline.
    const isPrairie = smoothstep(0.68, 0.86, planted).toVar();
    const isBed = smoothstep(-0.46, -0.54, planted).toVar();
    // Wheels keep to two tracks in each lane, a little unsteadily. Away from mapped lanes there are none.
    const [wheels, between] = [float(0).toVar(), float(0).toVar()];
    // The way water runs along the curb.
    const run = vec2(0).toVar();
    If(cover.r.greaterThan(0.5), () => {
      const drive = maps.lanes.sample(spot).level(int(0)).toVar();
      const lane = fract(drive.r.mul(255).sub(128).div(12).add(broad.r.sub(0.5).mul(0.9)).div(LANE)).sub(0.5).abs().mul(LANE).toVar();
      const used = drive.g.mul(inside).mul(isRoad).mul(mid.r.mul(0.6).add(0.7)).clamp(0, 1).toVar();
      wheels.assign(smoothstep(0.42, 0.12, lane.sub(0.8).abs()).mul(used));
      between.assign(smoothstep(0.5, 0.1, lane).mul(used));
      run.assign(drive.ba.mul(255).sub(128).div(127));
    });

    const colour = vec3(0.1).toVar();
    const slopes = vec2(0.5).toVar();
    const height = float(0.5).toVar();
    const rough = float(0.9).toVar();
    const porous = float(0.7).toVar();
    // How far a slab has sunk at this point; rain stands there.
    const sunk = float(0).toVar();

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
    const pixel = xz.fwidth().length().mul(0.6).toVar();
    /** A joint `wide` metres across at distance `gap`; it fades instead of flickering when it is finer than a pixel. */
    const seam = (gap: F, wide: number) => smoothstep(pixel.add(wide / 2), wide / 6, gap).mul(float(wide).div(pixel.add(wide)));

    /** Old gum: dark flat spots the size of a coin, seen from near by. */
    const gummed = (): F => {
      const tread = xz.div(0.42);
      const luck = hash(floor(tread.x).add(floor(tread.y).mul(419)).add(80000)).toVar();
      const off = fract(tread).sub(vec2(fract(luck.mul(57)), fract(luck.mul(91))).mul(0.8).add(0.1)).length();
      return smoothstep(0.034, 0.024, off.add(fine.g.sub(0.5).mul(0.02))).mul(step(0.86, luck)).mul(smoothstep(0.05, 0.015, pixel));
    };
    /** Feet keep the middle of a walk pale; dust and leaf tea darken the last metre towards the lawn. */
    const footworn = (): F => mix(float(1), mix(float(0.8), float(1.06), smoothstep(0.2, 1.8, strip.z.add(broad.g.sub(0.5).mul(1.4)).add(mid.g.sub(0.5).mul(0.6)))), strip.w);

    lay(hard.mul(float(1).sub(max(isConcrete, isPaver, isGravel))), () => {
      const grain = loose("asphalt", xz, mid.r, dx, dy).toVar();
      const cracks = tex.layer("masks", xz.add(vast.gr.mul(3)).div(1.7), dx.div(1.7), dy.div(1.7)).toVar();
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
      // A broom drawn across the wet walk leaves fine lines.
      const broom = tex.noise(laid.mul(vec2(0.05, 1)), 0.09).g.sub(0.5).mul(smoothstep(0.006, 0.002, pixel)).toVar();
      const cracks = tex.layer("masks", xz.yx.add(broad.rg), dx.yx, dy.yx).toVar();
      // Poured slabs, 1.5 m square: every slab cured a little differently, some have sunk.
      const slab = laid.div(1.5);
      const lot = hash(floor(slab.x).add(floor(slab.y).mul(311)).add(40000)).toVar();
      const from = fract(slab).sub(0.5).abs().mul(-1).add(0.5).mul(1.5);
      const lean = fract(lot.mul(29)).mul(Math.PI * 2);
      sunk.assign(smoothstep(0.72, 0.9, fract(lot.mul(53))).mul(fract(slab).sub(0.5).dot(vec2(lean.cos(), lean.sin())).sub(0.1).max(0)).mul(isConcrete));
      const gap = from.x.min(from.y).add(fine.g.sub(0.5).mul(0.004));
      // Tooled joints: a groove with a smooth, slightly paler border on both sides.
      const joint = seam(gap, 0.022).toVar();
      const trowelled = smoothstep(0.075, 0.055, gap).mul(joint.oneMinus()).toVar();
      const chip = smoothstep(0.035, 0.012, gap.add(mid.g.mul(0.03))).mul(smoothstep(0.6, 0.75, fine.r));
      const crack = cracks.a.mul(step(0.87, lot)).toVar();
      // A few slabs were poured again later: paler when new, greyer when old.
      const again = fract(lot.mul(97)).toVar();
      const age = step(0.95, again).mul(0.14).sub(step(again, 0.04).mul(0.2)).add(1);
      const base = vec3(0.325, 0.308, 0.278).mul(age).mul(lot.mul(0.16).add(0.92)).mul(broad.r.mul(0.3).add(0.85)).mul(grain.r.mul(2));
      const stain = smoothstep(0.6, 0.85, mid.r.mul(0.6).add(broad.g.mul(0.5)));
      return {
        colour: base.mul(stain.mul(-0.2).add(1)).mul(joint.mul(-0.68).add(1)).mul(trowelled.mul(0.07).add(1)).mul(gummed().mul(-0.4).add(1)).mul(footworn()).mul(crack.mul(-0.5).add(1)).mul(chip.mul(-0.25).add(1)).mul(broom.mul(trowelled.oneMinus()).mul(0.16).add(1)),
        slopes: grain.gb.add(vec2(0, broom.mul(trowelled.oneMinus()).mul(0.2))).add(vec2(lot.sub(0.5), fract(lot.mul(17)).sub(0.5)).mul(0.012)),
        height: grain.a.mul(0.35).add(0.5).sub(joint.mul(0.5)).sub(chip.mul(0.25)),
        rough: float(0.86), porous: float(0.75),
      };
    });

    lay(hard.mul(isPaver), () => {
      // One grid for the whole campus: streets ends its bands on these same lines.
      const rows = (v: V2): V2 => vec2(v.x.mul(COURSE.x).add(v.y.mul(COURSE.y)), v.y.mul(COURSE.x).sub(v.x.mul(COURSE.y)));
      const bed = rows(xz).toVar();
      const grain = loose("concrete", bed.mul(1.7), mid.r, rows(dx).mul(1.7), rows(dy).mul(1.7)).toVar();
      // Large smooth pavers, 0.6 x 0.3 m, every second row moved by half. Each has its own tone, and a few have settled.
      const row = floor(bed.y.div(0.3));
      const place = vec2(bed.x.div(0.6).add(row.mul(0.5)), bed.y.div(0.3)).toVar();
      const lot = hash(floor(place.x).add(row.mul(577)).add(70000)).toVar();
      const from = fract(place).sub(0.5).abs().mul(-1).add(0.5).mul(vec2(0.6, 0.3));
      const gap = from.x.min(from.y).add(fine.g.sub(0.5).mul(0.002)).toVar();
      const joint = seam(gap, 0.004).toVar();
      // The upper edges are bevelled, which draws every paver up to about 15 m away. Farther off their tones melt together.
      const bevel = seam(gap, 0.02).toVar();
      const each = smoothstep(0.4, 0.12, pixel).toVar();
      const tone = mix(PALE, CHARCOAL, strip.x).mul(mix(vec3(1.03, 1, 0.95), vec3(0.98, 1, 1.03), fract(lot.mul(13)).mul(each).add(each.oneMinus().mul(0.5))))
        .mul(mix(float(0.94), lot.mul(0.3).add(0.79), each)).mul(broad.r.mul(0.24).add(0.84)).mul(footworn()).mul(gummed().mul(mix(float(-0.42), float(0.5), strip.x)).add(1));
      const stain = smoothstep(0.58, 0.85, mid.r.mul(0.6).add(broad.g.mul(0.5)));
      // Sand and a little moss fill the joints where the ground stays damp.
      const fill = mix(vec3(0.13, 0.115, 0.09), vec3(0.07, 0.085, 0.03), smoothstep(0.55, 0.75, mid.g));
      return {
        colour: mix(tone.mul(grain.r.mul(2).max(0.3)).mul(fine.a.sub(0.5).mul(0.22).add(1)).mul(stain.mul(-0.34).add(1)), fill, joint.mul(0.8)).mul(bevel.mul(-0.3).add(1)),
        slopes: mix(grain.gb, vec2(0.5), 0.3).add(vec2(lot.sub(0.5), fract(lot.mul(17)).sub(0.5)).mul(0.014)),
        height: grain.a.mul(0.3).add(0.55).sub(joint.mul(0.5)),
        rough: float(0.78), porous: float(0.7),
      };
    });

    lay(hard.mul(isGravel), () => {
      const coord = xz.toVar();
      if (laptop) relief(tex, coord, dx, dy, away, 0.022);
      const grain = tex.layer("gravel", coord, dx, dy).toVar();
      const packed = smoothstep(0.4, 0.7, broad.g);
      const stones = vec3(0.27, 0.245, 0.21).mul(grain.r.mul(2)).mul(mid.r.mul(0.35).add(0.8));
      return {
        colour: mix(stones, vec3(0.23, 0.195, 0.15).mul(fine.r.mul(0.4).add(0.8)), packed.mul(0.55).mul(smoothstep(0.75, 0.35, grain.a))),
        slopes: mix(grain.gb, vec2(0.5), packed.mul(0.4)), height: grain.a, rough: float(0.94), porous: float(0.8),
      };
    });

    lay(lawn, () => {
      // One step sharper than the graphics chip would choose: turf is all fine contrast, and the smoothing over time takes the rest.
      const blades = loose("turf", xz, mid.g, dx.mul(0.5), dy.mul(0.5)).toVar();
      // Tufts a few hands wide carry the picture where single blades are finer than a pixel.
      const tufts = tex.layer("turf", xz.yx.mul(0.17), dx.yx.mul(0.13), dy.yx.mul(0.13)).r.sub(0.5).mul(smoothstep(1.5, 7, away)).mul(1.1);
      // Mowers leave bands 1.7 m wide: blades lie away from you in one and towards you in the next.
      const band = smoothstep(-0.25, 0.25, xz.dot(vec2(MOWN.x, MOWN.y)).add(broad.r.sub(0.5).mul(1.6)).mul(Math.PI / 1.7).sin()).sub(0.5);
      const mown = band.mul(positionWorld.xz.sub(cameraPosition.xz).normalize().dot(vec2(MOWN.y, -MOWN.x))).mul(0.2).mul(smoothstep(0.35, 0.6, broad.g)).mul(isPrairie.oneMinus()).mul(shared.leaves);
      const earth = tex.layer("soil", xz, dx, dy).toVar();
      // Bare earth on shortcuts, at building walls and in odd patches near both; blades thin out towards it. Open lawns are watered.
      // Prairie stands in clumps a hand wide with shade and thatch between them.
      const clump = tex.noise(xz.yx, 0.83).toVar();
      const odd = max(isPrairie, smoothstep(0.35, 0.75, max(around.g, around.b)));
      const thin = max(trodden.mul(isPrairie.oneMinus()), isPrairie.mul(smoothstep(0.62, 0.3, clump.r)).mul(0.5), smoothstep(0.55, 0.95, around.b.mul(1.15).add(mid.g.sub(0.5).mul(0.5))).mul(0.8), smoothstep(0.66, 0.92, broad.g.mul(0.6).add(mid.g.mul(0.45))).mul(odd).mul(0.62)).toVar();
      const bare = smoothstep(-0.3, 0.3, thin.sub(0.64).add(earth.a.sub(blades.a).mul(0.7))).mul(smoothstep(0.3, 0.55, thin)).toVar();
      // Mowers miss the last hand's width, so the grass is longer and darker along an edge.
      const rim = smoothstep(0.075, 0.01, shore.add(fine.g.sub(0.5).mul(0.05))).mul(thin.oneMinus()).toVar();
      const grass = lawnColour(tex, xz).mul(blades.r.mul(2).pow(1.35)).mul(tufts.add(mown).add(1)).mul(thin.mul(-0.2).add(1)).mul(rim.mul(-0.35).add(1)).toVar();
      grass.mulAssign(mix(vec3(1), vec3(0.78, 0.74, 0.7).mul(smoothstep(0.25, 0.7, clump.r).mul(0.7).add(0.5)), isPrairie));
      grass.assign(mix(grass, STRAW.mul(clump.g.mul(0.7).add(0.7)).mul(blades.r.mul(1.2).add(0.4)), smoothstep(0, 0.4, shared.straw.mul(1.4).sub(clump.r)).mul(isPrairie)));
      const soil = vec3(0.175, 0.14, 0.1).mul(earth.r.mul(2)).mul(broad.r.mul(0.5).add(0.75)).mul(smoothstep(0.3, 0.9, thin).mul(0.45).add(0.55)).toVar();
      // Between the clumps of a prairie lies last year's grass, not open ground.
      soil.assign(mix(soil, STRAW.mul(earth.r.mul(0.5).add(0.2)), isPrairie.mul(0.8)));
      return {
        // Earth among grass stays damp and shaded: dark, or it shows as pale crumbs all over a lawn in the shade.
        colour: mix(grass, soil, bare),
        slopes: mix(blades.gb.sub(0.5).mul(1.1).add(0.5), earth.gb, bare),
        height: mix(blades.a.mul(0.7).add(0.3), earth.a.mul(0.5), bare),
        rough: float(0.95), porous: mix(float(0.45), float(0.9), bare),
      };
    });

    lay(lawn.mul(isBed), () => {
      // Bark mulch: weathered grey-brown chips, 3 to 8 cm long, lying every way, with dark gaps.
      const [flat, across] = [vec2(0.55, 1.1), vec2(1.2, 0.5)];
      const one = tex.layer("gravel", xz.mul(flat), dx.mul(flat), dy.mul(flat)).toVar();
      const two = tex.layer("gravel", xz.yx.mul(across).add(0.37), dx.yx.mul(across), dy.yx.mul(across)).toVar();
      const chip = mix(one, two, smoothstep(-0.12, 0.12, two.a.sub(one.a))).toVar();
      const bark = mix(vec3(0.075, 0.045, 0.03), vec3(0.17, 0.115, 0.08), smoothstep(0.3, 0.7, chip.r.mul(0.7).add(fine.r.mul(0.3)))).mul(broad.r.mul(0.4).add(0.72));
      return {
        colour: mix(vec3(0.022, 0.015, 0.011), bark, smoothstep(0.22, 0.6, chip.a)),
        slopes: chip.gb, height: chip.a.mul(0.6).add(0.3), rough: float(0.96), porous: float(0.95),
      };
    });

    // Soil and pebbles kicked out of the lawn: a few along a clean edge, a whole strip where the edge frays.
    const spill = mix(float(0.05), float(0.32), frayed);
    const strewn = smoothstep(0.02, 0.1, fine.a.mul(0.5).add(mid.a.mul(0.3)).add(mid.r.mul(0.25)).sub(0.62).add(smoothstep(spill.negate(), 0, shore).mul(mix(float(0.08), float(0.24), frayed)))).mul(hard).mul(smoothstep(spill.negate(), spill.mul(-0.6), shore)).toVar();
    colour.assign(mix(colour, vec3(0.16, 0.13, 0.095).mul(fine.g.mul(0.9).add(0.55)), strewn.mul(0.85)));
    height.addAssign(strewn.mul(0.15));

    // A finger's width of dark earth where the lawn meets the slab.
    const crevice = smoothstep(0.014, 0.004, shore.abs()).mul(frayed.oneMinus()).mul(float(0.02).div(pixel.add(0.02)));
    colour.assign(mix(colour, vec3(0.045, 0.037, 0.027), crevice.mul(0.75)));

    // Grit and salt left by winter, along gutters and road edges.
    const grit = wear.b.max(isRoad.mul(around.g).mul(0.35)).mul(smoothstep(0.35, 0.75, fine.r.mul(0.6).add(mid.g.mul(0.5)))).toVar();
    colour.assign(mix(colour, vec3(0.24, 0.215, 0.18).mul(fine.a.mul(0.5).add(0.75)), grit.mul(hard).mul(0.7)));

    const bend = vec2(slopes.sub(0.5).mul(2)).toVar();

    // --- Water: fills low spots first, soaks a ring around itself, freezes in the cold. ---
    // Pools are mostly 0.3 to 3 m wide: in dips, in slabs that sank, along curbs (streets gives those in `wear.a`) and at drains.
    const pits = tex.soft(xz, 13, 0.4, pixel).toVar();
    const basin = around.r.sub(0.5).mul(0.8).add(pits.r.mul(0.5)).add(pits.g.mul(0.16)).add(broad.r.mul(0.34)).add(fine.r.sub(0.5).mul(0.05)).add(sunk.mul(0.42)).add(wear.a.mul(0.26)).toVar();
    const waterline = basin.add(shared.wetness.mul(0.1)).sub(0.79).add(height.sub(0.5).mul(-0.022)).sub(lawn.mul(0.2)).sub(isGravel.mul(0.06)).toVar();
    // Meltwater and rain run along the gutter: a strip half a metre wide that swells and narrows.
    const gutter = smoothstep(0.51, 0.56, cover.r).mul(smoothstep(0.84, 0.66, cover.r.add(mid.g.sub(0.5).mul(0.16)))).mul(smoothstep(0.1, 0.3, run.length())).mul(smoothstep(0.02, 0.35, local.stream)).toVar();
    waterline.assign(waterline.max(gutter.sub(0.5).mul(0.09).add(height.sub(0.5).mul(-0.02))));
    // The last few centimetres are a film that thins out into wet paving.
    const puddle = smoothstep(0, 0.035, waterline).mul(smoothstep(0.03, 0.2, shared.wetness)).toVar();
    // Drying starts on high grains far from the pools; joints, cracks and shores stay dark longest.
    const shoreline = smoothstep(-0.1, -0.012, waterline.add(fine.g.sub(0.5).mul(0.05))).toVar();
    const dryness = shared.wetness.mul(1.5).sub(0.35).add(basin.sub(0.55).mul(1.1)).add(float(0.55).sub(height).mul(0.5)).add(mid.g.sub(0.5).mul(0.5));
    const damp = smoothstep(0, 0.45, dryness).max(shoreline.mul(smoothstep(0.02, 0.2, shared.wetness))).mul(wear.r).toVar();
    colour.mulAssign(mix(float(1), mix(float(0.8), float(0.3), porous), damp));
    rough.assign(mix(rough, mix(float(0.35), float(0.5), porous), damp.mul(0.8)));

    // --- Snow: whole on lawns, packed grey on paths, tracks down to the asphalt on roads. ---
    const flakes = tex.layer("snow", xz).toVar();
    const wide = tex.layer("snow", xz.yx.mul(0.23)).toVar();
    // Packed grey snow whitens towards the sheet of clean snow that streets lays over it, and so has no edge.
    const rim = surfaceSnow().toVar();
    const walked = hard.mul(max(isRoad.mul(0.95), isConcrete.mul(0.8), isPaver.mul(0.76), 0.55)).max(wear.g.mul(0.9)).add(trodden.mul(lawn).mul(0.45)).clamp(0, 1).mul(rim.oneMinus()).toVar();
    const lying = shared.snowCover.mul(wear.r.mul(1.2).sub(0.2).clamp(0, 1));
    const amount = lying.mul(1.42).sub(walked.mul(0.88)).sub(wheels.mul(hard).mul(0.34)).sub(mid.r.mul(0.32).add(broad.g.mul(0.22)).add(fine.g.mul(0.1))).sub(height.mul(mix(float(0.3), float(0.08), smoothstep(0.02, 0.12, shared.snowDepth)))).toVar();
    const snow = smoothstep(0, 0.13, amount).max(rim).mul(puddle.mul(local.frozen.oneMinus()).oneMinus()).toVar();
    // Trodden snow is lumpy, thin, and grey with sand, in wide soft patches. Its lumps stay shallow: the winter sun is low, and steep ones look like camouflage.
    const tread = fine.g.sub(0.5).mul(1.6).add(mid.g.sub(0.5));
    const slush = walked.mul(smoothstep(0.15, 1, mid.g.mul(0.8).add(fine.r.mul(0.25)).add(shared.wetness.mul(0.25)))).toVar();
    const dirty = slush.mul(0.36).add(walked.mul(0.22)).add(isRoad.mul(0.3).add(wheels.mul(0.25)).mul(hard)).add(wear.b.mul(0.5)).clamp(0, 0.85).mul(rim.oneMinus()).toVar();
    const white = SNOW.mul(flakes.r.mul(2)).mul(wide.a.mul(0.08).add(0.95)).mul(rim.mul(-0.12).add(1));
    const packed = mix(white, vec3(0.3, 0.27, 0.235).mul(fine.a.mul(0.5).add(0.75)), dirty);
    colour.assign(mix(colour, packed, snow));
    rough.assign(mix(rough, mix(float(0.7), float(0.4), slush.mul(shared.wetness).add(slush.mul(0.35)).clamp(0, 1)), snow));
    // Wind ripples only here and there; elsewhere the cover is soft and nearly flat.
    const windy = smoothstep(0.5, 0.72, broad.g).mul(0.75).add(0.25).toVar();
    const drift = flakes.gb.sub(0.5).mul(0.7).add(wide.gb.sub(0.5).mul(0.5)).mul(windy).add(mid.rg.sub(0.5).mul(0.05)).add(vec2(tread.mul(0.07), fine.r.sub(0.5).mul(0.11)).mul(walked));
    bend.assign(mix(bend, drift, snow));

    // Frost whitens blades and stones that see the open sky.
    const rime = local.frost.mul(smoothstep(0.4, 0.8, height.mul(0.6).add(mid.a.mul(0.35)).add(broad.r.mul(0.2)))).mul(lawn.mul(0.5).add(0.14)).mul(wear.r).mul(snow.oneMinus());
    colour.assign(mix(colour, SNOW, rime));

    // --- The puddle surface itself. ---
    const open = puddle.mul(snow.oneMinus()).toVar();
    If(open.greaterThan(0.003), () => {
      const ice = local.frozen;
      // Wind pushes small ripples along; two copies of the pattern fade in and out so it never stretches.
      const flow = mix(shared.wind.mul(0.05).add(mid.gr.sub(0.5).mul(0.1)), run.mul(0.6), gutter).toVar();
      const beat = time.mul(0.55);
      const [p1, p2] = [fract(beat), fract(beat.add(0.5))];
      const w1 = tex.layer("snow", xz.mul(3.1).sub(flow.mul(p1).mul(5)), dx.mul(3.1), dy.mul(3.1)).gb;
      const w2 = tex.layer("snow", xz.yx.mul(2.7).sub(flow.yx.mul(p2).mul(4.4)).add(3.3), dx.yx.mul(2.7), dy.yx.mul(2.7)).gb;
      const breeze = smoothstep(0.5, 9, shared.wind.length()).mul(0.34).add(0.03).max(gutter.mul(0.42));
      const ripple = mix(w1, w2, p1.sub(0.5).abs().mul(2)).sub(0.5).mul(breeze).toVar();
      // Rings from drops break the mirror; where they are finer than a pixel they blur it instead.
      const clear = smoothstep(0.03, 0.008, dx.length().max(dy.length())).toVar();
      ripple.addAssign(raindrops(xz).mul(clear).mul(local.rain.sqrt()));
      const frozenBend = slopes.sub(0.5).mul(0.25).add(wide.gb.sub(0.5).mul(0.3));
      const surface = mix(ripple, frozenBend, ice).toVar();
      const fractures = tex.layer("masks", xz.mul(1.9), dx.mul(1.9), dy.mul(1.9)).b;
      // Shallow water shows the ground through it; deeper water is brown with silt.
      const deep = smoothstep(0, 0.1, waterline).toVar();
      const under = mix(colour.mul(0.72), vec3(0.036, 0.034, 0.028), deep.mul(0.75));
      const sheet = mix(vec3(0.2, 0.235, 0.26), vec3(0.45, 0.49, 0.52), smoothstep(0.35, 0.8, mid.g)).mul(fractures.mul(0.5).add(0.85));
      colour.assign(mix(colour, mix(under, mix(under, sheet, 0.55), ice), open));
      rough.assign(mix(rough, mix(clear.oneMinus().mul(local.rain).mul(0.3).add(0.05), mid.r.mul(0.25).add(0.1), ice), open));
      bend.assign(mix(bend, surface, open));
    });

    const n = vec3(plain.x.add(bend.x), plain.y, plain.z.add(bend.y)).normalize();
    out.normal.assign(cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize());
    out.rough.assign(rough.clamp(0.04, 1));
    out.metal.assign(0);
    out.open.assign(wear.r.mul(0.25).add(0.75).mul(mix(height.mul(0.35).add(0.65), float(1), snow.max(open))));
    // Water and wet paving mirror what stands around them, as far as that can be seen.
    out.pool.assign(open.max(damp.mul(hard).mul(snow.oneMinus())).mul(smoothstep(90, 45, away)));
    // Blades shade each other, so a lawn hardly mirrors the sky; without this it turns grey a few metres away.
    out.gloss.assign(mix(float(1), float(0.12), lawn.mul(snow.oneMinus()).mul(open.oneMinus())));
    out.scatter.assign(vec4(vec3(0.5, 0.7, 1).mul(snow).mul(0.55), 0));
    return colour.clamp(0.012, 0.85);
  })();

  const material = connect(new SurfaceMaterial(), colourNode, { scatter: true });
  material.specularIntensityNode = out.gloss;
  material.poolNode = out.pool;
  return material;
}

/** Shifts `coord` along the line of sight so stones have real depth near the viewer. */
function relief(tex: Sampler, coord: V2, dx: V2, dy: V2, away: F, depth: number): void {
  If(away.lessThan(9), () => {
    const view = positionViewDirection.transformDirection(cameraViewMatrix.transpose() as never) as unknown as V3;
    const steps = 8;
    const drop = view.xz.div(view.y.max(0.2)).mul(depth / steps).mul(smoothstep(9, 4, away)).negate().toVar();
    const line = float(1).toVar();
    Loop(steps, () => {
      If(tex.layer("gravel", coord, dx, dy).a.greaterThanEqual(line), () => { Break(); });
      (coord as V2 & { addAssign(v: V2): void }).addAssign(drop);
      line.subAssign(1 / steps);
    });
  });
}

/** Rings spreading from falling drops, as surface slopes. */
function raindrops(xz: V2): V2 {
  const total = vec2(0).toVar();
  for (const [size, shift] of [[0.21, 0], [0.33, 11.7]] as const) {
    const p = xz.div(size).add(shift);
    const id = floor(p);
    const luck = hash(id.x.add(id.y.mul(229)).add(60000));
    const beat = fract(time.mul(0.9).add(luck));
    const centre = vec2(fract(luck.mul(13.3)), fract(luck.mul(37.7))).mul(0.4).add(0.3);
    const d = fract(p).sub(centre);
    const r = d.length();
    const ring = sin(r.sub(beat.mul(0.45)).mul(62)).mul(smoothstep(0.07, 0, r.sub(beat.mul(0.45)).abs())).mul(beat.oneMinus());
    total.addAssign(d.div(r.max(0.01)).mul(ring).mul(0.6));
  }
  return total;
}
