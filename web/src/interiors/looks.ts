import type { Surface } from "./build";

/** What a building's corridors are made of. Our own guesses from the age and character of each building. */
export interface Look {
  floor: Surface;
  wall: Surface;
  /** Lower part of the walls, up to `split` metres. */
  lower?: Surface;
  split?: number;
  /** A stripe of paint right above the lower part, or at rail height. */
  band?: number;
  base: number;
  ceiling: "tiles" | "slab" | "wood";
  /** Colour of the lamps, and their strength against the usual. */
  lamp: (typeof LAMPS)[number];
  bright: number;
  door: number;
  accent: number;
  /** How often things stand along the walls, from the words in dress.ts. */
  walls: string;
  /** The same under windows. */
  sills: string;
}

/** Colours of lamps. Surfaces know them by their number here. */
export const LAMPS = [0xffe9c9, 0xfff4e2, 0xeef4ff, 0xfff9f0] as const;
const [WARM, NEUTRAL, COOL, WHITE] = LAMPS;

/** Concrete and block buildings of the sixties and seventies. */
const OLD: Look = {
  floor: ["terrazzo", 0xb4ab9c], wall: ["paint", 0xd9d2c0], base: 0x3b3a38, ceiling: "tiles", lamp: NEUTRAL, bright: 1,
  door: 0x8a5f3c, accent: 0xa3322b, walls: "door door board poster locker bench door clock fountain safety bins", sills: "radiator radiator bench radiator",
};
/** Bright buildings since 2000. */
const NEW: Look = {
  floor: ["terrazzo", 0xc9c6bf], wall: ["paint", 0xeceae4], base: 0x8f9296, ceiling: "tiles", lamp: WHITE, bright: 1.15,
  door: 0xc49a68, accent: 0xb3262e, walls: "glass screen door bench glass board safety door fountain clock bins", sills: "ledge radiator bench ledge",
};

const LOOKS: Record<string, Look> = {
  // Student centre: colourful, busy, posters everywhere.
  MSC: { ...OLD, floor: ["terrazzo", 0xc2b7a4], wall: ["paint", 0xe4dccb], lower: ["paint", 0xc0392f], split: 1.05, lamp: WARM, bright: 1.05, door: 0x2f5d7c, accent: 0xe0a526,
    walls: "board glass poster vending glass mural bench clock board glass bins safety fountain door", sills: "ledge bench ledge radiator" },
  MH: { ...OLD, floor: ["terrazzo", 0xbfb3a0], wall: ["brick", 0xa2694c], lamp: WARM, door: 0x3c4a52, accent: 0xe0a526, walls: "poster board door bench glass poster safety vending clock bins", sills: "ledge bench radiator" },
  // Red-brown brick, brown tile.
  ST: { ...OLD, floor: ["floortile", 0x8f6d55], wall: ["brick", 0x9d6146], base: 0x2e2622, lamp: WARM, bright: 1.2, door: 0x5b3a26, walls: "arch board clock arch door poster bench bins safety fountain", sills: "bench radiator bench" },
  SS: { ...OLD, wall: ["paint", 0xddd6c2], lower: ["paint", 0x5f8f86], split: 1.2, door: 0xa06a3e, accent: 0x5f8f86, walls: "door board frog door poster locker door clock bench safety fountain bins" },
  // Pale green and blue glass outside, wood within.
  ICT: { ...NEW, floor: ["terrazzo", 0xb9c0ba], wall: ["paint", 0xf0ede3], lower: ["wood", 0xb98a58], split: 1.0, accent: 0x2f8f8a, band: 0x2f8f8a, walls: "door board glass door screen poster bench door safety board clock bins fountain" },
  // Black and white panels with red rails outside.
  CCIT: { ...NEW, floor: ["terrazzo", 0xc0b5a4], wall: ["paint", 0xefeae0], lower: ["paint", 0x4d6675], split: 1.05, accent: 0xa8372c, band: 0xa8372c, walls: "door board door screen glass door poster bench safety door board clock fountain bins" },
  ES: { ...OLD, wall: ["concrete", 0xbfb6a6], floor: ["terrazzo", 0xa89c8a], accent: 0x8a6d3b, walls: "case door board case clock door poster bench safety fountain bins", sills: "ledge radiator bench" },
  TFDL: { ...NEW, floor: ["carpet", 0x4b5661], wall: ["paint", 0xf1efe9], accent: 0xd0502f, bright: 1.2, walls: "glass screen glass bench door safety glass fountain bins", sills: "ledge ledge bench" },
  HNSC: { ...NEW, floor: ["terrazzo", 0xc6b89f], wall: ["paint", 0xf2ecdf], lower: ["wood", 0xc09a6a], split: 1.1, accent: 0xd8a024, band: 0x2c4a7c, walls: "glass screen bench board glass safety door bench bins clock fountain" },
  MT: { ...NEW, floor: ["terrazzo", 0xd0c9bc], lower: ["wood", 0xc4a070], split: 1.1, accent: 0xd0502f },
  // Teaching blocks around the science court. Science A has strips of coloured glass on its front.
  SA: { ...OLD, floor: ["terrazzo", 0xb7a98f], wall: ["paint", 0xe8dfca], lower: ["paint", 0x4e8088], split: 1.1, band: 0xd9822f, accent: 0x4e8088, door: 0x9a6a3e, walls: "door board door locker poster door case bench door clock safety fountain bins" },
  SB: { ...OLD, floor: ["terrazzo", 0xbda590], wall: ["paint", 0xeadfcd], lower: ["paint", 0xa65f45], split: 1.1, band: 0x5a3a2c, accent: 0xa65f45, walls: "door board door case door poster locker bench clock door safety fountain bins" },
  MS: { ...OLD, floor: ["terrazzo", 0xb2ab97], wall: ["paint", 0xe9e2cf], lower: ["paint", 0xc99a45], split: 1.05, band: 0x2f6078, accent: 0x2f6078, walls: "door board poster door locker door board bench clock safety fountain bins" },
  BI: { ...OLD, floor: ["terrazzo", 0xa3a58e], wall: ["paint", 0xe2dfca], lower: ["paint", 0x66875c], split: 1.1, band: 0x34492f, accent: 0x66875c, walls: "case door board door case poster door plant bench clock safety fountain bins" },
  // Pink stone and teal windows.
  PF: { ...OLD, floor: ["terrazzo", 0xc3b2a2], wall: ["paint", 0xeee4d6], lower: ["paint", 0xc18f7b], split: 1.05, band: 0x2f7d7c, accent: 0x2f7d7c, lamp: WARM },
  MFH: { ...OLD, floor: ["terrazzo", 0xbfb2a0], wall: ["paint", 0xebe2d0], band: 0x2f7d7c, accent: 0x2f7d7c, lamp: WARM },
  RT: { ...OLD, floor: ["carpet", 0x5a2f33], wall: ["paint", 0xd8c9b0], lower: ["wood", 0x6b4630], split: 1.2, accent: 0x7a2f36, lamp: WARM, bright: 0.9, walls: "poster poster door mural bench poster door clock safety" },
  // Residences.
  DC: { ...OLD, floor: ["terrazzo", 0xb5a58a], wall: ["paint", 0xe8dcc4], lower: ["paint", 0x7c8a55], split: 1.1, band: 0xd9a441, accent: 0x7c8a55, lamp: WARM, walls: "poster board door bench vending door poster door clock safety bins" },
  RC: { ...OLD, floor: ["terrazzo", 0xb7a68e], wall: ["paint", 0xe8dcc4], lower: ["paint", 0xb5683c], split: 1.1, accent: 0xb5683c, lamp: WARM },
  IH: { ...NEW, floor: ["terrazzo", 0xcbbfae], wall: ["paint", 0xf0e8da], band: 0xe08a2c, accent: 0xe08a2c, lamp: WARM },
  AD: { ...OLD, wall: ["paint", 0xe6e0d2], lower: ["wood", 0x7d5436], split: 1.1, lamp: WARM, walls: "door plant door board door clock bench safety" },
  EDC: { ...OLD, wall: ["concrete", 0xb9b1a3], lower: ["paint", 0xd49a3a], split: 1.0, accent: 0xd49a3a },
  EDT: { ...OLD, wall: ["concrete", 0xb7afa2], accent: 0xd49a3a },
  SH: { ...NEW, wall: ["paint", 0xe9e2d4], lower: ["wood", 0x8a5b38], split: 1.1, lamp: WARM },
  MTH: { ...NEW, floor: ["terrazzo", 0xd3cfc6], lower: ["wood", 0xc9a273], split: 2.1, accent: 0x9c1f2b },
  CHC: { ...OLD, ceiling: "wood", lamp: WARM, lower: ["brick", 0x9a6248], split: 1.1 },
  CHF: { ...OLD, ceiling: "wood", lamp: WARM, lower: ["brick", 0x9a6248], split: 1.1 },
  KNA: { ...OLD, wall: ["paint", 0xe2dfd6], lower: ["paint", 0xb3262e], split: 1.2, floor: ["terrazzo", 0x9ea3a4], lamp: COOL, door: 0x4a4f55, walls: "locker poster door locker vending board locker fountain bins" },
  KNB: { ...OLD, wall: ["paint", 0xe2dfd6], lower: ["paint", 0xb3262e], split: 1.2, floor: ["terrazzo", 0x9ea3a4], lamp: COOL, door: 0x4a4f55, walls: "locker poster door locker case board locker fountain bins" },
  OO: { ...OLD, wall: ["concrete", 0xc3bdb2], lower: ["paint", 0x2f5fa8], split: 1.1, floor: ["terrazzo", 0x54585c], lamp: COOL, accent: 0x6b3fa0, door: 0x2f5fa8, walls: "poster bench locker case vending bins" },
  EEEL: { ...NEW, wall: ["paint", 0xf0efe6], band: 0x6f9e36, accent: 0x5e4390 },
};
LOOKS.CHD = LOOKS.CHE = LOOKS.CHC!;
// Sand-coloured stone with yellow panels outside.
for (const id of ["ENA", "ENB", "ENC", "END", "ENE", "ENF", "ENG"]) {
  LOOKS[id] = { ...OLD, floor: ["terrazzo", 0xbba98c], wall: ["paint", 0xe9e0cb], lower: ["paint", 0x3f6a8c], split: 1.1, band: 0xe0ae35, accent: 0x3f6a8c, walls: "door locker door board locker door poster fountain bins vending" };
}
/** Service tunnels and joints that belong to no building. */
const TUNNEL: Look = { ...OLD, wall: ["paint", 0xcfcabc], lower: ["paint", 0x7d8a86], split: 1.2, floor: ["concrete", 0x8d8880], ceiling: "slab", bright: 0.85, walls: "" };

/** Enclosed bridges between buildings, after a photo of one of them: dark posts and beams, a ceiling of wood strips. */
export const BRIDGE: Look = { ...OLD, floor: ["floortile", 0x8a5140], wall: ["paint", 0xd8cfba], ceiling: "wood", lamp: WARM, bright: 1.1, accent: 0x4a3226, walls: "", sills: "" };

export function lookOf(place: string | null): Look {
  return place === null ? TUNNEL : LOOKS[place] ?? OLD;
}
