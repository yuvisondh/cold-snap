import { type Node } from "three/webgpu";
import {
  dFdx, dFdy, Discard, float, floor, Fn, fract, hash, mix, positionGeometry, positionViewDirection, select, smoothstep, step, time, varying, vec2, vec3, vec4,
} from "three/tsl";
import { shared } from "../world/shared";
import { connect, local, out, plainNormal, snowMask, SNOW, soak, spray, SurfaceMaterial, surfaceTint, surfaceUv, surfaceWear, tangents, upward, type F, type Sampler, type V2, type V3 } from "./surface";

const STOREY = 3.9;
const CEILING = 3;

/**
 * Double glazing with rooms behind it. The rooms are not geometry: each pixel follows the line of sight into a box
 * and paints the wall, floor, ceiling or desk it meets.
 * `glass`: u = metres from the left of the room, v = metres above the floor, wear alpha = one number per room.
 *   Green runs from 0 to 1 across each pane and blue from 0.35 at its foot to 0.1 at its top.
 * `curtainwall`: continuous metres along and up the wall; frames, spandrels and rooms are laid out here.
 */
export function glassMaterial(tex: Sampler, framed: boolean, laptop: boolean): SurfaceMaterial {
  const colourNode = Fn(() => {
    const coord = surfaceUv().toVar();
    const wear = surfaceWear().toVar();
    const plain = plainNormal().toVar();
    const { t, b } = tangents(coord, plain);
    const pixel = dFdx(coord).length().max(dFdy(coord).length()).toVar();
    const tint = surfaceTint().toVar();

    // Which room, which pane.
    const wide = framed ? 4.5 : 7;
    const room = framed ? vec2(floor(coord.x.div(wide)), floor(coord.y.div(STOREY))) : vec2(0, floor(coord.y.div(STOREY)));
    const inside = (framed ? vec2(fract(coord.x.div(wide)).mul(wide), fract(coord.y.div(STOREY)).mul(STOREY)) : vec2(coord.x.max(0.02), fract(coord.y.div(STOREY)).mul(STOREY))).toVar();
    const seed = wear.a.mul(255).round().mul(61).add(room.x.mul(7919)).add(room.y.mul(104729)).add(1e6).toVar();
    const luck = (k: number): F => hash(seed.add(k * 1013));
    // Where in its pane: 0 to 1 from left to right and from foot to top, and the pane's size in metres.
    const change = (x: F) => vec2(dFdx(x), dFdy(x)).length();
    const known = framed ? null : change(wear.g).greaterThan(1e-5).toVar();
    const width = known ? select(known, change(coord.x).div(change(wear.g).max(1e-5)), float(1.6)).toVar() : float(1.5);
    // The model builder adds soil near the ground, up to 0.85. Cut it off per corner, or two thirds of a ground-floor pane count as its foot.
    const climb = varying(float(0.35).sub(surfaceWear().b).max(0).div(0.25), "vClimb").toVar();
    const height = known ? select(known, change(coord.y).div(change(climb).max(1e-5)), float(STOREY)).toVar() : float(3.05);
    const spot = (known
      ? select(known, vec2(wear.g, climb), fract(coord.div(vec2(1.6, STOREY))))
      : vec2(fract(coord.x.div(1.5)), fract(coord.y.div(STOREY)).mul(STOREY / 3.05))).clamp(0, 1).toVar();
    // Two numbers for each pane, from -1 to 1. They follow from its middle, so small errors in its size do no harm.
    const middle = coord.x.add(float(0.5).sub(spot.x).mul(width)).add(room.y.mul(5.3));
    const own = vec2(middle.mul(2.3).add(seed.mul(0.37)).sin(), middle.mul(3.7).add(seed.mul(0.71)).sin()).toVar();
    const paneLuck = own.x.mul(0.5).add(0.5).toVar();

    // --- The room, in metres: x right, y up, z inwards. ---
    const view = positionViewDirection.negate();
    const ray = vec3(view.dot(t), view.dot(b), view.dot(plain).negate().max(0.02)).toVar();
    const depth = mix(float(4), float(7.5), luck(1)).toVar();
    const far = vec3(
      select(ray.x.greaterThan(0), float(wide).sub(inside.x), inside.x.negate()).div(select(ray.x.abs().lessThan(1e-3), float(1e-3), ray.x)),
      select(ray.y.greaterThan(0), float(CEILING).sub(inside.y), inside.y.negate()).div(select(ray.y.abs().lessThan(1e-3), float(1e-3), ray.y)),
      depth.div(ray.z),
    ).max(0).toVar();
    const reach = far.x.min(far.y).min(far.z).toVar();
    const hit = vec3(inside, 0).add(ray.mul(reach)).toVar();
    const onSide = step(far.x, far.y.min(far.z));
    const onFlat = step(far.y, far.x.min(far.z)).mul(onSide.oneMinus());
    const above = step(0, ray.y);
    const blur = pixel.mul(reach.add(1)).toVar();
    const crisp = smoothstep(0.35, 0.05, blur).toVar();

    const paintColour = mix(mix(vec3(0.62, 0.6, 0.55), vec3(0.5, 0.55, 0.58), step(0.55, luck(2))), vec3(0.42, 0.3, 0.2), step(0.86, luck(2))).toVar();
    // Back wall: a door and a board or shelves.
    const door = step(hit.x.sub(luck(3).mul(3).add(0.4)).sub(0.45).abs(), 0.45).mul(step(hit.y, 2.1));
    const board = step(hit.x.sub(luck(4).mul(2.6).add(1)).sub(0.9).abs(), 0.9).mul(step(hit.y.sub(1.5).abs(), 0.55));
    const books = hash(floor(hit.x.mul(16)).add(floor(hit.y.mul(3)).mul(57)).add(seed));
    const back = mix(mix(paintColour, vec3(0.2, 0.13, 0.08), door), mix(vec3(0.75), vec3(0.35, 0.22, 0.16).mul(books.mul(1.3).add(0.3)), step(0.5, luck(5))), board.mul(door.oneMinus()));
    const side = paintColour.mul(0.82);
    // Ceiling tiles with strip lights; carpet below.
    const grid = smoothstep(0.03, 0.01, fract(hit.xz.div(0.6)).sub(0.5).abs().sub(0.5).abs().x.min(fract(hit.xz.div(0.6)).sub(0.5).abs().sub(0.5).abs().y)).mul(crisp);
    const tube = step(fract(hit.x.div(2.4).add(0.1)).sub(0.5).abs(), 0.075).mul(step(fract(hit.z.div(1.8)).sub(0.5).abs(), 0.36));
    const top = vec3(0.6).mul(grid.mul(-0.25).add(1));
    const carpet = mix(vec3(0.1, 0.1, 0.11), vec3(0.17, 0.12, 0.09), luck(6));
    const scene = mix(mix(back, side, onSide), mix(carpet, top, above), onFlat).mul(crisp.mul(0.5).add(0.5).mul(mix(float(1), float(0.8), hit.y.div(CEILING).oneMinus()))).toVar();
    const strip = tube.mul(onFlat).mul(above).toVar();

    // Desks, chairs and screens on one upright plane part of the way in.
    const plane = mix(float(0.7), float(2.2), luck(7));
    const near = plane.div(ray.z).toVar();
    const at = vec3(inside, 0).add(ray.mul(near)).toVar();
    const lump = hash(floor(at.x.div(0.42)).add(seed.mul(3)));
    const tall = select(lump.greaterThan(0.72), float(1.22), select(lump.greaterThan(0.25), float(0.74), float(0.05)));
    const thing = step(at.y, tall).mul(step(near, reach)).mul(step(0, at.y)).mul(step(luck(8), 0.8)).toVar();
    const stuff = mix(vec3(0.05, 0.05, 0.055), vec3(0.24, 0.17, 0.11), step(lump, 0.72).mul(step(0.66, at.y))).toVar();
    scene.assign(mix(scene, stuff, thing));
    strip.mulAssign(thing.oneMinus());

    // --- Light in the room: daylight fades inwards; lamps are on in some rooms by day and in many at night. ---
    const inwards = mix(hit.z, plane, thing);
    const daylight = shared.skyLight.mul(0.5).add(shared.sunColour.mul(0.045)).mul(inwards.mul(-0.33).exp().mul(0.5).add(0.05)).div(Math.PI);
    const lit = step(luck(9), mix(float(0.42), float(0.56), shared.night)).toVar();
    const warm = mix(vec3(1, 0.86, 0.66), vec3(0.9, 0.97, 1), step(0.4, luck(10)));
    const power = lit.mul(mix(float(0.32), float(1), shared.night)).mul(luck(11).mul(0.6).add(0.55)).toVar();
    const glow = scene.mul(daylight.add(warm.mul(power).mul(0.75))).add(warm.mul(strip).mul(power).mul(3)).toVar();
    // At night, dark rooms still catch a little light from the corridor.
    glow.addAssign(scene.mul(vec3(0.02, 0.018, 0.015)).mul(shared.night));

    // --- Blinds: part way down, tilted open, or closed. They hang just inside the glass and take real light. ---
    const kind = luck(12).toVar();
    const drop = select(kind.lessThan(0.38), float(0), select(kind.lessThan(0.72), luck(13).mul(0.75).add(0.1), float(1))).toVar();
    const uneven = paneLuck.sub(0.5).mul(0.12).mul(step(0.05, drop)).mul(step(drop, 0.95));
    const sheet = smoothstep(pixel, pixel.negate(), float(CEILING).mul(drop.add(uneven).oneMinus()).sub(inside.y).add(0.0)).mul(step(0.01, drop)).toVar();
    const slats = fract(inside.y.div(0.05).add(ray.y.div(ray.z).mul(0.5)));
    const slat = mix(float(0.62), smoothstep(0, 0.75, slats).mul(0.55).add(0.3), smoothstep(0.02, 0.006, pixel));
    const cloth = mix(vec3(0.55, 0.53, 0.48), vec3(0.4, 0.42, 0.44), step(0.6, luck(14)));
    const see = mix(float(1), float(0.14), sheet).toVar();
    glow.mulAssign(see);
    glow.addAssign(cloth.mul(warm).mul(power).mul(sheet).mul(0.22).mul(slat));

    // Panes between rooms (red 0.2 or less) get no frost, no mist and no dried rain.
    const outside = smoothstep(0.2, 0.3, wear.r).toVar();
    const dust = tex.noise(coord, 2.3).toVar();
    const smear = tex.noise(coord.mul(vec2(1, 0.5)), 5.1).toVar();
    const near2 = tex.noise(coord, 0.61).toVar();
    // Metres from the frame at the sides and at the foot.
    const [aside, foot] = [spot.x.min(spot.x.oneMinus()).mul(width).toVar(), spot.y.mul(height).toVar()];

    // --- Dirt: washed panes with a little even dust along the foot and in the lower corners. Sun on dark glass shows the least trace higher up. ---
    const settled = smoothstep(0.1, 0, foot).mul(0.5).add(smoothstep(0.28, 0, foot.add(aside)).mul(0.6)).mul(smear.g.mul(0.8).add(0.4));
    const film = settled.mul(0.07).add(smear.g.mul(0.008)).add(0.003).toVar();

    // --- Coating: the colour in the name is what the building's glass mirrors; dark glass also swallows more. ---
    const most = tint.r.max(tint.g).max(tint.b).max(0.02).toVar();
    const hue = tint.div(most).toVar();
    const coloured = smoothstep(0.12, 0.6, most.sub(tint.r.min(tint.g).min(tint.b)).div(most)).toVar();
    const dark = smoothstep(0.13, 0.02, tint.dot(vec3(0.2126, 0.7152, 0.0722))).toVar();
    // The outer face mirrors in plain white, so even strongly coloured glass keeps some of the sky's own colour.
    const coat = mix(vec3(0.125, 0.135, 0.13), hue.mul(0.55).add(0.45).mul(0.17), coloured).toVar();
    const pass = mix(vec3(0.82, 0.88, 0.86), hue, 0.55).mul(mix(float(0.82), float(0.34), dark)).toVar();
    // What is mirrored cannot shine through: from the side the room disappears behind the reflection.
    const facing = view.dot(plain).abs().clamp(0, 1);
    const through = mix(coat, vec3(1), facing.oneMinus().pow(5)).oneMinus().toVar();
    const colour = cloth.mul(slat).mul(sheet).mul(0.6).mul(pass).mul(through).add(tint.mul(0.1)).add(vec3(0.47, 0.44, 0.4).mul(film)).toVar();
    glow.mulAssign(pass.mul(through).mul(film.mul(1.5).oneMinus()));

    // --- Shape: each pane is set slightly crooked, rolled ever so slightly wavy, and bows with the air shut between the two. ---
    const fine = smoothstep(0.12, 0.02, pixel);
    const swell = spot.sub(0.5).mul(mix(float(-0.013), float(0.009), shared.leaves)).mul(own.y.mul(0.3).add(1)).toVar();
    // Rollers leave faint, even waves. Anything uneven inside a pane would fold straight lines in the mirror into marble.
    const waves = vec2(0, coord.y.mul(21).add(own.x.mul(9)).sin().mul(0.0004).mul(fine)).toVar();
    const lean = own.mul(0.0045).add(swell).add(waves).toVar();
    const behind = own.yx.mul(vec2(0.004, -0.004)).sub(swell).add(waves.mul(0.6)).toVar();
    const rough = float(0.03).add(film.mul(1.4)).toVar();
    const metal = float(0).toVar();
    const gloss = float(1).toVar();

    if (framed) {
      // Aluminium grid with a solid band at each floor.
      const grid2 = vec2(fract(coord.x.div(1.5)).sub(0.5).abs().mul(-1).add(0.5).mul(1.5), fract(coord.y.div(STOREY)).mul(STOREY));
      const upright = smoothstep(pixel.add(0.032), float(0.032).sub(pixel), grid2.x).mul(float(0.064).div(pixel.mul(1.2).add(0.064)));
      const bar = smoothstep(pixel.add(0.035), float(0.035).sub(pixel), grid2.y.min(grid2.y.sub(3.05).abs()).min(float(STOREY).sub(grid2.y)));
      const frame = upright.max(bar.mul(float(0.07).div(pixel.mul(1.2).add(0.07)))).clamp(0, 1).toVar();
      const spandrel = step(3.05, grid2.y).mul(frame.oneMinus()).toVar();
      colour.assign(mix(colour, mix(tint, vec3(0.06, 0.07, 0.08), 0.35).mul(paneLuck.mul(0.12).add(0.94)), spandrel));
      glow.mulAssign(spandrel.oneMinus().mul(frame.oneMinus()));
      colour.assign(mix(colour, vec3(0.36, 0.37, 0.38).mul(dust.b.mul(0.2).add(0.88)), frame));
      rough.assign(mix(rough, float(0.42), frame));
      metal.assign(frame.mul(0.7));
      lean.mulAssign(frame.oneMinus());
      behind.assign(mix(behind, lean, frame));
      coat.assign(mix(coat, vec3(0.04), frame));
      lean.addAssign(vec2(smoothstep(0.02, 0.034, grid2.x).mul(select(fract(coord.x.div(1.5)).lessThan(0.5), float(0.5), float(-0.5))).mul(upright), 0));
    }

    // Weather on the outside: drops and film when wet, frost ferns creeping in from the corners when cold.
    const beads = smoothstep(0.7, 0.82, dust.a.mul(0.45).add(dust.g.mul(0.6))).mul(shared.wetness).mul(wear.r).mul(smoothstep(0.012, 0.003, pixel));
    lean.addAssign(dust.ba.sub(0.5).mul(beads).mul(0.35));
    // Two panes keep the room's warmth in: clear down to about -10 °C, then frost grows a hand up from the foot, thinning out into mist.
    const vein = (n: F) => n.sub(0.5).abs().mul(-5).add(1).max(0);
    const feather = vein(near2.r).mul(0.5).add(vein(tex.noise(coord.yx, 0.27).g).mul(0.35).mul(fine)).add(dust.g.mul(0.35));
    const corner = smoothstep(0.08, 0, aside).mul(0.3).add(smoothstep(0.42, 0, foot).mul(0.85)).add(own.y.mul(0.12));
    const cold = smoothstep(0.38, 0.8, local.frost).mul(outside).toVar();
    const frost = cold.mul(smoothstep(0.4, 1.15, corner.mul(cold.mul(0.4).add(0.6)).add(feather.mul(0.25)))).mul(0.75).toVar();
    const mist = cold.mul(smoothstep(0.35, 0.05, foot.add(smear.r.sub(0.5).mul(0.2)))).mul(0.3).toVar();
    glow.assign(mix(glow, glow.mul(0.6).add(vec3(0.02).mul(daylight)), mist));
    colour.addAssign(vec3(0.3).mul(mist).mul(0.35));
    const up = upward(plain).toVar();
    // Every glass roof on campus covers a heated room, so snow melts. A thin rim stays above the lower frame.
    const rim = known ? select(known, smoothstep(pixel.add(0.08), 0.03, foot.add(smear.r.mul(0.05))).mul(float(0.06).div(pixel.add(0.06))), float(0)) : float(0);
    const lying = snowMask(up, up, wear.r, smear.g, float(0.5)).mul(rim).toVar();
    colour.assign(mix(colour, SNOW, frost.max(lying)));
    glow.mulAssign(frost.max(lying).mul(0.85).oneMinus());
    rough.assign(mix(rough, float(0.7), frost.max(lying)));
    gloss.mulAssign(lying.mul(0.8).oneMinus());

    const tipped = (by: V2) => plain.add(t.mul(by.x)).add(b.mul(by.y)).normalize();
    out.normal.assign(tipped(lean));
    out.inner.assign(tipped(behind));
    // Three.js multiplies this with the 4 % that plain glass mirrors.
    out.coat.assign(coat.div(0.04));
    out.rough.assign(rough.clamp(0.03, 1));
    out.metal.assign(metal);
    out.gloss.assign(gloss);
    out.open.assign(wear.r.mul(0.3).add(0.7));
    out.glow.assign(glow);
    return colour.clamp(0, 0.85);
  })();
  const material = connect(new SurfaceMaterial(), colourNode, { glow: true });
  material.ior = 1.5;
  material.specularColorNode = out.coat;
  material.specularIntensityNode = out.gloss;
  if (laptop) material.innerNode = out.inner;
  return material;
}

/** Snow on a vehicle window hides what is behind it or is not there: half of it would look like snow on the seats. `kept` is 0 where wipers sweep. */
function paneSnow(tex: Sampler, side: V2, plain: V3, kept: F): F {
  const lumps = mix(tex.noise(side, 1.9).g, tex.noise(side, 0.55).g, 0.5) as F;
  return smoothstep(0.4, 0.6, snowMask(upward(plain), upward(plain), float(1), lumps, float(0.5)).mul(kept));
}
const unswept = (finish: Node<"vec4">): F => smoothstep(0.42, 0.58, finish.w);
const flakes = (tex: Sampler, side: V2): V3 => SNOW.mul(tex.layer("snow", side).r.mul(2)) as V3;

/**
 * The snow on vehicle windows once more, opaque, to be drawn with the same panes as "vehicleglass" while snow lies. A see-through
 * pane leaves no depth, and the small shadows worked out from depth would paint the seats behind it onto the snow.
 */
export function vehicleSnow(tex: Sampler, finish: Node<"vec4">): SurfaceMaterial {
  return connect(new SurfaceMaterial(), Fn(() => {
    const plain = plainNormal().toVar();
    const side: V2 = vec2(positionGeometry.z.add(positionGeometry.x), positionGeometry.y);
    Discard(paneSnow(tex, side, plain, unswept(finish)).lessThan(0.5));
    out.normal.assign(plain);
    out.rough.assign(0.75);
    out.metal.assign(0);
    out.open.assign(1);
    return flakes(tex, side);
  })());
}

/** See-through vehicle windows: a grey tint with real reflections; seats and people are geometry behind it. */
/** `finish.w` is below 0.5 where wipers sweep and above where dirt, rain and snow stay. */
export function vehicleGlass(tex: Sampler, power: Node<"vec4">, paint: Node<"vec4">, finish: Node<"vec4">): SurfaceMaterial {
  const colourNode = Fn(() => {
    const plain = plainNormal().toVar();
    const p = positionGeometry;
    const side: V2 = vec2(p.z.add(p.x), p.y);
    const dust = tex.noise(side, 1.9).toVar();
    const kept = unswept(finish).toVar();
    const film = smoothstep(0.45, 0.95, dust.b.mul(0.6).add(dust.g.mul(0.5))).mul(paint.a.mul(0.5).add(0.05)).max(kept.mul(paint.a.mul(0.3).add(0.04))).toVar();
    const lying = paneSnow(tex, side, plain, kept).toVar();
    const colour = mix(vec3(0.02, 0.023, 0.025), spray(vec3(0.3, 0.28, 0.25)), film).toVar();
    const rough = float(0.05).add(film.mul(0.6)).toVar();
    soak(colour, rough, shared.wetness.mul(0.5), film);
    colour.assign(mix(colour, flakes(tex, side), lying));
    // Drops stand on the pane and run down it in rain; wipers leave only a few.
    const near = smoothstep(0.012, 0.003, dFdx(side).length().max(dFdy(side).length()));
    const drops = tex.noise(side, 0.55).toVar();
    const trail = tex.noise(vec2(side.x.mul(2.4), side.y.mul(0.5).add(time.mul(0.12))), 1.1).b;
    const beads = smoothstep(0.7, 0.82, drops.a.mul(0.45).add(drops.g.mul(0.6))).max(smoothstep(0.72, 0.84, trail).mul(local.rain)).mul(shared.wetness).mul(mix(float(0.15), float(1), kept)).mul(near).toVar();
    colour.addAssign(beads.mul(0.05));
    const facing = positionViewDirection.dot(plain).abs().clamp(0, 1);
    out.normal.assign(plain.add(vec3(drops.ba.sub(0.5).mul(beads).mul(0.7), 0)).normalize());
    out.rough.assign(rough.max(lying.mul(0.7)));
    out.metal.assign(0);
    out.open.assign(1);
    // Interior lights warm the pane a little.
    out.glow.assign(vec3(1, 0.93, 0.82).mul(power.z).mul(0.03));
    return vec4(colour, mix(float(0.42), float(0.92), facing.oneMinus().pow(3)).max(film).max(lying));
  })();
  const material = connect(new SurfaceMaterial(), colourNode, { glow: true });
  material.ior = 1.6;
  material.transparent = true;
  material.depthWrite = false;
  return material;
}
