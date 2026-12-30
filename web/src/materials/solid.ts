import { Color, type Node, type NodeBuilder } from "three/webgpu";
import {
  Break, cameraViewMatrix, Discard, dFdx, dFdy, float, Fn, fract, hash, If, int, Loop, mix, positionGeometry, positionView, positionViewDirection,
  positionWorld, screenCoordinate, smoothstep, step, vec2, vec3, vec4,
} from "three/tsl";
import { shared } from "../world/shared";
import {
  connect, instanceShift, local, look, luminance, out, plainNormal, snowMask, SNOW, soak, spray, SurfaceMaterial, surfaceTint, surfaceUv, surfaceWear,
  tangents, upward, type F, type Sampler, type V2, type V3, type V4,
} from "./surface";
import { LAYERS, type LayerName } from "./textures";

/** One family's numbers. All families of one kind share a shader program. */
export interface Look {
  colour: number;
  layer: LayerName;
  /** Metres one repeat covers, if not the layer's own size. */
  size?: number;
  /** Depth of the surface grain: 1 as drawn. */
  bump: number;
  /** Real depth in metres for relief seen at an angle. */
  relief?: number;
  rough: number;
  metal?: number;
  /** 0 sealed, 1 soaks up water. */
  porous: number;
  /** Units laid in a bond or grid: width, height, joint and row shift, metres. Joint 0 means the picture already has joints. */
  units?: [width: number, height: number, joint: number, shift: number];
  /** Brightness difference between units. */
  uneven?: number;
  /** Large soft blotches and run-off streaks. */
  blotch: number;
  streak: number;
  /** 1: indoors, where openness is 0.2 or less, it looks freshly painted: no run-off, few blotches, little grain. */
  tidy?: number;
  /** Colour under the surface where edges wear through. Without one, worn edges are only paler. */
  edge?: number;
  /** Colour of mortar or joint sand in the deepest parts. */
  fill?: number;
  /** Fuzz seen at grazing angles. */
  fuzz?: number;
}

/** "room" has a shader of its own in room.ts. */
export type Kind = "plain" | "relief" | "polished" | "bark" | "skin" | "paint" | "room";

const DIRT = vec3(0.105, 0.088, 0.066);

/** The shared shader for hard surfaces. Numbers come from each material, so many looks use one program. */
export function solidGraph(tex: Sampler, kind: Kind, laptop: boolean): Node<"vec3"> {
  return Fn(() => {
    const a = look("a"); // layer, repeats per metre, bump, relief
    const b = look("b"); // roughness, metalness, porous, fuzz
    const c = look("c"); // unit width, height, joint, row shift
    const d = look("d"); // uneven, blotch, streak, tidy
    const e = look("e"); // edge colour, amount
    const f = look("f"); // fill colour, amount
    const layer = int(a.x);

    const coord = surfaceUv().toVar();
    const wear = surfaceWear().toVar();
    const plain = plainNormal().toVar();
    const { t, b: bi } = tangents(coord, plain);
    const up = upward(plain).toVar();
    const away = positionView.length().toVar();

    const [dx, dy] = [dFdx(coord).mul(a.y).toVar(), dFdy(coord).mul(a.y).toVar()];

    if (kind === "relief") {
      const view = positionViewDirection;
      const slant = vec2(view.dot(t), view.dot(bi)).div(view.dot(plain).max(0.18)).mul(a.w).mul(smoothstep(14, 6, away)).toVar();
      if (laptop) {
        // Step along the line of sight until it dips below the surface, then settle between the last two steps.
        If(away.lessThan(14), () => {
          const steps = 10;
          const drop = slant.div(steps).negate();
          const p = coord.toVar();
          const line = float(1).toVar();
          const height = tex.at(layer, p.mul(a.y), dx, dy).a.toVar();
          const before = float(0).toVar();
          Loop(steps, () => {
            If(height.greaterThanEqual(line), () => { Break(); });
            before.assign(line.sub(height));
            p.addAssign(drop);
            line.subAssign(1 / steps);
            height.assign(tex.at(layer, p.mul(a.y), dx, dy).a);
          });
          const over = height.sub(line).max(0);
          p.subAssign(drop.mul(over.div(over.add(before).max(1e-4))));
          coord.assign(p);
        });
      } else {
        coord.subAssign(slant.mul(float(1).sub(tex.at(layer, coord.mul(a.y)).a)));
      }
    }

    const place = coord.add(instanceShift).toVar();
    const broad = tex.noise(place, 23).toVar();
    const grain = (kind === "plain" || kind === "polished" ? tex.loose(layer, coord.mul(a.y), broad.r, dx, dy) : tex.at(layer, coord.mul(a.y), dx, dy)).toVar();
    const mid = tex.noise(place.yx, 3.1).toVar();
    // Whole bays differ a little: this is what is left to see of a wall from far away.
    const vast = tex.noise(place.add(vec2(3.7, 8.1)), 71).toVar();
    // Drawn out downwards, so that whatever is made from it starts and ends softly along its length.
    const runs = tex.noise(place.mul(vec2(1.7, 0.13)), 9.7).toVar();

    // Base colour, unit by unit, with slow drifts in brightness and warmth.
    const tint = surfaceTint().toVar();
    const row = coord.y.div(c.y).floor();
    const cell = vec2(coord.x.div(c.x).add(row.mul(c.w)), coord.y.div(c.y)).toVar();
    const lot = hash(cell.x.floor().add(cell.y.floor().mul(157)).add(20000)).toVar();
    const tidy = d.w.mul(smoothstep(0.3, 0.2, wear.r)).toVar();
    // Pale walls are kept clean: stone grain close up, an even white from across a lawn.
    const pale = (kind === "plain" ? smoothstep(0.42, 0.6, luminance(tint)) : float(0)).toVar();
    const calm = tidy.mul(0.67).max(pale.mul(smoothstep(2, 12, away).mul(0.38).add(0.5))).toVar();
    const colour = tint.mul(mix(grain.r.mul(2), float(1), calm)).toVar();
    colour.mulAssign(lot.sub(0.5).mul(d.x).add(1));
    const nearby = smoothstep(60, 12, away).toVar();
    const tone = vast.r.sub(0.5).mul(1.1).add(broad.r.sub(0.5).mul(0.6)).add(mid.g.sub(0.5).mul(0.5).mul(nearby));
    const blotch = d.y.mul(tidy.max(pale).mul(-0.75).add(1)).toVar();
    colour.mulAssign(tone.mul(blotch).mul(2).add(1));
    const warmth = mix(vec3(1.035, 1, 0.95), vec3(0.97, 1, 1.035), vast.g.mul(0.6).add(broad.r.mul(0.4)).add(lot.sub(0.5).mul(0.6)).clamp(0, 1));
    colour.mulAssign(mix(warmth, vec3(1), tidy.max(pale).mul(0.75)));

    if (kind === "polished") {
      // Terrazzo: broken stone ground flat. A chip is a gravel stone cut through; the picture's brightness picks its colour.
      const chip = smoothstep(0.44, 0.52, grain.a).toVar();
      const pale = mix(tint, vec3(0.74, 0.71, 0.66), 0.5);
      const kinds = mix(mix(tint.mul(0.42), tint.mul(vec3(0.84, 0.76, 0.67)), smoothstep(0.35, 0.41, grain.r)), pale, smoothstep(0.57, 0.63, grain.r));
      const veins = tex.noise(place, 0.19).g.mul(0.24).add(0.88);
      colour.assign(mix(tint.mul(0.86).mul(mid.r.mul(0.1).add(0.95)), kinds.mul(veins), chip).mul(tone.mul(d.y).mul(2).add(1)));
    }
    if (kind === "bark") {
      // Pale bark is birch or aspen: smooth, with dark marks across and black scars.
      const pale = smoothstep(0.42, 0.6, luminance(tint)).toVar();
      const marks = tex.noise(coord.yx.mul(vec2(1.4, 0.36)), 0.9).b;
      const scars = smoothstep(0.62, 0.72, tex.noise(coord.mul(vec2(1.6, 1)), 2.6).g);
      const birch = tint.mul(mid.r.mul(0.24).add(0.84)).mul(smoothstep(0.7, 0.8, marks).mul(-0.72).add(1)).mul(scars.mul(-0.85).add(1));
      colour.assign(mix(colour, birch, pale));
      grain.assign(mix(grain, vec4(0.5, 0.5, 0.5, 0.6), pale.mul(scars.oneMinus()).mul(0.85)));
    }

    // Joints: from the picture's deepest parts, or drawn between units.
    const near = cell.fract().mul(c.xy);
    const gap = near.x.min(c.x.sub(near.x)).min(near.y.min(c.y.sub(near.y)));
    const soft = coord.fwidth().length().max(0.0008);
    const joint = smoothstep(c.z.mul(0.5).add(soft), c.z.mul(0.5).sub(soft), gap).mul(c.z.div(soft.mul(2)).clamp(0, 1));
    const deep = smoothstep(0.5, 0.3, grain.a).mul(step(c.z, 0.0001)).max(joint);
    colour.assign(mix(colour, f.rgb.mul(mid.g.mul(0.3).add(0.85)), deep.mul(f.w)));

    // Finish drifts in proportion: the same step that is lost on concrete makes clouds on a coated panel. Smudges show only close up.
    const rough = b.x.mul(mid.r.sub(0.5).mul(smoothstep(20, 4, away).mul(0.2).add(0.05)).add(1)).add(grain.a.oneMinus().mul(0.06)).toVar();
    const metal = b.y.mul(deep.mul(f.w).oneMinus()).toVar();

    // Shoes dull the polish along the middle of a floor and leave faint scuffs.
    if (kind === "polished") rough.assign(b.x.add(smoothstep(0.35, 0.75, broad.g).mul(0.12)).add(smoothstep(0.6, 0.8, mid.b).mul(0.08)).add(deep.mul(0.3)));

    // Edges wear through first where the grain stands proud. Paint can go altogether; the rest only in chips.
    const reach = kind === "paint" ? wear.g : wear.g.mul(wear.g).mul(0.72);
    const worn = smoothstep(0.42, 0.72, reach.add(mid.g.sub(0.5).mul(0.85)).add(grain.a.sub(0.5).mul(0.25)).mul(step(0.01, wear.g))).toVar();
    if (kind === "paint") Discard(worn.greaterThan(0.6));
    colour.assign(mix(colour, mix(colour.mul(1.3).add(0.015), e.rgb.mul(mid.r.mul(0.5).add(0.75)), e.w), worn.mul(0.75)));
    rough.assign(mix(rough, float(0.8), worn.mul(0.4)));

    // Dirt from the mesh (blue), more in corners. Where it grows towards the top of a piece there is a ledge, sill or coping above: rain
    // runs down from it in streaks, faint on pale walls. Where it grows downwards it is splash from the ground, a plain soft band.
    const streaks = smoothstep(0.42, 0.95, runs.b.mul(0.8).add(broad.r.mul(0.25))).mul(nearby.mul(0.6).add(0.4)).toVar();
    const few = smoothstep(0.42, 0.8, runs.r).mul(smoothstep(0.3, 0.7, vast.b).mul(0.7).add(0.3));
    const [across, down] = [dFdx(vec2(wear.b, positionWorld.y)).toVar(), dFdy(vec2(wear.b, positionWorld.y)).toVar()];
    const rise = across.x.mul(across.y).add(down.x.mul(down.y)).div(across.y.mul(across.y).add(down.y.mul(down.y)).max(1e-9));
    const below = smoothstep(0.005, 0.03, rise).mul(smoothstep(0.1, 0.35, wear.b));
    const grime = wear.b.mul(0.3).add(below.mul(streaks).mul(few).mul(d.z).mul(2.5).mul(tidy.max(pale.mul(0.65)).oneMinus())).add(wear.r.oneMinus().mul(0.14)).clamp(0, 0.9).toVar();
    colour.assign(mix(colour, colour.mul(0.35).add(DIRT.mul(0.45)), grime));
    colour.mulAssign(wear.r.mul(0.2).add(0.8));
    rough.assign(mix(rough, float(0.9), grime.mul(0.7)));
    metal.mulAssign(grime.mul(0.7).oneMinus());

    const slopes = grain.gb.sub(0.5).mul(a.z).mul(calm.oneMinus()).toVar();
    const n = plain.add(t.mul(slopes.x.mul(2))).add(bi.mul(slopes.y.mul(2))).normalize().toVar();

    if (kind !== "skin") {
      const ledge = upward(n);
      // Openness of 0.2 and less never sees weather, which is how rooms stay dry. Tops are soaked. Walls that drink are wet in broad patches with a few runs below ledges, coated ones carry an even film; all stay drier under cover.
      const sky = wear.r.mul(1.25).sub(0.25).clamp(0, 1);
      const patches = smoothstep(0.3, 0.7, broad.g.mul(0.55).add(vast.r.mul(0.45)).add(streaks.mul(0.18))).mul(0.6);
      const running = mix(streaks.mul(0.12).add(0.3), patches, smoothstep(0.06, 0.25, b.z));
      const wet = shared.wetness.mul(sky).mul(mix(running, float(1), smoothstep(0.2, 0.7, up))).clamp(0, 1).toVar();
      soak(colour, rough, wet, b.z);
      const film = wet.mul(smoothstep(0.85, 0.98, up)).mul(smoothstep(0.62, 0.4, grain.a.mul(0.5).add(broad.g.mul(0.5)))).toVar();
      rough.assign(mix(rough, float(0.07), film));
      n.assign(mix(n, plain, film.mul(0.8)).normalize());

      const rime = local.frost.mul(smoothstep(0.35, 0.75, mid.a.mul(0.5).add(up.mul(0.3)).add(wear.g.mul(0.3)).add(0.12))).mul(sky).mul(0.35);
      colour.assign(mix(colour, SNOW, rime));
      rough.assign(mix(rough, float(0.85), rime));

      const lying = snowMask(up, ledge, wear.r, broad.g.mul(0.5).add(mid.g.mul(0.5)), grain.a).toVar();
      const flakes = tex.layer("snow", positionWorld.xz).toVar();
      colour.assign(mix(colour, SNOW.mul(flakes.r.mul(2)), lying));
      rough.assign(mix(rough, float(0.72), lying));
      metal.mulAssign(lying.oneMinus());
      const world = cameraViewMatrix;
      const soft2 = plain.add(world.mul(vec4(flakes.g.sub(0.5).mul(1.2), 0, flakes.b.sub(0.5).mul(1.2), 0)).xyz).normalize();
      n.assign(mix(n, soft2, lying).normalize());
    }

    const rim = positionViewDirection.dot(plain).clamp(0, 1).oneMinus();
    colour.addAssign(colour.mul(rim.pow(3)).mul(b.w).mul(1.6));
    if (kind === "skin") {
      // Redder where blood is close, a faint oily shine, light that bleeds past the shadow line.
      colour.assign(colour.mul(mix(vec3(1.06, 0.94, 0.92), vec3(0.98, 1.02, 1), broad.g)));
      out.scatter.assign(vec4(0.85, 0.3, 0.18, 0.25));
    }

    out.rough.assign(rough.clamp(0.04, 1));
    out.metal.assign(metal.clamp(0, 1));
    out.normal.assign(n);
    out.open.assign(wear.r.mul(0.25).add(0.75).mul(grain.a.mul(0.2).add(0.8)));
    return colour.clamp(0.012, 0.9);
  })();
}

/** Fills a material's numbers from its family. */
export function dress(material: SurfaceMaterial, l: Look, graph: Node<"vec3">, kind: Kind): SurfaceMaterial {
  const [layer, size] = LAYERS[l.layer];
  const [width, height, joint, shift] = l.units ?? [1.7, 1.3, 0, 0];
  material.color.setHex(l.colour);
  material.a.set(layer, 1 / (l.size ?? size), l.bump, l.relief ?? 0);
  material.b.set(l.rough, l.metal ?? 0, l.porous, l.fuzz ?? 0);
  material.c.set(width, height, joint, shift);
  material.d.set(l.uneven ?? 0, l.blotch, l.streak, l.tidy ?? 0);
  linear(l.edge ?? 0, material.e, l.edge === undefined ? 0 : 1);
  linear(l.fill ?? 0x808080, material.f, l.fill === undefined ? 0 : 1);
  return connect(material, graph, { scatter: kind === "skin" });
}

function linear(hex: number, into: SurfaceMaterial["e"], w: number): void {
  const colour = new Color(hex);
  into.set(colour.r, colour.g, colour.b, w);
}

// --- Vehicles: colour and finish come from the mesh, so a whole train is one draw. ---

/** `moving` adds the per-vehicle paint colour, dirt and lamp power. */
export function vehicleGraph(tex: Sampler, moving: boolean, from: { tint: V4; finish: V4; glow: V4; paint: V4; power: V4 }): Node<"vec3"> {
  return Fn(() => {
    const { tint, finish, glow, paint, power } = from;
    const plain = plainNormal().toVar();
    const up = upward(plain).toVar();
    const p = positionGeometry;
    const side: V2 = vec2(p.z.add(p.x), p.y);
    const patch = tex.noise(side, 2.7).toVar();
    const fine = tex.noise(side, 0.9).toVar();
    const base: V3 = moving ? mix(tint.rgb, paint.rgb, tint.a) : tint.rgb;
    const colour = base.mul(fine.g.mul(0.06).add(0.97)).toVar();
    const rough = finish.x.add(patch.r.sub(0.5).mul(0.12)).toVar();
    const metal = finish.y.toVar();
    const open = finish.z;

    // Road spray climbs from the sills; the roof gathers dust.
    const splash = smoothstep(0.95, 0.15, p.y.add(patch.g.sub(0.5).mul(0.3)));
    const dirt = finish.w.add(moving ? paint.a.mul(splash.mul(0.95).add(patch.b.mul(0.06))) : float(0)).clamp(0, 0.92).toVar();
    colour.assign(mix(colour, spray(vec3(0.19, 0.17, 0.145)).mul(fine.g.mul(0.5).add(0.75)), dirt));
    rough.assign(mix(rough, float(0.93), dirt));
    metal.mulAssign(dirt.oneMinus());

    const wet = shared.wetness.mul(open).toVar();
    soak(colour, rough, wet, dirt.mul(0.8));
    const lying = snowMask(up, up, open, patch.g, fine.r).toVar();
    const flakes = tex.layer("snow", side).toVar();
    colour.assign(mix(colour, SNOW.mul(flakes.r.mul(2)), lying));
    rough.assign(mix(rough, float(0.75), lying));
    metal.mulAssign(lying.oneMinus());

    // Smooth sides mirror the street beside them, not the bright haze at the horizon: dark when it is wet, white in snow.
    const street = smoothstep(0.12, -0.2, upward(positionViewDirection.negate().reflect(plain)));
    out.gloss.assign(mix(float(1), mix(mix(float(0.75), float(0.3), shared.wetness), float(1), shared.snowCover), street));

    const lamps = moving ? glow.dot(power) : glow.dot(vec4(shared.night));
    out.glow.assign(tint.rgb.mul(lamps));
    out.rough.assign(rough.clamp(0.05, 1));
    out.metal.assign(metal);
    out.normal.assign(plain);
    out.open.assign(open.mul(0.4).add(0.6));
    return colour.clamp(0.012, 0.9);
  })();
}

/** Chain-link or punched sheet: how much of each point is wire. Holes too fine to see become their average. */
export function fenceShare(coord: V2): F {
  const p = vec2(coord.x.add(coord.y), coord.x.sub(coord.y)).div(0.05 * Math.SQRT2);
  const wire = fract(p).sub(0.5).abs();
  const near = float(0.5).sub(wire.x.max(wire.y)).mul(0.05);
  const pixel = p.fwidth().length().mul(0.05).toVar();
  const solid = smoothstep(pixel.mul(0.5), pixel.mul(-0.5), near.sub(0.002));
  return mix(solid, float(0.16), smoothstep(0.012, 0.035, pixel));
}

/** Woven or expanded metal, about two thirds solid: fine rows of slots up close, an even veil from a few metres on. */
export function meshShare(coord: V2): F {
  const row = coord.y.div(0.01);
  const slot = step(0.6, fract(row)).mul(step(0.2, fract(coord.x.div(0.03).add(row.floor().mul(0.5)))));
  return mix(slot.oneMinus(), float(0.68), smoothstep(0.0015, 0.004, coord.fwidth().length()));
}

/** Lets what is behind show through the open share. A shadow map holds no halves, so there the share becomes dots that never move. */
export function sheer(material: SurfaceMaterial, share: F): void {
  const dots = fract(fract(screenCoordinate.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189));
  material.opacityNode = share;
  material.maskNode = share.greaterThan(0.02);
  material.maskShadowNode = share.greaterThan(dots);
  // Of see-through materials three.js also reads the colour for the shadow, with a material that has none of our values.
  const colour = material.colorNode!;
  material.colorNode = Fn((builder: NodeBuilder) => (builder.material instanceof SurfaceMaterial ? vec4(vec3(colour as unknown as V3), 1) : vec4(0, 0, 0, 1)))();
}
