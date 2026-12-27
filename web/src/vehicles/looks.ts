import { MeshStandardNodeMaterial, type Material, type Node, type NodeBuilder } from "three/webgpu";
import { attribute, cameraPosition, cameraProjectionMatrix, dot, Fn, max, mix, normalLocal, positionLocal, positionPrevious, screenSize, vec4 } from "three/tsl";
import { shared } from "../world/shared";
import type { World } from "../world/world";

type Family = "tinted" | "vehicle" | "vehicleglass" | "vehiclesnow";

/**
 * The materials module owns these looks. Until it is merged, plain stand-ins with the same attributes:
 * per vertex `tint` (colour, paint mask), `finish` (roughness, metalness, openness, dirt) and `glow` (four lamp groups),
 * per instance `paint` (colour, dirt) and `power` (lamp strengths).
 */
export function look(world: World, family: Family): Material {
  try {
    const material = world.material(family) as MeshStandardNodeMaterial;
    if (material.colorNode) return material;
  } catch { /* not in the library yet */ }
  return standIn(family);
}

/** `world.material`, or a plain colour for names the library does not know yet. */
export function surface(world: World, name: string): Material {
  try {
    return world.material(name);
  } catch {
    const [family, colour] = name.split("#");
    return world.material(`concrete#${colour ?? (family === "gravel" ? "8f8b84" : "999999")}`);
  }
}

function standIn(family: Family): Material {
  const material = new MeshStandardNodeMaterial();
  const tint = attribute<"vec4">("tint", "vec4");
  const finish = attribute<"vec4">("finish", "vec4");
  const glow = attribute<"vec4">("glow", "vec4");
  const power = family === "tinted" ? vec4(shared.night) : attribute<"vec4">("power", "vec4");
  material.colorNode = family === "tinted" ? tint.rgb : mix(tint.rgb, attribute<"vec4">("paint", "vec4").rgb, tint.a);
  material.roughnessNode = finish.x;
  material.metalnessNode = finish.y;
  material.emissiveNode = tint.rgb.mul(dot(glow, power));
  if (family === "vehicleglass") {
    material.transparent = true;
    material.depthWrite = false;
    material.opacity = 0.45;
  }
  return material;
}

/** Moves a point, and its place in the last frame alike: otherwise smoothing over time takes the move for motion and smears it. */
const shifted = (by: Node<"vec3">): Node<"vec3"> => Fn((builder: NodeBuilder) => {
  if ((builder as unknown as { needsPreviousData(): boolean }).needsPreviousData()) positionPrevious.assign(positionPrevious.add(by));
  return positionLocal.add(by);
})() as Node<"vec3">;

/** A copy of a vehicle look whose doors open: `slide` per vertex and `doors` (right, left, sine and cosine of heading) per instance. */
export function withDoors(material: Material): Material {
  const copy = material.clone() as MeshStandardNodeMaterial;
  const slide = attribute<"vec4">("slide", "vec4");
  const doors = attribute<"vec4">("doors", "vec4");
  // Instance matrices are already applied here, so the move is in world directions.
  const metres = dot(slide.xy, doors.xy);
  copy.positionNode = shifted(vec4(doors.z, 0, doors.w, 0).xyz.mul(metres) as Node<"vec3">);
  return copy;
}

/** A copy of the "tinted" look that swells far wires (`slide` = 1) to a pixel, so they do not break into dots. */
export function thinWires(material: Material): Material {
  const copy = material.clone() as MeshStandardNodeMaterial;
  // Half a pixel at this distance, in metres.
  const half = cameraPosition.distance(positionLocal).div((cameraProjectionMatrix as unknown as { element(i: number): Node<"vec4"> }).element(1).y.mul(screenSize.y));
  const swell = max(half.sub(0.007), 0);
  copy.positionNode = shifted(normalLocal.mul(attribute<"vec4">("slide", "vec4").x.mul(swell)) as Node<"vec3">);
  return copy;
}
