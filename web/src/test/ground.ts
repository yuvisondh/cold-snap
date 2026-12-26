import { CanvasTexture, MeshStandardNodeMaterial, type DataTexture, type Vector2 } from "three/webgpu";
import { cameraPosition, dot, float, mix, normalWorld, positionWorld, reflector, smoothstep, step, texture, vec2, vec3 } from "three/tsl";
import type { Building } from "../world/buildings";
import type { Rect } from "../world/terrain";
import { skyColour } from "./sky";

export interface Surface {
  kind: "road" | "paved" | "sidewalk" | "concrete" | "path" | "gravel" | "water";
  rings: [number, number][][];
}

const CHANNEL: Record<Surface["kind"], string> = {
  road: "#f00", paved: "#f00", path: "#f00", sidewalk: "#0f0", concrete: "#0f0", gravel: "#00f", water: "#000",
};

/** Paints the City's ground surfaces into a map: red asphalt, green concrete, blue gravel, black grass. */
export function paintSurfaces(surfaces: Surface[], buildings: Building[], area: Rect, size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillRect(0, 0, size, size);
  const scale = size / (area.maxX - area.minX);
  const fill = (rings: (readonly number[])[][], z: number) => {
    context.beginPath();
    for (const ring of rings) {
      ring.forEach((p, i) => context[i ? "lineTo" : "moveTo"]((p[0]! - area.minX) * scale, (p[z]! - area.minZ) * scale));
      context.closePath();
    }
    context.fill("evenodd");
  };
  for (const surface of surfaces) {
    context.fillStyle = CHANNEL[surface.kind];
    fill(surface.rings, 1);
  }
  const map = new CanvasTexture(canvas);
  map.flipY = false;
  map.anisotropy = 4;
  map.image = cloneCanvas(canvas);

  // Buildings are drawn only for the "is this open grass?" lookup, after the visible map is copied.
  context.fillStyle = "#fff";
  for (const building of buildings) for (const face of building.faces) fill([face], 2);
  const pixels = context.getImageData(0, 0, size, size).data;
  const isGrass = (x: number, z: number) => {
    const i = (Math.floor((z - area.minZ) * scale) * size + Math.floor((x - area.minX) * scale)) * 4;
    return pixels[i]! + pixels[i + 1]! + pixels[i + 2]! === 0;
  };
  return { map, isGrass };
}

function cloneCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement("canvas");
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext("2d")!.drawImage(source, 0, 0);
  return copy;
}

/** Blends grass, asphalt, concrete and gravel, with puddles that mirror the scene on paved areas. */
export function groundMaterial(map: CanvasTexture, noise: DataTexture, origin: Vector2, size: number, reflectionScale: number) {
  const material = new MeshStandardNodeMaterial();
  const xz = positionWorld.xz;
  const kind = texture(map, xz.sub(vec2(origin.x, origin.y)).div(size));
  const large = texture(noise, xz.div(47));
  const medium = texture(noise, xz.div(9));
  const fine = texture(noise, xz.div(1.3));

  const grass = mix(vec3(0.075, 0.082, 0.028), vec3(0.2, 0.165, 0.075), smoothstep(0.35, 0.65, large.r.mul(0.6).add(medium.g.mul(0.4))))
    .mul(fine.b.mul(0.9).add(0.5));
  const crack = smoothstep(0.012, 0.0, medium.r.sub(0.5).abs()).mul(smoothstep(0.5, 0.6, large.g));
  const asphalt = vec3(0.062, 0.063, 0.066).mul(medium.g.mul(0.7).add(0.65)).mul(fine.a.mul(0.5).add(0.75)).mul(crack.mul(-0.6).add(1));
  const joint = step(0.985, xz.div(1.6).fract()).x.max(step(0.985, xz.div(1.6).fract()).y);
  const concrete = vec3(0.3, 0.285, 0.26).mul(medium.r.mul(0.45).add(0.72)).mul(fine.b.mul(0.25).add(0.85)).mul(joint.mul(-0.45).add(1));
  const gravel = vec3(0.2, 0.18, 0.15).mul(fine.a.mul(1.1).add(0.4));
  const dry = mix(mix(mix(grass, asphalt, kind.r), concrete, kind.g), gravel, kind.b);

  const paved = kind.r.max(kind.g);
  const puddle = smoothstep(0.53, 0.57, large.g.mul(0.75).add(medium.g.mul(0.25))).mul(paved);
  const damp = smoothstep(0.42, 0.55, large.g.mul(0.75).add(medium.g.mul(0.25))).mul(paved);

  const mirror = reflector({ resolutionScale: reflectionScale });
  mirror.target.rotateX(-Math.PI / 2);
  mirror.uvNode = mirror.uvNode!.add(medium.rg.sub(0.5).mul(0.012));
  const view = cameraPosition.sub(positionWorld).normalize();
  const fresnel = float(1).sub(dot(view, normalWorld).clamp(0, 1)).pow(5).mul(0.98).add(0.02);
  const reflected = mix(skyColour(view.negate().mul(vec3(1, -1, 1))), mirror.rgb, mirror.a);

  material.colorNode = dry.mul(damp.mul(-0.45).add(1)).mul(puddle.mul(-0.5).add(1));
  material.roughnessNode = mix(mix(float(0.95), float(0.55), damp), float(0.08), puddle);
  material.emissiveNode = reflected.mul(fresnel).mul(puddle);
  return { material, mirror: mirror.target };
}
