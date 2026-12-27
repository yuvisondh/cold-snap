import { VaryingNode, type Node, type NodeBuilder } from "three/webgpu";
import { cameraWorldMatrix, positionView, vec4 } from "three/tsl";

/** The inner parts of three.js r188 used here. */
interface Inner { name: string | null; node: Node & { isSubBuildNode?: true; node: Inner["node"] } }
type Builder = NodeBuilder & { shaderStage: string; material: { vertexNode?: Node | null } | null };

const place = cameraWorldMatrix.mul(vec4(positionView, 1)).xyz as unknown as Node;

/** What a pixel can work out from its view position and view normal: the way there, or nothing. */
function workedOut({ name, node }: Inner, { shaderStage, material }: Builder): Node | null {
  // A material that puts its corners on the screen itself has no view position to start from.
  if (shaderStage !== "fragment" || material?.vertexNode) return null;
  if (name === "v_positionWorld") return place;
  if (name !== "v_positionViewDirection" && name !== "v_normalWorldGeometry") return null;
  while (node.isSubBuildNode) node = node.node;
  return node;
}

/**
 * three.js hands every pixel its place and its normal twice, as the world and as the camera sees them, and the direction
 * to the camera as well. Graphics chips of phones keep all that for every corner of the picture until it is finished,
 * about 15 MB for each four numbers at half a million triangles. Here a corner only brings its view position and view
 * normal, and pixels turn them. From the view and not from the world, because a place hundreds of metres from the middle
 * of the campus is too coarse for the small steps between pixels that bumps are made from. Call before anything is drawn.
 */
export function leanCorners(): void {
  const inner = VaryingNode.prototype as unknown as Record<"setup" | "analyze" | "generate", (this: Inner, builder: Builder) => unknown>;
  for (const stage of ["setup", "analyze", "generate"] as const) {
    const own = inner[stage];
    inner[stage] = function (builder) {
      const instead = workedOut(this, builder);
      if (!instead) return own.call(this, builder);
      const made = instead.build(builder, stage === "generate" ? (this as unknown as Node).getNodeType(builder) : undefined);
      return stage === "generate" ? made : undefined;
    };
  }
}
