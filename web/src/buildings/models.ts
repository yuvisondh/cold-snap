import { Vector3, type Mesh } from "three/webgpu";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { join, tintOf, type Part } from "./parts";

/** A row of models/index.json, written by `npm run models`. */
export interface Model {
  id: string;
  /** City shapes this model replaces. */
  shapes: string[];
  /** Corners of the box around it, in world metres. */
  low: [number, number, number];
  high: [number, number, number];
  triangles: number[];
  bytes: number[];
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const folder = `${import.meta.env.BASE_URL}models/`;

/** The finished models, or none when they have not been built on this machine. */
export async function listModels(): Promise<Model[]> {
  const reply = await fetch(`${folder}index.json`).catch(() => null);
  return reply?.ok && reply.headers.get("content-type")?.includes("json") ? reply.json() : [];
}

/** Level 0 is near, 1 middle, 2 far. Returns one part per material family. */
export async function loadModel(id: string, level: number): Promise<Part[]> {
  const reply = await fetch(`${folder}${id}-${level}.glb.gz`);
  if (!reply.ok) throw new Error(`Model ${id}-${level} did not load: ${reply.status}`);
  let bytes = await reply.arrayBuffer();
  // Some hosts unpack .gz files themselves, so look at the first bytes instead of trusting the name.
  if (new DataView(bytes).getUint16(0) === 0x1f8b) {
    bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  }
  const { scene } = await loader.parseAsync(bytes, "");
  scene.updateMatrixWorld(true);
  const parts: Part[] = [];
  const v = new Vector3();
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const { position, normal, uv, color } = mesh.geometry.attributes;
    const [family, hex] = (mesh.material as { name: string }).name.split("#") as [string, string?];
    const tint = tintOf(`#${hex ?? "ffffff"}`);
    const count = position!.count;
    const part: Part = {
      family, position: new Float32Array(count * 3), normal: new Int8Array(count * 4), uv: new Float32Array(count * 2),
      colour: new Uint8Array(count * 4), tint: new Uint8Array(count * 4), index: Uint32Array.from(mesh.geometry.index!.array),
    };
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(position!, i).applyMatrix4(mesh.matrixWorld).toArray(part.position, i * 3);
      part.normal.set([normal!.getX(i) * 127, normal!.getY(i) * 127, normal!.getZ(i) * 127], i * 4);
      // Stored in whole centimetres.
      part.uv.set([uv!.getX(i) / 100, uv!.getY(i) / 100], i * 2);
      part.colour.set([color!.getX(i) * 255, color!.getY(i) * 255, color!.getZ(i) * 255, color!.getW(i) * 255], i * 4);
      part.tint.set(tint, i * 4);
    }
    parts.push(part);
  });
  return join(parts);
}
