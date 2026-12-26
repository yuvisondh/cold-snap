import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from "three/webgpu";
import { strideLength } from "../player";
import { follow } from "./avatar";
import type { Library } from "./library";
import { POSE, type Motion } from "./motion";
import { makePose } from "./people";

/** A runner for the race's ghosts: the same body and movement as everybody else, as one plain shape. */
export interface GhostFigure {
  /** About 1.75 m tall, feet at the origin, facing -z. Empty until people have loaded. */
  geometry: BufferGeometry;
  /** `phase` is (metres run / strideMetres(speed)) % 1; speed in metres per second. */
  setPhase(phase: number, speed: number): void;
}

interface Source {
  library: Library;
  motion: Motion;
  outline: Uint32Array;
}

let source: Source | null = null;

export function offerGhost(from: Source): void {
  source = from;
}

/** Metres covered by two steps at a speed. */
export const strideMetres = strideLength;

export function ghostFigure(): GhostFigure {
  const geometry = new BufferGeometry();
  const bones = new Float32Array(POSE);
  let built: { points: ReturnType<Library["read"]>[]; pose: ReturnType<typeof makePose>; motion: Motion; position: BufferAttribute; normal: BufferAttribute } | null = null;
  const build = ({ library, motion, outline }: Source) => {
    const points = [...outline].map((p) => library.read(p));
    const attribute = () => new BufferAttribute(new Float32Array(points.length * 3), 3).setUsage(DynamicDrawUsage);
    const [position, normal] = [attribute(), attribute()];
    geometry.setAttribute("position", position);
    geometry.setAttribute("normal", normal);
    return { points, motion, position, normal, pose: { ...makePose(motion.clip("m", "breathe"), () => 0.5), height: 0.98 } };
  };
  return {
    geometry,
    setPhase(phase, speed) {
      if (!source) return;
      built ??= build(source);
      const { points, pose, motion, position, normal } = built;
      follow(pose, { x: 0, y: 0, z: 0, heading: 0, speed: Math.max(speed, 0.3), stride: phase, leanSide: 0, leanForward: speed * 0.02, air: 0, stumble: 0, sink: 0 }, strideLength(speed), motion, 0);
      motion.write(pose, bones, 0);
      points.forEach(({ at, normal: facing, bones: held }, i) => {
        const [p, n] = [[0, 0, 0], [0, 0, 0]] as [[number, number, number], [number, number, number]];
        let total = 0;
        for (const { bone, share } of held) {
          total += share;
          for (let r = 0; r < 3; r++) {
            const m = bone * 12 + r * 4;
            p[r]! += (bones[m]! * at[0] + bones[m + 1]! * at[1] + bones[m + 2]! * at[2] + bones[m + 3]!) * share;
            n[r]! += (bones[m]! * facing[0] + bones[m + 1]! * facing[1] + bones[m + 2]! * facing[2]) * share;
          }
        }
        const l = Math.hypot(...n) || 1;
        position.setXYZ(i, p[0] / total, p[1] / total, p[2] / total);
        normal.setXYZ(i, n[0] / l, n[1] / l, n[2] / l);
      });
      position.needsUpdate = normal.needsUpdate = true;
    },
  };
}
