/** Turns the edges of a route into short, plain instructions. */
import type { Point, Route, RouteStep } from "../contracts";
import { reaches, type PathEdge, type XZ } from "./graph";

/** One edge, or part of one, in walking order. */
export interface Leg {
  edge: PathEdge;
  line: XZ[];
  metres: number;
  seconds: number;
  /** Walked from node a to node b. */
  forward: boolean;
  /** Paths branch off where this leg begins, so a bend there needs an instruction. */
  choice: boolean;
  /** Runs along its edge from node to node. The first and last leg of a walk between free positions do not. */
  whole?: boolean;
  /** Goes out of a room, or into one, through a door with a step before it. */
  high?: boolean;
  /** Heights of the floor at both ends, as from node a to node b, for the first and last metres up or down a line. */
  heights?: [number, number];
}

export interface Context {
  /** Names of the two ends, or null for a free position. */
  from: string | null;
  to: string | null;
  fromId: string | null;
  toId: string | null;
  nameOf: (place: string) => string;
  heightAt: (x: number, z: number) => number;
  /** False for nodes that only touch a bridge deck. */
  grounded: (node: number) => boolean;
  /** Height of the floor at a node indoors, if that is known. */
  floorOf: (node: number) => number | undefined;
  /** "floor 3", as the building calls its floor at this height, if that is known for sure. */
  storeyAt: (place: string, y: number) => string | undefined;
  stepFree: boolean;
}

type How = "walk" | "bridge" | "room" | "tunnel" | "skyway" | "elevator" | "stairs";

/** A straight bit between two points. */
interface Bit {
  choice: boolean;
  a: Point;
  b: Point;
  edge: PathEdge;
  forward: boolean;
  metres: number;
  seconds: number;
  /** On a modelled flight, whatever the map calls the line. */
  steps: boolean;
  /** Has a part that is steeper than 1:12. */
  steep: boolean;
}

interface Piece {
  how: How;
  place: string | null;
  bits: Bit[];
}

/** Shorter pieces are not worth an instruction of their own. */
const TINY = 8;
const SHORT_LEG = 20;
const LANDING = 10;
/** Metres. Ends of a flight that differ by less are level for the words. */
const LEVEL = 0.3;
/** Metres. The same for the two ends of a ramp, which can be much lower than a flight. */
const RISE = 0.1;

const sum = (bits: Bit[], what: "metres" | "seconds") => bits.reduce((total, b) => total + b[what], 0);
const isInside = (how: How) => how === "room" || how === "tunnel" || how === "skyway" || how === "elevator";

export function describe(legs: Leg[], context: Context): Route {
  const bits = toBits(legs, context);
  const seconds = sum(bits, "seconds");
  const pieces = splitAtTurns(tidy(group(bits)));
  return {
    metres: sum(bits, "metres"),
    seconds,
    indoorShare: seconds ? sum(bits.filter((b) => b.edge.in !== undefined), "seconds") / seconds : 0,
    steps: pieces.map((piece, i) => toStep(piece, i, pieces, context)),
    ...(context.stepFree && legs.some((l) => l.edge.curb) && { curbs: true }),
  };
}

/** Straight bits with heights. Bridge decks run level or straight between their ends instead of dipping to the road. */
function toBits(legs: Leg[], { heightAt, grounded, floorOf, fromId, toId }: Context): Bit[] {
  /** The floor that an edge inside lies on from end to end. Not known for stairs and ramps. */
  const level = ({ edge }: Leg) => (edge.in !== undefined && !edge.ramp && floorOf(edge.a) === floorOf(edge.b) ? floorOf(edge.a) : undefined);
  // A line from one free position to another ends at no node, so no floor is known for it.
  const free = legs.length === 1 && !fromId && !toId;
  /** From where to where along each leg there are steps. */
  const flights = legs.map(({ edge, line }) => reaches(line, edge.steps));
  const lines = legs.map((leg, i) => withStops(leg.line, flights[i]!.flat()).map(([x, z]): Point => ({ x, y: heightAt(x, z), z })));
  for (let i = 0; i < legs.length; i++) {
    if (!legs[i]!.edge.layer) continue;
    let j = i;
    while (j + 1 < legs.length && legs[j + 1]!.edge.layer) j++;
    const deck = lines.slice(i, j + 1).flat();
    const start = legs[i]!.forward ? legs[i]!.edge.a : legs[i]!.edge.b;
    const stop = legs[j]!.forward ? legs[j]!.edge.b : legs[j]!.edge.a;
    let from = deck[0]!.y;
    let to = deck.at(-1)!.y;
    if (!grounded(start)) from = Math.max(from, to);
    if (!grounded(stop)) to = Math.max(from, to);
    const length = deck.reduce((d, p, k) => d + (k ? flat(deck[k - 1]!, p) : 0), 0) || 1;
    let walked = 0;
    deck.forEach((p, k) => {
      walked += k ? flat(deck[k - 1]!, p) : 0;
      const straight = from + ((to - from) * walked) / length;
      p.y = legs[i]!.edge.layer! > 0 ? Math.max(p.y, straight) : straight;
    });
    i = j;
  }
  return legs.flatMap((leg, i) => {
    const line = lines[i]!;
    const length = line.reduce((d, p, k) => d + (k ? flat(line[k - 1]!, p) : 0), 0);
    let walked = 0;
    const along = line.map((p, k) => (walked += k ? flat(line[k - 1]!, p) : 0));
    const climb = flights[i]!;
    const slopes = reaches(leg.line, leg.edge.steep);
    const climbed = (at: number) => climb.reduce((d, [from, to]) => d + Math.min(Math.max(at - from, 0), to - from), 0);
    const floors = leg.heights ?? (leg.whole && [leg.edge.a, leg.edge.b].map(floorOf));
    if (floors) {
      // Indoors the floors count, not the ground outside. Where there are steps, only they climb.
      const [from, to] = leg.forward ? floors : floors.toReversed();
      if (leg.edge.in !== undefined && from !== undefined && to !== undefined) line.forEach((p, k) => {
        p.y = from + (to - from) * (climb.length ? climbed(along[k]!) / climbed(length) : length ? along[k]! / length : k / (line.length - 1));
      });
      line[0]!.y = from ?? line[0]!.y;
      line.at(-1)!.y = to ?? line.at(-1)!.y;
    } else if (!free) {
      // The first and last metres inside lie on a floor as well: over the floor to a part of an edge, and along that to its node.
      const on = legs[leg.forward ? i + 1 : i - 1];
      const floor = level(leg);
      if (floor !== undefined && (!on || on.whole || on.forward !== leg.forward || level(on) === floor)) line.forEach((p) => (p.y = floor));
    }
    return line.slice(1).map((b, k): Bit => {
      const share = length ? flat(line[k]!, b) / length : 1 / (line.length - 1);
      const middle = (along[k]! + along[k + 1]!) / 2;
      const steps = climb.some(([from, to]) => from < middle && middle < to);
      return { choice: k === 0 && leg.choice, a: line[k]!, b, edge: leg.edge, forward: leg.forward, metres: leg.metres * share, seconds: leg.seconds * share, steps, steep: slopes.some(([from, to]) => from < along[k + 1]! && along[k]! < to) };
    });
  });
}

/** The line with a point at each of these distances along it. */
function withStops(line: XZ[], stops: number[]): XZ[] {
  let walked = 0;
  return line.flatMap((p, k) => {
    if (!k) return [p];
    const [x, z] = line[k - 1]!;
    const length = Math.hypot(p[0] - x, p[1] - z);
    const here = stops.map((s) => (s - walked) / length).filter((t) => t * length > 0.01 && (1 - t) * length > 0.01).sort((a, b) => a - b);
    walked += length;
    return [...here.map((t): XZ => [x + (p[0] - x) * t, z + (p[1] - z) * t]), p];
  });
}

const flat = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

function howOf({ edge: e, steps }: Bit): How {
  if (e.kind === "stairs" || steps) return "stairs";
  if (e.in === undefined) return e.on === "bridge" ? "bridge" : "walk";
  return e.on === "tunnel" || e.on === "elevator" ? e.on : e.on === "bridge" ? "skyway" : "room";
}

/** Neighbouring bits of the same sort become one piece. */
function group(bits: Bit[]): Piece[] {
  const pieces: Piece[] = [];
  for (const bit of bits) add(pieces, { how: howOf(bit), place: bit.edge.in ?? null, bits: [bit] });
  return pieces;
}

function add(pieces: Piece[], next: Piece) {
  const last = pieces.at(-1);
  if (last && last.how === next.how && (next.how !== "room" || last.place === next.place)) last.bits.push(...next.bits);
  else pieces.push(next);
}

/** Joins flights with a landing between them, and folds tiny pieces into a neighbour. */
function tidy(pieces: Piece[]): Piece[] {
  let list = pieces;
  for (;;) {
    const at = list.findIndex((p, i) => {
      if (p.how === "stairs" || p.how === "elevator" || list.length < 2) return false;
      const metres = sum(p.bits, "metres");
      // Nobody walks inside a lift: what lies between here and one has to keep its own floor.
      if (metres >= 1 && [list[i - 1], list[i + 1]].every((beside) => !beside || beside.how === "elevator")) return false;
      return metres < TINY || (metres < LANDING && list[i - 1]?.how === "stairs" && list[i + 1]?.how === "stairs");
    });
    if (at < 0) return list;
    const before = list[at - 1];
    const after = list[at + 1];
    const small = list[at]!;
    const score = (p: Piece | undefined) =>
      !p ? -1 : (p.how === "stairs" || p.how === "elevator" ? 0 : isInside(p.how) === isInside(small.how) ? 1000 : 500) + Math.min(sum(p.bits, "metres"), 400);
    if (before?.how === "stairs" && after?.how === "stairs") before.bits.push(...small.bits, ...after.bits);
    else if (score(before) >= score(after)) before!.bits.push(...small.bits);
    else after!.bits.unshift(...small.bits);
    const joined = before?.how === "stairs" && after?.how === "stairs" ? [at, at + 1] : [at];
    const rest = list.filter((_, i) => !joined.includes(i));
    list = [];
    for (const piece of rest) add(list, piece);
  }
}

/** Outdoor walks get a new step where the walker has to turn. */
function splitAtTurns(pieces: Piece[]): Piece[] {
  return pieces.flatMap((piece) => {
    if (piece.how !== "walk") return [piece];
    const { bits } = piece;
    const corners = findCorners(bits);
    const legs: Bit[][] = [];
    let start = 0;
    for (const end of [...corners, bits.length]) {
      const leg = bits.slice(start, end);
      const last = legs.at(-1);
      const tiny = sum(leg, "metres") < SHORT_LEG;
      if (last && (tiny || sum(last, "metres") < SHORT_LEG || Math.abs(turn(last, leg)) < 40)) last.push(...leg);
      else legs.push(leg);
      start = end;
    }
    return legs.map((leg) => ({ ...piece, bits: leg }));
  });
}

/**
 * Indexes of bits that begin after a real corner: the line's shape within 5 m, ignoring small wiggles.
 * A bend with no other path to choose needs no instruction, so corners far from any junction are left out.
 */
function findCorners(bits: Bit[]): number[] {
  const points = [bits[0]!.a, ...bits.map((b) => b.b)];
  const keep = new Set([0, points.length - 1]);
  const look = (from: number, to: number) => {
    const a = points[from]!;
    const b = points[to]!;
    const length = flat(a, b);
    let far = 5;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const p = points[i]!;
      const off = length ? Math.abs((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x)) / length : flat(a, p);
      if (off > far) [far, at] = [off, i];
    }
    if (at < 0) return;
    keep.add(at);
    look(from, at);
    look(at, to);
  };
  look(0, points.length - 1);
  const junctions = bits.flatMap((b) => (b.choice ? [b.a] : []));
  return [...keep].sort((a, b) => a - b).slice(1, -1).filter((i) => junctions.some((j) => flat(j, points[i]!) < 10));
}

/** Compass degrees over the first or last 20 m of a leg. */
function heading(bits: Bit[], end: "start" | "stop"): number {
  let from = bits[0]!.a;
  let to = bits.at(-1)!.b;
  let walked = 0;
  for (const bit of end === "start" ? bits : bits.toReversed()) {
    walked += bit.metres;
    if (end === "start") to = bit.b;
    else from = bit.a;
    if (walked >= SHORT_LEG) break;
  }
  return bearing(from, to);
}

const bearing = (from: Point, to: Point) => (Math.atan2(to.x - from.x, from.z - to.z) * 180) / Math.PI;

/** Degrees to the right (positive) or left between two legs. */
function turn(before: Bit[], after: Bit[]): number {
  return ((heading(after, "start") - heading(before, "stop") + 540) % 360) - 180;
}

const COMPASS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

function distance(metres: number): string {
  if (metres >= 995) return `${(metres / 1000).toFixed(1)} km`;
  const step = metres >= 100 ? 10 : 5;
  return `${Math.max(Math.round(metres / step) * step, 5)} m`;
}

/** What is underfoot for most of a leg. */
function underfoot(bits: Bit[]): string {
  const metres = new Map<string, number>();
  for (const { edge, metres: m } of bits) {
    const what =
      edge.on === "crossing" ? null
      : edge.on === "plaza" ? "across the plaza"
      : edge.on === "parking" ? "through the parking lot"
      : edge.name ? `along ${edge.name}`
      : edge.on === "road" ? "along the road"
      : edge.on === "sidewalk" ? "along the sidewalk"
      : "along the path";
    if (what) metres.set(what, (metres.get(what) ?? 0) + m);
  }
  return [...metres].reduce((best, next) => (next[1] > best[1] ? next : best), ["along the path", 0] as [string, number])[0];
}

function toStep(piece: Piece, i: number, pieces: Piece[], context: Context): RouteStep {
  const points = [piece.bits[0]!.a, ...piece.bits.map((b) => b.b)];
  const ramps = context.stepFree ? piece.bits.filter((b) => b.edge.ramp) : [];
  const rise = ramps.reduce((m, b) => m + b.b.y - b.a.y, 0);
  return {
    kind: piece.how === "stairs" ? "stairs" : isInside(piece.how) ? "indoor" : "outdoor",
    text: words(piece, i, pieces, context) + (ramps.length ? `, ${rise > RISE ? "up" : rise < -RISE ? "down" : "over"} a steep ramp` : ""),
    metres: sum(piece.bits, "metres"),
    seconds: sum(piece.bits, "seconds"),
    // A lift goes straight up. Where no step follows on the other floor, its own last point has to tell of it.
    points: points.filter((p, k) => k === 0 || flat(p, points[k - 1]!) > 0.01 || (piece.how === "elevator" && !pieces[i + 1] && k === points.length - 1)),
    ...(piece.bits.some((b) => b.edge.guess || b.edge.byHand) && { unsure: true }),
    ...(context.stepFree && piece.bits.some((b) => b.steep) && { steep: true }),
    ...(ramps.length && { ramp: Math.max(...ramps.map((b) => b.edge.ramp!)) }),
  };
}

/** To which floor stairs lead, by the name it has where one comes out, with that building if it is another one. Empty if nobody knows, or if it is the floor one comes from. */
function landing(flights: Bit[], before: Piece | undefined, after: Piece | undefined, { storeyAt, nameOf, to }: Context): string {
  const [first, last] = [flights[0]!, flights.at(-1)!];
  const [from, into] = [before?.how === "room" ? before.place : first.edge.in, after?.how === "room" ? after.place : last.edge.in];
  const floor = into && storeyAt(into, last.b.y);
  if (!floor || floor === to || (from === into && floor === storeyAt(into, first.a.y))) return "";
  return ` to ${floor}${after && from !== into ? ` in ${nameOf(into)}` : ""}`;
}

function words(piece: Piece, i: number, pieces: Piece[], context: Context): string {
  const before = pieces[i - 1];
  const after = pieces[i + 1];
  const leaving = !before && context.from && !isInside(piece.how) ? `Leave ${context.from} and ` : "";
  const arriving = !after && context.to ? ` to ${context.to}` : "";
  const start = (text: string) => (leaving ? leaving + text[0]!.toLowerCase() + text.slice(1) : text);
  // Where an indoor link leads: the next building, or the end of the route.
  const next = after?.how === "room" && after.place ? ` to ${context.nameOf(after.place)}` : arriving;

  switch (piece.how) {
    case "stairs": {
      // Our own floors and ground tell the way. The map does not say it everywhere, and it can be wrong. It counts where ours are level.
      const flights = piece.bits.filter((b) => howOf(b) === "stairs");
      const rise = flights.reduce((m, b) => m + b.b.y - b.a.y, 0);
      const said = flights.reduce((m, b) => m + (b.edge.up === undefined ? 0 : b.edge.up === b.forward ? b.metres : -b.metres), 0);
      const climbs = Math.abs(rise) > LEVEL ? rise : said;
      return start(climbs ? `Take the stairs ${climbs > 0 ? "up" : "down"}${landing(flights, before, after, context)}` : "Take the stairs") + arriving;
    }
    case "elevator":
      return `Take the elevator${arriving}`;
    case "tunnel":
      return `Take the tunnel${next}`;
    case "skyway":
      return `Cross the indoor bridge${next}`;
    case "bridge":
      return start("Cross the bridge") + arriving;
    case "room": {
      const name = piece.place ? context.nameOf(piece.place) : "the building";
      const outside = before ? !isInside(before.how) && before.how !== "stairs" : !context.fromId;
      const seen = pieces.slice(0, i).some((p) => p.how === "room" && p.place === piece.place);
      if (!after && piece.place && piece.place === context.toId) return outside ? `Go into ${name}` : `Continue into ${name}`;
      // The last corridor often belongs to the building before the one people want.
      if (seen) return `Keep going through ${name}${arriving}`;
      return (outside && before ? `Enter ${name} and go through it` : `Go through ${name}`) + arriving;
    }
    case "walk": {
      const crossing = sum(piece.bits.filter((b) => b.edge.on === "crossing"), "metres") > 3 ? ", crossing the road" : "";
      const metres = distance(sum(piece.bits, "metres"));
      if (before?.how === "walk") {
        const angle = turn(before.bits, piece.bits);
        const way = Math.abs(angle) > 150 ? "Turn around" : angle > 0 ? "Turn right" : "Turn left";
        return `${way} and walk ${metres} ${underfoot(piece.bits)}${crossing}${arriving}`;
      }
      // Only if the walk ends that way too: some go north for a moment and then all the way south.
      const first = Math.round((heading(piece.bits, "start") + 360) / 45) % 8;
      const off = ((bearing(piece.bits[0]!.a, piece.bits.at(-1)!.b) - first * 45 + 540) % 360) - 180;
      const compass = Math.abs(off) > 45 ? "" : `${COMPASS[first]} `;
      return start(`Walk ${metres} ${compass}${underfoot(piece.bits)}`) + crossing + arriving;
    }
  }
}
