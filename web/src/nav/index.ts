/**
 * Walking directions between places on campus. Plain logic: no three.js, no page.
 *
 *   const nav = await loadNav();
 *   nav.route("ST", "ICT", { preferIndoor: true, stepFree: false }, (x, z) => terrain.heightAt(x, z));
 *   nav.route({ x, z }, STATION, options);   // null when no way without steps is known
 *   await nav.ready({ x, y, z }, options);   // before that, in a room: the page goes on drawing while the way out is looked for
 *   isIndoors(nav, x, z);                    // is this position in a mapped corridor?
 */
import placesFile from "../../../data/campus/places.json";
import pathsUrl from "../../../data/osm/paths.json?url";
import type { Place, Route, RouteOptions } from "../contracts";
import { IndoorMap, lineOf, project, reaches, type Entrance, type PathEdge, type PathNode, type PathsFile, type Room, type XZ } from "./graph";
import { finish, leads, lengthOf, onStairs, SLOPE, straight, type Exit, type Lead, type Rooms } from "./inside";
import { hasReached } from "./reached";
import { describe, type Context, type Leg } from "./words";

export type { Rooms } from "./inside";
export { loadFronts, openGround, type Fronts } from "./outside";
export type { Entrance, PathEdge, PathNode, PathsFile, Room } from "./graph";

/** Place id of University station, on the C-Train Red Line. */
export const STATION = "STATION";

/** A position on campus. With the height of the feet, `Nav.rooms` tells which floor it is on. */
export interface Position { x: number; z: number; y?: number }
/** A place id, STATION, or any position on campus. */
export type Spot = string | Position;

/** Metres per second on the flat and on stairs (along the ground). */
const WALK = 1.35;
const STAIRS = 0.6;
/** Metres above the ground from which somebody outside counts as being on a bridge. */
const BRIDGE = 2;
/** Seconds until an elevator has come and its doors have closed, and from one stop to the next. Both are estimates. */
export const WAIT = 30;
const FLOOR = 4;
/**
 * Pace on paths under snow: 8.0 % slower than on dry asphalt, measured by Fossum and Ryeng (2021,
 * doi 10.1016/j.trd.2021.102934) and quoted from them in doi 10.3390/su151411433. They have 13.4 % for ice, which our
 * weather does not know. Hills are left out: on the City's heights they add 10 s to the median walk.
 */
const SNOW = 0.92;
/** With preferIndoor, a minute outside counts as this many minutes, so no way gets much more than this many times as long as the fastest. */
const COLD = 2.5;
/** People prefer paths to roads and parking lots when the difference is small. */
const ROAD = 1.25;
/** Seconds that a metre of a steep part counts for in a step-free walk with no way round all of them. */
const STEEP = 10;
/** Seconds that a step at a door, or a ramp too steep for wheels, counts for in a step-free walk: a level door of the same building is never further than that. */
const STEP = 300;
/** The least and the most milliseconds that `ready` works before the page may draw. */
const SLICE = [4, 24] as const;

const places = new Map((placesFile as Place[]).map((p) => [p.id, p]));

/** What to look for, and whether snow lies outside. Races leave that out: their times are the game's own. */
export interface Wishes extends RouteOptions {
  snow?: boolean;
}

/** The options, and what a metre of a steep part costs. Infinity keeps off them. */
interface Rules extends Wishes {
  steep: number;
  /** Takes ramps that are too steep for wheels as well. */
  ramps?: boolean;
}

/** Where a walk can begin or end: a node, the cost to use it, and the legs that lead to it from a free position. */
interface End {
  node: number;
  cost: number;
  legs: Leg[];
}

/** The start that `ready` looks round now. */
interface Asked { key: string; answer?: Promise<"open" | "closed" | null> }

export class Nav {
  readonly nodes: PathNode[];
  readonly edges: PathEdge[];
  /** For each node, the edges that lead on from it (indexes into `edges`). */
  readonly near: number[][];
  /** The rooms that are places of their own, by building and number: "ICT 116". */
  readonly numbers: ReadonlyMap<string, Room>;
  private readonly doors: Map<string, Entrance[]>;
  private readonly inside = new Map<string, Set<number>>();
  private readonly indoors: IndoorMap;
  /** The drawn rooms, once they are there. Without them a way from inside begins straight at the closest corridor. */
  rooms: Rooms | null = null;
  /** The open ground with the walls of all buildings. Without it a way that begins outside may cut the corner of one. */
  open: Rooms | null = null;
  private readonly roofed: PathEdge[];
  private readonly unroofed: PathEdge[];
  private ground: ((x: number, z: number) => number) | undefined;
  private readonly exits: Exit[];
  /** What the floors are called, by building and height: told by the rooms whose door is known, and empty where they do not agree. */
  private readonly storeys = new Map<string, string>();
  /** Nodes of doors with a step before them. */
  private readonly high: Set<number>;
  /** Where the last person in a room could go first, by what they wished for: one is asked about many places in a row. */
  private kept = { at: "", leads: new Map<string, Lead[]>() };
  private asked: Asked | null = null;

  constructor(file: PathsFile) {
    this.nodes = file.nodes;
    this.edges = file.edges;
    this.near = file.nodes.map(() => []);
    file.edges.forEach((e, i) => {
      if (!e.shut) this.near[e.a]!.push(i), this.near[e.b]!.push(i);
      if (e.in) {
        if (!this.inside.has(e.in)) this.inside.set(e.in, new Set());
        this.inside.get(e.in)!.add(e.a).add(e.b);
      }
    });
    this.doors = new Map(Object.entries(file.places).map(([id, { entrances }]) =>
      [id, entrances.map(({ door, ...d }) => ({
        ...d, x: this.nodes[d.node]!.x, z: this.nodes[d.node]!.z, ...(door && { wall: [door[0], door[1]] as [number, number], facing: door[2] }),
      }))]));
    this.numbers = new Map(Object.entries(file.places).flatMap(([id, { floor, door }]) => (floor || door === false ? [[id, { floor, door }]] : [])));
    for (const [id, { entrances, floor, door }] of Object.entries(file.places)) if (floor && door !== false) for (const { node } of entrances) {
      const at = heightIn(id.split(" ")[0]!, this.nodes[node]!.y);
      this.storeys.set(at, [undefined, floor].includes(this.storeys.get(at)) ? floor : "");
    }
    this.high = new Set([...this.doors.values()].flatMap((doors) => doors.filter((d) => d.step).map((d) => d.node)));
    this.indoors = new IndoorMap(this.nodes, this.edges);
    this.roofed = this.edges.filter((e) => e.in !== undefined && e.on !== "elevator" && !e.shut);
    this.unroofed = this.edges.filter((e) => e.in === undefined && !e.shut);
    this.exits = [...this.doors].flatMap(([place, doors]) => doors.flatMap((door) => {
      const edge = this.near[door.node]!.map((i) => this.edges[i]!).find((e) => e.in === undefined);
      return edge && door.kind !== "inside" ? [{ door, edge, place }] : [];
    }));
  }

  /** Doors of a place, best one first. */
  entrances(place: string): Entrance[] {
    const doors = this.doors.get(place);
    if (!doors) throw new Error(`Unknown place ${place}`);
    return doors;
  }

  /** Index of the graph node closest to a position. */
  nearest(x: number, z: number): number {
    let best = 0;
    let distance = Infinity;
    this.nodes.forEach((n, i) => {
      const d = (n.x - x) ** 2 + (n.z - z) ** 2;
      if (d < distance) [distance, best] = [d, i];
    });
    return best;
  }

  /** The fastest walk, or null when no way fits the options. Heights are 0 without `heightAt`. */
  route(from: Spot, to: Spot, options: Wishes, heightAt?: (x: number, z: number) => number): Route | null {
    const here: Route = { metres: 0, seconds: 0, indoorShare: 0, steps: [] };
    if (from === to) return here;
    this.ground = heightAt;
    const best = options.stepFree ? this.rolled(from, to, options) : this.walk(from, to, { ...options, steep: 0 });
    if (!best) return null;
    if (!best.length) return here;
    const route = describe(past(best), this.context(from, to, options.stepFree, heightAt));
    if (options.stepFree && this.steps(best, from, to)) route.doorstep = true;
    if (route.steps.some((s) => s.ramp)) route.ramp = Math.max(...route.steps.map((s) => s.ramp ?? 0));
    const first = best[0]!;
    const last = best.at(-1)!;
    if (this.isGuess(from, first.forward ? first.edge.a : first.edge.b)) route.steps[0]!.unsure = true;
    if (this.isGuess(to, last.forward ? last.edge.b : last.edge.a)) route.steps.at(-1)!.unsure = true;
    // Without stairs there are no links added by hand, so all that is left is a door, or the line that joins it to a path.
    if (options.stepFree && route.steps.some((s) => s.unsure)) route.unchecked = true;
    return route;
  }

  /**
   * Looks for the ways out from where somebody stands, a few milliseconds at a time, so that `route` from there with the
   * same wishes answers at once. "closed" when none is known. A newer question ends an older one, which then gets null.
   */
  ready(from: Spot, options: Wishes, heightAt?: (x: number, z: number) => number): Promise<"open" | "closed" | null> {
    if (typeof from === "string" || !this.edges.length) return Promise.resolve("open");
    const key = JSON.stringify([from, options.stepFree]);
    if (this.asked?.key === key) return this.asked.answer!;
    this.ground = heightAt;
    const asked: Asked = { key };
    this.asked = asked;
    return (asked.answer = this.look(this.begin(from, options), asked));
  }

  private async look(search: Generator<void, boolean>, asked: Asked): Promise<"open" | "closed" | null> {
    // The page draws a whole picture after every piece. A piece as long as that took gives the search half of the time on every machine.
    let left = performance.now();
    while (this.asked === asked) {
      const now = performance.now();
      const until = now + Math.min(Math.max(now - left, SLICE[0]), SLICE[1]);
      do {
        const step = search.next();
        if (!step.done) continue;
        this.asked = null;
        return step.value ? "open" : "closed";
      } while (performance.now() < until);
      left = performance.now();
      await new Promise((draw) => setTimeout(draw));
    }
    return null;
  }

  /** All that `route` will want to know of a start. Whether any way begins there. */
  private *begin(from: Position, options: Wishes): Generator<void, boolean> {
    const ends = yield* this.endsNear(from, { ...options, steep: 0 });
    return (options.stepFree && (yield* this.endsNear(from, { ...options, steep: 0, ramps: true })).length > 0) || ends.length > 0;
  }

  /** The best way for wheels: level doors first, then no steep parts. Only where there is none at all, one over a ramp that is too steep. */
  private rolled(from: Spot, to: Spot, options: Wishes, ramps = false): Leg[] | null {
    const flat = this.walk(from, to, { ...options, ramps, steep: Infinity });
    const steps = flat ? this.steps(flat, from, to) : Infinity;
    if (!steps) return flat;
    const other = this.walk(from, to, { ...options, ramps, steep: STEEP });
    const best = other && this.steps(other, from, to) < steps ? other : flat;
    return best || ramps ? best : this.rolled(from, to, options, true);
  }

  /** How many doors with a step before them a way goes through. Who walks past one outside does not count. */
  private steps(legs: Leg[], from: Spot, to: Spot): number {
    const isHigh = ([x, z]: XZ) => [...this.high].some((n) => Math.hypot(this.nodes[n]!.x - x, this.nodes[n]!.z - z) < 0.01);
    const outside = legs.map(({ edge }) => edge.in === undefined);
    const through = legs.filter(({ line, high }, i) => (i > 0 && outside[i] !== outside[i - 1] && isHigh(line[0]!)) || high).length;
    return through + +(typeof from === "string" && outside[0]! && isHigh(legs[0]!.line[0]!)) + +(typeof to === "string" && outside.at(-1)! && isHigh(legs.at(-1)!.line.at(-1)!));
  }

  private walk(from: Spot, to: Spot, options: Rules): Leg[] | null {
    if (!this.edges.length) return null; // see noNav
    let starts = this.ends(from, options, 1.2);
    // A building is every spot in it, its rooms too. So to one of them the way begins at a door.
    if (typeof from === "string" && typeof to === "string" && to.startsWith(`${from} `)) starts = starts.filter(({ node }) => this.entrances(from).some((d) => d.node === node));
    const all = this.arrivals(to, this.ends(to, options, 0.7));
    // Joined buildings share a node at their common wall; standing on it is not yet a walk.
    const begun = new Set(starts.map((s) => s.node));
    const further = typeof from === "string" ? all.filter((g) => !begun.has(g.node)) : all;
    const goals = further.length ? further : all;
    let legs = this.search(starts, goals, this.middle(to), options);
    if (!legs && further.length < all.length) {
      // The common wall is the only way in: begin deeper inside and walk up to it.
      const joints = new Set(all.map((g) => g.node));
      legs = this.search(starts.filter((s) => !joints.has(s.node)), all, this.middle(to), options);
    }
    const direct = typeof from === "object" && typeof to === "object" ? this.across(from, to, options) : null;
    const time = (list: Leg[]) => list.reduce((sum, l) => sum + l.seconds + this.climb(l.edge, l.line, options), 0);
    return direct && time(direct) < Infinity && (!legs || time(direct) <= time(legs)) ? direct : legs;
  }

  /** True when the door at this node of a place was guessed. */
  private isGuess(spot: Spot, node: number): boolean {
    return typeof spot === "string" && this.entrances(spot).some((d) => d.node === node && d.guess);
  }

  private context(from: Spot, to: Spot, stepFree: boolean, heightAt?: (x: number, z: number) => number): Context {
    // Without a door to end at, a way ends on the floor of the room, or else at its building.
    const room = typeof to === "string" ? this.numbers.get(to) : undefined;
    const floor = room?.door === false && room.floor && storey(room.floor);
    if (typeof to === "string" && room?.door === false && !floor) [to] = to.split(" ") as [string];
    return {
      from: typeof from === "string" ? this.name(from) : null,
      to: floor || (typeof to === "string" ? this.name(to) : null),
      nameOf: (id) => this.name(id),
      fromId: typeof from === "string" ? from : null,
      toId: typeof to === "string" ? to : null,
      heightAt: heightAt ?? (() => 0),
      grounded: (node) => !this.nodes[node]!.layer,
      floorOf: (node) => this.nodes[node]!.y,
      storeyAt: (place, y) => { const name = this.storeys.get(heightIn(place, y)); return name && storey(name); },
      stepFree,
    };
  }

  isIndoors(x: number, z: number, offGround: boolean): boolean {
    return this.indoors.has(x, z, offGround);
  }

  private name(place: string): string {
    return place === STATION ? "University station" : (places.get(place)?.name ?? place);
  }

  private middle(spot: Spot): Position {
    if (typeof spot === "object") return spot;
    const place = places.get(spot);
    if (place) return place;
    const doors = this.entrances(spot);
    return { x: doors.reduce((s, d) => s + d.x, 0) / doors.length, z: doors.reduce((s, d) => s + d.z, 0) / doors.length };
  }

  private usable(e: PathEdge, options: RouteOptions & Pick<Rules, "ramps">): boolean {
    // Nobody has checked the hand-added links for steps, so step-free walks leave them out.
    return !e.shut && (!options.stepFree || !(e.kind === "stairs" || (e.noWheels && !(options.ramps && e.ramp)) || e.byHand));
  }

  /** What the steep parts of an edge, or of the piece of it that is walked, add to the seconds. */
  private climb(e: PathEdge, line: XZ[], { steep }: Rules): number {
    const metres = steep && e.steep ? reaches(line, e.steep).reduce((sum, [from, to]) => sum + to - from, 0) : 0;
    return metres && metres * steep;
  }

  private legOf(edge: PathEdge, line: XZ[], metres: number, forward: boolean, options: Wishes): Leg {
    const seconds = edge.on === "elevator" ? FLOOR : metres / pace(edge, options.snow);
    return { edge, line: forward ? line : line.toReversed(), metres, seconds, forward, choice: false };
  }

  /**
   * A place can be left or reached at any door and at any mapped corridor in it. Going from its middle to there
   * costs a little, more at the start (people begin inside) than at the end (they have arrived once they are in).
   */
  private ends(spot: Spot, options: Rules, weight: number): End[] {
    if (typeof spot === "object") return finish(this.endsNear(spot, options));
    const doors = this.entrances(spot);
    const open = [doors.filter((d) => !d.private && !d.closed), doors.filter((d) => !d.private), doors].find((some) => some.length)!;
    const middle = this.middle(spot);
    return [...new Set([...open.map((d) => d.node), ...(this.inside.get(spot) ?? [])])].map((node) => {
      const n = this.nodes[node]!;
      return { node, cost: (weight * Math.hypot(n.x - middle.x, n.z - middle.z)) / WALK + (options.stepFree && this.high.has(node) ? STEP : 0), legs: [] };
    });
  }

  /**
   * The ends at which a walk to a place is over: those that count as reached. The joint with a joined building can
   * lie far inside the neighbour (120 m before ICT, coming from Engineering), so a walk goes on from there.
   */
  private arrivals(spot: Spot, ends: End[]): End[] {
    if (typeof spot === "object") return ends;
    const reached = ends.filter(({ node }) => hasReached(spot, this.nodes[node]!.x, this.nodes[node]!.z));
    return reached.length ? reached : ends;
  }

  private closestEdge({ x, z, y }: Position, options: RouteOptions): { edge: PathEdge; distance: number; along: number } {
    // Where the rooms are known, nobody beside a wall counts as being behind it.
    const indoors = this.rooms && y !== undefined ? this.inRoom({ x, z, y }) : this.isIndoors(x, z, false);
    // Somebody on a bridge begins there, and not on the path that passes below it.
    const above = !indoors && y !== undefined && !!this.ground && y - this.ground(x, z) > BRIDGE;
    let best = { edge: this.edges[0]!, distance: Infinity, along: 0 }, least = Infinity;
    for (const edge of this.edges) {
      if (edge.on === "elevator" || edge.kind === "stairs" || (edge.in !== undefined) !== indoors || !this.usable(edge, options)) continue;
      const found = project(lineOf(this.nodes, edge), x, z), far = found.distance + (above && edge.on !== "bridge" ? 10 : 0);
      if (far >= least) continue;
      least = far;
      best = { edge, ...found };
    }
    return best;
  }

  /** Whether the rooms are drawn and this position is in one. */
  private inRoom(spot: Position): spot is Required<Position> {
    return !!this.rooms && spot.y !== undefined && this.rooms.floorAt(spot.x, spot.z, spot.y) !== null;
  }

  /** From a position in a room, or beside a building: round the walls to every path that can be reached. */
  private *endsRound({ x, y, z }: Required<Position>, options: Rules, inside: boolean): Generator<void, End[]> {
    const [at, wish] = [[x, y, z].join(), [options.stepFree, !!options.ramps, inside].join()];
    let found = this.kept.at === at ? this.kept.leads.get(wish) : undefined;
    if (!found) {
      const look = (edges: PathEdge[]) => leads(inside ? this.rooms! : this.open!, { x, y, z }, this.nodes, edges, inside ? this.exits : [], this.ground, inside && options.stepFree);
      const all = inside ? this.roofed : this.unroofed;
      found = yield* look(all.filter((e) => this.usable(e, options)));
      // Somebody on a flight of stairs has to leave it first, whatever they asked for.
      if (!found.length && options.stepFree && (!inside || onStairs(this.rooms!, { x, y, z }))) found = yield* look(all);
      if (this.kept.at !== at) this.kept = { at, leads: new Map() };
      this.kept.leads.set(wish, found);
    }
    return found.map(({ node, edge: drawn, place, free, y: joint, on, door }) => {
      // The edge as it is walked, towards the node. The map may draw it the other way.
      const edge: PathEdge = door || node === drawn.b ? drawn : { ...drawn, a: drawn.b, b: drawn.a, ...(drawn.up !== undefined && { up: !drawn.up }) };
      const end = this.nodes[node]!.y;
      const climbs = inside && !door && end !== undefined && this.nodes[edge.a]!.y !== end;
      // Over the floor nobody follows a path: no stairs, no slope, no name.
      // But the line of a ramp may only be reached beyond it, so the way there says that it goes over one.
      const floor: PathEdge = inside ? { a: node, b: node, m: 0, kind: "indoor", on: "corridor", in: place, ramp: edge.ramp } : { ...edge, kind: "outdoor", steep: undefined, steps: undefined };
      const high = !!options.stepFree && !!door?.step;
      const legs: Leg[] = [{ ...this.legOf(floor, free, lengthOf(free), true, options), ...(high && { high }), ...(climbs && { heights: [y, joint] }) }];
      if (on.length) legs.push({ ...this.legOf(edge, on, lengthOf(on), true, options), ...(climbs && { heights: [joint, end] }) });
      const cost = legs.reduce((sum, { edge: e, metres, line }) => sum + metres / pace(e, weighed(options)) + this.climb(e, line, options), high ? STEP : 0);
      return { node, cost, legs };
    });
  }

  /** From a free position: straight to the closest path, then along it either way. */
  private *endsNear(spot: Position, options: Rules): Generator<void, End[]> {
    // From a room without a way out there is no way.
    if (this.inRoom(spot)) return yield* this.endsRound(spot, options, true);
    const { x, z } = spot;
    const { edge, along, distance } = this.closestEdge(spot, options);
    const line = lineOf(this.nodes, edge);
    yield;
    if (spot.y !== undefined && this.open?.between(x, z, ...cut(line, along, Infinity)[0]!, spot.y)) {
      const ends = yield* this.endsRound({ x, z, y: spot.y }, options, false);
      // Outside, the walls of a niche may only be the City's outline.
      if (ends.length) return ends;
    }
    return [cut(line, 0, along).toReversed(), cut(line, along, Infinity)].map((part, i) => {
      let metres = distance + (i === 0 ? along : Math.max(edge.m - along, 0));
      // Nobody goes to the nearest point of a path and turns there. They meet it at a slant, unless a wall is in the way.
      const slant = cut(part, Math.min(distance, lengthOf(part)), Infinity);
      if (edge.in === undefined && !edge.steps && spot.y !== undefined && !this.open?.between(x, z, ...slant[0]!, spot.y)) {
        part = slant;
        metres = lengthOf([[x, z], ...part]);
      }
      const leg = this.legOf(edge, [[x, z], ...part], metres, true, options);
      return { node: i === 0 ? edge.a : edge.b, cost: metres / pace(edge, weighed(options)) + this.climb(edge, leg.line, options), legs: [leg] };
    });
  }

  /** The way between two positions that needs no node of the graph. */
  private across(from: Position, to: Position, options: Wishes): Leg[] | null {
    if (!this.inRoom(from) || !this.inRoom(to)) return this.sameEdge(from, to, options);
    const y = straight(this.rooms!, from, to.x, to.z, undefined, options.stepFree ? SLOPE : undefined);
    if (y === null || Math.abs(y - to.y) > 0.6) return null;
    return [this.legOf(this.closestEdge(from, options).edge, [[from.x, from.z], [to.x, to.z]], Math.hypot(to.x - from.x, to.z - from.z), true, options)];
  }

  private sameEdge(from: Position, to: Position, options: Wishes): Leg[] | null {
    const a = this.closestEdge(from, options);
    const b = this.closestEdge(to, options);
    if (a.edge !== b.edge) return null;
    const between = cut(lineOf(this.nodes, a.edge), Math.min(a.along, b.along), Math.max(a.along, b.along));
    const line: XZ[] = [[from.x, from.z], ...(a.along <= b.along ? between : between.toReversed()), [to.x, to.z]];
    return [this.legOf(a.edge, line, a.distance + b.distance + Math.abs(a.along - b.along), true, options)];
  }

  /** A* over seconds. Outdoor time is stretched by the options, so the plain straight-line guess stays safe. */
  private search(starts: End[], goals: End[], middle: Position, options: Rules): Leg[] | null {
    // 0.7 is the smallest weight in ends(), so the guess is never too high.
    const guess = 0.7 / WALK;
    // Every node counts twice: on foot, and from `all` on in the elevator, where nobody waits a second time.
    const all = this.nodes.length;
    const best = new Float64Array(2 * all).fill(Infinity);
    const came = new Int32Array(2 * all).fill(-1);
    const before = new Int32Array(2 * all).fill(-1);
    const queue = new Queue();
    const push = (spot: number, cost: number) => {
      const n = this.nodes[spot % all]!;
      queue.push(spot, cost + guess * Math.hypot(n.x - middle.x, n.z - middle.z));
    };
    const first = new Map<number, End>();
    for (const start of starts) {
      if (start.cost >= best[start.node]!) continue;
      best[start.node] = start.cost;
      first.set(start.node, start);
      push(start.node, start.cost);
    }
    const last = new Map<number, End>();
    for (const goal of goals) if (goal.cost < (last.get(goal.node)?.cost ?? Infinity)) last.set(goal.node, goal);

    let total = Infinity;
    let end = -1;
    const done = new Uint8Array(2 * all);
    while (queue.size && queue.lowest < total) {
      const spot = queue.pop();
      if (done[spot]) continue;
      done[spot] = 1;
      const node = spot % all;
      const here = best[spot]!;
      const goal = last.get(node);
      if (goal && here + goal.cost < total) [total, end] = [here + goal.cost, spot];
      for (const i of this.near[node]!) {
        const e = this.edges[i]!;
        if (!this.usable(e, options)) continue;
        const next = (e.a === node ? e.b : e.a) + (e.on === "elevator" ? all : 0);
        const cost = here + this.cost(e, options) + (next >= all && spot < all ? WAIT : 0);
        if (cost < best[next]!) {
          best[next] = cost;
          came[next] = i;
          before[next] = spot;
          first.delete(next);
          push(next, cost);
        }
      }
    }
    if (end < 0) return null;

    const legs: Leg[] = [];
    const goal = last.get(end % all)!;
    for (const leg of goal.legs) legs.push({ ...leg, line: leg.line.toReversed(), forward: !leg.forward });
    let spot = end;
    while (!first.has(spot)) {
      const e = this.edges[came[spot]!]!;
      const forward = e.b === spot % all;
      const waits = spot >= all && before[spot]! < all ? WAIT : 0;
      spot = before[spot]!;
      const choice = this.near[spot % all]!.filter((i) => this.edges[i]!.kind === "outdoor").length > 2;
      const leg = this.legOf(e, lineOf(this.nodes, e), e.m, forward, options);
      legs.push({ ...leg, seconds: leg.seconds + waits, choice, whole: true });
    }
    const start = first.get(spot)!;
    legs.push(...start.legs.toReversed());
    return legs.reverse();
  }

  private cost(e: PathEdge, options: Rules): number {
    if (e.on === "elevator") return FLOOR;
    const seconds = e.m / pace(e, weighed(options)) + (e.steep ? this.climb(e, lineOf(this.nodes, e), options) : 0);
    if (e.in !== undefined) return seconds + (options.stepFree ? STEP * (+this.high.has(e.a) + +this.high.has(e.b) + +!!e.ramp) : 0);
    return seconds * (options.preferIndoor ? COLD : 1) * (e.on === "road" || e.on === "parking" ? ROAD : 1);
  }
}

const storey = (floor: string): string => (floor.startsWith("B") ? "the basement" : `floor ${floor}`);
const heightIn = (place: string, y = NaN): string => `${place} ${Math.round(y * 100)}`;

const pace = (e: PathEdge, snow?: boolean): number => (e.kind === "stairs" ? STAIRS : snow && e.in === undefined ? WALK * SNOW : WALK);
/** Whether snow has a say in the choice of a way. Indoors first is the same way in any weather, and only its minutes change. */
const weighed = ({ snow, preferIndoor }: Wishes): boolean => !!snow && !preferIndoor;

/** Two lines this close together, in metres, are one way for somebody on foot. */
const TOGETHER = 0.25;

/**
 * Lines that lead to one door run side by side in front of it. Who only walks past changes from one to the other where they
 * part, and does not go up to the door and back.
 */
function past(legs: Leg[]): Leg[] {
  const out = [...legs];
  const spot = (line: XZ[], d: number) => cut(line, d, Infinity)[0]!;
  const shorter = (leg: Leg, line: XZ[], by: number): Leg => {
    const share = 1 - by / lengthOf(leg.line);
    return { ...leg, line, metres: leg.metres * share, seconds: leg.seconds * share };
  };
  for (let i = 1; i < out.length; i++) {
    const [a, b] = [out[i - 1]!, out[i]!];
    if ([a, b].some(({ edge }) => edge.in !== undefined || edge.kind === "stairs")) continue;
    const back = a.line.toReversed();
    const most = Math.min(lengthOf(back), lengthOf(b.line)) - 0.1;
    let same = 0;
    for (let d = 0.1; d <= most; d += 0.1) {
      const [p, q] = [spot(back, d), spot(b.line, d)];
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) > TOGETHER) break;
      same = d;
    }
    if (same < 0.3) continue;
    out[i - 1] = shorter(a, cut(back, same, Infinity).toReversed(), same);
    out[i] = shorter(b, [spot(back, same), ...cut(b.line, same, Infinity)], same);
  }
  return out;
}

/** The part of a line between two distances along it. */
function cut(line: XZ[], from: number, to: number): XZ[] {
  const part: XZ[] = [];
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]!;
    const [bx, bz] = line[i]!;
    const length = Math.hypot(bx - ax, bz - az);
    const at = (d: number): XZ => {
      const t = length ? Math.min(Math.max((d - walked) / length, 0), 1) : 0;
      return [ax + (bx - ax) * t, az + (bz - az) * t];
    };
    if (walked + length >= from && walked <= to) {
      if (!part.length) part.push(at(from));
      part.push(at(to));
    }
    walked += length;
  }
  return part;
}

/** Smallest cost first. */
class Queue {
  private readonly items: number[] = [];
  private readonly costs: number[] = [];

  get size() {
    return this.items.length;
  }

  get lowest() {
    return this.costs[0]!;
  }

  push(item: number, cost: number) {
    let i = this.items.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (this.costs[up]! <= cost) break;
      this.items[i] = this.items[up]!;
      this.costs[i] = this.costs[up]!;
      i = up;
    }
    this.items[i] = item;
    this.costs[i] = cost;
  }

  pop(): number {
    const top = this.items[0]!;
    const item = this.items.pop()!;
    const cost = this.costs.pop()!;
    const size = this.items.length;
    if (!size) return top;
    let i = 0;
    for (;;) {
      let down = 2 * i + 1;
      if (down >= size) break;
      if (down + 1 < size && this.costs[down + 1]! < this.costs[down]!) down++;
      if (this.costs[down]! >= cost) break;
      this.items[i] = this.items[down]!;
      this.costs[i] = this.costs[down]!;
      i = down;
    }
    this.items[i] = item;
    this.costs[i] = cost;
    return top;
  }
}

export function makeNav(file: PathsFile): Nav {
  return new Nav(file);
}

let loading: Promise<Nav> | null = null;

/** Loads the walking graph once, 120 KB compressed. After a failure whoever asks next tries again. */
export function loadNav(): Promise<Nav> {
  loading ??= fetch(pathsUrl).then((r) => {
    if (!r.ok) throw new Error(`The walking map did not load: ${r.status}`);
    return r.json() as Promise<PathsFile>;
  }).then(makeNav).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

/** A walking graph that knows every place, but no door and no path. */
export const noNav = () => makeNav({ nodes: [], edges: [], places: Object.fromEntries([...places.keys(), STATION].map((id) => [id, { entrances: [] }])) });

/** For whoever has to go on without the walking graph if it does not load. */
export async function loadNavOrNone(): Promise<Nav> {
  return loadNav().catch((error: unknown) => {
    console.error("The campus goes on without its walking map", error);
    return noNav();
  });
}

/**
 * Whether a position is in a mapped corridor. Tunnels and enclosed bridges lie under or over open ground, so they
 * only count when `offGround` is true: set it when the person stands more than about 2 m from the terrain.
 */
export function isIndoors(nav: Nav, x: number, z: number, offGround = false): boolean {
  return nav.isIndoors(x, z, offGround);
}
