import { broadleaf, clipped, conifer, fan, reed, shrub, spray, type Broadleaf, type Conifer, type Shape, type Shrub } from "./grow";

/** Leaf atlas cells of the materials module, counted along the top row, then the bottom row. */
export const CELL = { elm: 0, aspen: 1, birch: 2, crabapple: 3, spruce: 4, pine: 5, shrub: 6, bare: 7 } as const;

export interface Kind {
  /** One shape per size, small to large. */
  shapes: Shape[];
  evergreen: boolean;
  /** Stems that are green in summer, not woody. */
  juicy?: boolean;
  /** Linear colours: old wood, young twigs, summer leaves, autumn leaves. */
  bark: number[];
  twig: number[];
  leaf: number[];
  autumn: number[];
  cell: number;
}

const rgb = (hex: number) => [16, 8, 0].map((s) => (((hex >> s) & 255) / 255) ** 2.2);

const ELM: Omit<Broadleaf, "height" | "spread" | "trunk" | "buds" | "step"> = {
  clear: 0.24, crown: (t) => (0.5 + 0.5 * Math.sin(Math.min(1, t * 1.25) * 1.57)) * Math.sqrt(Math.max(0, 1 - Math.max(0, t - 0.45) ** 2 * 3.1)),
  leader: false, limbs: 4, splay: 0.55, gnarl: 0.7, twig: 0.5, pull: -0.25, sprig: 0.52, leaves: 5600, spray: 1.2, pockets: 9,
};
const POPLAR: typeof ELM = {
  clear: 0.2, crown: (t) => Math.sin(Math.PI * (0.12 + 0.82 * t)) ** 0.7, leader: true, gnarl: 0.35, twig: 0.5, pull: 0.35, sprig: 0.48, leaves: 5600, spray: 1.1, pockets: 9,
};
const ASPEN: typeof ELM = {
  clear: 0.34, crown: (t) => Math.sin(Math.PI * (0.16 + 0.8 * t)) ** 0.8, leader: true, gnarl: 0.3, twig: 0.42, pull: 0.3, sprig: 0.44, leaves: 4300, spray: 0.85, pockets: 11,
};
const BIRCH: typeof ELM = {
  clear: 0.2, crown: (t) => Math.sin(Math.PI * (0.2 + 0.76 * t)) ** 0.8, leader: true, gnarl: 0.25, twig: 0.75, pull: -1.7, sprig: 0.44, leaves: 5200, spray: 1.15, pockets: 8, catkins: true,
};
const CRAB: typeof ELM = {
  clear: 0.2, crown: (t) => Math.sqrt(Math.max(0, 1 - (1.7 * t - 0.75) ** 2)), leader: false, limbs: 5, splay: 0.85, gnarl: 1, twig: 0.3, pull: 0.2, sprig: 0.38, leaves: 4600, spray: 0.8, pockets: 5,
};
const WILLOW: typeof ELM = {
  clear: 0.12, crown: (t) => Math.sin(Math.PI * (0.18 + 0.74 * t)) ** 0.8, leader: true, gnarl: 0.5, twig: 0.45, pull: 0.25, sprig: 0.26, leaves: 2600, spray: 0.7, pockets: 6,
};
const SPRUCE: Omit<Conifer, "height" | "spread" | "trunk"> = {
  clear: 0.035, crown: (t) => (1 - t) ** 0.64 * Math.min(1, 0.85 + t * 2) + 0.05, ring: 0.36, boughs: 7, low: -0.14, high: 0.6, sprig: 0.27, leaves: 12500, spray: 1.25, ragged: 0.35, tufts: false,
};
const PINE: typeof SPRUCE = {
  clear: 0.22, crown: (t) => Math.sin(Math.PI * Math.min(1, 0.2 + (t - 0.2) * 0.95)) ** 0.7 * 0.95 + 0.08, ring: 0.42, boughs: 6, low: 0, high: 0.75, sprig: 0.25, leaves: 7000, spray: 0.75, ragged: 0, tufts: true,
};

const broad = (form: typeof ELM, sizes: [height: number, spread: number, trunk: number, buds: number, stems?: number][], seed: number) =>
  sizes.map(([height, spread, trunk, buds, stems], i) => broadleaf(seed + i, { ...form, height, spread, trunk, buds, step: 0.2 + height * 0.013, ...(stems ? { stems } : {}) }));
const needle = (form: typeof SPRUCE, sizes: [height: number, spread: number, trunk: number][], seed: number) =>
  sizes.map(([height, spread, trunk], i) => conifer(seed + i, { ...form, height, spread, trunk, ring: form.ring * (0.62 + height * 0.03) }));
const bush = (form: Shrub, seeds: number[]) => seeds.map((seed) => shrub(seed, form));

/** Grows every kind of plant on campus. Names match `kinds` in data/city/trees.json. */
export function growAll(): Record<string, Kind> {
  // Two of each size: full ones, and slimmer ones with a few boughs missing. All are green to the ground, as on campus.
  const thin = { ...SPRUCE, crown: (t: number) => SPRUCE.crown(t) * (0.95 + 0.08 * Math.sin(t * 9 + 1)), high: 0.5, ragged: 0.32 };
  const spruces = [
    ...needle(SPRUCE, [[6, 1.9, 0.085], [11.5, 3.2, 0.16], [17.5, 4.4, 0.25]], 60),
    ...needle(thin, [[6.6, 1.75, 0.075], [12.4, 3, 0.14], [18.6, 4.1, 0.22]], 63),
  ];
  const wood = { bark: rgb(0x6f655b), twig: rgb(0x5a4a40) };
  return {
    elm: { shapes: broad(ELM, [[6.5, 2.7, 0.13, 420], [11, 4.6, 0.27, 620], [14.5, 6, 0.4, 760]], 10), evergreen: false, ...wood, leaf: rgb(0x566c36), autumn: rgb(0xd9a21c), cell: CELL.elm },
    poplar: { shapes: broad(POPLAR, [[8, 2.1, 0.13, 420], [13, 3.4, 0.24, 600], [18, 4.6, 0.36, 720]], 20), evergreen: false, bark: rgb(0x8a8172), twig: rgb(0x6d5f4c), leaf: rgb(0x4f6d38), autumn: rgb(0xe0b11f), cell: CELL.aspen },
    aspen: { shapes: broad(ASPEN, [[5.5, 1.3, 0.055, 190], [9.5, 2.1, 0.1, 280], [13, 2.9, 0.15, 400]], 30), evergreen: false, bark: rgb(0xb9b7a0), twig: rgb(0x6f6252), leaf: rgb(0x5f7c44), autumn: rgb(0xecb81a), cell: CELL.aspen },
    birch: { shapes: broad(BIRCH, [[6, 1.6, 0.07, 300], [10, 2.7, 0.14, 440, 2], [12.5, 3.4, 0.17, 540, 3]], 40), evergreen: false, bark: rgb(0xe8e4da), twig: rgb(0x64544f), leaf: rgb(0x5c7d3e), autumn: rgb(0xe3b92e), cell: CELL.birch },
    crabapple: { shapes: broad(CRAB, [[3.4, 1.6, 0.075, 330], [4.8, 2.4, 0.12, 460, 2], [6, 3, 0.15, 540]], 50), evergreen: false, bark: rgb(0x6a5a50), twig: rgb(0x55332d), leaf: rgb(0x4c6837), autumn: rgb(0xb9541e), cell: CELL.crabapple },
    spruce: { shapes: spruces, evergreen: true, bark: rgb(0x6b5a4c), twig: rgb(0x5e4836), leaf: rgb(0x4a5f43), autumn: rgb(0x4a5f43), cell: CELL.spruce },
    bluespruce: { shapes: spruces, evergreen: true, bark: rgb(0x6b5a4c), twig: rgb(0x5e4836), leaf: rgb(0x567062), autumn: rgb(0x567062), cell: CELL.spruce },
    pine: { shapes: needle(PINE, [[7, 1.8, 0.085], [11, 2.7, 0.13], [15, 3.5, 0.19]], 70), evergreen: true, bark: rgb(0x8a6a4e), twig: rgb(0x7a5c42), leaf: rgb(0x546a3c), autumn: rgb(0x546a3c), cell: CELL.pine },
    dogwood: { shapes: bush({ height: 1.7, spread: 0.95, stems: 22, splay: 0.62, pull: 0.12, radius: 0.0075, shoots: 5, sprig: 0.2, leaves: 700, spray: 0.6, bare: 0.3 }, [80, 81]), evergreen: false, bark: rgb(0x8e2a25), twig: rgb(0xa3302b), leaf: rgb(0x566e38), autumn: rgb(0x8c2f2c), cell: CELL.shrub },
    rose: { shapes: bush({ height: 1.05, spread: 0.75, stems: 18, splay: 0.8, pull: -0.35, radius: 0.0055, shoots: 5, sprig: 0.15, leaves: 700, spray: 0.42, bare: 0.18 }, [82, 83]), evergreen: false, bark: rgb(0x6b3a2c), twig: rgb(0x7d3a2e), leaf: rgb(0x506a38), autumn: rgb(0xa8481f), cell: CELL.shrub },
    hedge: { shapes: bush({ height: 1.1, spread: 0.6, stems: 24, splay: 0.42, pull: 0.1, radius: 0.0055, shoots: 7, sprig: 0.14, leaves: 1300, spray: 0.4, bare: 0.1 }, [84, 85]), evergreen: false, bark: rgb(0x554739), twig: rgb(0x5d4433), leaf: rgb(0x445c32), autumn: rgb(0x9e4527), cell: CELL.shrub },
    juniper: { shapes: bush({ height: 0.55, spread: 1, stems: 26, splay: 1.25, pull: 0.25, radius: 0.007, shoots: 6, sprig: 0.24, leaves: 1000, spray: 0.7, bare: 0.15, needles: true }, [86, 87]), evergreen: true, bark: rgb(0x6a5444), twig: rgb(0x6a5444), leaf: rgb(0x566e3c), autumn: rgb(0x566e3c), cell: CELL.spruce },
    lilac: { shapes: bush({ height: 2.3, spread: 1.15, stems: 20, splay: 0.6, pull: 0.2, radius: 0.012, shoots: 7, sprig: 0.24, leaves: 1300, spray: 0.7, bare: 0.18 }, [88, 89]), evergreen: false, bark: rgb(0x75695c), twig: rgb(0x6b5a4a), leaf: rgb(0x4d6b38), autumn: rgb(0xb89a33), cell: CELL.shrub },
    reed: { shapes: [reed(90, 1.35, 0.42), reed(91, 1.35, 0.42)], evergreen: false, juicy: true, bark: rgb(0xc9b07a), twig: rgb(0xb79c62), leaf: rgb(0x6f8038), autumn: rgb(0xc9b07a), cell: CELL.shrub },
    // Not in the data: the mapped hedges, see `hedges` in place.ts.
    clipped: { shapes: [clipped(84, 1.1, 0.55), clipped(85, 1.1, 0.55)], evergreen: false, bark: rgb(0x554739), twig: rgb(0x5d4433), leaf: rgb(0x445c32), autumn: rgb(0x9e4527), cell: CELL.shrub },
    // Nor is this one: the low shrubs at the library's glass, the silvery hedge and the thin tree on the student centre's plaza, see data/fetch_planting.py.
    willow: {
      shapes: [
        ...bush({ height: 0.8, spread: 0.62, stems: 34, splay: 0.95, pull: -0.2, radius: 0.005, shoots: 6, sprig: 0.12, leaves: 1300, spray: 0.36, bare: 0.02 }, [95, 96]),
        ...bush({ height: 2.2, spread: 1.1, stems: 38, splay: 1.1, pull: 0.5, radius: 0.009, shoots: 8, sprig: 0.17, leaves: 2400, spray: 0.55, bare: 0.02 }, [92, 93]),
        ...broad(WILLOW, [[5, 1.7, 0.05, 260]], 94),
      ],
      evergreen: false, bark: rgb(0x6f675c), twig: rgb(0x77695a), leaf: rgb(0x7b8766), autumn: rgb(0x7f8c66), cell: CELL.shrub,
    },
  };
}

/** One twig for every atlas cell, in cell order, to photograph: see `sprays` in grow.ts. */
export function growSprays(): Shape[] {
  return [
    spray(100, { length: 1.2, sprig: 0.52, shoots: 7, splay: 0.8, sprigs: 2 }),
    spray(101, { length: 1.05, sprig: 0.46, shoots: 7, splay: 0.75, sprigs: 2 }),
    spray(102, { length: 1.15, sprig: 0.44, shoots: 8, splay: 0.6, sprigs: 2 }),
    spray(103, { length: 0.8, sprig: 0.38, shoots: 6, splay: 0.8, sprigs: 2 }),
    fan(104, 1.25, 0.24),
    spray(105, { length: 0.75, sprig: 0.28, shoots: 7, splay: 0.7, sprigs: 3 }),
    spray(106, { length: 0.6, sprig: 0.26, shoots: 6, splay: 0.75, sprigs: 2 }),
    spray(107, { length: 1.15, sprig: 0, shoots: 15, splay: 0.7, sprigs: 0 }),
  ];
}
