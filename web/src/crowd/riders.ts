import type { Figure } from "./figures";
import type { World } from "../world/world";
import { calgary, commute } from "./schedule";
import type { Crowd, Ground, Person, Scene } from "./sim";
import { trackAlong } from "./ways";

/** People who wait for trains and buses, get on, and get off. */

type Door = World["doors"][number];
type Platform = NonNullable<World["platform"]>;
type Side = "east" | "west";

/** The station house has doors to the platform at these places along it. */
const HOUSE_DOORS = [14.9, -2.6];
/** Free strip beside the house on each side, metres across the platform. */
const STRIP = { west: -1.5, east: 4.2 };
/** Metres people will go for an open door. */
const DASH = 24;
/** Seconds between looks at who waits and which doors are open. */
const PAUSE = 0.2;

interface Boarding {
  door: string;
  at: number;
}

/** Nobody waits under a roof or rides with an open umbrella. */
const underCover = (figure: Figure) => figure.umbrella;

export class Riders {
  private readonly going = new Map<Person, Boarding>();
  /** Doors seen open, and the people still to come out of each. */
  private readonly open = new Map<string, { left: number; next: number }>();
  private look = 0;
  private readonly spots = new Map<string, { x: number; z: number; heading: number }[]>();

  constructor(private readonly crowd: Crowd, private readonly ground: Ground, private readonly stops: { id: string; x: number; z: number }[], private readonly laptop: boolean) {}

  update(scene: Scene, platform: Platform | null, doors: readonly Door[]): void {
    const { crowd } = this;
    if (crowd.clock < this.look) return;
    this.look = crowd.clock + PAUSE;
    const { on, off } = commute(calgary(scene.time));
    const here = new Set(crowd.people);
    for (const p of this.going.keys()) if (!here.has(p)) this.going.delete(p);
    const waiting = crowd.people.filter((p) => p.stop && !this.going.has(p));
    if (platform) this.fillPlatform(scene, platform, waiting, on);
    this.fillStops(scene, waiting, on);

    const now = new Set(doors.map((d) => d.id));
    for (const id of this.open.keys()) if (!now.has(id)) this.open.delete(id);
    const opened: Door[] = [];
    for (const door of doors) {
      if (Math.hypot(door.x - scene.x, door.z - scene.z) > scene.reach * 1.2) continue;
      let state = this.open.get(door.id);
      if (!state) {
        const many = platform && onPlatform(platform, door) ? 2.6 : 2;
        this.open.set(door.id, (state = { left: Math.floor(crowd.random() * (0.6 + off * many) * (this.laptop ? 1 : 0.5)), next: crowd.clock + 0.4 + crowd.random() }));
        opened.push(door);
      }
      if (state.left > 0 && crowd.clock > state.next && crowd.spare > 0) {
        state.left--;
        state.next = crowd.clock + 0.9 + crowd.random() * 0.8;
        this.alight(door, platform);
      }
    }
    if (opened.length) this.call(opened, waiting, platform);
    for (const [p, { door, at }] of this.going) {
      if (p.track) continue;
      if (!now.has(door)) this.going.delete(p);
      else if (crowd.clock > at) this.board(p, doors.find((d) => d.id === door)!, platform);
    }
  }

  // --- Waiting ---

  private fillPlatform(scene: Scene, platform: Platform, waiting: Person[], share: number): void {
    const { crowd } = this;
    const middle = platform.point(0, 0);
    if (Math.hypot(middle.x - scene.x, middle.z - scene.z) > scene.reach + 40) return;
    const wanted = Math.round((this.laptop ? 16 : 5) * share);
    const missing = wanted - waiting.filter((p) => p.deck).length;
    if (missing <= 0) return;
    const fresh = crowd.clock < 3;
    if (!fresh && crowd.random() > 0.05 * missing) return;
    for (let i = 0; i < (fresh ? missing : 1); i++) {
      if (crowd.spare < 1) return;
      const side: Side = crowd.random() < 0.6 ? "west" : "east"; // more people go downtown
      const spot = this.spotOn(platform, side);
      if (!spot) continue;
      const p = crowd.add(middle.x, middle.z, null, underCover);
      p.deck = true;
      p.stop = side;
      p.then = "wait";
      p.pace = 1.2 + crowd.random() * 0.25;
      const [a, b] = spot;
      const at = platform.point(a, b);
      // Most watch the track; some turn along it to see whether a train is coming.
      const face = compass(platform.point(a, b + (side === "east" ? 1 : -1)), at) + 180 + (crowd.random() - 0.5) * 70;
      if (fresh || !this.fromHouse(p, platform, side, a, b)) crowd.put(p, at.x, at.z, face, at.y);
      p.face = face;
    }
  }

  /** Comes out of the station house and walks to a place on the platform. */
  private fromHouse(p: Person, platform: Platform, side: Side, a: number, b: number): boolean {
    const door = HOUSE_DOORS[Math.floor(this.crowd.random() * HOUSE_DOORS.length)]!;
    const track = trackAlong([[door, (STRIP.east + STRIP.west) / 2], [door, STRIP[side]], [a, STRIP[side]], [a, b]].map(([a, b]) => platform.point(a!, b!)), 0.25);
    if (!track) return false;
    const [from, to] = [platform.point(door, 0), platform.point(door, 1)];
    this.crowd.put(p, track.x[0]!, track.z[0]!, compass(to, from) + (side === "east" ? 0 : 180), track.y![0]!);
    this.crowd.send(p, track, 0, "wait");
    return true;
  }

  private spotOn(platform: Platform, side: Side): [number, number] | null {
    const { random, people } = this.crowd;
    for (let i = 0; i < 12; i++) {
      // Nearer to the house more often than at the far ends.
      const a = (random() + random() - 1) * 46 + 9;
      const b = side === "east" ? platform.east - 1.1 - random() * 1.7 : platform.west + 1.1 + random() * 1.7;
      if (a < platform.start + 4 || a > platform.end - 4) continue;
      if (platform.closed.some((c) => a > c.a0 - 0.5 && a < c.a1 + 0.5 && b > c.b0 - 0.45 && b < c.b1 + 0.45)) continue;
      if (platform.things.some((t) => Math.hypot(t.a - a, t.b - b) < t.radius + 0.35)) continue;
      const at = platform.point(a, b);
      if (people.some((p) => Math.hypot(p.pose.x - at.x, p.pose.z - at.z) < 1.1)) continue;
      return [a, b];
    }
    return null;
  }

  private fillStops(scene: Scene, waiting: Person[], share: number): void {
    const { crowd } = this;
    if (crowd.clock > 3 && crowd.random() > 0.24) return;
    for (const stop of this.stops) {
      if (Math.hypot(stop.x - scene.x, stop.z - scene.z) > scene.reach) continue;
      const spots = this.spotsAt(stop);
      // A few at each stop, the same number while the visitor watches.
      const wanted = Math.min(Math.round(share * (this.laptop ? 4 : 2) * ((stop.x * 7.3 + stop.z * 3.1) % 1 + 1) * 0.6), spots.length);
      if (waiting.filter((p) => p.stop === stop.id).length >= wanted || crowd.spare < 1) continue;
      const spot = spots[Math.floor(crowd.random() * spots.length)]!;
      if (crowd.people.some((p) => Math.hypot(p.pose.x - spot.x, p.pose.z - spot.z) < 0.9)) continue;
      if (crowd.clock > 3 && !scene.hidden(spot.x, spot.z)) continue;
      const p = crowd.add(spot.x, spot.z, null, underCover);
      crowd.put(p, spot.x, spot.z, spot.heading + (crowd.random() - 0.5) * 60);
      p.stop = stop.id;
      p.then = "wait";
    }
  }

  /** Places on hard ground near a bus stop, a safe step from the curb, facing the road. */
  private spotsAt(stop: { id: string; x: number; z: number }): { x: number; z: number; heading: number }[] {
    const known = this.spots.get(stop.id);
    if (known) return known;
    const found: { x: number; z: number; heading: number }[] = [];
    const { kindAt } = this.ground;
    for (let ring = 1; ring < 7 && found.length < 8; ring += 1.1) for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2 + ring;
      const [x, z] = [stop.x + Math.sin(angle) * ring, stop.z - Math.cos(angle) * ring];
      const around = Array.from({ length: 8 }, (_, k) => kindAt(x + Math.sin((k * Math.PI) / 4) * 0.7, z - Math.cos((k * Math.PI) / 4) * 0.7));
      if ([kindAt(x, z), ...around].some((k) => k === "road" || k === "building" || k === "water" || k === "grass")) continue;
      if (found.some((f) => Math.hypot(f.x - x, f.z - z) < 1)) continue;
      // The nearest road is where the bus comes.
      let heading = 0;
      for (let far = 1; far < 8 && !heading; far += 0.5) for (let k = 0; k < 16 && !heading; k++) if (kindAt(x + Math.sin((k * Math.PI) / 8) * far, z - Math.cos((k * Math.PI) / 8) * far) === "road") heading = k * 22.5 || 360;
      if (heading) found.push({ x, z, heading });
    }
    this.spots.set(stop.id, found);
    return found;
  }

  // --- Getting on and off ---

  /** Those who wait nearby go to the closest of the doors that just opened. */
  private call(opened: Door[], waiting: Person[], platform: Platform | null): void {
    for (const p of waiting) {
      let [best, nearest]: [Door | null, number] = [null, p.deck ? DASH : 13];
      for (const door of opened) {
        const deck = !!platform && onPlatform(platform, door);
        const away = Math.hypot(p.pose.x - door.x, p.pose.z - door.z);
        if (deck === p.deck && away < nearest && (!deck || p.stop === sideOf(platform, door))) [best, nearest] = [door, away];
      }
      if (!best) continue;
      p.track = null;
      // First let people off.
      this.going.set(p, { door: best.id, at: this.crowd.clock + 0.6 + this.crowd.random() * 3 });
    }
  }

  private board(p: Person, door: Door, platform: Platform | null): void {
    const a = (door.heading * Math.PI) / 180;
    const [ox, oz] = [Math.sin(a), -Math.cos(a)];
    const beside = (this.crowd.random() < 0.5 ? -1 : 1) * 0.5;
    const outside = { x: door.x + ox * 0.9 - oz * beside, z: door.z + oz * 0.9 + ox * beside };
    const from = { x: p.pose.x, y: p.pose.y, z: p.pose.z };
    const floor = p.deck ? door.y : this.ground.heightAt(outside.x, outside.z);
    const points = [from, { ...outside, y: floor }, { x: door.x, y: door.y, z: door.z }, { x: door.x - ox * 1.1, y: door.y, z: door.z - oz * 1.1 }];
    if (platform && p.deck) {
      const [a0, b0] = across(platform, from), [a1] = across(platform, outside);
      const strip = STRIP[sideOf(platform, door)];
      // Round the house and the shelter, not through them.
      if (platform.closed.some((c) => Math.max(a0, a1) > c.a0 - 0.4 && Math.min(a0, a1) < c.a1 + 0.4) && Math.abs(b0 - strip) > 0.5) points.splice(1, 0, platform.point(a0 + Math.sign(a1 - a0) * 0.5, strip));
    }
    const track = trackAlong(points, 0.2);
    if (!track) return;
    p.stop = null;
    p.pace = 1.45;
    p.reading = false;
    this.crowd.send(p, track, 0, "vanish");
    this.going.delete(p);
  }

  private alight(door: Door, platform: Platform | null): void {
    const { crowd } = this;
    const a = (door.heading * Math.PI) / 180;
    const [ox, oz] = [Math.sin(a), -Math.cos(a)];
    const inside = { x: door.x - ox * 1, y: door.y, z: door.z - oz * 1 };
    const deck = !!platform && onPlatform(platform, door);
    const step = { x: door.x + ox * 1.1, z: door.z + oz * 1.1 };
    const out = { ...step, y: deck ? door.y : this.ground.heightAt(step.x, step.z) };
    const points = [inside, { x: door.x, y: door.y, z: door.z }, out];
    if (deck) {
      const strip = STRIP[sideOf(platform, door)];
      const [along] = across(platform, step);
      const exit = HOUSE_DOORS.reduce((best, d) => (Math.abs(d - along) < Math.abs(best - along) ? d : best));
      points.push(platform.point(along + Math.sign(exit - along) * 1.2, strip), platform.point(exit, strip), platform.point(exit, (STRIP.east + STRIP.west) / 2));
    } else points.push({ x: door.x + ox * 2.2, y: this.ground.heightAt(door.x + ox * 2.2, door.z + oz * 2.2), z: door.z + oz * 2.2 });
    const track = trackAlong(points, 0.25);
    if (!track) return;
    const p = crowd.add(inside.x, inside.z, null, underCover);
    crowd.put(p, inside.x, inside.z, door.heading, inside.y);
    p.deck = deck;
    p.pace = 1.25 + crowd.random() * 0.3;
    p.v = 0.8;
    crowd.send(p, track, 0, deck ? "vanish" : "join");
  }
}

const compass = (to: { x: number; z: number }, from: { x: number; z: number }) => (Math.atan2(to.x - from.x, from.z - to.z) * 180) / Math.PI;

/** Station metres for a world position. */
function across(platform: Platform, at: { x: number; z: number }): [number, number] {
  const [o, i, j] = [platform.point(0, 0), platform.point(1, 0), platform.point(0, 1)];
  const [dx, dz] = [at.x - o.x, at.z - o.z];
  return [dx * (i.x - o.x) + dz * (i.z - o.z), dx * (j.x - o.x) + dz * (j.z - o.z)];
}

function onPlatform(platform: Platform, at: { x: number; z: number }): boolean {
  const [a, b] = across(platform, at);
  return a > platform.start - 6 && a < platform.end + 6 && b > platform.west - 1.5 && b < platform.east + 1.5;
}

const sideOf = (platform: Platform, at: { x: number; z: number }): Side => (across(platform, at)[1] > (platform.west + platform.east) / 2 ? "east" : "west");
