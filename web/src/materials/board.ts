import {
  BoxGeometry, BufferAttribute, type BufferGeometry, CanvasTexture, Color, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, SphereGeometry,
} from "three/webgpu";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import type { SurfaceMaterial } from "./surface";

/** Families on the board, left to right, by row. */
const SHOWN = [
  ["brick", "concrete", "precast", "stucco", "stone", "tile", "paint#2f6fa8", "wood", "metal", "metal#c8102e"],
  ["glass", "glass#1d3f7a", "curtainwall", "roof", "gravel", "paving", "asphalt", "bark", "bark#e8e4da", "fence"],
  ["rubber", "plastic#d8a020", "fabric#5a3040", "skin", "skin#5a3826", "snow", "ice", "water", "leaf", "lamp"],
  ["terrazzo", "terrazzo#6f7470", "ceiling", "carpet", "carpet#5a2f33", "light", "mesh", "fence", "wallpaint", "floortile"],
];
const STEP = 2.6;

/**
 * `?only=materials&board=1`: a ball, a panel and a worn block of every family, standing on the lawn at (60, -20).
 * `&row=facade` shows a brick wall with windows beside a curtain wall instead.
 * `&wet=0..1`, `&snow=0..1` and `&cold=1` set the weather directly; `&row=0..3` shows one row up close (3 = indoors).
 */
export function createBoard(world: World): Group[] {
  const query = new URLSearchParams(location.search);
  const number = (key: string) => Number(query.get(key) ?? 0);
  shared.wetness.value = number("wet");
  shared.snowCover.value = number("snow");
  shared.snowDepth.value = number("snow") * 0.15;
  shared.leaves.value = query.has("summer") ? 1 : 0;
  shared.night.value = number("night");
  world.weather = { ...world.weather, temperature: query.has("cold") ? -18 : number("snow") ? -5 : 8 };

  const [x0, z0] = [60 - (SHOWN[0]!.length - 1) * STEP / 2, -30];
  const group = new Group();
  if (query.get("row") === "facade") return [facade(world, 60, world.terrain.heightAt(60, -34), -34)];
  const rows = query.has("row") ? [number("row")] : [0, 1, 2];
  const ground = Math.max(...rows.map(() => world.terrain.heightAt(60, z0)));
  rows.forEach((row, r) => {
    SHOWN[row]!.forEach((name, i) => {
      const material = world.material(name) as SurfaceMaterial;
      const y = ground + (rows.length - 1 - r) * 3.9;
      const place = (geometry: BufferGeometry, dx: number, dy: number, dz: number) => {
        const mesh = new Mesh(geometry, material);
        mesh.position.set(x0 + i * STEP + dx, y + dy, z0 + dz);
        mesh.castShadow = mesh.receiveShadow = true;
        group.add(mesh);
      };
      const single = name.startsWith("leaf");
      place(single ? new PlaneGeometry(2.2, 2.2) : metres(new PlaneGeometry(2.3, 2.7, 12, 12), 2.3, 2.7, true), 0, 1.75, 0);
      if (!single) {
        place(metres(new SphereGeometry(0.42, 40, 28), 2.6, 1.3, false), -0.55, 0.62, 0.9);
        place(metres(new BoxGeometry(0.7, 0.7, 0.7, 6, 6, 6), 0.7, 0.7, true), 0.5, 0.36, 0.9);
      }
      group.add(label(name, x0 + i * STEP, y + 3.25, z0 + 0.02));
    });
  });
  if (rows.length === 3) group.add(train(world, x0 - 5, ground, z0 + 1));
  return [group];
}

/** Three storeys of brick with set-back windows, uvs and random numbers as the building kit writes them; then a curtain wall. */
function facade(world: World, x: number, y: number, z: number): Group {
  const group = new Group();
  const add = (geometry: BufferGeometry, name: string, dx: number, dy: number, dz: number, wear = [1, 0, 0, 0.5]) => {
    const colour = new Float32Array(geometry.getAttribute("uv").count * 4).map((_, i) => wear[i % 4]!);
    geometry.setAttribute("color", new BufferAttribute(colour, 4));
    const mesh = new Mesh(geometry, world.material(name));
    mesh.position.set(x + dx, y + dy, z + dz);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  const sheet = (width: number, height: number, u: number, v: number) => {
    const plane = new PlaneGeometry(width, height);
    const uv = plane.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u + uv.getX(i) * width, v + uv.getY(i) * height);
    return plane;
  };
  const [bay, storey, w, h, sill] = [3, 3.9, 1.9, 1.8, 0.9];
  for (let s = 0; s < 3; s++) {
    add(sheet(15, sill, 0, s * storey), "brick", -8, s * storey + sill / 2, 0);
    add(sheet(15, storey - sill - h, 0, s * storey + sill + h), "brick", -8, (s + 1) * storey - (storey - sill - h) / 2, 0);
    for (let b = 0; b < 5; b++) {
      const left = -15.5 + b * bay;
      const mid = left + bay / 2;
      const [edge, base] = [(bay - w) / 2, s * storey + sill];
      for (const dx of [edge / 2, bay - edge / 2]) add(sheet(edge, h, b * bay + dx - edge / 2, base), "brick", left + dx, base + h / 2, 0);
      const luck = ((s * 7 + Math.floor(b / 2) * 13 + 5) * 37 % 255) / 255;
      add(sheet(w, h, (b % 2) * bay + edge, sill), "glass", mid, base + h / 2, -0.22, [0.8, 0, 0.1, luck]);
      const box = (bw: number, bh: number, bd: number, dx: number, dy: number, dz: number, name: string) => add(new BoxGeometry(bw, bh, bd), name, mid + dx, base + dy, dz);
      box(w + 0.1, 0.08, 0.34, 0, -0.03, -0.08, "precast");
      for (const dx of [-w / 2, 0, w / 2]) box(0.06, h, 0.08, dx, h / 2, -0.19, "metal#3c4044");
      box(w, 0.06, 0.08, 0, h - 0.03, -0.19, "metal#3c4044");
      for (const dx of [-w / 2 - 0.01, w / 2 + 0.01]) box(0.02, h, 0.24, dx, h / 2, -0.12, "brick");
      box(w, 0.02, 0.24, 0, h + 0.01, -0.12, "precast");
    }
  }
  add(sheet(15, 11.7, 0, 0), "curtainwall", 7.5, 5.85, 0);
  return group;
}

/** Turns 0..1 uvs into metres and paints wear: streaks from the top, worn rims, dark lower corners. */
function metres(geometry: BufferGeometry, width: number, height: number, worn: boolean): BufferGeometry {
  const uv = geometry.getAttribute("uv");
  const colour = new Float32Array(uv.count * 4);
  for (let i = 0; i < uv.count; i++) {
    const [u, v] = [uv.getX(i), uv.getY(i)];
    const rim = Math.max(0, 1 - Math.min(u, 1 - u, v, 1 - v) * 14);
    colour.set(worn ? [Math.min(1, 0.45 + v * 2), rim, Math.max(0, v - 0.45) * 1.1 * (u > 0.5 ? 1 : 0), 0.37] : [1, 0, 0, 0.7], i * 4);
    uv.setXY(i, u * width, v * height);
  }
  geometry.setAttribute("color", new BufferAttribute(colour, 4));
  return geometry;
}

function label(text: string, x: number, y: number, z: number): Mesh {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 40;
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "#111";
  pen.fillRect(0, 0, 256, 40);
  pen.fillStyle = "#fff";
  pen.font = "26px sans-serif";
  pen.textAlign = "center";
  pen.fillText(text, 128, 29);
  const mesh = new Mesh(new PlaneGeometry(1.6, 0.25), new MeshBasicMaterial({ map: new CanvasTexture(canvas) }));
  mesh.position.set(x, y, z);
  return mesh;
}

/** Two boxes using the vehicle materials the way the vehicles module does. */
function train(world: World, x: number, y: number, z: number): Group {
  const group = new Group();
  const bytes = (count: number, value: number[]) => new BufferAttribute(new Uint8Array(Array.from({ length: count }, () => value).flat()), 4, true);
  for (const [name, dx] of [["vehicle", 0], ["tinted", -3]] as const) {
    const box = new BoxGeometry(2.4, 2.6, 2.4);
    box.deleteAttribute("uv");
    box.translate(0, 1.3, 0);
    const count = box.getAttribute("position").count;
    box.setAttribute("tint", bytes(count, [60, 60, 65, name === "vehicle" ? 255 : 0]));
    box.setAttribute("finish", bytes(count, [90, 60, 255, 20]));
    box.setAttribute("glow", bytes(count, [0, 0, 0, 0]));
    box.setAttribute("paint", new InstancedBufferAttribute(new Float32Array([...new Color(0xb01020).toArray(), 0.8]), 4));
    box.setAttribute("power", new InstancedBufferAttribute(new Float32Array(4), 4));
    const mesh = new InstancedMesh(box, world.material(name), 1);
    mesh.setMatrixAt(0, new Matrix4().makeTranslation(x + dx, y, z));
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
