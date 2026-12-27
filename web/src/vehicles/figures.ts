import { Matrix4, Vector3 } from "three/webgpu";
import { INDOORS, type Builder, type Look, type V3 } from "./mesh";

/** Cabin light falls on people too; see FLOOR in train.ts. */
const LIT: Look["lamp"] = [2, 0.2];
const cloth = (tint: number): Look => ({ tint, rough: 0.95, metal: 0, open: INDOORS, lamp: LIT });
const COATS = [0x1d2230, 0x3b2c26, 0x55606a, 0x6e1f24, 0x23402f, 0x8a7a5c, 0x2a3f68, 0x111214, 0x9c9a94].map(cloth);
const SHIRTS = [0xe4e2dc, 0x9fb4c8, 0x24262c, 0xb5483c, 0x5f7f6a, 0xd9c07a, 0x33507e, 0x8d8f94, 0xc99aa6].map(cloth);
const TROUSERS = [0x1a1d24, 0x2c3850, 0x3a3631, 0x14151a].map(cloth);
const SKINS = [0xe0b394, 0xc58c68, 0x8d5a3c, 0x5c3a28, 0xefcab0];
const skin = (tint: number): Look => ({ tint, rough: 0.6, metal: 0, open: INDOORS, lamp: LIT });
const SKIN = SKINS.map(skin);
/** Lips and eyelids: the same skin, darker and redder. */
const LIPS = [0xb87468, 0x9a5c4a, 0x6a3a2c, 0x42241c, 0xc98a7c].map(skin);
const HAIR = [0x1c1512, 0x3b2618, 0x6e4c2a, 0x0f0e0e, 0x8b8b88].map(cloth);
/** Hair, and in the cold also toques. */
const HEADS = [...HAIR, cloth(0x7d1f28), cloth(0x2b4a63)];
const [EYES, SHOES, SCREEN] = [cloth(0x1a1412), cloth(0x1b1a1a), { ...cloth(0x0b0c0f), rough: 0.2 }];

/** Where the joints of somebody are, for both levels of detail. */
interface Posture {
  standing: boolean;
  hip: number;
  back: number;
  shoulder: number;
  lean: number;
  /** Whether the left and the right hand hold a phone up. */
  phone: [boolean, boolean];
  /** Both hands on a steering wheel. */
  driving?: boolean;
}
interface Dress { coat: Look; sleeve: Look; trousers: Look; leg: Look; skin: Look; hair: Look; warm: boolean }

/** Somebody on board: where they are, how they sit or stand and what they wear. */
export interface Passenger { place: Matrix4; posture: Posture; dress: Dress }

/** A passenger, seated or standing, on a floor at height `y`. A `turn` of 0 faces +z. `warm` is for summer clothes. */
export function passenger(x: number, y: number, z: number, turn: number, standing: boolean, random: () => number, warm: boolean): Passenger {
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!;
  const [coat, trousers, skin, hair] = [pick(warm ? SHIRTS : COATS), pick(TROUSERS), pick(SKIN), pick(warm ? HAIR : HEADS)];
  const [sleeve, leg] = [warm ? skin : coat, warm && random() < 0.4 ? skin : trousers];
  const size = 0.94 + random() * 0.1;
  const lean = (random() - 0.5) * 0.08;
  const hip = standing ? 0.86 * size : 0.5;
  return {
    place: new Matrix4().makeRotationY(turn).setPosition(x, y, z),
    posture: { standing, hip, back: standing ? 0 : -0.06, shoulder: hip + 0.5 * size, lean, phone: [random() < 0.4, random() < 0.4] },
    dress: { coat, sleeve, trousers, leg, skin, hair, warm },
  };
}

/** Somebody at a steering wheel, sitting like a passenger. */
export function atWheel(x: number, y: number, z: number, random: () => number, warm: boolean): Passenger {
  const who = passenger(x, y, z, 0, false, random, warm);
  return { ...who, posture: { ...who.posture, phone: [false, false], driving: true } };
}

/** Adds people as they look from a few metres away, or `fine` for a visitor who stands at the window. Both have the same outline. */
export function board(b: Builder, people: Passenger[], fine = false): Builder {
  for (const { place, posture, dress } of people) b.within(place, () => (fine ? round : plain)(b, posture, dress));
  return b;
}

function plain(b: Builder, posture: Posture, { coat, sleeve, trousers, leg, skin, hair, warm }: Dress): void {
  const { standing, hip, back, shoulder, lean } = posture;
  const sides = 5;
  b.tube([0, hip - 0.06, back], [lean * 0.5, hip + 0.28, back], 0.165, sides, coat, true, 0.185);
  b.tube([lean * 0.5, hip + 0.28, back], [lean, shoulder, back], 0.185, sides, coat, true, 0.11);
  b.tube([lean, shoulder - 0.02, back], [lean, shoulder + 0.07, back + 0.01], 0.055, 5, skin);
  // Head with hair or a toque on top.
  b.tube([lean, shoulder + 0.05, back + 0.02], [lean, shoulder + 0.17, back + 0.025], 0.07, sides, skin, true, 0.093);
  b.tube([lean, shoulder + 0.17, back + 0.015], [lean, shoulder + 0.235, back + 0.008], 0.098, sides, hair, false, 0.094);
  b.tube([lean, shoulder + 0.235, back + 0.008], [lean, shoulder + 0.29, back + 0.005], 0.094, sides, hair, true, 0.045);
  for (const side of [-1, 1]) {
    const [arm, elbow, hand] = armOf(side, posture);
    b.tube(arm, elbow, 0.055, 5, coat);
    b.tube(elbow, hand, warm ? 0.038 : 0.045, 5, sleeve, true);
    if (standing) b.tube([side * 0.09, hip, 0], [side * 0.11, 0.02, 0.02], 0.085, 5, trousers, true, 0.06);
    else {
      b.tube([side * 0.1, hip - 0.02, back], [side * 0.12, hip - 0.02, 0.36], 0.085, 5, trousers, true, 0.07);
      b.tube([side * 0.12, hip - 0.02, 0.36], [side * 0.12, 0.02, 0.4], 0.065, 5, leg, true, 0.055);
    }
  }
}

function armOf(side: number, { hip, back, shoulder, lean, phone, driving }: Posture): [V3, V3, V3] {
  if (driving) return [[side * 0.2 + lean, shoulder - 0.07, back], [side * 0.27, hip + 0.2, back + 0.2], [side * 0.2, hip + 0.22, back + 0.5]];
  const up = phone[side < 0 ? 0 : 1];
  return [[side * 0.2 + lean, shoulder - 0.07, back], [side * 0.25, hip + 0.17, back + 0.04], [side * (up ? 0.06 : 0.14), hip + (up ? 0.3 : 0.12), back + 0.24]];
}

/** Head outline from chin to crown: metres above the chin, half width, half depth, and how far forward its middle lies. */
const SKULL: [y: number, wide: number, deep: number, ahead: number][] = [
  [0, 0.026, 0.026, 0.052], [0.018, 0.044, 0.052, 0.03], [0.05, 0.06, 0.077, 0.014], [0.085, 0.069, 0.088, 0.006], [0.12, 0.074, 0.093, 0.001],
  [0.155, 0.076, 0.096, -0.004], [0.19, 0.069, 0.087, -0.008], [0.218, 0.047, 0.06, -0.011], [0.232, 0.006, 0.008, -0.013],
];
/** Point of the head at an angle from the nose and a height above the chin, `out` metres off the skin. */
function skull(angle: number, y: number, out = 0): V3 {
  let i = 0;
  while (i < SKULL.length - 2 && SKULL[i + 1]![0] < y) i++;
  const [p, q] = [SKULL[i]!, SKULL[i + 1]!];
  const t = Math.min(Math.max((y - p[0]) / (q[0] - p[0]), 0), 1);
  const [wide, deep, ahead] = [1, 2, 3].map((n) => p[n]! + (q[n]! - p[n]!) * t) as [number, number, number];
  return [Math.sin(angle) * (wide + out), y, ahead + Math.cos(angle) * (deep + out)];
}

/** The same person with round limbs, a face, hair, hands and shoes: about 800 triangles. */
function round(b: Builder, posture: Posture, { coat, sleeve, trousers, leg, skin, hair, warm }: Dress): void {
  const { standing, hip, back, shoulder, lean, phone } = posture;
  const thick = warm ? 0 : 0.014;
  const trunk = ([[-0.07, 0.12, 0.09], [-0.03, 0.168, 0.125], [0.12, 0.162, 0.122], [0.3, 0.176, 0.12]] as const).map(([up, wide, deep]): Ring => [[lean * Math.max(up, 0) * 2, hip + up, back], wide + thick, deep + thick]);
  loft(b, [...trunk, [[lean, shoulder - 0.055, back], 0.178 + thick, 0.095 + thick], [[lean, shoulder - 0.005, back], 0.125 + thick, 0.07 + thick], [[lean, shoulder + 0.035, back + 0.004], 0.058 + thick / 2, 0.06 + thick / 2]], 8, coat, false, false);
  loft(b, [[[lean, shoulder, back - 0.005], 0.05, 0.053], [[lean, shoulder + 0.09, back + 0.012], 0.048, 0.054]], 7, skin, false, false);
  // Somebody with a phone looks down at it.
  b.within(new Matrix4().makeRotationX(phone[0] || phone[1] ? 0.3 : 0.04).setPosition(lean, shoulder + 0.058, back + 0.01), () => head(b, skin, hair, warm, shoulder));

  for (const side of [-1, 1]) {
    const [arm, elbow, hand] = armOf(side, posture);
    const joint: V3 = [arm[0] - side * 0.012, arm[1] + 0.005, arm[2]];
    const upper: Ring[] = [[[arm[0] - side * 0.085, arm[1] + 0.028, arm[2]], 0.04, 0.05], [joint, 0.054, 0.058], [mix(joint, elbow, 0.5), 0.05, 0.054]];
    const wrist = mix(elbow, hand, 0.86);
    if (warm) {
      loft(b, [...upper.slice(0, 2), [mix(joint, elbow, 0.72), 0.056, 0.058]], 6, coat);
      loft(b, [[mix(joint, elbow, 0.6), 0.036, 0.038], [mix(joint, elbow, 0.89), 0.037, 0.039], [mix(elbow, hand, 0.18), 0.038, 0.039], [wrist, 0.026, 0.028]], 6, sleeve, false, false);
    } else loft(b, [...upper, [mix(joint, elbow, 0.86), 0.048, 0.052], [mix(elbow, hand, 0.2), 0.048, 0.05], [wrist, 0.037, 0.038]], 6, coat);
    const palm = mix(elbow, hand, 1.06);
    loft(b, [[mix(elbow, hand, 0.84), 0.027, 0.028], [mix(elbow, hand, 0.97), 0.036, 0.021], [palm, 0.037, 0.019], [mix(elbow, hand, 1.22), 0.02, 0.01]], 5, skin);
    if (phone[side < 0 ? 0 : 1] && !(side > 0 && phone[0])) b.within(new Matrix4().makeRotationX(-0.6).setPosition(palm[0], palm[1] + 0.03, palm[2] + 0.02), () => b.box([-0.036, -0.03, -0.004], [0.036, 0.115, 0.004], SCREEN));

    const foot = standing ? 0.02 : 0.4;
    const x = side * (standing ? 0.11 : 0.12);
    if (standing) loft(b, [[[side * 0.085, hip + 0.02, 0], 0.09, 0.105], [[side * 0.095, hip * 0.72, 0.006], 0.078, 0.088], [[side * 0.1, hip * 0.5, 0.012], 0.06, 0.068], [[side * 0.107, hip * 0.3, 0.004], 0.056, 0.064], [[x, 0.07, foot], 0.05, 0.056]], 6, trousers);
    else {
      loft(b, [[[side * 0.09, hip - 0.01, back + 0.02], 0.09, 0.085], [[side * 0.108, hip - 0.012, 0.16], 0.082, 0.078], [[x, hip - 0.016, 0.33], 0.066, 0.066], [[x, hip - 0.05, 0.395], 0.062, 0.05], [[x, hip - 0.1, 0.395], 0.06, 0.056]], 6, trousers, false, leg === skin);
      const bare = leg === skin ? 0.014 : 0;
      loft(b, [[[x, hip - 0.07, 0.39], 0.056 - bare / 2, 0.052], [[x, hip * 0.55, 0.385], 0.055, 0.058], [[x, 0.07, foot], 0.05 - bare, 0.054 - bare]], 6, leg);
    }
    loft(b, [[[x, 0.05, foot - 0.07], 0.03, 0.036], [[x, 0.048, foot + 0.04], 0.043, 0.046], [[x, 0.034, foot + 0.14], 0.037, 0.03], [[x, 0.026, foot + 0.185], 0.014, 0.012]], 5, SHOES, true);
  }
}

/** Face, hair and perhaps a toque; the chin is at the origin. */
function head(b: Builder, skin: Look, hair: Look, warm: boolean, seed: number): void {
  const sides = 10;
  const toque = !warm && HEADS.indexOf(hair) >= HAIR.length;
  const own = toque ? HAIR[Math.floor(seed * 1000) % HAIR.length]! : hair;
  const long = Math.floor(seed * 7919) % 2 === 0;
  // What is above the hairline needs no skin.
  wrap(b, sides, 6, (angle, row) => skull(angle, SKULL[row]![0]), skin);
  /** Lower edge of the hair: over the forehead, down in front of the ears and round the neck. */
  const line = (away: number) => (away < 0.3 ? 0.174 - away * 0.05 : away < 0.5 ? 0.11 : away < 0.7 && !long ? 0.075 : long ? -0.05 : 0.035);
  const rows = toque ? [0, 0.55, 0.8] : [0, 0.4, 0.75, 0.94, 1];
  wrap(b, sides, rows.length - 1, (angle, row) => {
    const low = line(Math.min(angle, Math.PI * 2 - angle) / Math.PI);
    const y = low + (0.245 - low) * rows[row]!;
    const [x, , z] = skull(angle, Math.min(y, 0.225), row === 0 ? 0.002 : 0.012);
    const close = rows[row] === 1 ? 0.1 : 1;
    return [x * close, y, (y < 0.04 ? Math.min(z, -0.05) : z) * close];
  }, own);
  if (toque) wrap(b, sides, 4, (angle, row) => {
    const [x, , z] = skull(angle, [0.142, 0.145, 0.185, 0.215, 0.225][row]!, [0.01, 0.022, 0.017, 0.014, 0][row]);
    return row === 4 ? [x * 0.1, 0.262, z * 0.1] : [x, [0.138, 0.142, 0.19, 0.238][row]!, z];
  }, hair);

  const lips = LIPS[SKIN.indexOf(skin)]!;
  /** A point on the face. */
  const on = (x: number, y: number, out: number): V3 => [x, y, skull(Math.asin(x / 0.075), y, out)[2]];
  // The nose widens from the bridge to the nostrils.
  const [root, tip, left, right, under] = [on(0, 0.128, 0.001), on(0, 0.092, 0.022), on(0.017, 0.083, 0), on(-0.017, 0.083, 0), on(0, 0.081, 0.004)];
  const [nl, nr, nt]: V3[] = [[0.75, 0.1, 0.65], [-0.75, 0.1, 0.65], [0, 0.35, 0.94]];
  b.triangle(root, tip, left, skin, [nt!, nt!, nl!]);
  b.triangle(root, right, tip, skin, [nt!, nr!, nt!]);
  b.triangle(left, tip, under, lips);
  b.triangle(right, under, tip, lips);
  const patch = (x: number, y: number, wide: number, high: number, look: Look) => b.quad(on(x - wide, y - high, 0.0025), on(x + wide, y - high, 0.0025), on(x + wide * 0.8, y + high, 0.0025), on(x - wide * 0.8, y + high, 0.0025), look);
  patch(0, 0.052, 0.021, 0.004, lips);
  for (const side of [-1, 1]) {
    patch(side * 0.031, 0.117, 0.012, 0.0045, EYES);
    patch(side * 0.032, 0.137, 0.016, 0.003, own);
    if (!long) b.box([side > 0 ? 0.068 : -0.088, 0.078, -0.022], [side > 0 ? 0.088 : -0.068, 0.132, -0.006], skin, side > 0 ? "x" : "X");
  }
}

const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Middle, half width sideways and half depth of a cut through a limb. */
type Ring = [at: V3, wide: number, deep: number];

/** A limb through these rings; `start` and `end` close it. */
function loft(b: Builder, rings: Ring[], sides: number, look: Look, start = false, end = true): void {
  const frames = rings.map(([at], i) => {
    const [p, q] = [rings[Math.max(i - 1, 0)]![0], rings[Math.min(i + 1, rings.length - 1)]![0]];
    const along = new Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize();
    const side = new Vector3(1, 0, 0).addScaledVector(along, -along.x).normalize();
    return { at, side, front: side.clone().cross(along) };
  });
  const at = (angle: number, row: number): V3 => {
    const { at: [x, y, z], side, front } = frames[row]!;
    const [s, f] = [Math.sin(angle) * rings[row]![1], Math.cos(angle) * rings[row]![2]];
    return [x + side.x * s + front.x * f, y + side.y * s + front.y * f, z + side.z * s + front.z * f];
  };
  wrap(b, sides, rings.length - 1, at, look);
  const angle = (k: number) => (k / sides) * Math.PI * 2;
  for (let k = 1; k < sides - 1; k++) {
    if (start) b.triangle(at(0, 0), at(angle(k + 1), 0), at(angle(k), 0), look);
    if (end) b.triangle(at(0, rings.length - 1), at(angle(k), rings.length - 1), at(angle(k + 1), rings.length - 1), look);
  }
}

/** A smooth closed skin: `at` gives its point at an angle from the front and a row, rows running upwards or along. */
function wrap(b: Builder, sides: number, rows: number, at: (angle: number, row: number) => V3, look: Look): void {
  const points = Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: sides }, (_, k) => at((k / sides) * Math.PI * 2, j)));
  const point = (k: number, j: number) => points[Math.min(Math.max(j, 0), rows)]![(k + sides) % sides]!;
  const normals = points.map((ring, j) => ring.map((_, k): V3 => {
    const [l, r, d, u] = [point(k - 1, j), point(k + 1, j), point(k, j - 1), point(k, j + 1)];
    const n = new Vector3(r[0] - l[0], r[1] - l[1], r[2] - l[2]).cross(new Vector3(u[0] - d[0], u[1] - d[1], u[2] - d[2])).normalize();
    return [n.x, n.y, n.z];
  }));
  for (let j = 0; j < rows; j++) for (let k = 0; k < sides; k++) {
    const corners = [[k, j], [k + 1, j], [k + 1, j + 1], [k, j + 1]] as const;
    const [a, c, d, e] = corners.map(([q, r]) => point(q, r)) as [V3, V3, V3, V3];
    b.quad(a, c, d, e, look, corners.map(([q, r]) => normals[r]![q % sides]!) as [V3, V3, V3, V3]);
  }
}
