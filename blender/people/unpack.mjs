/*
 * Turns the downloaded avatar files into plain glTF that Blender can open: no compression, no face shapes.
 *   node blender/people/unpack.mjs
 */
import { readdirSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dequantize, prune } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";

const raw = new URL("../../data/raw/people/", import.meta.url).pathname.replaceAll("%20", " ");
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });

for (const file of readdirSync(raw).filter((f) => f.endsWith(".glb") && !f.endsWith(".plain.glb"))) {
  const doc = await io.read(raw + file);
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const part of mesh.listPrimitives()) {
      for (const target of part.listTargets()) part.removeTarget(target);
    }
    mesh.setWeights([]).setExtras({});
  }
  await doc.transform(dequantize(), prune({ keepAttributes: true }));
  for (const extension of doc.getRoot().listExtensionsUsed()) {
    if (/meshopt|quantization/.test(extension.extensionName)) extension.dispose();
  }
  await io.write(raw + file.replace(".glb", ".plain.glb"), doc);
  const triangles = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives().map((p) => `${p.getMaterial()?.getName()}:${p.getIndices().getCount() / 3}`));
  const pictures = doc.getRoot().listTextures().map((t) => `${t.getName()} ${t.getSize()?.join("x")} ${(t.getImage().length / 1e3).toFixed(0)}k`);
  console.log(file, triangles.join(" "), "|", pictures.join(", "));
}
