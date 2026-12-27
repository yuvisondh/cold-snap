import { seeded } from "../world/random";

/**
 * Grows plants by rule. A shape is three lists of small parts that the graphics chip turns into triangles
 * (see plants.ts). Lists run from most to least visible, so drawing only the first part of a list gives a
 * simpler version of the same plant.
 */
export interface Shape {
  /** Every piece of wood, 8 numbers each: start x y z, radius there, end x y z, radius there. */
  wood: Float32Array;
  /** The thick wood again, for round trunks close up. 12 numbers: as above, then both end directions, packed. */
  limbs: Float32Array;
  /** Leaf or needle sprigs, 12 numbers each: stem x y z, length, direction x y z, half width, rank 0..1, shade 0..1, crown normal, packed. */
  leaves: Float32Array;
  /** Whole twigs with all their sprigs as one flat picture each, same numbers as `leaves`. They stand in for sprigs further away. */
  sprays: Float32Array;
  height: number;
  /** Greatest distance of any part from the trunk line. */
  spread: number;
}

type V = [number, number, number];
type Random = () => number;

const add = (a: V, b: V, s = 1): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const size = (a: V) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V): V => {
  const s = size(a) || 1;
  return [a[0] / s, a[1] / s, a[2] / s];
};
const mix = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const around = (random: Random): V => unit([random() - 0.5, random() - 0.5, random() - 0.5]);
/** A direction leaning `tilt` radians away from `axis`, turned `spin` radians round it. */
function lean(axis: V, tilt: number, spin: number): V {
  const side = unit(cross(axis, Math.abs(axis[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0]));
  const other = cross(axis, side);
  const [s, c] = [Math.sin(tilt), Math.cos(tilt)];
  return unit([0, 1, 2].map((i) => axis[i]! * c + (side[i]! * Math.cos(spin) + other[i]! * Math.sin(spin)) * s) as V);
}

/** A unit direction as one number pair in -1..1 (octahedral). */
export function pack([x, y, z]: V): [number, number] {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  const [u, w] = [x / s, z / s];
  if (y >= 0) return [u, w];
  return [(1 - Math.abs(w)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (w < 0 ? -1 : 1)];
}

/** Sprig pictures are square; this much of the width either side of the stem holds anything. */
export const SPRIG_HALF = 0.38;

/** How slim a needle-covered twig is compared with its picture. */
const FINGER = 0.62;

/** The same for the pictures of whole twigs. */
export const SPRAY_HALF = 0.46;

/** Wood thicker than this is drawn as a round tube close up. */
export const LIMB = 0.022;

interface Card {
  at: V;
  along: V;
  length: number;
  /** Width compared with the picture's own: needles stand close round their twig. */
  slim: number;
}

class Plant {
  readonly wood: { w: number[]; key: number }[] = [];
  readonly limbs: number[][] = [];
  readonly sprigs: Card[] = [];
  readonly sprays: Card[] = [];

  constructor(readonly random: Random) {}

  /** `key` says how early this piece is drawn. A branch must never come before the wood it grows from. */
  piece(a: V, ra: number, b: V, rb: number, key: number, da?: V, db?: V): void {
    this.wood.push({ w: [...a, ra, ...b, rb], key });
    const along = unit(add(b, a, -1));
    if (Math.max(ra, rb) > LIMB) this.limbs.push([...a, ra, ...b, rb, ...pack(da ?? along), ...pack(db ?? along)]);
  }

  sprig(at: V, along: V, length: number, slim = 1): void {
    this.sprigs.push({ at, along: unit(along), length, slim });
  }

  spray(at: V, along: V, length: number): void {
    this.sprays.push({ at, along: unit(along), length, slim: 1 });
  }

  /**
   * A bending shoot of `steps` pieces that can carry smaller shoots. `pull` bends it up (positive) or down.
   * `after` is the key of the wood it grows from. Returns its points and its own key.
   */
  shoot(from: V, along: V, length: number, radius: number, steps: number, pull: number, after: number, wobble = 0.16): { points: V[]; key: number } {
    const key = Math.min(after * 0.99, radius * (0.7 + this.random() * 0.6));
    const points: V[] = [from];
    let at = from;
    let direction = unit(along);
    for (let i = 0; i < steps; i++) {
      direction = unit(add(add(direction, around(this.random), wobble), [0, 1, 0], pull / steps));
      const next = add(at, direction, length / steps);
      const taper = (k: number) => radius * (1 - 0.6 * (k / steps));
      this.piece(at, taper(i), next, taper(i + 1), key * (1 - 0.001 * i));
      points.push(next);
      at = next;
    }
    return { points, key };
  }

  /** Orders everything by how much of it can be seen, and works out how the crown catches light. */
  finish(centre: V, reach: V, most = Infinity): Shape {
    const { random } = this;
    const wood = this.wood.sort((a, b) => b.key - a.key).map(({ w }) => w);
    const lay = (cards: Card[], half: number, limit: number) => {
      for (let i = cards.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [cards[i], cards[j]] = [cards[j]!, cards[i]!];
      }
      return cards.slice(0, limit).map(({ at, along, length, slim }) => {
        const middle = add(at, along, length * 0.5);
        const out: V = [(middle[0] - centre[0]) / reach[0], (middle[1] - centre[1]) / reach[1], (middle[2] - centre[2]) / reach[2]];
        const deep = Math.min(1, size(out));
        const shade = (0.35 + 0.65 * deep ** 1.6) * (0.8 + 0.2 * Math.min(1, Math.max(0, out[1] * 0.5 + 0.6)));
        const normal = unit(add(add(unit([out[0], out[1] + 0.35, out[2]]), along, 0.35), around(random), 0.35));
        return [...at, length, ...along, length * half * slim, random(), shade, ...pack(normal)];
      });
    };
    const leaves = lay(this.sprigs, SPRIG_HALF, most);
    const sprays = lay(this.sprays, SPRAY_HALF, Infinity);
    let height = 0;
    let spread = 0;
    for (const w of wood) {
      height = Math.max(height, w[5]!);
      spread = Math.max(spread, Math.hypot(w[4]!, w[6]!));
    }
    for (const l of leaves) {
      height = Math.max(height, l[1]! + Math.max(0, l[5]!) * l[3]!);
      spread = Math.max(spread, Math.hypot(l[0]! + l[4]! * l[3]!, l[2]! + l[6]! * l[3]!));
    }
    return { wood: Float32Array.from(wood.flat()), limbs: Float32Array.from(this.limbs.flat()), leaves: Float32Array.from(leaves.flat()), sprays: Float32Array.from(sprays.flat()), height, spread };
  }
}

// --- Broadleaf trees: space colonisation. ---

export interface Broadleaf {
  height: number;
  spread: number;
  /** Trunk radius at chest height. */
  trunk: number;
  /** Share of the height without branches. */
  clear: number;
  /** Crown width, 0 to 1, at a height 0 (bottom of the crown) to 1 (top). */
  crown: (t: number) => number;
  /** Trunk goes on to the top of the crown instead of splitting into limbs. */
  leader: boolean;
  /** Main limbs where the trunk splits, and how far they lean out in radians. */
  limbs?: number;
  splay?: number;
  /** How crooked the wood is, 0 to 1. */
  gnarl: number;
  /** Outer twigs: length in metres, and how strongly they rise (positive) or hang. */
  twig: number;
  pull: number;
  /** Buds to fill the crown with, and metres grown per step. */
  buds: number;
  step: number;
  sprig: number;
  /** Most sprigs, and the length of a whole twig picture. */
  leaves: number;
  spray: number;
  /** Empty places in the crown where the sky shows between the limbs. */
  pockets: number;
  /** Small brown catkins at some twig ends, there all winter. */
  catkins?: boolean;
  /** Several trunks from one root, as birch and crab apple often have. */
  stems?: number;
}

/**
 * Buds float in the space the crown will fill. Every bud pulls the nearest branch towards it and disappears once
 * reached, so branches divide the space between them the way real ones compete for light.
 */
export function broadleaf(seed: number, form: Broadleaf): Shape {
  const random = seeded(seed);
  const plant = new Plant(random);
  const { height, spread, step } = form;
  const base = height * form.clear;

  const at: V[] = [];
  const parent: number[] = [];
  const grow = (p: V, from: number) => (at.push(p), parent.push(from), at.length - 1);

  // Trunks, then the main limbs or the leader.
  const stems = form.stems ?? 1;
  for (let s = 0; s < stems; s++) {
    const spin = (s / stems) * Math.PI * 2 + random();
    let node = grow(stems > 1 ? [Math.cos(spin) * 0.12, 0, Math.sin(spin) * 0.12] : [0, 0, 0], -1);
    let direction: V = unit([Math.cos(spin) * (stems > 1 ? 0.28 : 0.05), 1, Math.sin(spin) * (stems > 1 ? 0.28 : 0.05)]);
    const top = form.leader ? height * (0.9 - random() * 0.05) : base;
    while (at[node]![1] < top) {
      direction = unit(add(add(direction, around(random), 0.09 + form.gnarl * 0.16), [0, 1, 0], 0.12));
      node = grow(add(at[node]!, direction, step), node);
    }
    if (!form.leader) {
      const limbs = Math.max(2, Math.round((form.limbs ?? 4) / stems));
      const turn = random() * Math.PI * 2;
      for (let i = 0; i < limbs; i++) {
        let d = lean([0, 1, 0], (form.splay ?? 0.6) * (0.65 + random() * 0.6), turn + (i / limbs) * Math.PI * 2 + random() * 0.7);
        let tip = node;
        const long = Math.round(((height - base) * 0.32 * (0.7 + random() * 0.5)) / step);
        for (let k = 0; k < long; k++) {
          d = unit(add(add(d, around(random), 0.12 + form.gnarl * 0.22), [0, 1, 0], 0.05));
          tip = grow(add(at[tip]!, d, step), tip);
        }
      }
    }
  }

  const pockets = Array.from({ length: form.pockets }, () => {
    const [t, spin] = [0.05 + 0.85 * random(), random() * Math.PI * 2];
    const r = spread * form.crown(t) * (0.6 + 0.45 * random());
    return { at: [Math.cos(spin) * r, base + (height - base) * t, Math.sin(spin) * r] as V, r: spread * (0.2 + 0.16 * random()) };
  });
  const buds: V[] = [];
  const nearest: number[] = [];
  const away: number[] = [];
  while (buds.length < form.buds) {
    const t = random();
    const wide = form.crown(t);
    // More buds near the outside, where the light is.
    if (random() > wide) continue;
    const r = spread * wide * Math.sqrt(0.12 + 0.88 * random()) * (0.92 + random() * 0.16);
    const spin = random() * Math.PI * 2;
    const bud: V = [Math.cos(spin) * r, base + (height - base) * t, Math.sin(spin) * r];
    if (pockets.some((p) => size(add(bud, p.at, -1)) < p.r)) continue;
    buds.push(bud);
    nearest.push(-1);
    away.push(Infinity);
  }

  const lookAt = (from: number) => {
    for (let b = 0; b < buds.length; b++) {
      const [x, y, z] = buds[b]!;
      let best = away[b]!;
      let who = nearest[b]!;
      for (let n = from; n < at.length; n++) {
        const p = at[n]!;
        const d = (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2;
        if (d < best) (best = d), (who = n);
      }
      away[b] = best;
      nearest[b] = who;
    }
  };
  lookAt(0);
  const reached = (step * 1.7) ** 2;
  for (let round = 0; round < 120 && buds.length > 0; round++) {
    const pulls = new Map<number, V>();
    for (let b = buds.length - 1; b >= 0; b--) {
      if (away[b]! < reached) {
        const last = buds.length - 1;
        buds[b] = buds[last]!, nearest[b] = nearest[last]!, away[b] = away[last]!;
        buds.pop(), nearest.pop(), away.pop();
        continue;
      }
      const n = nearest[b]!;
      const towards = unit(add(buds[b]!, at[n]!, -1));
      pulls.set(n, add(pulls.get(n) ?? [0, 0, 0], towards));
    }
    const first = at.length;
    for (const [n, pull] of pulls) {
      const back = parent[n]!;
      const onward: V = back < 0 ? [0, 1, 0] : unit(add(at[n]!, at[back]!, -1));
      const direction = unit(add(add(unit(pull), onward, 0.55), around(random), 0.12 + form.gnarl * 0.35));
      grow(add(at[n]!, direction, step), n);
    }
    lookAt(first);
  }

  // Branch thickness by the pipe model: a branch is as thick as everything it feeds, added up.
  const children: number[][] = at.map(() => []);
  parent.forEach((p, i) => p >= 0 && children[p]!.push(i));
  const tips = children.filter((c) => c.length === 0).length;
  const thin = 0.006;
  const power = Math.log(Math.max(tips / stems, 2)) / Math.log(form.trunk / Math.sqrt(stems) / thin);
  const flow = new Float64Array(at.length);
  for (let i = at.length - 1; i >= 0; i--) {
    if (children[i]!.length === 0) flow[i] = thin ** power;
    if (parent[i]! >= 0) flow[parent[i]!]! += flow[i]!;
  }
  const radius = Array.from(flow, (f) => f ** (1 / power));

  // Smooth out the steps of the growth.
  for (let pass = 0; pass < 2; pass++) {
    const before = at.map((p) => [...p] as V);
    at.forEach((_, i) => {
      if (parent[i]! < 0 || children[i]!.length === 0) return;
      const main = children[i]!.reduce((a, b) => (radius[b]! > radius[a]! ? b : a));
      at[i] = mix(before[i]!, mix(before[parent[i]!]!, before[main]!, 0.5), 0.5);
    });
  }

  const direction: V[] = at.map((p, i) => {
    const main = children[i]!.length ? children[i]!.reduce((a, b) => (radius[b]! > radius[a]! ? b : a)) : -1;
    const from = parent[i]! < 0 ? p : at[parent[i]!]!;
    return unit(add(main < 0 ? p : at[main]!, from, -1));
  });
  at.forEach((p, i) => {
    const from = parent[i]!;
    if (from < 0) return;
    const main = children[from]!.reduce((a, b) => (radius[b]! > radius[a]! ? b : a)) === i;
    plant.piece(at[from]!, main ? radius[from]! : Math.min(radius[from]! * 0.8, radius[i]! * 1.2), p, radius[i]!, radius[i]!, main ? direction[from] : direction[i], direction[i]);
  });

  // Twigs on all thin wood, smaller twigs on those, and sprigs of leaves along them.
  const centre: V = [0, base + (height - base) * 0.45, 0];
  let side = 0;
  at.forEach((p, i) => {
    if (radius[i]! > 0.03 || parent[i]! < 0) return;
    const from = at[parent[i]!]!;
    const end = children[i]!.length === 0;
    const count = end ? 4 : radius[i]! < 0.016 ? 2 : 1;
    // One picture of a whole twig stands for all of these.
    const hang: V = [0, form.pull < -0.6 ? -0.9 : form.pull * 0.25, 0];
    if (end) plant.spray(from, add(direction[i]!, hang), form.spray * (0.85 + random() * 0.4));
    if (radius[i]! < 0.02 && (!end || random() < 0.5)) plant.spray(p, add(lean(direction[i]!, 0.6 + random() * 0.5, i * 2.4), hang), form.spray * (0.7 + random() * 0.4));
    for (let k = 0; k < count; k++) {
      side += 2.4;
      const start = mix(from, p, end && k === 0 ? 1 : 0.2 + random() * 0.8);
      const tilt = end && k === 0 ? 0.15 : 0.55 + random() * 0.5;
      const length = form.twig * (0.55 + random() * 0.7);
      const { points, key } = plant.shoot(start, lean(direction[i]!, tilt, side), length, 0.0026, form.pull < -0.6 ? 4 : 3, form.pull, radius[i]!);
      if (form.catkins && random() < 0.3) plant.shoot(points.at(-1)!, [0, -1, 0], 0.035, 0.004, 1, 0, key);
      for (let j = 1; j < points.length; j++) {
        const along = unit(add(points[j]!, points[j - 1]!, -1));
        if (random() < 0.8) {
          const small = plant.shoot(points[j]!, lean(along, 0.5 + random() * 0.5, side + j * 2.4), length * (0.3 + random() * 0.25), 0.0014, 1, form.pull * 0.5, key).points;
          plant.sprig(small[0]!, add(add(small[1]!, small[0]!, -1), [0, -0.15, 0], length * 0.3), form.sprig * (0.75 + random() * 0.5));
        }
        plant.sprig(points[j]!, add(lean(along, 0.7, side + j), [0, -0.2, 0]), form.sprig * (0.75 + random() * 0.5));
      }
    }
  });
  return plant.finish(centre, [spread, (height - base) * 0.55, spread], form.leaves);
}

// --- Needle trees: rings of boughs down a straight trunk. ---

export interface Conifer {
  height: number;
  spread: number;
  trunk: number;
  clear: number;
  /** Bough length, 0 to 1, by height 0 to 1. */
  crown: (t: number) => number;
  /** Metres between rings of boughs, and boughs in a ring. */
  ring: number;
  boughs: number;
  /** Lean of boughs from level in radians, at the bottom and at the top. */
  low: number;
  high: number;
  sprig: number;
  leaves: number;
  spray: number;
  /** 0 for a full, even crown, 1 for one with bare gaps between its layers and boughs lost on some sides. */
  ragged: number;
  /** Needles only in tufts at the bough ends, as on pines. */
  tufts: boolean;
}

export function conifer(seed: number, form: Conifer): Shape {
  const random = seeded(seed);
  const plant = new Plant(random);
  const { height, spread, trunk } = form;
  const rise = 0.5;
  const steps = Math.ceil(height / rise);
  const sway = form.tufts ? 0.035 : 0.012;
  const spine: V[] = [[0, 0, 0]];
  const drift = { x: 0, z: 0 };
  for (let i = 1; i <= steps; i++) {
    drift.x += (random() - 0.5) * sway;
    drift.z += (random() - 0.5) * sway;
    const last = spine[i - 1]!;
    spine.push([last[0] + drift.x, (i / steps) * height, last[2] + drift.z]);
  }
  const thickness = (y: number) => Math.max(trunk * (1 - y / height) ** 0.85, 0.008);
  const spineAt = (y: number): V => {
    const s = Math.min(Math.max(y / height, 0), 0.9999) * steps;
    return mix(spine[Math.floor(s)]!, spine[Math.floor(s) + 1]!, s % 1);
  };
  const way = spine.map((_, i) => unit(add(spine[Math.min(i + 1, steps)]!, spine[Math.max(i - 1, 0)]!, -1)));
  spine.slice(1).forEach((p, i) => plant.piece(spine[i]!, thickness(spine[i]![1]), p, thickness(p[1]), 1, way[i], way[i + 1]));

  let turn = random() * 6;
  // Places where wind or snow has broken a few boughs: a direction, a height and how much is left there.
  const scars = Array.from({ length: Math.round(form.ragged * 7) }, () => ({ spin: random() * 6.283, y: height * (0.1 + 0.4 * random()), tall: height * (0.015 + 0.02 * random()), left: 0.5 + 0.3 * random() }));
  const scarred = (spin: number, y: number) => scars.reduce((left, s) => (Math.abs(y - s.y) < s.tall && Math.cos(spin - s.spin) > 0.35 ? Math.min(left, s.left) : left), 1);
  for (let y = height * form.clear; y < height * 0.985; y += form.ring * (0.75 + random() * (0.5 + form.ragged * 0.7)) * (1 - 0.45 * (y / height))) {
    const t = y / height;
    // Good and bad years: whole layers reach further out than others.
    const year = 1 - form.ragged * 0.42 * random();
    const count = Math.max(3, Math.round(form.boughs * (0.8 + random() * 0.4) * (1 - 0.3 * t)));
    turn += 0.9 + random();
    for (let b = 0; b < count; b++) {
      const spin = turn + ((b + (random() - 0.5) * 0.6) / count) * Math.PI * 2;
      const long = spread * form.crown(t) * (0.68 - form.ragged * 0.12 + random() * 0.42) * year * scarred(spin, y);
      if (long < 0.08 || (form.tufts && random() < 0.15)) continue;
      const slope = form.low + (form.high - form.low) * t ** 0.8 + (random() - 0.5) * 0.22;
      const from = spineAt(y + (random() - 0.5) * form.ring * 0.5);
      bough(plant, form, from, spin, slope, long, Math.min(thickness(y) * 0.45, 0.005 + long * 0.005));
      // Short boughs between the long ones close the view of the trunk.
      if (!form.tufts && long > 0.7 && random() > form.ragged * 0.4) bough(plant, form, spineAt(y + random() * form.ring), spin + 0.5 + random() * 0.4, slope + 0.1, long * (0.35 + random() * 0.2), 0.008);
      // Twigs that hang close to the trunk, in front of it from every side.
      if (!form.tufts && y > 1) {
        const hang: V = [Math.cos(spin + 0.5), 0, Math.sin(spin + 0.5)];
        if (b % 2) plant.spray(add(spineAt(y + 0.2), hang, 0.16 * long + 0.05), add([0, -0.8, 0], hang, 0.5), Math.min(form.spray * 0.75, 0.3 + long * 0.6));
        for (let k = 0; k < 2; k++) {
          const from = add(spineAt(y + (random() - 0.3) * form.ring), hang, thickness(y) + 0.02 + 0.1 * random() * long);
          plant.sprig(from, add(add([0, -0.5, 0], hang, 0.5), around(random), 0.5), form.sprig * (1.6 + random() * 0.7), FINGER);
        }
      }
    }
  }
  if (form.tufts) {
    // Dead stubs on the bare trunk.
    for (let y = height * 0.12; y < height * form.clear; y += 0.3 + random() * 0.4) {
      const spin = random() * 6.3;
      plant.shoot(spineAt(y), [Math.cos(spin), -0.15, Math.sin(spin)], 0.25 + random() * 0.6, 0.009, 2, -0.1, 1);
    }
  }
  const top = spineAt(height);
  for (let i = 0; i < 5; i++) plant.sprig(add(top, [0, 1, 0], -0.12 * i), i ? lean([0, 1, 0], 0.5, i * 2.4) : [0, 1, 0], form.sprig * 0.9, form.tufts ? 1 : FINGER);
  for (let i = 0; i < 3; i++) plant.spray(add(top, [0, 1, 0], -form.spray * (0.55 + 0.1 * i)), i ? lean([0, 1, 0], 0.25, i * 3.1) : [0, 1, 0], form.spray * 0.6);
  const middle = form.tufts ? 0.62 : 0.42;
  return plant.finish([0, height * middle, 0], [spread, height * (form.tufts ? 0.45 : 0.6), spread], form.leaves);
}

/** One bough: it droops with its own weight and turns up at the tip, with side twigs lying in a flat fan. */
function bough(plant: Plant, form: Conifer, from: V, spin: number, slope: number, long: number, radius: number): void {
  const { random } = plant;
  const flat: V = [Math.cos(spin), 0, Math.sin(spin)];
  const across: V = [-flat[2], 0, flat[0]];
  const parts = Math.max(2, Math.min(7, Math.round(long / 0.42)));
  const key = radius * (0.7 + random() * 0.6);
  const points: V[] = [from];
  for (let i = 1; i <= parts; i++) {
    const s = i / parts;
    const sag = -0.32 * long * s * s * (1 - 0.75 * s) * 1.6;
    const next = add(add(from, flat, long * s * Math.cos(slope)), [across[0] * (random() - 0.5) * 0.12, long * s * Math.sin(slope) + sag, across[2] * (random() - 0.5) * 0.12]);
    // The lowest boughs rest on the ground.
    points.push([next[0], Math.max(next[1], 0.1), next[2]]);
    plant.piece(points[i - 1]!, radius * (1 - 0.8 * ((i - 1) / parts)), points[i]!, radius * (1 - 0.8 * s), key * (1 - 0.001 * i));
  }
  const pointAt = (s: number) => mix(points[Math.min(Math.floor(s * parts), parts - 1)]!, points[Math.min(Math.floor(s * parts) + 1, parts)]!, s >= 1 ? 1 : (s * parts) % 1);
  const alongAt = (s: number) => {
    const i = Math.min(Math.floor(s * parts), parts - 1);
    return unit(add(points[i + 1]!, points[i]!, -1));
  };

  if (form.tufts) {
    const twigs = Math.max(3, Math.round(long * 7));
    for (let i = 0; i < twigs; i++) {
      const s = 0.35 + 0.65 * ((i + random()) / twigs);
      const side = i % 2 ? 1 : -1;
      const along = unit(add(add(alongAt(s), across, side * (0.5 + random() * 0.5)), [0, 0.35 + random() * 0.4, 0]));
      const end = plant.shoot(pointAt(s), along, 0.2 + random() * 0.3, 0.005, 1, 0.1, key).points[1]!;
      if (i % 2) plant.spray(pointAt(s), along, form.spray * (0.8 + random() * 0.4));
      for (let k = 0; k < 4; k++) plant.sprig(end, lean(along, k ? 0.75 : 0.1, k * 2.1 + random()), form.sprig * (0.8 + random() * 0.4));
    }
    return;
  }
  // Pictures of whole fans, overlapping like shingles from the trunk to the tip.
  const cards = Math.max(1, Math.round(long / (form.spray * 0.5)));
  for (let i = 0; i < cards; i++) {
    const s = Math.max(0, 1 - (form.spray * 0.8) / long) * (cards > 1 ? i / (cards - 1) : 0);
    const side = i === cards - 1 ? 0 : i % 2 ? 0.4 : -0.4;
    plant.spray(pointAt(s), add(alongAt(Math.min(1, s + 0.2)), across, side), Math.min(form.spray, long * 1.25) * (0.9 + random() * 0.25));
  }
  // Twigs leave the bough on both sides like fingers, longer in the middle, and hang a little.
  const gap = form.sprig * 0.3;
  for (let d = Math.min(0.1, long * 0.1), i = 0; d < long; d += gap * (0.75 + random() * 0.5), i++) {
    const s = d / long;
    const side = i % 2 ? 1 : -1;
    const reach = Math.max(form.sprig * 0.55, Math.min(form.sprig * 2.1, (1 - s) * long * 0.6 + form.sprig * 0.3));
    const along = unit(add(add(alongAt(s), across, side * (0.75 + random() * 0.5)), [0, -0.16 - random() * 0.3, 0]));
    const at = pointAt(s);
    if (reach > form.sprig * 1.05) {
      const middle = add(at, along, reach - form.sprig);
      plant.piece(at, 0.004, middle, 0.0025, Math.min(key * 0.99, 0.004 * (0.7 + random() * 0.6)));
      plant.sprig(middle, add(along, [0, 0.12, 0]), form.sprig * (0.9 + random() * 0.3), FINGER);
      plant.sprig(at, along, Math.min(form.sprig, reach - form.sprig * 0.4), FINGER);
      plant.sprig(add(at, along, (reach - form.sprig) * 0.6), lean(along, 0.6, random() * 6), form.sprig * 0.7, FINGER);
    } else {
      plant.sprig(at, along, reach * (0.95 + random() * 0.25), FINGER);
    }
    // Needles on top of the bough hide the wood.
    if (i % 2 === 0) plant.sprig(at, add(alongAt(s), [0, 0.25, 0]), form.sprig * 0.7, FINGER);
  }
  plant.sprig(points[parts]!, add(alongAt(1), [0, 0.12, 0]), form.sprig * 0.9, FINGER);
}

// --- Shrubs, hedges and tall grasses. ---

export interface Shrub {
  height: number;
  spread: number;
  stems: number;
  /** Lean of the outer stems in radians. */
  splay: number;
  pull: number;
  radius: number;
  /** Side shoots on each stem, and smaller ones on those. */
  shoots: number;
  sprig: number;
  leaves: number;
  spray: number;
  /** Share of each stem below the first leaves. */
  bare: number;
  needles?: boolean;
}

export function shrub(seed: number, form: Shrub): Shape {
  const random = seeded(seed);
  const plant = new Plant(random);
  const { height, spread } = form;
  for (let s = 0; s < form.stems; s++) {
    const out = Math.sqrt((s + 0.5) / form.stems);
    const spin = s * 2.399 + random() * 0.6;
    const foot: V = [Math.cos(spin) * out * spread * 0.32, 0, Math.sin(spin) * out * spread * 0.32];
    const along = lean([0, 1, 0], out * form.splay * (0.75 + random() * 0.5), spin);
    // `lean` turns from a different side than the foot, so aim outwards by hand.
    const aim = unit([Math.cos(spin) * Math.sin(out * form.splay), along[1], Math.sin(spin) * Math.sin(out * form.splay)]);
    const long = Math.min(height / Math.max(aim[1], 0.2), spread / Math.max(Math.hypot(aim[0], aim[2]), 0.05)) * (0.62 + random() * 0.3);
    const steps = 5;
    const { points, key } = plant.shoot(foot, aim, long, form.radius * (0.7 + random() * 0.6), steps, form.pull, 1, 0.13);
    for (let i = 0; i < form.shoots; i++) {
      const t = form.bare + (1 - form.bare) * ((i + random()) / form.shoots);
      const k = Math.min(Math.floor(t * steps), steps - 1);
      const start = mix(points[k]!, points[k + 1]!, (t * steps) % 1);
      const way = unit(add(points[k + 1]!, points[k]!, -1));
      const { points: shoot, key: next } = plant.shoot(start, lean(way, 0.45 + random() * 0.45, i * 2.4 + s), long * (0.42 - 0.26 * t) * (0.7 + random() * 0.6), form.radius * 0.45, 2, form.pull * 0.6, key);
      if (i % 2 === 0) plant.spray(start, add(shoot[2]!, start, -1), form.spray * (0.8 + random() * 0.4));
      for (let j = 1; j < shoot.length; j++) {
        const onward = unit(add(shoot[j]!, shoot[j - 1]!, -1));
        plant.sprig(shoot[j]!, lean(onward, 0.5, j * 2.4 + i), form.sprig * (0.75 + random() * 0.5));
        plant.sprig(mix(shoot[j - 1]!, shoot[j]!, random()), lean(onward, 0.9, j * 1.4 + i), form.sprig * (0.75 + random() * 0.5));
        if (!form.needles) plant.shoot(shoot[j]!, lean(onward, 0.6, j * 3.1 + i), long * 0.09, form.radius * 0.28, 1, form.pull, next);
      }
    }
    const tip = unit(add(points[steps]!, points[steps - 1]!, -1));
    plant.sprig(points[steps]!, tip, form.sprig);
    plant.spray(points[steps - 1]!, tip, form.spray);
  }
  return plant.finish([0, height * 0.35, 0], [spread, height * 0.65, spread], form.leaves);
}

/** Feather reed grass: a tight fountain of blades with pale plumes above it. */
/** A clipped shrub: upright, flat on top, leaves only on the outside. Planted closely, they close to a hedge. */
export function clipped(seed: number, height: number, spread: number): Shape {
  const random = seeded(seed);
  const plant = new Plant(random);
  const stems = Array.from({ length: 12 }, (_, i) => {
    const [out, spin] = [Math.sqrt((i + 0.5) / 12) * spread * 0.62, i * 2.399];
    const foot: V = [Math.cos(spin) * out * 0.45, 0, Math.sin(spin) * out * 0.45];
    return plant.shoot(foot, [Math.cos(spin) * out * 0.7, height, Math.sin(spin) * out * 0.7], height * 0.9, 0.008, 5, 0, 1, 0.1);
  });
  const cards = 620;
  for (let i = 0; i < cards; i++) {
    // Evenly over the top and the sides, the shoulder between them rounded by the shears.
    const spin = i * 2.399;
    const [ring, tall] = i % 4 === 0 ? [Math.sqrt(random()) * spread * 0.92, height * 0.97] : [spread * (0.9 + random() * 0.08), height * (0.06 + 0.86 * random())];
    const at: V = [Math.cos(spin) * ring, tall, Math.sin(spin) * ring];
    const away: V = i % 4 === 0 ? [at[0] * 0.5, height * 0.8, at[2] * 0.5] : [at[0], spread * 0.55, at[2]];
    const start = add(at, unit(away), -0.1);
    if (i % 5 === 0) {
      const { points, key } = stems[i % stems.length]!;
      const from = points[Math.min(5, Math.max(1, Math.round((tall / height) * 4.4)))]!;
      const { points: twig } = plant.shoot(from, add(start, from, -1), size(add(start, from, -1)), 0.0028, 2, 0, key, 0.1);
      plant.spray(add(at, unit(away), -0.3), unit(away), 0.36);
      plant.sprig(twig[2]!, unit(away), 0.13);
    }
    for (let k = 0; k < 2; k++) plant.sprig(add(start, around(random), 0.05), lean(unit(away), 0.7, random() * 6.283), 0.11 + random() * 0.05);
  }
  return plant.finish([0, height * 0.5, 0], [spread, height * 0.55, spread], 1300);
}

export function reed(seed: number, height: number, spread: number): Shape {
  const random = seeded(seed);
  const plant = new Plant(random);
  for (let i = 0; i < 150; i++) {
    const spin = i * 2.399;
    const out = Math.sqrt((i + 0.5) / 150);
    const foot: V = [Math.cos(spin) * out * spread * 0.35, 0, Math.sin(spin) * out * spread * 0.35];
    const stalk = i % 3 === 0;
    const aim: V = [Math.cos(spin) * out * (stalk ? 0.2 : 0.55), 1, Math.sin(spin) * out * (stalk ? 0.2 : 0.55)];
    const long = stalk ? height * (0.8 + random() * 0.2) : height * (0.45 + random() * 0.25);
    const { points, key } = plant.shoot(foot, aim, long, stalk ? 0.0028 : 0.0042, 3, stalk ? 0.05 : -0.35, 1, 0.05);
    if (stalk) {
      const tip = points[3]!;
      const way = unit(add(tip, points[2]!, -1));
      plant.piece(add(tip, way, -height * 0.2), 0.004, add(tip, way, -height * 0.08), 0.014, key);
      plant.piece(add(tip, way, -height * 0.08), 0.014, add(tip, way, height * 0.05), 0.002, key);
    }
  }
  return plant.finish([0, height * 0.4, 0], [spread, height * 0.6, spread], 0);
}

// --- Single twigs with everything on them, to photograph for `sprays`. ---

export interface Spray {
  length: number;
  sprig: number;
  /** Side shoots, and how far they lean out in radians. */
  shoots: number;
  splay: number;
  /** Sprigs on each side shoot, 0 for bare wood. */
  sprigs: number;
}

/** Stands upright in the xy plane, 1 high and at most SPRAY_HALF to either side. */
export function spray(seed: number, form: Spray): Shape {
  const random = seeded(seed);
  const plant = new Plant(random);
  const L = form.length;
  const room = L - form.sprig * 0.8 * (form.sprigs ? 1 : 0);
  const steps = 5;
  // Bare tips are 2 mm thick. Leaves need a stem that still shows between them.
  const fine = form.sprigs ? 1 : 0.45;
  const { points } = plant.shoot([0, 0, 0], [0, 1, 0], room, 0.0055 * fine, steps, 0, 1, 0.1);
  const at = (t: number) => mix(points[Math.min(Math.floor(t * steps), steps - 1)]!, points[Math.min(Math.floor(t * steps) + 1, steps)]!, t >= 1 ? 1 : (t * steps) % 1);
  for (let i = 0; i < form.shoots; i++) {
    const t = 0.1 + 0.88 * ((i + random() * 0.8) / form.shoots);
    const side = i % 2 ? 1 : -1;
    const tilt = form.splay * (0.8 + random() * 0.4);
    const reach = Math.min((SPRAY_HALF * L) / Math.sin(tilt), (L * (1.02 - t)) / Math.max(Math.cos(tilt), 0.2)) * (0.8 + random() * 0.2);
    const wood = Math.max(0.05 * L, reach - form.sprig * (form.sprigs ? 0.85 : 0));
    const shoot = plant.shoot(at(t), [Math.sin(tilt) * side, Math.cos(tilt), (random() - 0.5) * 0.4], wood, 0.0034 * fine, 3, 0, 1, 0.12).points;
    for (let k = 0; k < 4; k++) {
      const from = mix(shoot[Math.min(k, 2)]!, shoot[Math.min(k, 2) + 1]!, k === 3 ? 1 : random());
      const turn = (k % 2 ? 1 : -1) * (0.5 + random() * 0.4) * (k === 3 ? 0.2 : 1);
      const [s, c] = [Math.sin(tilt * side + turn), Math.cos(tilt * side + turn)];
      if (form.sprigs === 0) {
        const small = plant.shoot(from, [s, c, 0], wood * (0.35 + random() * 0.3), 0.0028 * fine, 2, 0, 1, 0.15).points;
        for (let j = 0; j < 4; j++) plant.shoot(small[1 + (j % 2)]!, [s + (random() - 0.5) * 1.6, c + (random() - 0.5) * 0.6, 0], wood * (0.12 + random() * 0.12), 0.0022 * fine, 1, 0, 1);
      }
    }
    for (let k = 0; k < form.sprigs; k++) {
      const u = form.sprigs === 1 ? 1 : k / (form.sprigs - 1);
      const from = add(mix(shoot[Math.min(Math.floor(u * 3), 2)]!, shoot[Math.min(Math.floor(u * 3) + 1, 3)]!, u >= 1 ? 1 : (u * 3) % 1), [0, 0, (random() - 0.5) * 0.24 * L]);
      const turn = u >= 1 ? 0 : (k % 2 ? 1 : -1) * (0.45 + random() * 0.5);
      plant.sprig(from, [Math.sin(tilt * side + turn), Math.cos(tilt * side + turn), (random() - 0.3) * 0.7], form.sprig * (0.75 + random() * 0.4));
    }
  }
  if (form.sprigs) {
    for (const t of [0.35, 0.6, 0.8, 1]) plant.sprig(at(t), [(random() - 0.5) * 0.7 * (1.2 - t), 1, 0.3], form.sprig * (0.8 + random() * 0.3));
  }
  // Low leaves rise until they are clear of the foot of the twig: the picture ends there.
  for (const s of plant.sprigs) {
    const low = () => s.at[1] + Math.min(0, s.along[1] * s.length) - s.length * SPRIG_HALF * s.slim * Math.sqrt(1 - s.along[1] ** 2);
    while (low() < 0 && s.along[1] < 0.98) s.along = unit(add(s.along, [0, 0.15, 0]));
  }
  return fit(plant.finish([0, L * 0.4, -L * 0.3], [L * 0.45, L * 0.6, L * 0.4]));
}

/** The same for a needle tree: a fan of fingers on both sides of the bough, longest near its foot. */
export function fan(seed: number, length: number, sprig: number): Shape {
  const random = seeded(seed);
  const plant = new Plant(random);
  const { points } = plant.shoot([0, 0, 0], [0, 1, 0], length - sprig * 0.8, 0.007, 5, 0, 1, 0.05);
  const at = (t: number) => mix(points[Math.min(Math.floor(t * 5), 4)]!, points[Math.min(Math.floor(t * 5) + 1, 5)]!, t >= 1 ? 1 : (t * 5) % 1);
  const count = Math.round(length / 0.042);
  for (let i = 0; i < count; i++) {
    const t = (i + random() * 0.7) / count;
    const side = i % 2 ? 1 : -1;
    const tilt = (0.95 - 0.35 * t) * (0.8 + random() * 0.35);
    const reach = Math.max(sprig * 0.5, SPRAY_HALF * length * (0.95 - 0.75 * t) * Math.min(1, 0.45 + t * 3) * (0.65 + random() * 0.45));
    const way: V = unit([Math.sin(tilt) * side, Math.cos(tilt), (random() - 0.7) * 0.5]);
    for (let d = Math.max(0, reach - sprig); ; d -= sprig * 0.62) {
      const from = add(at(t), way, Math.max(d, 0));
      plant.sprig(from, add(way, around(random), 0.12), Math.min(sprig, reach) * (0.9 + random() * 0.2), FINGER);
      if (d > 0 && random() < 0.75) plant.sprig(from, lean(way, 0.55, random() * 6.3), sprig * (0.4 + random() * 0.35), FINGER);
      if (d <= 0) break;
    }
    plant.piece(at(t), 0.0035, add(at(t), way, reach * 0.7), 0.002, 0.003);
    if (i % 3 === 0) plant.sprig(at(t), [(random() - 0.5) * 0.4, 1, 0.35], sprig * 0.7, FINGER);
  }
  plant.sprig(at(1), [0, 1, 0], sprig, FINGER);
  return fit(plant.finish([0, length * 0.4, -length * 0.25], [length * 0.45, length * 0.7, length * 0.3]));
}

/** Scales a twig to fill its frame: 1 high, SPRAY_HALF to either side. */
function fit(shape: Shape): Shape {
  let wide = 0;
  let tall = 0;
  const see = (x: number, y: number) => ((wide = Math.max(wide, Math.abs(x))), (tall = Math.max(tall, y)));
  for (let i = 0; i < shape.wood.length; i += 8) see(shape.wood[i + 4]!, shape.wood[i + 5]!);
  for (let i = 0; i < shape.leaves.length; i += 12) see(shape.leaves[i]! + shape.leaves[i + 4]! * shape.leaves[i + 3]!, shape.leaves[i + 1]! + shape.leaves[i + 5]! * shape.leaves[i + 3]!);
  const scale = Math.min(1 / tall, SPRAY_HALF / wide) * 0.97;
  shape.wood.forEach((v, i) => (shape.wood[i] = v * scale));
  shape.leaves.forEach((v, i) => [0, 1, 2, 3, 7].includes(i % 12) && (shape.leaves[i] = v * scale));
  return { ...shape, height: 1, spread: SPRAY_HALF };
}
