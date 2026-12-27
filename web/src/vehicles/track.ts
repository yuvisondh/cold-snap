import { Matrix4 } from "three/webgpu";
import rail from "../../../data/osm/rail.json";
import { chain, Line, type XZ } from "./line";
import { Builder, type Look, type V3 } from "./mesh";
import { across, PLATFORM, STATION } from "./place";

interface Track {
  id: number;
  service?: string;
  points: number[][];
}

const RAIL_TOP: Look = { tint: 0xb9b7b2, rough: 0.28, metal: 0.95 };
const RAIL_SIDE: Look = { tint: 0x5f4230, rough: 0.85, metal: 0.4, dirt: 0.6 };
const SLEEPER: Look = { tint: 0x9d9789, rough: 0.92, metal: 0, dirt: 0.5 };
const STEEL: Look = { tint: 0x9a9fa1, rough: 0.55, metal: 0.8 };
const CONCRETE: Look = { tint: 0xaaa59b, rough: 0.9, metal: 0, dirt: 0.4 };
/** `slide` marks thin things: `thinWires` in looks.ts keeps them at least a pixel wide. */
const WIRE: Look = { tint: 0x2b2522, rough: 0.6, metal: 0.6, slide: [1, 0] };

const GAUGE = 1.435;
/** The contact wire is this far above the rails; collectors on the trains are built to touch it. */
export const WIRE_HEIGHT = 4.62;

/** Contact wire above the rail top and the carrying wire above that, both lower where they pass under the bridge. */
const wire = (a: number) => {
  const open = Math.min(Math.max((Math.abs(a - 8) - 62) / 40, 0), 1);
  return { contact: WIRE_HEIGHT, carry: 0.3 + 1.05 * open };
};
const POLE_SPACING = 42;

/** The two running tracks of the Red Line through campus, in travel direction, with rail-top heights. */
export function redLine(heightAt: (x: number, z: number) => number): { north: Line; south: Line; crossovers: Line[] } {
  const tracks = rail.tracks as Track[];
  const running = tracks.filter((t) => t.service !== "crossover").map((t) => t.points as unknown as XZ[]);
  // Northbound trains head towards smaller z.
  const pick = (north: boolean) => chain(running.filter((p) => p.at(-1)![1] < p[0]![1] === north));
  const lines = [pick(true), pick(false)].map((points) => {
    const line = new Line(points).drape(heightAt, 50, 0.32);
    // At the platform the rails are level with it, one step (0.98 m) lower.
    for (let i = 0; i < line.y.length; i++) {
      const { x, z } = line.at(i * line.step);
      const [a] = across(x, z);
      const inside = Math.min(a - PLATFORM.start + 30, PLATFORM.end + 30 - a) / 30;
      const t = Math.min(Math.max(inside, 0), 1);
      line.y[i]! += (platformHeight(a) - PLATFORM.step - line.y[i]!) * t * t * (3 - 2 * t);
    }
    return line;
  });
  const [north, south] = lines as [Line, Line];
  const crossovers = tracks.filter((t) => t.service === "crossover").map((t) => {
    const line = new Line(t.points as unknown as XZ[], 2, false);
    for (let i = 0; i < line.y.length; i++) {
      const { x, z } = line.at(i * line.step);
      const [a, b] = [north, south].map((l) => ({ l, ...l.nearest(x, z) })) as [Near, Near];
      const t = a.distance / (a.distance + b.distance || 1);
      line.y[i] = a.l.at(a.s).y * (1 - t) + b.l.at(b.s).y * t;
    }
    return line;
  });
  return { north, south, crossovers };
}
type Detail = "laptop" | "phone";
type Near = { l: Line; s: number; distance: number };

export const platformHeight = (a: number) => PLATFORM.y + (Math.min(Math.max(a, PLATFORM.start), PLATFORM.end) - PLATFORM.start) * PLATFORM.slope;

const PIECE = 330;

/** `shadow` gets the poles near the station. Rails, sleepers, poles and wires (`trim`, for the "tinted" look) and crushed stone, cut into lengths so that far ones can be skipped. */
export function trackPieces(north: Line, south: Line, crossovers: Line[], heightAt: (x: number, z: number) => number, detail: Detail, shadow?: Builder) {
  const pieces: { trim: Builder; ballast: Builder }[] = [];
  const piece = (s: number) => (pieces[Math.floor(s / PIECE)] ??= { trim: new Builder(), ballast: new Builder() });
  // Real spacing near the station; every second one where nobody gets close.
  const sleepers = (b: Builder, line: Line, from: number, to: number) => {
    const { x, z } = line.at(from);
    const every = detail === "laptop" && Math.abs(across(x, z)[0]) < 200 ? 0.75 : 1.5;
    for (let s = Math.ceil(from / every) * every; s < to; s += every) sleeper(b, line, s, detail);
  };

  for (const [line, other] of [[north, south], [south, north]] as const) {
    const reversed = line === south;
    /** Metres to the other track, which is always on the left. */
    const apart = (s: number) => {
      const { x, z } = line.at(s);
      return other.nearest(x, z).distance;
    };
    let here = apart(0);
    for (let s = 0; s < line.length - 0.5; s += 6) {
      const to = Math.min(s + 6, line.length);
      const next = apart(to);
      const { trim, ballast } = piece(reversed ? line.length - s - 1 : s);
      rails(trim, line, s, to, detail);
      bed(ballast, line, s, to, heightAt, detail, here, next);
      for (const side of [-1, 1]) if (side > 0 || Math.min(here, next) > SHARED) retain(trim, line, s, to, side, heightAt);
      here = next;
      sleepers(trim, line, s, to);
    }
  }
  for (const line of crossovers) {
    const s = north.nearest(line.at(line.length / 2).x, line.at(line.length / 2).z).s;
    for (let t = 0; t < line.length - 0.5; t += 6) rails(piece(s).trim, line, t, Math.min(t + 6, line.length), detail);
    sleepers(piece(s).trim, line, 6, line.length - 6);
  }
  overhead(north, south, piece, detail, shadow);
  return pieces.filter(Boolean);
}

/** A point beside the line: `side` metres to the right of travel and `up` metres above the rail top. */
function beside(line: Line, s: number, side: number, up: number): V3 {
  const p = line.at(s);
  return [p.x - p.dz * side, p.y + up, p.z + p.dx * side];
}

function rails(b: Builder, line: Line, from: number, to: number, detail: Detail): void {
  for (const centre of [-GAUGE / 2 - 0.035, GAUGE / 2 + 0.035]) {
    // Head and web of the rail; the foot is under the stones.
    const profile: [number, number, Look][] = detail === "phone" ? [[0.036, -0.15, RAIL_SIDE], [0.036, 0, RAIL_TOP], [-0.036, 0, RAIL_SIDE], [-0.036, -0.15, RAIL_SIDE]] : [[0.02, -0.15, RAIL_SIDE], [0.036, -0.035, RAIL_SIDE], [0.036, 0, RAIL_TOP], [-0.036, 0, RAIL_SIDE], [-0.036, -0.035, RAIL_SIDE], [-0.02, -0.15, RAIL_SIDE]];
    for (let i = 0; i < profile.length - 1; i++) {
      const [x0, y0, look] = profile[i]!;
      const [x1, y1] = profile[i + 1]!;
      b.quad(beside(line, from, centre + x0, y0), beside(line, from, centre + x1, y1), beside(line, to, centre + x1, y1), beside(line, to, centre + x0, y0), look);
    }
  }
}

function sleeper(b: Builder, line: Line, s: number, detail: Detail): void {
  const corner = (along: number, side: number, up: number) => beside(line, s + along, side, up);
  const [w, top, low] = [0.12, -0.165, -0.27];
  b.quad(corner(-w, -1.25, top), corner(-w, 1.25, top), corner(w, 1.25, top), corner(w, -1.25, top), SLEEPER);
  if (detail === "phone") return;
  b.quad(corner(w, -1.25, low), corner(w, 1.25, low), corner(w, 1.25, top), corner(w, -1.25, top), SLEEPER);
  b.quad(corner(-w, 1.25, low), corner(-w, -1.25, low), corner(-w, -1.25, top), corner(-w, 1.25, top), SLEEPER);
}

/** Where the land beside the track is higher than the rails, a concrete wall holds it back. Its cap covers the side of the trench. */
function retain(b: Builder, line: Line, from: number, to: number, side: number, heightAt: (x: number, z: number) => number): void {
  const top = (s: number) => {
    const [x, y, z] = beside(line, s, side * 3.6, 0);
    const [a] = across(x, z);
    // The platform has a wall of its own.
    const land = side < 0 && a > PLATFORM.start - 1 && a < PLATFORM.end + 1 ? -1 : heightAt(x, z) - y;
    return land > 0.1 ? land + 0.12 : -0.4;
  };
  const [t0, t1] = [top(from), top(to)];
  if (Math.max(t0, t1) < 0) return;
  const at = (s: number, off: number, up: number) => beside(line, s, side * off, up);
  const wall = (off: number, towards: number, low: number) => {
    const [a, c, d, e] = [at(from, off, low), at(to, off, low), at(to, off, t1), at(from, off, t0)];
    if (towards * side > 0) b.quad(a, c, d, e, CONCRETE); else b.quad(a, e, d, c, CONCRETE);
  };
  wall(2.5, -1, -0.5);
  wall(3.15, 1, -0.5);
  const [near, far] = side > 0 ? [2.5, 3.15] : [3.15, 2.5];
  b.quad(at(from, near, t0), at(from, far, t0), at(to, far, t1), at(to, near, t1), CONCRETE);
}

/** Tracks closer together than this lie in one bed of stones. */
const SHARED = 9.5;

/** Crushed stone: a slightly uneven top and a slope down to the ground. `apart` is the distance to the other track at both ends. */
function bed(b: Builder, line: Line, from: number, to: number, heightAt: (x: number, z: number) => number, detail: Detail, ...apart: [number, number]): void {
  const look: Look = { tint: 0x8f8b84, rough: 1, metal: 0 };
  const offsets = [-3.1, -1.75, -0.72, 0, 0.72, 1.75, 3.1];
  const point = (s: number, i: number): V3 => {
    const gap = apart[0] + ((apart[1] - apart[0]) * (s - from)) / (to - from);
    const shared = i === 0 && gap > 6.2 && gap < SHARED;
    const p = beside(line, s, shared ? -gap / 2 - 0.05 : offsets[i]!, 0);
    if (shared) {
      p[1] -= 0.25;
      return p;
    }
    const uneven = Math.sin(p[0] * 1.7 + p[2] * 2.3 + i * 2) * 0.018;
    if (i === 0 || i === offsets.length - 1) {
      const [a] = across(p[0], p[2]);
      const atPlatform = a > PLATFORM.start - 1 && a < PLATFORM.end + 1;
      p[1] = atPlatform ? p[1] - 0.24 : Math.min(heightAt(p[0], p[2]) - 0.12, p[1] - 0.25);
    } else p[1] += -0.215 + uneven;
    return p;
  };
  const here = line.at(from);
  const step = detail === "laptop" && Math.abs(across(here.x, here.z)[0]) < 200 ? 3 : 6;
  for (let s = from; s < to - 0.1; s += step) {
    const next = Math.min(s + step, to);
    for (let i = 0; i < offsets.length - 1; i++) b.quad(point(s, i), point(s, i + 1), point(next, i + 1), point(next, i), look);
  }
}

/** Steel poles between the tracks (outside them at the platform) with brackets, a carrying wire, droppers and the contact wire. */
function overhead(north: Line, south: Line, piece: (s: number) => { trim: Builder }, detail: Detail, shadow?: Builder): void {
  const spans: { s: number; other: number }[] = [];
  for (let s = 8; s < north.length; s += POLE_SPACING) {
    const p = north.at(s);
    spans.push({ s, other: south.nearest(p.x, p.z).s });
  }
  spans.forEach(({ s, other }, i) => {
    const { trim } = piece(s);
    const zigzag = i % 2 ? 0.2 : -0.2;
    const here = north.at(s);
    const [a] = across(here.x, here.z);
    const there = south.at(other);
    const gap = Math.hypot(here.x - there.x, here.z - there.z);
    const atPlatform = a > PLATFORM.start - 4 && a < PLATFORM.end + 4;
    const h = wire(a);
    const nextA = spans[i + 1] && across(north.at(spans[i + 1]!.s).x, north.at(spans[i + 1]!.s).z)[0];
    const h1 = wire(nextA ?? a);
    for (const [line, at, own] of [[north, s, 1], [south, other, 1]] as const) {
      // Left of travel is the middle of the line for both directions.
      const side = atPlatform ? 2.35 : -Math.min(gap / 2, 2.6);
      const foot = beside(line, at, side, -0.3);
      if (atPlatform || line === north || gap > 5.4) {
        trim.tube([foot[0], foot[1] - 0.5, foot[2]], [foot[0], foot[1] + 0.45, foot[2]], 0.34, detail === "phone" ? 6 : 10, CONCRETE, true);
        trim.tube([foot[0], foot[1] + 0.4, foot[2]], [foot[0], foot[1] + 7.6, foot[2]], 0.13, detail === "phone" ? 5 : 8, STEEL, true, 0.1);
        if (Math.abs(a) < 160) shadow?.tube(foot, [foot[0], foot[1] + 7.6, foot[2]], 0.13, 4, STEEL);
      }
      const inner = side > 0 ? side - 0.12 : side + 0.12;
      const top = beside(line, at, inner, h.contact + h.carry + 0.2);
      const low = beside(line, at, inner, h.contact + 0.2);
      const carrier = beside(line, at, zigzag * 0.3, h.contact + h.carry);
      trim.tube(low, carrier, 0.032, 5, STEEL);
      trim.tube(top, carrier, 0.018, 4, STEEL);
      trim.tube(beside(line, at, side * 0.55, h.contact + h.carry * 0.5), beside(line, at, zigzag * own, h.contact + 0.03), 0.018, 4, STEEL);
      const next = spans[i + 1];
      if (!next) continue;
      const end = line === north ? next.s : next.other;
      const parts = detail === "phone" ? 4 : 8;
      const contact = (t: number) => beside(line, at + (end - at) * t, zigzag * (1 - 2 * t), h.contact + (h1.contact - h.contact) * t);
      const carry = (t: number) => beside(line, at + (end - at) * t, zigzag * 0.3 * (1 - 2 * t), h.contact + h.carry + (h1.contact + h1.carry - h.contact - h.carry) * t - 4 * 0.55 * Math.min(h.carry, h1.carry) * t * (1 - t));
      for (let k = 0; k < parts; k++) {
        const [t0, t1] = [k / parts, (k + 1) / parts];
        trim.tube(contact(t0), contact(t1), 0.007, 3, WIRE);
        trim.tube(carry(t0), carry(t1), 0.008, 3, WIRE);
        if (k) trim.tube(contact(t0), carry(t0), 0.004, 3, WIRE);
      }
    }
  });
}

/** Turns station metres (along, up, minus across) into world metres. Minus, so that it is a rotation and not a mirror. */
export const stationMatrix = new Matrix4().set(
  STATION.along[0], 0, -STATION.across[0], STATION.x,
  0, 1, 0, 0,
  STATION.along[1], 0, -STATION.across[1], STATION.z,
  0, 0, 0, 1,
);
