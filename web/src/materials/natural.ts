import { DoubleSide } from "three/webgpu";
import {
  cameraViewMatrix, dFdx, dFdy, float, Fn, fract, hash, If, instanceIndex, mix, normalWorldGeometry, positionView, positionViewDirection, positionWorld, smoothstep, step, time, uv, vec2, vec3, vec4,
} from "three/tsl";
import { shared } from "../world/shared";
import { lawnColour, STRAW } from "./ground";
import type { Textures } from "./load";
import {
  bump, connect, local, out, plainNormal, SNOW, SurfaceMaterial, surfaceBroken, surfaceTint, surfaceUv, surfaceWear, tangents, upward, type F, type Sampler, type V2, type V3,
} from "./surface";

const toView = (n: V3): V3 => cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();

/** Lying snow: wind ripples, glitter, blue light inside; sand, boot marks and ploughed blocks from the wear values. */
export function snowMaterial(tex: Sampler): SurfaceMaterial {
  return connect(new SurfaceMaterial({ color: 0xffffff }), Fn(() => {
    const xz = positionWorld.xz.toVar();
    const n0 = normalWorldGeometry.toVar();
    const flat: V2 = xz;
    const wear = surfaceWear().toVar();
    const near = tex.layer("snow", flat).toVar();
    // Ploughed snow lies in blocks of 7 to 28 cm with smaller lumps between: broken stone, seven and three times as large.
    const broken = surfaceBroken().toVar();
    const blocks = vec4(0.5).toVar();
    // Steep sides of banks are mapped from the side, whichever way they face.
    const steep = smoothstep(0.86, 0.6, n0.y).toVar();
    const eastward = step(n0.z.abs(), n0.x.abs()).toVar();
    const [sx, sy] = [dFdx(positionWorld).toVar(), dFdy(positionWorld).toVar()];
    If(steep.greaterThan(0.01), () => {
      const side = (v: V3): V2 => vec2(mix(v.x, v.z, eastward), v.y);
      near.assign(mix(near, tex.layer("snow", side(positionWorld), side(sx), side(sy)), steep));
    });
    const wide = tex.layer("snow", flat.yx.mul(0.19)).toVar();
    const mid = tex.noise(flat, 3.7).toVar();
    const fine = tex.noise(flat.yx, 0.83).toVar();
    const away = positionView.length();
    If(broken.greaterThan(0.01), () => {
      // Seen from the side on steep faces, like the snow itself.
      const lay = (v: V3): V2 => mix(v.xz, vec2(mix(v.x, v.z, eastward), v.y), step(0.5, steep)) as unknown as V2;
      const [p, px, py] = [lay(positionWorld).toVar(), lay(sx).toVar(), lay(sy).toVar()];
      const large = tex.layer("gravel", p.mul(0.14), px.mul(0.14), py.mul(0.14)).toVar();
      const small = tex.layer("gravel", p.yx.mul(0.33).add(0.37), px.yx.mul(0.33), py.yx.mul(0.33)).toVar();
      // The small ones lie in the cracks and in loose drifts of their own.
      blocks.assign(mix(large, vec4(small.r, small.b, small.g, small.a.mul(0.7)), smoothstep(0.42, 0.58, mid.g.add(large.a.sub(0.5).mul(-0.5)))));
      // The edge of a fresh stretch follows the blocks.
      broken.assign(smoothstep(0.3, 0.6, broken.add(blocks.a.sub(0.5).mul(0.4))));
    });

    const trod = smoothstep(0.1, 0.7, wear.g.add(mid.g.sub(0.5).mul(0.6)).mul(smoothstep(0, 0.1, wear.g))).toVar();
    const dirt = smoothstep(0.25, 0.8, wear.b.add(mid.r.sub(0.5).mul(0.55)).add(near.a.sub(0.5).mul(-0.3)).mul(smoothstep(0, 0.08, wear.b))).toVar();
    // Boots leave round shallow dents: the stone pattern, blurred until only lumps of 10 to 20 cm are left.
    const dents = vec4(0.5).toVar();
    If(trod.add(dirt).greaterThan(0.01), () => {
      dents.assign(tex.layer("gravel", positionWorld.xz.mul(0.42), sx.xz.mul(0.42).add(vec2(0.02, 0)), sy.xz.mul(0.42).add(vec2(0, 0.02))));
    });
    const melt = shared.wetness.mul(0.6).toVar();
    const colour = SNOW.mul(near.r.mul(2)).mul(wide.a.mul(0.1).add(0.93)).toVar();
    colour.mulAssign(trod.mul(dents.a.sub(0.5).mul(0.12).sub(0.14)).add(1).mul(melt.mul(-0.16).add(1)));
    // Hollows between the blocks see less sky, and on steep sides the facets that look down see less than those that look up. From afar only a soft change is left.
    const close = smoothstep(18, 9, away).toVar();
    const crack = smoothstep(0.62, 0.1, blocks.a).mul(broken).mul(close).toVar();
    const facet = blocks.a.sub(0.5).mul(0.1).add(blocks.b.sub(0.5).mul(steep).mul(0.55)).mul(broken).mul(close);
    colour.mulAssign(crack.mul(-0.2).add(1).mul(facet.add(1)).mul(broken.mul(mid.r.sub(0.5).mul(0.16).sub(0.04)).add(1)));
    // Ploughed banks: grey crust, brown sand, black specks from exhaust.
    const sand = vec3(0.26, 0.225, 0.18).mul(fine.a.mul(0.7).add(0.65));
    colour.assign(mix(colour, sand, dirt.mul(0.82)));
    colour.mulAssign(smoothstep(0.66, 0.8, fine.g).mul(wear.b).mul(-0.55).add(1));

    const lumps = dents.gb.sub(0.5).mul(trod.mul(1.5).add(dirt.mul(0.8)));
    // Wind ripples only here and there, as on the ground.
    const windy = smoothstep(0.5, 0.72, tex.noise(xz, 37).g).mul(0.75).add(0.25);
    const slope = near.gb.sub(0.5).mul(0.7).add(wide.gb.sub(0.5).mul(0.5)).mul(windy).add(mid.rg.sub(0.5).mul(0.05)).mul(broken.mul(-0.7).add(1)).add(lumps)
      .add(blocks.gb.sub(0.5).mul(1.2).mul(broken).mul(close)).toVar();
    // Single crystals flash when they happen to mirror the sun.
    const crystal = tex.noise(flat, 0.61).a.toVar();
    const flash = smoothstep(0.78, 0.86, crystal).mul(smoothstep(14, 3, away)).mul(dirt.oneMinus()).toVar();
    slope.addAssign(vec2(fract(crystal.mul(91.7)).sub(0.5), fract(crystal.mul(47.3)).sub(0.5)).mul(flash).mul(0.9));

    out.normal.assign(toView(n0.add(mix(
      vec3(slope.x, 0, slope.y),
      vec3(slope.x.mul(eastward.oneMinus()), slope.y, slope.x.mul(eastward)),
      steep,
    ))));
    out.rough.assign(mix(mix(float(0.72), float(0.24), flash), float(0.42), melt.max(trod.mul(0.35))).clamp(0.05, 1));
    out.metal.assign(0);
    out.open.assign(wear.r.mul(0.3).add(0.7).mul(near.a.mul(0.12).add(0.88)).mul(crack.mul(-0.38).add(1)));
    out.scatter.assign(vec4(vec3(0.52, 0.72, 1).mul(dirt.oneMinus()).mul(0.62), 0.18));
    return colour.clamp(0.03, 0.85);
  })(), { scatter: true });
}

/** A skating rink: white paint under a finger of ice, resurfaced a while ago. It knows no weather; ponds and puddles freeze by themselves. */
export function iceMaterial(tex: Sampler): SurfaceMaterial {
  const material = connect(new SurfaceMaterial({ color: 0xe9f1f5 }), Fn(() => {
    const coord = surfaceUv().toVar();
    const plain = plainNormal().toVar();
    const { t, b } = tangents(coord, plain);
    const cloud = tex.noise(coord, 5.3).toVar();
    const wide = tex.noise(coord.yx, 19).toVar();
    const wear = surfaceWear();
    const milky = cloud.r.mul(0.6).add(wide.g.mul(0.4)).toVar();
    // Skates leave long, slightly bent scratches: in each of three directions one arc per strip of 2.6 x 0.3 m, where chance allows.
    const pixel = coord.fwidth().length().toVar();
    const marks = float(0).toVar();
    for (const [turn, seed] of [[0.25, 3], [1.35, 5003], [2.5, 9001]] as const) {
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      const strip = vec2(coord.x.mul(c).add(coord.y.mul(s)).div(2.6), coord.y.mul(c).sub(coord.x.mul(s)).div(0.3)).toVar();
      const luck = (k: number): F => hash(strip.x.floor().mul(131).add(strip.y.floor()).add(seed * 7 + k + 40000)) as unknown as F;
      const u = strip.x.fract().sub(0.5).toVar();
      const arc = luck(0).mul(0.4).add(0.3).add(u.mul(luck(1).sub(0.5)).mul(0.35)).add(u.mul(u).mul(luck(2).sub(0.5)).mul(0.5));
      const off = strip.y.fract().sub(arc).abs().mul(0.3);
      const ends = smoothstep(luck(3).mul(0.3).add(0.2), 0.1, u.abs());
      marks.addAssign(smoothstep(pixel.mul(0.6).add(0.003), 0, off).mul(ends).mul(float(0.003).div(pixel.mul(0.6).add(0.003))).mul(step(0.45, luck(4))));
    }
    marks.assign(marks.mul(cloud.b.mul(0.7).add(0.5)).clamp(0, 1));
    const colour = surfaceTint().mul(milky.mul(0.1).add(0.86)).toVar();
    // On white ice the grooves show as thin grey lines.
    colour.assign(mix(colour, vec3(0.3, 0.36, 0.42), marks.mul(0.85)));
    colour.assign(mix(colour, vec3(0.25, 0.22, 0.18), wear.b.mul(0.2)));
    out.normal.assign(plain.add(t.mul(cloud.g.sub(0.5).mul(0.012))).add(b.mul(cloud.a.sub(0.5).mul(0.012))).normalize());
    out.rough.assign(milky.mul(0.12).add(0.1).add(marks.mul(0.25)).clamp(0.04, 1));
    out.metal.assign(0);
    // Rooms say 0.2 to keep rain out, not because they are dark.
    out.open.assign(wear.r.mul(0.25).add(0.75));
    out.scatter.assign(vec4(0.6, 0.8, 1, 0.3));
    return colour;
  })(), { scatter: true });
  material.ior = 1.31;
  return material;
}

/** Ponds and fountains. Small waves drift with the wind; still water freezes over in the cold. */
export function waterMaterial(tex: Sampler): SurfaceMaterial {
  const material = connect(new SurfaceMaterial({ color: 0x2c3a36 }), Fn(() => {
    const xz = positionWorld.xz.toVar();
    const swirl = tex.noise(xz, 9).rg.sub(0.5);
    const flow = shared.wind.mul(0.06).add(swirl.mul(0.25)).toVar();
    const beat = time.mul(0.4);
    const [p1, p2] = [fract(beat), fract(beat.add(0.5))];
    const wave = (size: number, p: F, shift: number): V2 => tex.layer("snow", xz.mul(size).sub(flow.mul(p).mul(6)).add(shift)).gb;
    const strength = smoothstep(0, 9, shared.wind.length()).mul(0.5).add(0.09);
    const small = mix(wave(2.2, p1, 0), wave(2.2, p2, 3.7), p1.sub(0.5).abs().mul(2));
    const large = mix(wave(0.6, p1, 1.3), wave(0.6, p2, 5.1), p1.sub(0.5).abs().mul(2));
    const slope = small.add(large).sub(1).mul(strength).mul(local.frozen.oneMinus()).toVar();
    const marks = tex.layer("masks", xz.mul(0.9)).b;
    const cloud = tex.noise(xz, 5.3).toVar();
    const facing = positionViewDirection.dot(plainNormal()).clamp(0, 1);
    const ice = mix(vec3(0.22, 0.27, 0.29), vec3(0.5, 0.54, 0.56), smoothstep(0.3, 0.8, cloud.g)).add(marks.mul(0.2));
    const cover = local.frozen.mul(smoothstep(0.62, 0.5, cloud.r.mul(0.6).add(cloud.g.mul(0.4)).sub(shared.snowCover.mul(0.35)))).toVar();
    // Looking straight down you see into the water; at a slant only the sky.
    const colour = surfaceTint().mul(mix(float(0.55), float(1.6), facing)).toVar();
    colour.assign(mix(mix(colour, ice, local.frozen), SNOW, cover.mul(shared.snowCover)));
    out.normal.assign(plainNormal().add(cameraViewMatrix.mul(vec4(slope.x, 0, slope.y, 0)).xyz).normalize());
    out.rough.assign(mix(float(0.04), mix(float(0.16), float(0.7), cover.mul(shared.snowCover)), local.frozen));
    out.metal.assign(0);
    out.open.assign(1);
    out.scatter.assign(vec4(0.3, 0.6, 0.55, 0.3));
    return colour.clamp(0.01, 0.85);
  })(), { scatter: true });
  material.ior = 1.33;
  return material;
}

/** Sprigs from the leaf picture: glow against the light, turn with the year, carry snow and frost. */
export function leafMaterial(tex: Sampler, leaves: Textures["leaves"]): SurfaceMaterial {
  const material = connect(new SurfaceMaterial({ color: 0x5f7f2f, side: DoubleSide }), Fn((builder) => {
    const { autumnNode, leafNode, snowNode } = builder.material as SurfaceMaterial;
    const coord = surfaceUv();
    const leaf = (leafNode ? vec4(leafNode) : leaves.sample(coord)).toVar();
    const wear = surfaceWear().toVar();
    const plain = plainNormal().toVar();
    const isLeaf = smoothstep(0.15, 0.3, leaf.g).toVar();
    // Each leaf turns at its own time; whole trees and branches differ through wear alpha.
    const own = leaf.g.sub(0.35).div(0.65).clamp(0, 1).toVar();
    const vary = wear.a.sub(0.5).toVar();
    const turned = smoothstep(0, 0.35, shared.autumn.mul(1.35).sub(own.mul(0.55)).sub(vary.mul(0.3))).toVar();
    const gold: V3 = autumnNode ? vec3(autumnNode) : mix(vec3(0.62, 0.36, 0.035), vec3(0.5, 0.15, 0.03), own.mul(own));
    const green = surfaceTint().mul(mix(vec3(0.82, 0.92, 0.75), vec3(1.22, 1.08, 1.05), own)).mul(vary.mul(0.35).add(1));
    const twig = leafNode ? surfaceTint() : vec3(0.115, 0.09, 0.07);
    const colour = mix(twig, mix(green, gold.mul(vary.mul(0.4).add(1)), turned), isLeaf).mul(leaf.r.mul(2)).toVar();
    const up = upward(plain).abs();
    const patch = tex.noise(coord.mul(5).add(positionWorld.xz), 3).toVar();
    const lying = shared.snowCover.mul(snowNode ? float(snowNode) : wear.r.mul(up.mul(0.75).add(0.3))).sub(patch.g.mul(0.55)).toVar();
    const snow = smoothstep(0.12, 0.3, lying);
    const rime = local.frost.mul(smoothstep(0.45, 0.8, patch.r.mul(0.6).add(leaf.r.mul(0.4)))).mul(0.4);
    colour.assign(mix(colour, SNOW, snow.max(rime)));
    out.rough.assign(mix(mix(float(0.55), float(0.85), turned), float(0.28), shared.wetness.mul(0.7)).max(snow.mul(0.75)));
    out.metal.assign(0);
    out.normal.assign(plain);
    // Inner leaves see little sky, so they catch and mirror less of it. Needles let no light through.
    out.open.assign(wear.r.mul(0.75).add(0.25));
    out.gloss.assign(wear.r.mul(0.7));
    const thin = smoothstep(0.55, 0.45, leaf.b).mul(leaf.b.oneMinus()).mul(isLeaf).mul(snow.oneMinus());
    out.scatter.assign(vec4(mix(vec3(0.7, 1.2, 0.4), vec3(1.25, 0.95, 0.5), turned).mul(thin), 0.85));
    return colour.clamp(0.01, 0.85);
  })(), { scatter: true });
  material.specularIntensityNode = out.gloss;
  material.sheet = true;
  material.maskFor = ({ leafNode, uvNode }) => (leafNode ? vec4(leafNode) : leaves.sample(uvNode ?? uv())).a.greaterThan(0.5);
  material.maskNode = material.maskFor(material);
  return material;
}

/** Blades of grass, coloured like the lawn below so the edge between them never shows. */
export function grassMaterial(tex: Sampler): SurfaceMaterial {
  // Little sky sheen, like the lawn below.
  return connect(new SurfaceMaterial({ side: DoubleSide, specularIntensity: 0.25 }), Fn((builder) => {
    const material = builder.material as SurfaceMaterial;
    const height = surfaceUv().y.clamp(0, 1).toVar();
    const wear = surfaceWear().toVar();
    const lawn = (material.tintNode ? vec3(material.tintNode) : lawnColour(tex, positionWorld.xz)).toVar();
    const luck = fract(float(instanceIndex).mul(0.618034)).mul(0.5).add(wear.a.mul(0.5)).toVar();
    if (material.dryNode) lawn.assign(mix(lawn, STRAW.mul(luck.mul(0.7).add(0.85)), smoothstep(0, 0.4, material.dryNode.mul(1.4).sub(luck))));
    const colour = lawn.mul(mix(float(0.6), float(1.45), height)).mul(luck.mul(0.5).add(0.78)).toVar();
    colour.assign(mix(colour, vec3(0.3, 0.25, 0.14), smoothstep(0.7, 1, height).mul(smoothstep(0.6, 0.9, luck)).mul(0.7)));
    colour.assign(mix(colour, SNOW, local.frost.mul(height).mul(0.45).max(shared.snowCover.mul(smoothstep(0.75, 0.2, height)).mul(0.6))));
    const plain = plainNormal();
    // Blades share the lawn's upward light instead of flickering with their own flat faces.
    const lift = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz;
    out.normal.assign(bump(mix(plain, lift, 0.55).normalize(), vec3(0), vec3(0), vec2(0.5), 0));
    // Drops sit on blades that stand every way: a wet lawn is darker and greener, never a mirror for the sky.
    colour.mulAssign(shared.wetness.mul(-0.22).add(1));
    out.rough.assign(mix(float(0.8), float(0.6), shared.wetness));
    out.metal.assign(0);
    out.open.assign(height.mul(0.6).add(0.4));
    out.scatter.assign(vec4(mix(vec3(1, 0.9, 0.6), vec3(0.9, 1.15, 0.35), shared.leaves), height.mul(0.7)));
    return colour.clamp(0.01, 0.85);
  })(), { scatter: true });
}
