import type { Material, Node, Texture } from "three/webgpu";
import {
  abs, attribute, cameraPosition, dFdx, dFdy, float, floor, Fn, fract, hash, max, min, mix, positionGeometry, positionLocal, smoothstep, texture, uv, varying, vec2, vec3, vec4,
} from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { meta } from "./shape";

type V2 = Node<"vec2">;
type Look = Parameters<SurfaceMaterial["with"]>[0];

/** Up to this distance everything stands where it really is. Beyond, only one metre in `SQUEEZE` is left. */
const TRUE = 10_200;
const SQUEEZE = 60;

const [cx, cz] = meta.middle as [number, number];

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

/** Ground of town, prairie and mountains, by the land cover picture. */
export function landLook(world: World, map: Texture): Material {
  const base = world.material("stucco") as SurfaceMaterial;
  const place = varying(positionGeometry.xz, "vLandPlace");
  const height = varying(positionGeometry.y, "vLandHeight");
  const wild = varying(attribute("wild", "float"), "vLandWild");
  const spot = place.sub(vec2(cx, cz)).div(2 * meta.map).add(0.5);

  /** Shares of roof, paving, trees and water. Outside the picture there is an even mix. */
  const cover = Fn(() => {
    const seen = texture(map, spot).rgb.toVar();
    const water = smoothstep(0.55, 0.92, min(min(seen.r, seen.g), seen.b)).toVar();
    seen.mulAssign(water.oneMinus());
    const out = abs(spot.sub(0.5));
    const inside = smoothstep(0.498, 0.47, max(out.x, out.y));
    const usual = vec3(0.1, 0.16, 0.18).mul(wild.oneMinus());
    return vec4(mix(usual, seen, inside), water.mul(inside));
  })().toVar("landCover");

  const tint = Fn(() => {
    const c = cover;
    const spots = hash(floor(place.x.div(17)).add(floor(place.y.div(17)).mul(613)).add(400_000)).toVar();
    const lawn = mix(vec3(0.24, 0.195, 0.11), vec3(0.085, 0.125, 0.032), summer);
    const prairie = mix(vec3(0.25, 0.2, 0.115), vec3(0.17, 0.165, 0.065), summer);
    const colour = mix(lawn, prairie, wild).toVar();
    // Mountains: dark forest up to the tree line, then rock.
    const forest = smoothstep(180, 420, height).mul(smoothstep(1130, 950, height)).toVar();
    colour.assign(mix(colour, vec3(0.03, 0.042, 0.026), forest.mul(0.85)));
    colour.assign(mix(colour, vec3(0.17, 0.165, 0.16), smoothstep(950, 1130, height)));
    const bare = mix(vec3(0.085, 0.07, 0.056), vec3(0.03, 0.04, 0.022), 0.3);
    const green = mix(vec3(0.04, 0.068, 0.018), vec3(0.2, 0.125, 0.025), shared.autumn.mul(spots.mul(0.6).add(0.4)));
    colour.assign(mix(colour, mix(bare, green, summer), c.b));
    colour.assign(mix(colour, vec3(0.115, 0.11, 0.104), c.g));
    colour.assign(mix(colour, vec3(0.12, 0.105, 0.094).mul(spots.mul(0.9).add(0.55)), c.r));
    return mix(colour, vec3(0.035, 0.055, 0.055), c.a);
  })();

  const wear = Fn(() => {
    const c = cover;
    const steep = smoothstep(180, 420, height).mul(smoothstep(1130, 950, height)).mul(0.5);
    const open = float(1).sub(c.g.mul(0.56)).sub(c.b.mul(0.63)).sub(c.r.mul(0.3)).sub(c.a.mul(0.4)).sub(steep);
    return vec4(open.clamp(0.25, 1), 0, 0, 0.5);
  })();

  const material = dress(base, { uv: place, tint, wear });
  // Open water mirrors the sky; ice and snow do not.
  material.roughnessNode = mix(material.roughnessNode as never, mix(float(0.12), float(0.6), shared.snowCover), cover.a) as never;
  material.emissiveNode = streetLights(map, place, spot);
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

