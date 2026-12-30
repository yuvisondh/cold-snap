import { readFileSync } from "node:fs";
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3, type Box3, type BufferAttribute, type BufferGeometry } from "three/webgpu";
import { describe, expect, test } from "vitest";
import { seeded } from "../world/random";
import { Terrain } from "../world/terrain";
import { bus } from "./bus";
import { car, carSize, plateOf, type CarKind } from "./car";
import { board, passenger } from "./figures";
import { Builder, INDOORS } from "./mesh";
import { across, PLATFORM } from "./place";
import { buildStation } from "./station";
import { platformHeight, redLine, trackPieces } from "./track";
import { carLength, trainHalf } from "./train";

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

test("no snow lies on seats, floors and people inside buses and trains", () => {
  // From just above the tyres to just below the ceiling.
  const cabins: [Builder, low: number, high: number, from: number, to: number][] = [
    [bus("city", true).body, 1, 2.2, -3, 8.2], [bus("front", false).body, 1, 2.2, -1.6, 8], [bus("rear", false).body, 1, 2.2, -2.5, 3.9],
    [trainHalf("s200", true).body, 1.3, 2.75, 0.5, 10], [trainHalf("sd160", false).body, 1.3, 2.75, 0.5, 10],
    [bus("city", false).close(), 1, 2.2, -3, 8.2], [trainHalf("sd160", true).close(), 1.3, 2.75, 0.5, 10],
  ];
  for (const [body, low, high, from, to] of cabins) {
    const position = body.geometry().getAttribute("position");
    const finish = body.geometry().getAttribute("finish");
    let inside = 0;
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      if (Math.abs(x) > 1.1 || y < low || y > high || z < from || z > to) continue;
      inside++;
      expect(finish.getZ(i), `at ${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`).toBeLessThan(INDOORS + 0.003);
    }
    expect(inside).toBeGreaterThan(500);
  }
});

test("people keep their outline when the visitor comes to the window", () => {
  for (let seed = 1; seed < 40; seed++) {
    const who = passenger(0, 0, 0, 0, seed % 3 === 0, seeded(seed), seed % 2 === 0);
    const [far, near] = [board(new Builder(), [who]), board(new Builder(), [who], true)];
    expect(near.triangles).toBeLessThan(900);
    const [a, b] = [far, near].map((builder) => {
      const geometry = builder.geometry();
      geometry.computeBoundingBox();
      return geometry.boundingBox!;
    }) as [Box3, Box3];
    // Shoes reach further forward, so only the other five sides count.
    for (const [side, p, q] of [["left", a.min.x, b.min.x], ["right", a.max.x, b.max.x], ["back", a.min.z, b.min.z], ["feet", a.min.y, b.min.y], ["head", a.max.y, b.max.y]] as const) {
      expect(Math.abs(p - q), `${side} of ${seed}`).toBeLessThan(0.05);
    }
    // Skin that faces inwards would be see-through. Only the crease of a bent elbow may fold.
    const geometry = near.geometry();
    const [normal, index] = [geometry.getAttribute("normal"), geometry.getIndex()!];
    let [face, wrong, all] = [0, 0, 0];
    faces(geometry, (_, out, area) => {
      const mean = [0, 1, 2].reduce((sum, k) => sum.add(new Vector3().fromBufferAttribute(normal as BufferAttribute, index.getX(face * 3 + k))), new Vector3());
      if (mean.dot(out) < 0) wrong += area;
      all += area;
      face++;
    });
    expect(wrong / all, `faces of ${seed}`).toBeLessThan(0.005);
  }
});

test("nothing inside a train sticks out through its front", () => {
  for (const kind of ["s200", "sd160"] as const) {
    const position = trainHalf(kind).body.geometry().getAttribute("position");
    let reach = 0;
    for (let i = 0; i < position.count; i++) if (position.getY(i) > 0.75) reach = Math.max(reach, position.getZ(i));
    // The coupler, lower down, reaches the full length; the nose ends some 0.3 m before it.
    expect(reach, kind).toBeLessThan(carLength(kind) / 2 - 0.22);
    expect(reach, kind).toBeGreaterThan(carLength(kind) / 2 - 0.4);
  }
});

describe("road vehicles close up", () => {
  const KINDS: CarKind[] = ["sedan", "suv", "pickup", "van", "plow"];

  test("near cars stay within their share of triangles", () => {
    for (const kind of KINDS) {
      const panes = new Builder();
      expect(car(kind, "near", panes).triangles + panes.triangles, kind).toBeLessThan(5750);
      expect(car(kind, "middle").triangles, `${kind}, middle`).toBeLessThan(1500);
      expect(car(kind, "far").triangles, `${kind}, far`).toBeLessThan(450);
    }
  });

  test("the paint shines without a break over the edge of the roof", () => {
    for (const kind of KINDS) {
      const geometry = car(kind, "near", new Builder()).geometry();
      const [position, normal, tint] = ["position", "normal", "tint"].map((name) => geometry.getAttribute(name)) as [BufferAttribute, BufferAttribute, BufferAttribute];
      const { height, wheelbase } = carSize(kind);
      // A van has fewer cross-sections there.
      const reach = kind === "van" ? 0.6 : 0.45;
      const seen = new Map<string, Vector3>();
      let checked = 0;
      for (let i = 0; i < position.count; i++) {
        const [y, z] = [position.getY(i), position.getZ(i) - wheelbase * 0.4];
        // Painted, on the upper cabin over the seats.
        if (tint.getW(i) < 0.9 || y < height * 0.93 || y > height + 0.03 || Math.abs(z) > reach) continue;
        const key = [position.getX(i), y, z].map((v) => v.toFixed(3)).join();
        const own = new Vector3().fromBufferAttribute(normal, i).normalize();
        const other = seen.get(key);
        if (other) expect(other.dot(own), `${kind} at ${key}`).toBeGreaterThan(0.97);
        seen.set(key, own);
        checked++;
      }
      expect(checked, kind).toBeGreaterThan(8);
    }
  });

  test("a near car shows one number plate and keeps the others inside its tail", () => {
    // Keys that give every plate there is.
    const plates = new Map(Array.from({ length: 40 }, (_, i) => plateOf(`p${i}`)).map((p) => [p.join(), p]));
    expect(plates.size).toBe(3);
    for (const kind of KINDS) {
      const geometry = car(kind, "near", new Builder()).geometry();
      const [position, slide, tint] = ["position", "slide", "tint"].map((name) => geometry.getAttribute(name)) as [BufferAttribute, BufferAttribute, BufferAttribute];
      const strokes = Array.from({ length: position.count }, (_, i) => i).filter((i) => slide.getX(i) || slide.getY(i));
      // The panel is the only light, unpainted face at the very back behind them.
      const [x, y] = [position.getX(strokes[0]!), position.getY(strokes[0]!)];
      const tail = Array.from({ length: position.count }, (_, i) => i).filter((i) => !strokes.includes(i) && tint.getW(i) < 0.1 && Math.abs(Math.abs(position.getX(i)) - 0.155) < 1e-3 && Math.abs(position.getY(i) - y) < 0.2 && Math.abs(x) < 0.155);
      const panel = Math.min(...tail.map((i) => position.getZ(i)));
      for (const [right, left] of plates.values()) {
        const out = strokes.map((i) => position.getZ(i) + slide.getX(i) * right + slide.getY(i) * left - panel);
        const shown = out.filter((z) => z < 0);
        expect(shown.length, kind).toBeGreaterThan(20);
        expect(shown.length, kind).toBeLessThan(strokes.length / 2);
        expect(Math.max(...shown), kind).toBeLessThan(-0.003);
        expect(Math.min(...out.filter((z) => z >= 0)), kind).toBeGreaterThan(0.002);
      }
    }
  });

  test("sloping rear windows keep their slope up to the edge, so snow covers them whole", () => {
    for (const kind of ["sedan", "suv"] as const) {
      const panes = new Builder();
      car(kind, "near", panes);
      const geometry = panes.geometry();
      const [position, normal] = [geometry.getAttribute("position"), geometry.getAttribute("normal")];
      const index = geometry.index!.array;
      let rear = 0;
      for (let i = 0; i < index.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, index[i + k]!)) as [Vector3, Vector3, Vector3];
        const own = b.sub(a).cross(c.sub(a)).normalize();
        if (own.z > -0.25) continue;
        expect(own.y, kind).toBeGreaterThan(0.5);
        rear++;
        for (let k = 0; k < 3; k++) expect(normal.getY(index[i + k]!), kind).toBeGreaterThan(own.y - 0.08);
      }
      expect(rear, kind).toBeGreaterThan(1);
    }
  });

  test("mirrors hang on the body, not in the air beside it", () => {
    for (const kind of KINDS) for (const level of ["near", "middle"] as const) {
      const geometry = car(kind, level).geometry();
      const position = geometry.getAttribute("position");
      const body = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
      const half = carSize(kind).width / 2;
      const outside = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i)).filter((p) => p.x > half + 0.03 && p.y > 0.9);
      const [low, high] = [Math.min(...outside.map((p) => p.y)), Math.max(...outside.map((p) => p.y))];
      const [back, front] = [Math.min(...outside.map((p) => p.z)), Math.max(...outside.map((p) => p.z))];
      for (const side of [-1, 1]) {
        const window = new Raycaster(new Vector3(0, low, back), new Vector3(side, 0, 0)).intersectObject(body)[0]!.distance;
        // Looking down on it, there is something at every step from there to the mirror.
        const depths = Array.from({ length: 13 }, (_, i) => back + ((front - back) * (i + 0.5)) / 13);
        for (let x = window + 0.002; x < half + 0.15; x += 0.005) {
          const down = (z: number) => new Raycaster(new Vector3(side * x, high + 0.01, z), new Vector3(0, -1, 0), 0, high - low + 0.015).intersectObject(body);
          expect(depths.some((z) => down(z).length), `${kind}, ${level}, ${(side * x).toFixed(3)}`).toBe(true);
        }
      }
    }
  });

  test("nobody sees through the wheel arches, and no snow lies under the wings", () => {
    const WHEEL: Record<CarKind, number> = { sedan: 0.33, suv: 0.36, pickup: 0.4, van: 0.35, plow: 0.4 };
    const faults: string[] = [];
    for (const kind of KINDS) for (const level of ["near", "middle"] as const) {
      const geometry = car(kind, level).geometry();
      const [normal, finish] = [geometry.getAttribute("normal"), geometry.getAttribute("finish")];
      const body = new Mesh(geometry, new MeshBasicMaterial());
      const { wheelbase, width } = carSize(kind);
      const wheel = WHEEL[kind];
      // Through the slit between tyre and wing, for somebody ahead of, beside and behind each wheel.
      for (const axle of [0, wheelbase]) for (const [out, ahead] of [[1.5, -1.5], [2.5, 0], [2, 2.5], [2, -2.5]] as const) for (const gap of [0.01, 0.03, 0.05]) for (let turn = 0.4; turn < Math.PI - 0.4; turn += 0.08) {
        const eye = new Vector3(width / 2 + out, 1.65, axle + ahead);
        const slit = new Vector3((width / 2) * 0.97, wheel + (wheel + gap) * Math.sin(turn), axle + (wheel + gap) * Math.cos(turn));
        const hit = new Raycaster(eye, slit.clone().sub(eye).normalize()).intersectObject(body)[0];
        const where = `${kind}, ${level}, wheel at ${axle}, eye ${ahead} m ahead, ${gap} m above the tyre, turn ${turn.toFixed(2)}`;
        if (!hit) {
          faults.push(`open: ${where}`);
          continue;
        }
        const { a, b, c } = hit.face!;
        const up = (normal.getY(a) + normal.getY(b) + normal.getY(c)) / 3;
        // Behind the slit. Openness up to 0.2 keeps snow away.
        if (hit.distance > eye.distanceTo(slit) - 0.02 && up > 0.35 && finish.getZ(a) > 0.2) faults.push(`snow: ${where}`);
      }
    }
    expect(faults).toEqual([]);
  });

  test("rear lamps are lit the way they face, up to their corners", () => {
    for (const kind of KINDS) for (const level of ["near", "middle"] as const) {
      const geometry = car(kind, level, level === "near" ? new Builder() : null).geometry();
      const [position, normal, tint, glow] = ["position", "normal", "tint", "glow"].map((name) => geometry.getAttribute(name)) as [BufferAttribute, BufferAttribute, BufferAttribute, BufferAttribute];
      const index = geometry.index!.array;
      let lamps = 0;
      for (let i = 0; i < index.length; i += 3) {
        // Brake lights that are red.
        if (!(glow.getY(index[i]!) > 0) || tint.getY(index[i]!) > 0.05) continue;
        const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, index[i + k]!)) as [Vector3, Vector3, Vector3];
        const face = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
        const where = `${kind}, ${level}, at ${a.toArray().map((v) => v.toFixed(2)).join()}`;
        for (let k = 0; k < 3; k++) expect(new Vector3().fromBufferAttribute(normal, index[i + k]!).normalize().dot(face), where).toBeGreaterThan(0.75);
        // From behind, a face that looks forwards is seen edge-on and mirrors the sky or the snow as a white sliver.
        expect(face.z, where).toBeLessThan(-0.05);
        // A face in sight of someone behind the car is not lit as if it turned away from them.
        const drawn = [0, 1, 2].reduce((sum, k) => sum.add(new Vector3().fromBufferAttribute(normal, index[i + k]!)), new Vector3()).normalize();
        for (const side of [-1.7, 1.7]) {
          const eye = new Vector3(side, 1.65, -3.9).sub(a).normalize();
          if (eye.dot(face) > 0.2) expect(eye.dot(drawn), where).toBeGreaterThan(0.1);
        }
        lamps++;
      }
      expect(lamps, kind).toBeGreaterThan(20);
    }
  });

  test("both halves of a twisted panel are lit the way they face", () => {
    const shapes = [...KINDS.flatMap((kind) => (["far", "middle"] as const).map((level) => [`${kind}, ${level}`, car(kind, level, null)] as const)), ...(["s200", "sd160"] as const).map((kind) => [kind, trainHalf(kind).far] as const)];
    for (const [name, shape] of shapes) {
      const geometry = shape.geometry();
      const [position, normal, index] = [geometry.getAttribute("position"), geometry.getAttribute("normal"), geometry.index!.array];
      for (let i = 0; i < index.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, index[i + k]!)) as [Vector3, Vector3, Vector3];
        const face = b.clone().sub(a).cross(c.clone().sub(a));
        // Smaller than a hand nobody sees it at the distance of these shapes.
        if (face.length() / 2 < 0.01) continue;
        face.normalize();
        for (let k = 0; k < 3; k++) expect(new Vector3().fromBufferAttribute(normal, index[i + k]!).normalize().dot(face), `${name}, at ${a.toArray().map((v) => v.toFixed(2)).join()}`).toBeGreaterThan(0.76);
      }
    }
  });

  test("wipers sweep part of the windscreen and no other pane", () => {
    const panes = KINDS.map((kind) => {
      const glass = new Builder();
      car(kind, "near", glass);
      return [kind, glass, 0.6] as const;
    });
    for (const [name, glass, ahead] of [...panes, ["city", bus("city").glass, 7.9] as const, ["s200", trainHalf("s200").glass, 10.8] as const, ["sd160", trainHalf("sd160").glass, 11.2] as const]) {
      const geometry = glass.geometry();
      const [position, finish] = [geometry.getAttribute("position"), geometry.getAttribute("finish")];
      let swept = 0;
      for (let i = 0; i < position.count; i++) if (finish.getW(i) < 0.45) {
        swept++;
        expect(position.getZ(i), name).toBeGreaterThan(ahead);
      }
      expect(swept, name).toBeGreaterThan(15);
    }
  });
});
