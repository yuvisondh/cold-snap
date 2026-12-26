import type { Building } from "../world/buildings";
import { seeded } from "../world/random";
import type { Terrain } from "../world/terrain";
import { holesIn, without } from "./openings";
import { join, tintOf, type Part } from "./parts";

type V3 = [number, number, number];
type V2 = [number, number];

/** Collects flat faces by material name. */
class Faces {
  private readonly parts = new Map<string, { family: string; tint: number[]; position: number[]; normal: number[]; uv: number[]; colour: number[]; index: number[] }>();

  /** An anticlockwise outline (seen from outside) with uv, openness, dirt and worn edge per corner. */
  add(material: string, points: V3[], uvs: V2[], open: number[], dirt: number[], random = 0.5, edge = [0, 0, 0, 0]): void {
    let part = this.parts.get(material);
    if (!part) {
      const [family, hex] = material.split("#") as [string, string];
      this.parts.set(material, (part = { family, tint: tintOf(`#${hex}`), position: [], normal: [], uv: [], colour: [], index: [] }));
    }
    const n = normalOf(points);
    const first = part.position.length / 3;
    points.forEach((p, i) => {
      part.position.push(...p);
      part.normal.push(n[0] * 127, n[1] * 127, n[2] * 127, 0);
      part.uv.push(...uvs[i]!);
      part.colour.push(open[i]! * 255, (edge[i] ?? 0) * 255, dirt[i]! * 255, random * 255);
    });
    for (const [a, b, c] of points.length === 4 ? QUAD : triangulate(points, n)) part.index.push(first + a, first + b, first + c);
  }

  finish(): Part[] {
    return join([...this.parts.values()].map((p) => ({
      family: p.family, position: Float32Array.from(p.position), normal: Int8Array.from(p.normal), uv: Float32Array.from(p.uv),
      colour: Uint8Array.from(p.colour), tint: Uint8Array.from({ length: (p.position.length / 3) * 4 }, (_, i) => p.tint[i % 4]!), index: Uint32Array.from(p.index),
    })));
  }
}

const QUAD: V3[] = [[0, 1, 2], [0, 2, 3]];

function normalOf(points: V3[]): V3 {
  const n: V3 = [0, 0, 0];
  points.forEach(([ax, ay, az], i) => {
    const [bx, by, bz] = points[(i + 1) % points.length]!;
    n[0] += (ay - by) * (az + bz);
    n[1] += (az - bz) * (ax + bx);
    n[2] += (ax - bx) * (ay + by);
  });
  const length = Math.hypot(...n) || 1;
  return [n[0] / length, n[1] / length, n[2] / length];
}

/** Cuts ears off the outline, on the plane it lies in. */
function triangulate(points: V3[], n: V3): V3[] {
  const flat = points.map(([x, y, z]): V2 => (Math.abs(n[1]) > 0.5 ? [x, -z] : [x * n[2] - z * n[0], y]));
  const cross = (a: number, b: number, c: number) =>
    (flat[b]![0] - flat[a]![0]) * (flat[c]![1] - flat[a]![1]) - (flat[c]![0] - flat[a]![0]) * (flat[b]![1] - flat[a]![1]);
  const left = points.map((_, i) => i);
  const out: V3[] = [];
  while (left.length > 3) {
    const k = left.findIndex((b, i) => {
      const a = left.at(i - 1)!;
      const c = left[(i + 1) % left.length]!;
      return cross(a, b, c) > -1e-9 && !left.some((p) => p !== a && p !== b && p !== c && cross(a, b, p) > 1e-9 && cross(b, c, p) > 1e-9 && cross(c, a, p) > 1e-9);
    });
    if (k < 0) break;
    out.push([left.at(k - 1)!, left[k]!, left[(k + 1) % left.length]!]);
    left.splice(k, 1);
  }
  if (left.length === 3) out.push(left as V3);
  return out;
}

interface Look {
  walls: string[];
  roofs: string[];
  storey: number;
  /** Spacing, width, height and sill height of windows; no windows when spacing is 0. */
  window: [spacing: number, width: number, height: number, sill: number];
  /** How many windows are left out, 0 to 1. */
  gaps: number;
  frame: string;
  /** How far the roof edge sticks out, and how deep it is. */
  eaves: V2;
}

const HOUSE: Look = {
  walls: ["stucco#cfc6b2", "stucco#b9ad98", "stucco#d8d3c6", "wood#a9a69c", "wood#8d9793", "wood#c4bfae", "wood#7c8790", "brick#8f6a55", "stucco#a79c88"],
  roofs: ["roof#5b554f", "roof#4a4744", "roof#6b5a4c", "roof#55585a", "roof#7a6f63"],
  storey: 2.75, window: [3.4, 1.35, 1.25, 0.95], gaps: 0.45, frame: "metal#e4e3de", eaves: [0.35, 0.2],
};
const SHED: Look = { ...HOUSE, window: [0, 0, 0, 0], eaves: [0.2, 0.15] };
const FLATS: Look = {
  walls: ["brick#9a7560", "stucco#c9bda6", "brick#7d5847", "stucco#b5ab9a", "concrete#b9b3a6"],
  roofs: ["gravel#8a867e", "gravel#77736c"],
  storey: 2.9, window: [3.2, 1.8, 1.45, 0.85], gaps: 0.05, frame: "metal#d9d9d5", eaves: [0.1, 0.35],
};
const HALL: Look = {
  walls: ["precast#c4bba8", "brick#8d6b58", "metal#b4b6b4", "stucco#bfb6a4", "concrete#aca596", "metal#8d989e"],
  roofs: ["gravel#85817a", "gravel#96928a"],
  storey: 4, window: [4.2, 3, 1.7, 1], gaps: 0.1, frame: "metal#3b3d3f", eaves: [0.1, 0.4],
};

function lookFor(area: number, height: number): Look {
  if (height < 4.6 && area < 90) return SHED;
  if (area < 420 && height < 11) return HOUSE;
  return height > 9 && area < 2500 ? FLATS : HALL;
}

/** A plain but believable treatment for City buildings without a model: windows by rule, roof edges, materials by size. */
export function cityParts(building: Building, terrain: Terrain): Part[] {
  const walls: V3[][] = [];
  const roofs: V3[][] = [];
  let area = 0;
  for (const given of building.faces) {
    const face = given.length > 3 && given[0]!.every((v, i) => v === given.at(-1)![i]) ? given.slice(0, -1) : given;
    const n = normalOf(face);
    if (Math.abs(n[1]) < 0.3) walls.push(face);
    else if (n[1] > 0) {
      roofs.push(face);
      area += planArea(face);
    }
  }
  const all = building.faces.flat();
  const [x, , z] = all[0]!;
  const ground = all.reduce((low, [px, , pz]) => Math.min(low, terrain.heightAt(px, pz)), Infinity);
  const height = all.reduce((high, p) => Math.max(high, p[1]), -Infinity) - ground;
  const random = seeded(Number(building.id) || 1);
  const pick = (list: string[]): string => list[Math.floor(random() * list.length)]!;
  const look = lookFor(area, height);
  const [wall, roof] = [pick(look.walls), pick(look.roofs)];
  const trim = look.eaves[0] < 0.15 ? roof.replace("gravel", "metal") : look.frame;
  const faces = new Faces();

  for (const face of roofs) {
    faces.add(roof, face, face.map(([px, , pz]) => [px - x, pz - z]), face.map(() => 0.95), face.map(() => 0.25));
  }
  for (const face of walls) {
    const n = normalOf(face);
    // Upright even where the City's wall leans a little, so that lengths along it are true metres.
    const flat = Math.hypot(n[0], n[2]);
    n[0] /= flat;
    n[2] /= flat;
    const across = ([px, , pz]: V3) => px * n[2] - pz * n[0];
    const along = face.map(across);
    const start = Math.min(...along);
    const width = Math.max(...along) - start;
    const origin = face[along.indexOf(start)]!;
    const at = (u: number, y: number, out: number): V3 => [origin[0] + n[2] * u + n[0] * out, y, origin[2] - n[0] * u + n[2] * out];
    const end = at(width, 0, 0);
    const floor = Math.min(terrain.heightAt(origin[0], origin[2]), terrain.heightAt(end[0], end[2]));
    const sheet = face.map(([px, py, pz]): V3 => [px, Math.max(py, floor - 0.4), pz]);
    const holes = holesIn(origin, n[2], -n[0], width);
    for (const piece of without(sheet, holes, (p) => across(p) - start)) {
      faces.add(wall, piece, piece.map((p) => [across(p) - start, p[1] - ground]),
        piece.map(([, y]) => 0.7 + 0.3 * Math.min(Math.max(y - floor, 0) / 3, 1)), piece.map(([, y]) => 0.12 + 0.6 * Math.max(0, 1 - (y - floor) / 1.2)));
    }

    // The roof edge: a shallow band that throws a line of shadow.
    const heights = sheet.map((p) => p[1]);
    const middle = (Math.min(...heights) + Math.max(...heights)) / 2;
    const [e, t] = look.eaves;
    if (width > 4) {
      sheet.forEach((p, i) => {
        const j = (i + 1) % sheet.length;
        const q = sheet[j]!;
        if (p[1] <= middle || q[1] <= middle || holes.some((o) => o.high > p[1] - t)) return;
        const [a, b] = along[i]! < along[j]! ? [p, q] : [q, p];
        const push = ([px, py, pz]: V3, out: number, up: number): V3 => [px + n[0] * out, py + up, pz + n[2] * out];
        const span: V2[] = [[0, 0], [width, 0], [width, 0.3], [0, 0.3]];
        faces.add(trim, [push(a, e, -t), push(b, e, -t), push(b, e, 0.06), push(a, e, 0.06)], span, [1, 1, 1, 1], [0.3, 0.3, 0.1, 0.1]);
        if (e > 0.15) faces.add(trim, [push(a, 0, -t), push(b, 0, -t), push(b, e, -t), push(a, e, -t)], span, [0.3, 0.3, 0.6, 0.6], [0.2, 0.2, 0.2, 0.2]);
        faces.add(roof, [push(a, e, 0.06), push(b, e, 0.06), push(b, -0.3, 0.07), push(a, -0.3, 0.07)], span, [1, 1, 1, 1], [0.2, 0.2, 0.2, 0.2]);
      });
    }

    const [spacing, w, h, sill] = look.window;
    const top = Math.min(...heights.filter((y) => y >= middle));
    const columns = spacing && width > w + 1 ? Math.max(1, Math.floor((width - 0.6) / spacing)) : 0;
    for (let i = 0; i < columns; i++) {
      const u = (width * (i + 0.5)) / columns;
      for (let y = floor + sill + 0.2; y + h < top - t; y += look.storey) {
        if (y < Math.min(...heights) + 0.3 || random() < look.gaps) continue;
        if (holes.some((o) => u + w / 2 > o.u0 - 0.1 && u - w / 2 < o.u1 + 0.1 && y + h > o.low - 0.1 && y < o.high + 0.1)) continue;
        const pane = (grow: number, out: number): V3[] =>
          [at(u - w / 2 - grow, y - grow, out), at(u + w / 2 + grow, y - grow, out), at(u + w / 2 + grow, y + h + grow, out), at(u - w / 2 - grow, y + h + grow, out)];
        const uv: V2[] = [[0, sill], [w, sill], [w, sill + h], [0, sill + h]];
        faces.add(look.frame, pane(0.09, 0.03), uv, [1, 1, 1, 1], [0.4, 0.4, 0.1, 0.1]);
        // Glass reads its place in the pane from the last two: 0 to 1 across, 0.35 to 0.1 upwards.
        faces.add("glass#1f2a30", pane(0, 0.07), uv, [0.9, 0.9, 0.7, 0.7], [0.35, 0.35, 0.1, 0.1], random(), [0, 1, 1, 0]);
      }
    }
  }
  return faces.finish();
}

function planArea(face: V3[]): number {
  return Math.abs(face.reduce((sum, [x, , z], i) => {
    const [nx, , nz] = face[(i + 1) % face.length]!;
    return sum + x * nz - nx * z;
  }, 0) / 2);
}
