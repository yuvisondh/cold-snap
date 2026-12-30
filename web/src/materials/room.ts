import { type Node } from "three/webgpu";
import { dFdx, dFdy, float, Fn, hash, If, int, mix, positionView, positionWorld, smoothstep, step, vec2, vec3 } from "three/tsl";
import { instanceShift, look, out, plainNormal, surfaceTint, surfaceUv, surfaceWear, tangents, upward, type F, type Sampler, type V2 } from "./surface";
import { LAYERS } from "./textures";

const DIRT = vec3(0.105, 0.088, 0.066);
/** Height of `concrete` on average, instead of the grain: its clouds would darken a wall in patches. */
const MEAN = 0.64;

/** How fast a value grows per metre of `along`. Right where it depends on nothing else. */
const growth = (value: F, along: F): F => {
  const [across, down] = [dFdx(vec2(value, along)).toVar(), dFdy(vec2(value, along)).toVar()];
  return across.x.mul(across.y).add(down.x.mul(down.y)).div(across.y.mul(across.y).add(down.y.mul(down.y)).max(1e-9)) as F;
};
/** Metres to where a value that grows this fast reaches 1. Far away if it does not grow, even if it is 1 already. */
const metresTo = (value: F, slope: F): F => value.oneMinus().add(step(slope, 0.002)).div(slope.max(1e-4)) as F;

/**
 * Painted walls, ceilings and floor tiles inside: one even colour, worn only at the foot of walls (blue) and at corners (green), see README.
 * Apart from the shader of outdoor surfaces, because rooms have no weather and nothing here may cost anything outdoors.
 */
export function roomGraph(tex: Sampler): Node<"vec3"> {
  return Fn(() => {
    const a = look("a"); // layer, repeats per metre, bump
    const b = look("b"); // roughness
    const c = look("c"); // unit width, height, joint, row shift
    const d = look("d"); // uneven
    const e = look("e"); // edge colour, amount
    const f = look("f"); // joints: twice this, times the unit's own colour; amount

    const coord = surfaceUv().toVar();
    const wear = surfaceWear().toVar();
    const plain = plainNormal().toVar();
    const { t, b: bi } = tangents(coord, plain);
    const up = upward(plain).toVar();
    const [dx, dy] = [dFdx(coord).toVar(), dFdy(coord).toVar()];

    const place = coord.add(instanceShift).toVar();
    const mid = tex.noise(place.yx, 3.1).toVar();
    const grain = tex.loose(int(a.x), coord.mul(a.y), mid.r, dx.mul(a.y), dy.mul(a.y)).toVar();

    // The soft light of rooms hardly shows a bump, so close up the grain is shaded by its slope, as from a lamp above. Slopes make no clouds:
    // over any larger piece they come to nothing.
    const tint = surfaceTint().toVar();
    const slopes = grain.gb.sub(0.5).mul(a.z).toVar();
    const colour = tint.mul(slopes.x.mul(0.6).add(slopes.y.mul(0.8)).mul(smoothstep(4, 1.5, positionView.length())).mul(1.2).add(1)).toVar();

    // Tiles differ a little, but not where they are finer than a pixel: there they would flicker.
    const pixel = dx.abs().add(dy.abs()).max(0.0008).toVar();
    const cell = vec2(coord.x.div(c.x).add(coord.y.div(c.y).floor().mul(c.w)), coord.y.div(c.y)).toVar();
    const lot = hash(cell.x.floor().add(cell.y.floor().mul(157)).add(20000));
    colour.mulAssign(lot.sub(0.5).mul(d.x).mul(smoothstep(0.5, 0.12, pixel.x.max(pixel.y).div(c.x))).add(1));

    // A joint is averaged over exactly the width of a pixel, in each direction by itself. So thin joints keep their weight, those that run away
    // from the viewer stay sharp, and far away all go over to their mean without a flicker.
    const near = cell.fract().mul(c.xy);
    const upTo = (x: F, size: F): F => x.div(size).floor().mul(c.z).add(x.sub(x.div(size).floor().mul(size)).min(c.z));
    const share = (x: F, size: F, over: F): F => upTo(x.add(c.z.add(over).mul(0.5)), size).sub(upTo(x.add(c.z.sub(over).mul(0.5)), size)).div(over);
    const joint = share(near.x, c.x, pixel.x).max(share(near.y, c.y, pixel.y)).toVar();
    colour.assign(mix(colour, tint.mul(f.rgb).mul(2), joint.mul(f.w)));
    const rough = b.x.add((1 - MEAN) * 0.06).add(joint.mul(0.35)).toVar();

    // Corners that people brush against are chipped within about 6 cm.
    const reach = smoothstep(0.06, 0, metresTo(wear.g, growth(wear.g, coord.x).abs())).toVar();
    const worn = smoothstep(0.42, 0.72, reach.add(mid.g.sub(0.5).mul(0.85)).add(grain.a.sub(0.5).mul(0.25)).mul(step(0.01, reach))).toVar();
    colour.assign(mix(colour, mix(colour.mul(1.3).add(0.015), e.rgb.mul(mid.r.mul(0.5).add(0.75)), e.w), worn.mul(0.75)));
    rough.assign(mix(rough, float(0.8), worn.mul(0.4)));

    // Walls have a grey rim along the skirting from mops, and up to 0.3 m the marks of shoes. Floors show slush and ceilings water stains, but not
    // the slight dirt that differs from corner to corner and would look like clouds.
    const foot = metresTo(wear.b, growth(wear.b, positionWorld.y).negate()).toVar();
    const dirt = wear.b.sub(0.2).max(0).mul(1.25).mul(step(0.5, up.abs())).add(0.1).toVar();
    If(up.abs().lessThan(0.5).and(foot.lessThan(0.34)), () => {
      // Leaning a little, so that the pattern comes back at another height each time.
      const lean = (p: V2): V2 => vec2(p.y.add(p.x.mul(0.083)), p.x).mul(LAYERS.noise[1] / 0.55);
      const marks = tex.layer("noise", lean(place), lean(dx), lean(dy)).b;
      const many = smoothstep(0.34, 0.03, foot).mul(smoothstep(0.4, 0.65, mid.r).mul(0.65).add(0.35));
      dirt.addAssign(smoothstep(0.68, 0.75, marks.add(many.sub(1).mul(0.22))).mul(smoothstep(0.32, 0.22, foot)).mul(2.2));
      dirt.addAssign(smoothstep(0.13, 0, foot).mul(mid.g.mul(0.4).add(0.24)));
    });
    const grime = dirt.mul(0.3).add(wear.r.oneMinus().mul(0.14)).clamp(0, 0.9).toVar();
    colour.assign(mix(colour, colour.mul(0.35).add(DIRT.mul(0.45)), grime));
    colour.mulAssign(wear.r.mul(0.2).add(0.8));

    out.rough.assign(mix(rough, float(0.9), grime.mul(0.7)).clamp(0.04, 1));
    out.metal.assign(0);
    out.normal.assign(plain.add(t.mul(slopes.x.mul(2))).add(bi.mul(slopes.y.mul(2))).normalize());
    out.open.assign(wear.r.mul(0.25).add(0.75).mul(MEAN * 0.2 + 0.8));
    return colour.clamp(0.012, 0.9);
  })();
}
