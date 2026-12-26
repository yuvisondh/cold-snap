/* Turns the arrays Blender wrote into small .glb files (meshopt compression). */
import { readFileSync } from "node:fs";
import { Document, Logger, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { quantize, reorder, weld } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";

const KIND = { position: "VEC3", normal: "VEC3", uv: "VEC2", colour: "VEC4" };

/** Writes `<stem>.bin` and `<stem>.json` as one .glb and returns its bytes. */
export async function pack(stem) {
  await MeshoptEncoder.ready;
  const { origin, parts } = JSON.parse(readFileSync(`${stem}.json`, "utf8"));
  const file = readFileSync(`${stem}.bin`);
  const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
  const document = new Document();
  const buffer = document.createBuffer();
  const mesh = document.createMesh();
  document.createScene().addChild(document.createNode().setMesh(mesh).setTranslation(origin));
  let at = 0;
  const take = (Type, count) => {
    const data = new Type(bytes.slice(at, at + count * Type.BYTES_PER_ELEMENT));
    at += count * Type.BYTES_PER_ELEMENT;
    return data;
  };
  for (const { material, vertices, indices } of parts) {
    const accessor = (kind, data, normalized = false) =>
      document.createAccessor().setType(KIND[kind] ?? "SCALAR").setArray(data).setNormalized(normalized).setBuffer(buffer);
    mesh.addPrimitive(document.createPrimitive()
      .setMaterial(document.createMaterial(material))
      .setAttribute("POSITION", accessor("position", take(Float32Array, vertices * 3)))
      .setAttribute("NORMAL", accessor("normal", take(Float32Array, vertices * 3)))
      .setAttribute("TEXCOORD_0", accessor("uv", take(Float32Array, vertices * 2)))
      .setAttribute("COLOR_0", accessor("colour", take(Uint8Array, vertices * 4), true))
      .setIndices(accessor("index", take(Uint32Array, indices))));
  }
  // Texture positions stay in metres, stored as whole steps of 1 cm; the loader divides by 100.
  let size = 1;
  for (const primitive of mesh.listPrimitives()) {
    const uv = primitive.getAttribute("TEXCOORD_0");
    uv.setArray(Int16Array.from(uv.getArray(), (v) => Math.max(-32767, Math.min(32767, Math.round(v * 100)))));
    const { min, max } = { min: primitive.getAttribute("POSITION").getMin([]), max: primitive.getAttribute("POSITION").getMax([]) };
    size = Math.max(size, ...max.map((v, i) => v - min[i]));
  }
  // Positions in steps of about 3 mm.
  const bits = Math.min(16, Math.ceil(Math.log2(size / 0.003)));
  document.createExtension(KHRMeshQuantization).setRequired(true);
  document.setLogger(new Logger(Logger.Verbosity.ERROR));
  await document.transform(
    weld(),
    quantize({ quantizePosition: bits, quantizeNormal: 8, quantizeColor: 8, pattern: /^(POSITION|NORMAL|COLOR)/ }),
    reorder({ encoder: MeshoptEncoder, target: "size" }),
  );
  document.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ "meshopt.encoder": MeshoptEncoder });
  return io.writeBinary(document);
}
