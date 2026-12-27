import { DoubleSide, type Material, type Node, type Texture } from "three/webgpu";
import {
  abs, attribute, cameraPosition, dFdx, dFdy, float, floor, Fn, fract, frontFacing, hash, If, mat3, max, min, mix, mx_fractal_noise_float, mx_noise_float, positionGeometry, positionLocal, select, smoothstep, texture, uniform, uv, varying, vec2,
  vec3, vec4,
} from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { LOOK, LOOK_STEP } from "./near";
import { meta } from "./shape";

type F = Node<"float">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;
type Look = Parameters<SurfaceMaterial["with"]>[0];

/** Up to this distance everything stands where it really is. Beyond, only one metre in `SQUEEZE` is left. */
const TRUE = 10_200;
const SQUEEZE = 60;

const [cx, cz] = meta.middle as [number, number];
const [hx, hz] = meta.half as [number, number];

/**
 * The Rockies are 60 to 110 km away, too far for one picture with things at arm's length. They are pulled in along
 * the line of sight, which looks exactly the same from everywhere: 110 km becomes 12 km.
 */
const squeezed = Fn(() => {
  const way = positionLocal.sub(cameraPosition).toVar();
  const far = way.length().toVar();
  return cameraPosition.add(way.div(far).mul(min(far, far.sub(TRUE).div(SQUEEZE).add(TRUE))));
});

const summer = shared.leaves;

/** How much clearer the air high in the mountains is than the haze over town: 0 to 1, set each frame. */
export const clearness = uniform(0);

/** The Earth curves away, the air bends light back a little: the same number as in data/fetch_distance.py. */
const BEND = (2 * 6_371_000) / 0.87;
const SNOW = vec3(0.79, 0.81, 0.84);

/** Ground of town, prairie and mountains, by the land cover picture; close to campus by a finer one of the real paving. */
export function landLook(world: World, map: Texture, first: Texture): Material {
  const base = world.material("stucco") as SurfaceMaterial;
  const place = varying(positionGeometry.xz, "vLandPlace");
  const wild = varying(attribute("wild", "float"), "vLandWild");
  const spot = place.sub(vec2(cx, cz)).div(2 * meta.map).add(0.5);
  // The mesh drops with the curved Earth. Trees and snow go by the height above campus.
  const height = varying(positionGeometry.y.add(positionGeometry.xz.dot(positionGeometry.xz).div(BEND)), "vLandHeight");

  const at = place.sub(vec2(cx, cz)).div(vec2(hx + meta.margin, hz + meta.margin)).mul(0.5);
  /** 1 in the first blocks, where the finer picture counts. */
  const within = smoothstep(0.5, 0.485, max(abs(at.x), abs(at.y))).toVar("landWithin");
  /** The first blocks: concrete, asphalt, gravel and water. The picture holds shares of a pixel, cut here into clean outlines. */
  const close = Fn(() => {
    // Its pixels are 1.5 m wide with a few steps of cover: four readings 1.2 m apart make straight edges of them.
    const near = (x: number, y: number) => texture(first, at.add(0.5).add(vec2(x, y).mul(0.3).div(vec2(hx + meta.margin, hz + meta.margin)))).rgb;
    const seen = near(-1, -1).add(near(1, -1)).add(near(-1, 1)).add(near(1, 1)).mul(0.25).toVar();
    const water = min(min(seen.r, seen.g), seen.b).toVar();
    seen.subAssign(water);
    const all = seen.r.add(seen.g).add(seen.b).toVar();
    const cut = (v: F) => {
      const soft = v.fwidth().mul(0.7).clamp(0.04, 0.5).toVar();
      return smoothstep(float(0.5).sub(soft), soft.add(0.5), v);
    };
    return vec4(seen.div(all.max(0.01)).mul(cut(all)), cut(water));
  })().toVar("landClose");

  /** Shares of roof, paving, trees and water. Outside the picture there is an even mix. */
  const cover = Fn(() => {
    const seen = texture(map, spot).rgb.toVar();
    const water = smoothstep(0.55, 0.92, min(min(seen.r, seen.g), seen.b)).toVar();
    seen.mulAssign(water.oneMinus());
    const out = abs(spot.sub(0.5));
    const inside = smoothstep(0.498, 0.47, max(out.x, out.y));
    const usual = vec3(0.1, 0.16, 0.18).mul(wild.oneMinus());
    const wide = vec4(mix(usual, seen, inside), water.mul(inside));
    // Real houses and trees stand there, so the ground under them is lawn.
    const near = vec4(0, close.r.add(close.g).mul(close.a.oneMinus()), wide.b.mul(0.25), close.a);
    return mix(wide, near, within);
  })().toVar("landCover");

  /** Growth and wear every few metres, about -1 to 1. Further out it would be finer than a pixel. */
  const patches = Fn(() => {
    const found = vec2(0).toVar();
    If(within.greaterThan(0.01), () => { found.assign(vec2(mx_noise_float(place.div(9.7)), mx_noise_float(place.div(3.3))).mul(within)); });
    return found;
  })().toVar("landPatches");

  const tint = Fn(() => {
    const c = cover;
    const spots = hash(floor(place.x.div(17)).add(floor(place.y.div(17)).mul(613)).add(400_000)).toVar();
    // The lawns of campus, whose colours are in materials/ground.ts.
    const lush = vec3(0.078, 0.117, 0.024).mul(patches.y.mul(0.45).add(1)).toVar();
    lush.assign(mix(lush, vec3(0.2, 0.165, 0.06), smoothstep(0.1, 0.6, patches.x).mul(0.2)));
    const lawn = mix(vec3(0.24, 0.195, 0.11).mul(patches.y.mul(0.25).add(1)), lush, summer);
    const prairie = mix(vec3(0.25, 0.2, 0.115), vec3(0.17, 0.165, 0.065), summer);
    const colour = mix(lawn, prairie, wild).toVar();
    const bare = mix(vec3(0.085, 0.07, 0.056), vec3(0.03, 0.04, 0.022), 0.3);
    const green = mix(vec3(0.04, 0.068, 0.018), vec3(0.2, 0.125, 0.025), shared.autumn.mul(spots.mul(0.6).add(0.4)));
    colour.assign(mix(colour, mix(bare, green, summer), c.b));
    colour.assign(mix(colour, vec3(0.12, 0.105, 0.094).mul(spots.mul(0.9).add(0.55)), c.r));
    colour.assign(mix(colour, vec3(0.2, 0.18, 0.15), close.b.mul(within)));
    return mix(colour, vec3(0.035, 0.055, 0.055), c.a);
  })();

  /** Paving with its own snow: driven and trodden to a sandy grey, as on the roads of campus. */
  const paving = Fn(() => {
    const share = close.r.div(close.r.add(close.g).max(0.01)).toVar();
    const soft = share.fwidth().mul(0.7).clamp(0.04, 0.5).toVar();
    const concrete = smoothstep(float(0.5).sub(soft), soft.add(0.5), share).mul(within).toVar();
    // Resurfaced strips, each with its own age, on the same squares as on campus.
    const block = floor(place.div(vec2(23, 17)));
    const age = mix(float(0.5), hash(block.x.add(block.y.mul(71)).add(9000)), within);
    const rough = patches.x.add(patches.y).mul(0.5).toVar();
    const plain = mix(mix(vec3(0.08, 0.081, 0.083), vec3(0.113, 0.115, 0.116), age), vec3(0.27, 0.262, 0.245), concrete).mul(patches.x.mul(0.2).add(patches.y.mul(0.16)).add(1));
    const walked = mix(float(0.95), float(0.8), concrete).toVar();
    const lying = smoothstep(0, 0.13, shared.snowCover.mul(1.42).sub(walked.mul(0.88)).sub(0.3).sub(rough.mul(0.5)));
    const dirty = mix(float(0.69), float(0.33), concrete).add(rough.mul(0.35)).clamp(0, 0.85);
    // Snow lets blue light through, which the ground of campus works out for itself.
    const packed = mix(SNOW, vec3(0.3, 0.27, 0.235), dirty).mul(vec3(0.97, 1.03, 1.12));
    return mix(plain.mul(shared.wetness.mul(-0.5).add(1)), packed, lying);
  })();

  /** Everything from the foothills on: dark forest, grey rock in ribs and ledges, snow by season. */
  const wide = smoothstep(180, 420, height).toVar("landWide");
  const mountain = Fn(() => {
    // In winter there is snow between the trees.
    const colour = mix(vec3(0.13, 0.16, 0.2), vec3(0.03, 0.042, 0.026), summer).toVar();
    If(height.greaterThan(500), () => {
      const ribs = mx_fractal_noise_float(vec3(place.x.div(1700), height.div(520), place.y.div(1700)), 3).toVar();
      const rock = smoothstep(1100, 1300, height.add(ribs.mul(250))).toVar();
      // In July only gullies near the summits keep snow. In winter all rock is white but for steep ledges; the forest stays dark.
      const line = mix(float(560), float(1900), summer);
      const lying = smoothstep(-160, 160, height.add(ribs.mul(900)).sub(line)).mul(rock.mul(0.87).add(0.1));
      colour.assign(mix(colour, vec3(0.15, 0.15, 0.152).mul(ribs.mul(0.9).add(1)), rock));
      // Spurs too small and steep for the mesh: blue in the shade, white where they face the sun.
      const spurs = mx_noise_float(vec3(place.x.div(1300), height.div(700), place.y.div(1300)).add(50));
      const behind = smoothstep(-0.5, 0.5, shared.sunDirection.xz.dot(place.negate().normalize()));
      const peaks = mix(vec3(0.34, 0.43, 0.6), vec3(mix(float(0.5), float(1.35), behind)), smoothstep(-0.12, 0.1, spurs));
      colour.assign(mix(colour, peaks, lying.mul(smoothstep(-0.7, -0.4, ribs).mul(0.75).add(0.25))));
    });
    return mix(colour, SNOW, shared.snowCover.mul(smoothstep(900, 400, height)).mul(0.4));
  })();

  const wear = Fn(() => {
    const c = cover;
    return vec4(float(1).sub(c.b.mul(0.63)).sub(c.r.mul(0.3)).sub(c.a.mul(0.4)).clamp(0.25, 1), 0, 0, 0.5);
  })();

  const material = dress(base, { uv: place, tint, wear });
  const plain = vec3(material.colorNode as unknown as V3);
  material.colorNode = Fn(() => {
    const colour = plain.toVar();
    colour.assign(mix(colour, paving, cover.g));
    return mix(colour, mountain, wide);
  })() as never;
  // Grass and trees hardly mirror the sky, paving some. Open water does; ice and snow do not.
  const growing = cover.g.add(cover.a).add(cover.r).oneMinus().clamp(0, 1).max(wide);
  const dull = growing.mul(0.88).add(cover.g.mul(within).mul(shared.wetness.mul(-0.2).add(0.75))).min(0.88);
  material.specularIntensityNode = dull.mul(shared.snowCover.oneMinus()).oneMinus() as never;
  // Walls dry in patches, roads evenly.
  const road = mix(material.roughnessNode as unknown as F, mix(float(0.93), float(0.45), shared.wetness), cover.g.mul(within).mul(shared.snowCover.oneMinus()));
  material.roughnessNode = mix(road, mix(float(0.12), float(0.6), shared.snowCover), cover.a) as never;
  material.emissiveNode = streetLights(map, place, spot);
  // Haze lies over town and foothills, and the summits stand above most of it. Clean air is blue: over tens of kilometres
  // it colours forest and shaded snow, while snow in the sun stays white and about as bright as the sky.
  const usual = material.setupFog.bind(material);
  material.setupFog = (builder, lit) => {
    const hazy = usual(builder, lit) as V4;
    const air = mix(vec3(1), vec3(0.62, 0.92, 1.45), smoothstep(15_000, 50_000, place.length()).mul(clearness).mul(1.5).min(1));
    return mix(hazy.mul(vec4(air, 1)), lit as V4, smoothstep(500, 1300, height).mul(clearness));
  };
  return material;
}

/** At night, points of light along the real streets. Each is about one pixel wide, however far away. */
function streetLights(map: Texture, place: V2, spot: V2) {
  return Fn(() => {
    const size = 42;
    const cell = floor(place.div(size)).toVar();
    const luck = hash(cell.x.add(cell.y.mul(431)).add(900_000)).toVar();
    const lamp = cell.add(0.5).add(vec2(luck, fract(luck.mul(57.3))).sub(0.5).mul(0.7)).mul(size).toVar();
    const near = texture(map, lamp.sub(place).div(2 * meta.map).add(spot)).level(float(1)).rgb.toVar();
    const lit = near.g.mul(0.85).add(near.r.mul(0.5)).mul(near.b.mul(near.g).oneMinus());
    // The way to the lamp, in pixels.
    const [sx, sy] = [dFdx(place).toVar(), dFdy(place).toVar()];
    const way = lamp.sub(place);
    const area = sx.x.mul(sy.y).sub(sx.y.mul(sy.x)).toVar();
    const pixels = vec2(way.x.mul(sy.y).sub(way.y.mul(sy.x)), sx.x.mul(way.y).sub(sx.y.mul(way.x))).div(area.abs().max(1e-4));
    const point = pixels.dot(pixels).mul(-1.1).exp();
    const away = place.sub(cameraPosition.xz).length();
    const strength = float(420).div(away.add(300)).pow(2).mul(26).add(0.35);
    const warm = mix(vec3(1, 0.62, 0.3), vec3(0.9, 0.92, 1), smoothstep(0.35, 0.75, fract(luck.mul(131.7))));
    const glow = vec3(1, 0.66, 0.36).mul(near.g.mul(0.005));
    return warm.mul(point).mul(lit).mul(strength).add(glow).mul(shared.night);
  })() as never;
}

/** Roofs, and walls with rows of windows that light up at night. */
export function roofLook(world: World): Material {
  const base = world.material("stucco") as SurfaceMaterial;
  const packed = varying(attribute("tint", "vec4"), "vRoofTint");
  const along = uv();
  // Floors and bays of large buildings; houses get fewer, larger openings.
  const windows = Fn(() => {
    const large = smoothstep(0.75, 0.95, packed.a);
    const wall = smoothstep(0.42, 0.5, packed.a);
    const step = mix(vec2(4.2, 2.9), vec2(3.2, 3.6), large);
    const room = along.div(step).toVar();
    const inside = fract(room).toVar();
    const soft = room.fwidth().toVar();
    const band = (v: typeof inside.x, w: typeof soft.x, from: number, to: number) => smoothstep(float(from).sub(w), float(from).add(w), v).mul(smoothstep(float(to).add(w), float(to).sub(w), v));
    const sharp = band(inside.x, soft.x, 0.2, 0.8).mul(band(inside.y, soft.y, 0.32, 0.8));
    const pane = mix(sharp, float(0.29), smoothstep(0.35, 0.8, max(soft.x, soft.y)));
    const id = floor(room);
    const luck = hash(id.x.add(id.y.mul(97)).add(floor(positionGeometry.x.mul(0.01)).mul(53)).add(700_000));
    return vec2(pane.mul(wall).mul(smoothstep(0.1, 0.3, along.y)), luck);
  })().toVar("windows");
  // Houses further out are only a roof down to the ground. Its lower part passes for a wall in the shade of the eaves.
  const side = smoothstep(0.1, 0.2, packed.a).mul(smoothstep(0.4, 0.3, packed.a)).mul(smoothstep(0.46, 0.4, along.y)).toVar("side");
  const tint = Fn(() => {
    const colour = packed.rgb.mul(packed.rgb).toVar();
    colour.assign(mix(colour, colour.mul(0.9).add(vec3(0.12, 0.105, 0.085)), side));
    return mix(colour, vec3(0.03, 0.036, 0.042), windows.x.mul(0.82));
  })();
  const material = dress(base, { uv: along, tint, wear: vec4(side.mul(-0.75).add(1), 0, 0, 0.5) });
  const lamp = mix(vec3(1, 0.7, 0.4), vec3(0.95, 0.95, 0.9), fract(windows.y.mul(17.3)));
  material.emissiveNode = lamp.mul(windows.x).mul(smoothstep(0.68, 0.74, windows.y)).mul(shared.night).mul(0.5) as never;
  material.polygonOffset = true;
  material.polygonOffsetFactor = 0;
  material.polygonOffsetUnits = -3;
  return material;
}

/** The first blocks: shingles, siding, brick, framed windows, doors and board fences, all drawn in metres. */
export function nearLook(world: World): Material {
  const base = world.material("stucco") as SurfaceMaterial;
  const packed = varying(attribute("tint", "vec4"), "vNearTint");
  const more = varying(attribute("more", "vec4"), "vNearMore");
  const at = uv();
  /** 1 between two borders, softened to the size of a pixel. */
  const band = (v: F, from: number | F, to: number | F, soft: F) => {
    const [a, b] = [float(from as number), float(to as number)];
    return smoothstep(a.sub(soft), a.add(soft), v).mul(smoothstep(b.add(soft), b.sub(soft), v)) as F;
  };

  /** Three columns: the colour; glass, lamp light and openness to the sky; nothing. */
  const paint = Fn(() => {
    const look = floor(packed.a.mul(255 / LOOK_STEP).add(0.5)).toVar();
    const is = (...looks: number[]) => looks.map((l) => select(look.equal(l), float(1), float(0)) as F).reduce((a, b) => a.add(b) as F);
    const colour = packed.rgb.mul(packed.rgb).toVar();
    const [x, y, eaves, luck] = [at.x, at.y, more.y, more.w];
    const soft = at.fwidth().max(1e-4).toVar();
    /** Fine lines fade out before they are thinner than a pixel. */
    const fine = (size: number, w: F) => smoothstep(size * 0.55, size * 0.18, w) as F;
    const rows = (size: number, line: number) => band(fract(y.div(size)) as F, -1, line, soft.y.div(size) as F).mul(fine(size, soft.y as F)) as F;
    const roof = is(LOOK.roof).toVar();
    const house = is(LOOK.stucco, LOOK.siding, LOOK.brick).toVar();
    const large = is(LOOK.flats, LOOK.hall, LOOK.teal, LOOK.redframes).toVar();
    const hospital = is(LOOK.teal, LOOK.redframes).toVar();

    // Shingles: every tab its own shade, and a shadow under each row.
    const tab = floor(vec2(x.div(0.32).add(floor(y.div(0.14)).mul(0.5)), y.div(0.14))).toVar();
    const shade = hash(tab.x.add(tab.y.mul(541)).add(500_000)).sub(0.5).mul(0.5).mul(fine(0.3, max(soft.x, soft.y) as F));
    colour.mulAssign(shade.sub(rows(0.14, 0.16).mul(0.25)).mul(roof).add(1));

    // Siding boards, brick courses.
    colour.mulAssign(rows(0.2, 0.1).mul(is(LOOK.siding)).mul(-0.35).add(1));
    const course = floor(y.div(0.075)).toVar();
    const stone = hash(floor(x.div(0.225).add(course.mul(0.5))).add(course.mul(733)).add(600_000)).sub(0.5).mul(0.35);
    const bricks = max(is(LOOK.brick, LOOK.redframes), is(LOOK.flats).mul(0.6)).toVar();
    colour.mulAssign(stone.mul(fine(0.12, max(soft.x, soft.y) as F)).add(rows(0.075, 0.13).mul(0.2)).mul(bricks).add(1));

    // Sheet metal in a loose chequer, as on the hospital's roof.
    const plate = floor(vec2(x.div(4.2), y.div(3.1)));
    colour.mulAssign(select(fract(plate.x.add(plate.y).mul(0.5)).greaterThan(0.25), float(1), float(0.42)).sub(1).mul(is(LOOK.checks)).add(1));

    // Fence boards: gaps, and a shade for each board.
    const fence = is(LOOK.fence).toVar();
    const board = x.div(0.15).toVar();
    const gap = band(fract(board) as F, -1, 0.1, soft.x.div(0.15) as F).mul(fine(0.15, soft.x as F));
    colour.mulAssign(hash(floor(board).add(800_000)).sub(0.5).mul(0.35).mul(fine(0.15, soft.x as F)).sub(gap.mul(0.6)).mul(fence).add(1));

    // Windows. A storey, and how the opening lies in it, by kind of building.
    const storey = mix(mix(float(2.75), float(3), is(LOOK.flats)), float(3.9), max(is(LOOK.hall), hospital)).toVar();
    const above = y.sub(house.mul(0.45)).toVar();
    const level = floor(above.div(storey)).toVar();
    const h = above.sub(level.mul(storey)).toVar();
    const bay = floor(more.x).toVar();
    const across = fract(more.x).toVar();
    const softX = more.x.fwidth().max(1e-4).toVar();
    const chance = hash(bay.add(level.mul(57)).add(floor(luck.mul(997)).mul(31)).add(100_000)).toVar();
    // Ribbons of glass on offices and the hospital's teal walls, single windows elsewhere.
    const ribbon = max(is(LOOK.teal), is(LOOK.hall).mul(select(luck.greaterThan(0.45), float(1), float(0)))).toVar();
    const half = mix(mix(chance.mul(0.1).add(0.16), float(0.27), large), float(0.485), ribbon).toVar();
    const sill = mix(mix(float(0.9), float(0.75), large), float(1.15), ribbon).toVar();
    const head = mix(mix(float(2.1), float(2.35), large), float(2.75), ribbon).toVar();
    const fits = level.mul(storey).add(head).add(house.mul(0.45)).lessThan(eaves.sub(0.12)).and(above.greaterThan(0));
    // Some bays of houses and plain halls are blank.
    const blank = select(chance.lessThan(mix(float(0.2), float(0), large)), float(0), float(1));
    const there = select(fits, float(1), float(0)).mul(blank).mul(house.add(large).min(1)).toVar();
    const hole = band(across, float(0.5).sub(half), float(0.5).add(half), softX).mul(band(h, sill, head, soft.y as F)).mul(there).toVar();
    const rim = mix(mix(float(0.022), float(0.03), large), float(0.012), ribbon);
    const around = band(across, float(0.5).sub(half).sub(rim), float(0.5).add(half).add(rim), softX).mul(band(h, sill.sub(0.09), head.add(0.09), soft.y as F)).mul(there).toVar();
    // A bar in the middle; in ribbons one every quarter of a bay.
    const bars = mix(abs(across.sub(0.5)), abs(fract(across.mul(6)).sub(0.5)).div(6), ribbon);
    const bar = smoothstep(softX.add(0.012), 0.004, bars).mul(smoothstep(0.12, 0.03, softX));
    const frame = mix(vec3(0.62, 0.6, 0.56), vec3(0.09, 0.09, 0.095), max(is(LOOK.flats), is(LOOK.hall))).toVar();
    frame.assign(mix(frame, vec3(0.42, 0.03, 0.035), is(LOOK.redframes)));

    // The hospital's coloured panels, each around a window of four squares.
    const block = vec2(more.x.div(1), above.div(7.8)).toVar();
    const toy = hash(floor(block.x).add(floor(block.y).mul(19)).add(300_000)).toVar();
    const inBlock = fract(block).toVar();
    const panel = band(inBlock.x, 0.16, 0.84, softX).mul(band(inBlock.y, 0.12, 0.88, soft.y.div(7.8) as F)).mul(is(LOOK.teal)).mul(select(toy.greaterThan(0.45).and(y.greaterThan(4)).and(floor(block.y).add(1).mul(7.8).lessThan(eaves.add(0.6))), float(1), float(0))).toVar();
    const hue = select(toy.greaterThan(0.86), vec3(0.42, 0.03, 0.035), select(toy.greaterThan(0.72), vec3(0.72, 0.42, 0.02), select(toy.greaterThan(0.6), vec3(0.62, 0.62, 0.6), vec3(0.17, 0.2, 0.46))));
    colour.assign(mix(colour, hue, panel));
    const quarter = fract(inBlock.sub(vec2(0.26, 0.24)).div(vec2(0.24, 0.26))).toVar();
    const four = band(inBlock.x, 0.26, 0.74, softX).mul(band(inBlock.y, 0.24, 0.76, soft.y.div(7.8) as F)).mul(panel).toVar();
    const square = band(quarter.x, 0.12, 0.88, softX.div(0.24) as F).mul(band(quarter.y, 0.12, 0.88, soft.y.div(2) as F)).mul(four).toVar();
    around.assign(mix(around, float(0), panel));
    hole.assign(mix(hole, square, panel));

    colour.assign(mix(colour, frame, around));
    colour.assign(mix(colour, vec3(0.6, 0.38, 0.03), four.mul(0.9)));

    // Balconies on blocks of flats: a pale slab and a rail across every third bay.
    const balcony = is(LOOK.flats).mul(select(fract(bay.add(floor(luck.mul(3))).div(3)).lessThan(0.2), float(1), float(0))).mul(there).toVar();
    colour.assign(mix(colour, vec3(0.34, 0.33, 0.31), balcony.mul(band(h, 0, 1.05, soft.y as F)).mul(band(across, 0.08, 0.92, softX)).mul(0.85)));
    hole.mulAssign(balcony.mul(band(h, 0, 1.05, soft.y as F)).oneMinus());

    // Doors: panels on garage doors, a plain leaf on houses, glass on the rest.
    const way = abs(more.z).toVar();
    const softZ = more.z.fwidth().max(1e-4);
    const door = smoothstep(float(1).add(softZ), float(1).sub(softZ), way).mul(smoothstep(soft.y.add(2.16), float(2.16).sub(soft.y), y)).mul(house.add(large).min(1)).toVar();
    const casing = smoothstep(softZ.add(1.12), float(1.12).sub(softZ), way).mul(smoothstep(soft.y.add(2.28), float(2.28).sub(soft.y), y)).mul(house.add(large).min(1));
    colour.assign(mix(colour, vec3(0.6, 0.58, 0.54), casing));
    const wood = hash(floor(luck.mul(9973)).add(200_000)).toVar();
    const leaf = mix(select(wood.greaterThan(0.6), vec3(0.5, 0.48, 0.44), select(wood.greaterThan(0.3), vec3(0.16, 0.035, 0.028), vec3(0.05, 0.07, 0.09))), vec3(0.03), large);
    colour.assign(mix(colour, leaf.mul(rows(0.53, 0.07).mul(-0.3).add(1)), door));
    hole.assign(max(hole.mul(casing.oneMinus()), door.mul(large).mul(0.9)));

    // The parkade is open between its decks.
    const deck = band(fract(y.div(3)) as F, 0.4, 0.92, soft.y.div(3) as F).mul(is(LOOK.parkade)).mul(select(y.lessThan(eaves.sub(0.4)), float(1), float(0)));
    colour.mulAssign(deck.mul(-0.88).add(1));

    // Concrete foot of houses, shade below the eaves, boards on the underside of the roof.
    colour.assign(mix(colour, vec3(0.25, 0.245, 0.235), house.mul(door.oneMinus()).mul(smoothstep(soft.y.add(0.3), float(0.3).sub(soft.y), y))));
    const shadow = smoothstep(0.75, 0.05, eaves.sub(y)).mul(house);
    colour.mulAssign(shadow.mul(-0.5).add(1));
    const under = select(frontFacing, float(0), roof).toVar();
    colour.assign(mix(colour, vec3(0.3, 0.29, 0.27), under));

    const pane = hole.mul(bar.mul(0.9).oneMinus()).toVar();
    // Curtains and blinds behind some windows.
    const cloth = select(fract(chance.mul(37.7)).greaterThan(0.55), float(1), float(0)).mul(house);
    const glass = mix(vec3(0.022, 0.027, 0.031), vec3(0.2, 0.19, 0.17), cloth.mul(0.6).mul(smoothstep(0.2, 0.5, abs(across.sub(0.5)).div(half))).add(cloth.mul(0.2)));
    colour.assign(mix(colour, mix(frame, glass, pane.div(hole.max(1e-3)).clamp(0, 1)), hole));
    const lit = select(fract(chance.mul(91.3)).greaterThan(mix(float(0.6), float(0.45), hospital)), float(1), float(0));
    return mat3(colour, vec3(pane, pane.mul(lit).mul(select(door.greaterThan(0.5), float(0.4), float(1))), under.mul(-0.9).add(1).mul(shadow.mul(-0.6).add(1))), vec3(0));
  })().toVar("nearPaint");

  // The library has `element`; its types do not list it for matrices yet.
  const [colour, light] = [0, 1].map((i) => (paint as unknown as { element(i: number): V3 }).element(i)) as [V3, V3];
  const material = base.with({ uv: at, tint: colour, wear: vec4(light.z, 0, 0, 0.5) });
  material.side = DoubleSide;
  material.roughnessNode = mix(material.roughnessNode as never, float(0.07), light.x) as never;
  const warm = mix(vec3(1, 0.68, 0.38), vec3(0.95, 0.95, 0.9), smoothstep(0.55, 0.6, packed.a.mul(255 / LOOK_STEP).div(10)));
  material.emissiveNode = warm.mul(light.y).mul(shared.night).mul(0.55) as never;
  return material;
}

/** Trees: dark spruce all year, the others bare twigs, leaves or gold. */
export function treeLook(world: World): Material {
  const base = world.material("stucco") as SurfaceMaterial;
  const packed = varying(attribute("tint", "vec4"), "vTreeTint");
  const tint = Fn(() => {
    const [luck, spruce] = [packed.b, packed.a];
    const leaves = mix(mix(vec3(0.036, 0.062, 0.016), vec3(0.058, 0.082, 0.024), luck), mix(vec3(0.34, 0.2, 0.03), vec3(0.2, 0.09, 0.025), luck.mul(luck)), smoothstep(0.1, 0.8, shared.autumn.sub(luck.mul(0.3))));
    const twigs = vec3(0.1, 0.083, 0.068).mul(luck.mul(0.5).add(0.75));
    return mix(mix(twigs, leaves, summer), vec3(0.02, 0.033, 0.019).mul(luck.mul(0.7).add(0.7)), spruce);
  })();
  const material = dress(base, { uv: positionGeometry.xz.add(positionGeometry.y), tint, wear: vec4(0.36, 0, 0, 0.5) });
  material.polygonOffset = true;
  material.polygonOffsetFactor = 0;
  material.polygonOffsetUnits = -3;
  return material;
}

function dress(base: SurfaceMaterial, look: Look): SurfaceMaterial {
  const material = base.with(look);
  material.positionNode = squeezed();
  return material;
}

