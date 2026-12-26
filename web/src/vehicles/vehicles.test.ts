import { readFileSync } from "node:fs";
import { Vector3, type BufferGeometry } from "three/webgpu";
import { describe, expect, test } from "vitest";
import { Terrain } from "../world/terrain";
import { across, PLATFORM } from "./place";
import { buildStation } from "./station";
import { platformHeight, redLine, trackPieces } from "./track";

const file = readFileSync(new URL("../../../data/city/terrain.bin", import.meta.url));
const terrain = new Terrain(new Uint16Array(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)));
const heightAt = (x: number, z: number) => terrain.heightAt(x, z);
const { north, south, crossovers } = redLine(heightAt);

function faces(geometry: BufferGeometry, visit: (centre: Vector3, normal: Vector3, area: number) => void): void {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex()!;
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(position, index.getX(i));
    b.fromBufferAttribute(position, index.getX(i + 1));
    c.fromBufferAttribute(position, index.getX(i + 2));
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    const area = normal.length() / 2;
    visit(a.clone().add(b).add(c).divideScalar(3), normal.normalize(), area);
  }
}

describe("track", () => {
  test("both tracks run the whole way and stay on their own side of the platform", () => {
    expect(north.length).toBeGreaterThan(1150);
    expect(south.length).toBeGreaterThan(1150);
    for (const [line, side] of [[north, PLATFORM.east + 1.395], [south, PLATFORM.west - 1.395]] as const) {
      const begin = line.nearest(434.5 + 0.4433 * PLATFORM.start, -226.5 + 0.8964 * PLATFORM.start).s;
      const end = line.nearest(434.5 + 0.4433 * PLATFORM.end, -226.5 + 0.8964 * PLATFORM.end).s;
      for (let s = Math.min(begin, end); s < Math.max(begin, end); s += 5) {
        const p = line.at(s);
        const [a, b] = across(p.x, p.z);
        expect(Math.abs(b - side), `a ${a}`).toBeLessThan(0.15);
        expect(platformHeight(a) - p.y).toBeCloseTo(PLATFORM.step, 1);
      }
    }
  }, 60000);

  test("rails have no steps or sharp bends", () => {
    for (const line of [north, south]) {
      for (let s = 2; s < line.length - 2; s += 2) {
        const [p, q] = [line.at(s - 1), line.at(s + 1)];
        expect(Math.abs(q.y - p.y) / 2, `grade at ${s}`).toBeLessThan(0.07);
        expect(p.dx * q.dx + p.dz * q.dz).toBeGreaterThan(0.999);
      }
    }
  }, 60000);

  test("the stone bed is one closed surface that faces the sky", () => {
    for (const { ballast } of trackPieces(north, south, crossovers, heightAt, "laptop")) {
      let [up, down] = [0, 0];
      faces(ballast.geometry(), (_, normal) => (normal.y > 0 ? up++ : down++));
      expect(down).toBe(0);
      expect(up).toBeGreaterThan(200);
    }
  }, 60000);

  test("phones get a much lighter track", () => {
    const [near] = trackPieces(north, south, crossovers, heightAt, "phone").map((p) => p.trim.triangles + p.ballast.triangles).sort((p, q) => q - p);
    expect(near).toBeLessThan(6500);
  }, 60000);

  test("stays within its share of triangles", () => {
    const count = trackPieces(north, south, crossovers, heightAt, "laptop").reduce((n, p) => n + p.trim.triangles + p.ballast.triangles, 0);
    expect(count).toBeLessThan(48000);
  }, 60000);
});

describe("station", () => {
  const station = buildStation(heightAt, "laptop");

  test("every roof plane faces the sky", () => {
    let down = 0;
    faces(station.roof.geometry(), (_, normal, area) => { if (normal.y < 0.05 && area > 0.01) down++; });
    expect(down).toBe(0);
  }, 60000);

  test("the player can walk from the campus side to the platform", () => {
    // Heights of all upward faces under a point, highest first.
    const floors = (a: number, b: number) => {
      const [x, z] = [434.5 + 0.4433 * a + 0.8964 * b, -226.5 + 0.8964 * a - 0.4433 * b];
      const found: number[] = [];
      const position = station.solid.geometry().getAttribute("position");
      const index = station.solid.geometry().getIndex()!;
      for (let i = 0; i < index.count; i += 3) {
        const [p, q, r] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, index.getX(i + k))) as [Vector3, Vector3, Vector3];
        const d = (q.z - r.z) * (p.x - r.x) + (r.x - q.x) * (p.z - r.z);
        if (d >= -1e-9) continue;
        const u = ((q.z - r.z) * (x - r.x) + (r.x - q.x) * (z - r.z)) / d;
        const v = ((r.z - p.z) * (x - r.x) + (p.x - r.x) * (z - r.z)) / d;
        if (u >= 0 && v >= 0 && u + v <= 1) found.push(u * p.y + v * q.y + (1 - u - v) * r.y);
      }
      return found;
    };
    const near = (a: number, b: number, y: number, room = 0.25) => expect(floors(a, b).some((h) => Math.abs(h - y) < room), `floor near ${y} at ${a}, ${b}: ${floors(a, b).map((h) => h.toFixed(2))}`).toBe(true);
    near(-23.7, -39, (7.02 + heightAt(420, -240)) / 2, 0.6);
    near(-27, -43.4, 7.02, 0.2);
    near(-28.6, -39.5, 8.5, 0.4);
    for (let a = -30; a < -22; a += 2) near(a, -35, 10);
    for (let b = -36; b < 35; b += 2) near(-20.85, b, 10);
    for (let a = -20; a < 0; a += 1) near(a, 4, 10);
    near(5.2, 0.5, (10 + platformHeight(10)) / 2);
    for (let a = 11; a < PLATFORM.end; a += 4) near(a, 1, platformHeight(a), 0.05);
  }, 60000);

  test("stays within its share of triangles", () => {
    const count = (s: typeof station) => [s.brick, s.concrete, s.roof, s.trim, s.glass, s.shadow].reduce((n, b) => n + b.triangles, 0);
    expect(count(station)).toBeLessThan(40000);
    expect(count(buildStation(heightAt, "phone"))).toBeLessThan(20500);
  }, 60000);
});

test("the spiral ramp opens onto the footpath at its lower end", () => {
  const { solid } = buildStation(heightAt, "laptop");
  let fences = 0;
  faces(solid.geometry(), (centre, normal) => {
    const [a, b] = across(centre.x, centre.z);
    if (Math.abs(normal.y) < 0.5 && a > -22.5 && a < -18.2 && b > -36.2 && b < -35.2 && centre.y < 6) fences++;
  });
  expect(fences).toBe(0);
}, 60000);
