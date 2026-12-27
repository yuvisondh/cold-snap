import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { join, tintOf, type Part } from "./parts";

/** What `blender/pack.mjs` writes: one mesh in whole numbers, moved and scaled by its node. */
interface Gltf {
  nodes: [{ translation?: number[]; scale?: number[]; rotation?: number[]; matrix?: number[] }];
  meshes: [{ primitives: { attributes: Record<"POSITION" | "NORMAL" | "TEXCOORD_0" | "COLOR_0", number>; indices: number; material: number }[] }];
  materials: { name: string }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: keyof typeof KINDS; count: number }[];
  bufferViews: { extensions: { EXT_meshopt_compression: { byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string } } }[];
}

const KINDS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array };

/** A finished model as one part per material family, in world metres. */
export async function readModel(bytes: ArrayBuffer): Promise<Part[]> {
  await MeshoptDecoder.ready;
  const head = new DataView(bytes);
  const words = head.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, words))) as Gltf;
  const packed = 28 + words;
  const [node] = gltf.nodes;
  if (gltf.nodes.length !== 1 || node.rotation || node.matrix) throw new Error("A model has one node that is only moved and scaled");
  const { translation: move = [0, 0, 0], scale = [1, 1, 1] } = node;

  /** The numbers of an accessor, and how many of them lie from one corner to the next. */
  const read = (at: number) => {
    const { bufferView, byteOffset = 0, componentType, count } = gltf.accessors[at]!;
    const view = gltf.bufferViews[bufferView]!.extensions.EXT_meshopt_compression;
    const out = new Uint8Array(view.count * view.byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, view.count, view.byteStride, new Uint8Array(bytes, packed + (view.byteOffset ?? 0), view.byteLength), view.mode, view.filter);
    const Kind = KINDS[componentType];
    return { data: new Kind(out.buffer, byteOffset), step: view.byteStride / Kind.BYTES_PER_ELEMENT, count };
  };

  return join(gltf.meshes[0].primitives.map(({ attributes, indices, material }) => {
    const [family, hex] = gltf.materials[material]!.name.split("#") as [string, string?];
    const position = read(attributes.POSITION), normal = read(attributes.NORMAL), uv = read(attributes.TEXCOORD_0), colour = read(attributes.COLOR_0);
    const triangles = read(indices);
    if (!(position.data instanceof Int16Array && normal.data instanceof Int8Array && uv.data instanceof Int16Array && colour.data instanceof Uint8Array)) {
      throw new Error("A model holds other numbers than blender/pack.mjs writes");
    }
    const { count } = position;
    const part: Part = {
      family, position: new Float32Array(count * 3), normal: new Int8Array(count * 4), uv: new Float32Array(count * 2),
      colour: new Uint8Array(count * 4), tint: new Uint8Array(count * 4), index: Uint32Array.from(triangles.data.subarray(0, triangles.count)),
    };
    const tint = tintOf(`#${hex ?? "ffffff"}`);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) {
        part.position[i * 3 + k] = Math.max(position.data[i * position.step + k]! / 32767, -1) * scale[k]! + move[k]!;
        part.normal[i * 4 + k] = normal.data[i * normal.step + k]!;
      }
      // Stored in whole centimetres.
      for (let k = 0; k < 2; k++) part.uv[i * 2 + k] = uv.data[i * uv.step + k]! / 100;
      for (let k = 0; k < 4; k++) {
        part.colour[i * 4 + k] = colour.data[i * colour.step + k]!;
        part.tint[i * 4 + k] = tint[k]!;
      }
    }
    return part;
  }));
}
