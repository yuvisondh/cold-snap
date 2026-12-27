import { Matrix4 } from "three/webgpu";
import { INDOORS, type Builder, type Look } from "./mesh";

/** Cabin light falls on people too; see FLOOR in train.ts. */
const LIT: Look["lamp"] = [2, 0.2];
const cloth = (tint: number): Look => ({ tint, rough: 0.95, metal: 0, open: INDOORS, lamp: LIT });
const COATS = [0x1d2230, 0x3b2c26, 0x55606a, 0x6e1f24, 0x23402f, 0x8a7a5c, 0x2a3f68, 0x111214, 0x9c9a94].map(cloth);
const SHIRTS = [0xe4e2dc, 0x9fb4c8, 0x24262c, 0xb5483c, 0x5f7f6a, 0xd9c07a, 0x33507e, 0x8d8f94, 0xc99aa6].map(cloth);
const TROUSERS = [0x1a1d24, 0x2c3850, 0x3a3631, 0x14151a].map(cloth);
const SKIN = [0xe0b394, 0xc58c68, 0x8d5a3c, 0x5c3a28, 0xefcab0].map((tint): Look => ({ tint, rough: 0.6, metal: 0, open: INDOORS, lamp: LIT }));
const HAIR = [0x1c1512, 0x3b2618, 0x6e4c2a, 0x0f0e0e, 0x8b8b88].map(cloth);
/** Hair, and in the cold also toques. */
const HEADS = [...HAIR, cloth(0x7d1f28), cloth(0x2b4a63)];

/** A simple passenger, seated or standing, seen through a window from a few metres away. The floor is y = 0, facing +z. `warm` is for summer clothes. */
export function passenger(b: Builder, x: number, y: number, z: number, turn: number, standing: boolean, random: () => number, warm: boolean): void {
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!;
  const [coat, trousers, skin, hair] = [pick(warm ? SHIRTS : COATS), pick(TROUSERS), pick(SKIN), pick(warm ? HAIR : HEADS)];
  const [sleeve, leg] = [warm ? skin : coat, warm && random() < 0.4 ? skin : trousers];
  const size = 0.94 + random() * 0.1;
  const lean = (random() - 0.5) * 0.08;
  const sides = 5;
  b.within(new Matrix4().makeRotationY(turn).setPosition(x, y, z), () => {
    const hip = standing ? 0.86 * size : 0.5;
    const back = standing ? 0 : -0.06;
    const shoulder = hip + 0.5 * size;
    b.tube([0, hip - 0.06, back], [lean * 0.5, hip + 0.28, back], 0.165, sides, coat, true, 0.185);
    b.tube([lean * 0.5, hip + 0.28, back], [lean, shoulder, back], 0.185, sides, coat, true, 0.11);
    b.tube([lean, shoulder - 0.02, back], [lean, shoulder + 0.07, back + 0.01], 0.055, 5, skin);
    // Head with hair or a toque on top.
    b.tube([lean, shoulder + 0.05, back + 0.02], [lean, shoulder + 0.17, back + 0.025], 0.07, sides, skin, true, 0.093);
    b.tube([lean, shoulder + 0.17, back + 0.015], [lean, shoulder + 0.235, back + 0.008], 0.098, sides, hair, false, 0.094);
    b.tube([lean, shoulder + 0.235, back + 0.008], [lean, shoulder + 0.29, back + 0.005], 0.094, sides, hair, true, 0.045);
    for (const side of [-1, 1]) {
      const arm: [number, number, number] = [side * 0.2 + lean, shoulder - 0.07, back];
      const elbow: [number, number, number] = [side * 0.25, hip + 0.17, back + 0.04];
      const phone = random() < 0.4;
      b.tube(arm, elbow, 0.055, 5, coat);
      b.tube(elbow, [side * (phone ? 0.06 : 0.14), hip + (phone ? 0.3 : 0.12), back + 0.24], warm ? 0.038 : 0.045, 5, sleeve, true);
      if (standing) b.tube([side * 0.09, hip, 0], [side * 0.11, 0.02, 0.02], 0.085, 5, trousers, true, 0.06);
      else {
        b.tube([side * 0.1, hip - 0.02, back], [side * 0.12, hip - 0.02, 0.36], 0.085, 5, trousers, true, 0.07);
        b.tube([side * 0.12, hip - 0.02, 0.36], [side * 0.12, 0.02, 0.4], 0.065, 5, leg, true, 0.055);
      }
    }
  });
}
