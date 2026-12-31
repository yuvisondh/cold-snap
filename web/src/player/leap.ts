/*
 * What arms, legs and back do in a jump, on top of the recorded steps. A jump has two shapes: from a stand both legs push and
 * tuck, from a run one leg pushes and trails while the other one drives its knee up and then reaches for the ground. Angles
 * are in radians, forward above 0, for the moments 0 (the feet leave the ground), 1/4, 1/2 (the top), 3/4 and 1 (they touch it).
 */

export const LIMBS = ["thighL", "thighR", "kneeL", "kneeR", "ankleL", "ankleR", "armL", "armR", "elbowL", "elbowR", "spread", "bow"] as const;
export type Limbs = Record<(typeof LIMBS)[number], number>;

type Curve = readonly [number, number, number, number, number];
/** `lead` is the leg that lands first after a run, `other` the arm on the other side, which swings with it. */
interface Shape { lead: Curve; leadKnee: Curve; trail: Curve; trailKnee: Curve; leadAnkle: Curve; trailAnkle: Curve; arm: Curve; other: Curve; elbow: Curve; spread: Curve; bow: Curve }

const STANDING: Shape = {
  lead: [0.05, 0.6, 0.8, 0.35, 0.05], leadKnee: [0, 0.75, 1.15, 0.4, 0.05],
  trail: [0, 0.35, 0.6, 0.3, 0.05], trailKnee: [0, 0.65, 1.2, 0.45, 0.05],
  leadAnkle: [0.8, 0.5, 0.25, 0.15, 0], trailAnkle: [0.85, 0.65, 0.4, 0.25, 0.05],
  arm: [0.95, 0.75, 0.3, 0.05, 0], other: [1.05, 0.85, 0.35, 0.1, -0.05], elbow: [0.8, 1.1, 0.9, 0.6, 0.4],
  spread: [0.08, 0.18, 0.3, 0.32, 0.2], bow: [-0.05, 0.05, 0.2, 0.2, 0.2],
};
const RUNNING: Shape = {
  lead: [0.08, 0.35, 0.3, 0.1, 0], leadKnee: [0.05, 0.2, 0.1, 0, 0],
  trail: [-0.1, -0.05, 0.1, 0.1, 0], trailKnee: [-0.1, 0.1, 0.3, 0.3, 0.1],
  leadAnkle: [0.1, 0.1, -0.05, -0.15, 0], trailAnkle: [0.5, 0.5, 0.35, 0.2, 0],
  arm: [-0.2, -0.35, -0.25, -0.1, 0], other: [0.2, 0.25, 0.35, 0.25, 0], elbow: [0, -0.25, -0.25, -0.1, 0],
  spread: [0.05, 0.22, 0.32, 0.25, 0.1], bow: [-0.1, -0.02, 0.1, 0.16, 0.12],
};

/** The limbs `flight` of the way through the air. `run` goes from 0, a jump on the spot, to 1, a sprint. `far` is how large the movement is. */
export function leap(flight: number, run: number, far: number, leftLeads: boolean, into: Limbs): void {
  const at = Math.min(Math.max(flight, 0), 1) * 4;
  const i = Math.min(Math.floor(at), 3);
  const value = (name: keyof Shape) => {
    const [a, b] = [STANDING[name], RUNNING[name]];
    const [from, to] = [a[i]! + (b[i]! - a[i]!) * run, a[i + 1]! + (b[i + 1]! - a[i + 1]!) * run];
    return (from + (to - from) * (at - i)) * far;
  };
  const [lead, trail] = leftLeads ? (["L", "R"] as const) : (["R", "L"] as const);
  into[`thigh${lead}`] = value("lead");
  into[`knee${lead}`] = value("leadKnee");
  into[`ankle${lead}`] = value("leadAnkle");
  into[`arm${lead}`] = value("arm");
  into[`thigh${trail}`] = value("trail");
  into[`knee${trail}`] = value("trailKnee");
  into[`ankle${trail}`] = value("trailAnkle");
  into[`arm${trail}`] = value("other");
  into.elbowL = into.elbowR = value("elbow");
  into.spread = value("spread");
  into.bow = value("bow");
}

/** Who flies along or against a wall has no room for a long step: the knees bend, and the feet stay below the body. */
export function drawIn(flight: number, tight: number, into: Limbs): void {
  const much = Math.sin(Math.PI * Math.min(Math.max(flight, 0), 1)) * tight;
  into.thighL += 0.35 * much;
  into.thighR += 0.2 * much;
  into.kneeL += 0.95 * much;
  into.kneeR += 0.75 * much;
}

/** Arms and back while the knees bend for a jump. `swing` is the share of a full swing that there is room for behind. */
export function windUp(run: number, swing: number, into: Limbs): void {
  rest(into);
  into.armL = into.armR = (-1 + 0.75 * run) * swing;
  into.elbowL = into.elbowR = 0.35;
  into.spread = 0.12;
  into.bow = 0.35 - 0.25 * run;
}

/** Arms and back while the knees take up a landing, `hard` from 0 to 1. */
export function takeUp(run: number, hard: number, into: Limbs): void {
  rest(into);
  into.armL = into.armR = (0.2 - 0.1 * run) * hard;
  into.elbowL = into.elbowR = 0.3 * hard;
  into.spread = 0.3 * hard;
  into.bow = (0.3 - 0.2 * run) * hard;
}

export function rest(into: Limbs): void {
  for (const name of LIMBS) into[name] = 0;
}
