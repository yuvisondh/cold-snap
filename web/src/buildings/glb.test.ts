import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Color, Vector3, type BufferGeometry, type Matrix4, type Mesh } from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { expect, test } from "vitest";
import { readModel } from "./glb";
import { tintOf } from "./parts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

/** The same file through three's own loader, in the order of `readModel`. */
async function byThree(bytes: ArrayBuffer) {
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes.slice(0), "");
  scene.updateMatrixWorld(true);
  const families = new Map<string, { geometry: BufferGeometry; place: Matrix4; tint: number[] }[]>();
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const [family, hex] = (mesh.material as { name: string }).name.split("#") as [string, string];
    const piece = { geometry: mesh.geometry, place: mesh.matrixWorld, tint: tintOf(`#${hex}`) };
    families.set(family, [...(families.get(family) ?? []), piece]);
  });
  return families;
}

async function compare(bytes: ArrayBuffer, name: string) {
  const parts = await readModel(bytes), families = await byThree(bytes);
  expect(parts.map((p) => p.family), name).toEqual([...families.keys()]);
  for (const part of parts) {
    let v = 0, t = 0, off = 0;
    for (const { geometry, place, tint } of families.get(part.family)!) {
      const { position, normal, uv, color } = geometry.attributes, at = new Vector3();
      for (let i = 0; i < position!.count; i++) {
        at.fromBufferAttribute(position!, i).applyMatrix4(place);
        off = Math.max(off, Math.abs(part.position[(v + i) * 3]! - at.x), Math.abs(part.position[(v + i) * 3 + 1]! - at.y), Math.abs(part.position[(v + i) * 3 + 2]! - at.z),
          Math.abs(part.normal[(v + i) * 4 + 1]! / 127 - normal!.getY(i)), Math.abs(part.uv[(v + i) * 2 + 1]! - uv!.getY(i) / 100),
          Math.abs(part.colour[(v + i) * 4 + 3]! - color!.getW(i) * 255), Math.abs(part.tint[(v + i) * 4 + 1]! - tint[1]!));
      }
      const index = geometry.index!;
      for (let k = 0; k < index.count; k++) if (part.index[t + k] !== index.getX(k) + v) off = Infinity;
      v += position!.count;
      t += index.count;
    }
    expect(part.position.length, name).toBe(v * 3);
    expect(part.index.length, name).toBe(t);
    // Whole steps of a file are 3 mm; both readers round the last digits their own way.
    expect(off, `${name} ${part.family}`).toBeLessThan(0.001);
  }
  return parts;
}

test("a packed model reads the same as through three's loader", async () => {
  const stem = path(mkdtempSync(path(tmpdir(), "glb-")), "test");
  // Two walls of brick in two colours, 30 m apart, and a pane.
  const square = (x: number, z: number) => [[x, 0, z], [x + 4, 0, z], [x + 4, 3, z], [x, 3, z]];
  const blob: Buffer[] = [];
  const parts = ([["brick#8a5a44", 0], ["glass#203040", 5], ["brick#c0b0a0", 30]] as const).map(([material, x]) => {
    blob.push(Buffer.from(new Float32Array(square(x, x / 2).flat()).buffer), Buffer.from(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]).buffer),
      Buffer.from(new Float32Array([0, 0, 4, 0, 4, 3, 0, 3]).buffer), Buffer.from(Uint8Array.from({ length: 16 }, (_, i) => i * 16)), Buffer.from(new Uint32Array([0, 1, 2, 0, 2, 3]).buffer));
    return { material, vertices: 4, indices: 6 };
  });
  writeFileSync(`${stem}.json`, JSON.stringify({ origin: [100, 5, -200], parts }));
  writeFileSync(`${stem}.bin`, Buffer.concat(blob));
  const { pack } = (await import(/* @vite-ignore */ pathToFileURL(`${root}blender/pack.mjs`).href)) as { pack: (stem: string) => Promise<Uint8Array> };
  const read = await compare(Uint8Array.from(await pack(stem)).buffer, "test");
  expect(read.map((p) => [p.family, p.position.length / 3])).toEqual([["brick", 8], ["glass", 4]]);
  const xs = [...read[0]!.position].filter((_, i) => i % 3 === 0);
  expect(Math.min(...xs)).toBeCloseTo(100, 2);
  expect(Math.max(...xs)).toBeCloseTo(134, 2);
  expect(read[0]!.normal.slice(0, 3)).toEqual(Int8Array.from([0, 0, 127]));
});

test("a tint is the square root of three's linear colour", () => {
  for (const hex of ["#000000", "#0a0b0c", "#8a5a44", "#e2e7ea", "#ffffff"]) {
    const { r, g, b } = new Color(hex);
    expect(tintOf(hex)).toEqual([r, g, b, 1].map((v) => Math.round(Math.sqrt(v) * 255)));
  }
});
