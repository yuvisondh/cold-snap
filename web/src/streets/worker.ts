import cityUrl from "../../../data/city/streets.json?url";
import treesUrl from "../../../data/city/trees.json?url";
import { halves, type CityStreets, type Frame, type MappedStreets, type Tracks } from "./heights";
import { Maker, type Plan } from "./maker";
import type { Look, Packed } from "./shape";
import { Tiles, type Door } from "./tiles";

export type Ask =
  | { start: { frame: Frame; grid: Float32Array<ArrayBuffer>; perMetre: number } }
  /** What the page misses right now, most urgent first. Replaces what was asked before. */
  | { tiles: [number, number][]; chunks: string[] };
export type Answer =
  | { plan: Plan }
  /** Whole numbers for the processor, half floats for the graphics card. */
  | { tile: [number, number]; numbers: Int16Array<ArrayBuffer>; floats: Uint16Array<ArrayBuffer> }
  | { chunk: string; near: boolean; parts: [Look, Packed][] }
  | { problem: string };

const post = (answer: Answer, move: ArrayBufferLike[] = []) => (self as unknown as Worker).postMessage(answer, move as ArrayBuffer[]);

/** Starts with the page, long before the page needs it. */
const ready = (async () => {
  const optional = import.meta.glob("../../../data/osm/{streets,rail,openings}.json", { query: "?url", import: "default", eager: true }) as Record<string, string>;
  const load = <T>(url: string) => fetch(url).then((r) => r.json() as Promise<T>);
  const [city, mapped, tracks, trees, openings] = await Promise.all([
    load<CityStreets>(cityUrl), load<MappedStreets>(optional["../../../data/osm/streets.json"]!), load<Tracks>(optional["../../../data/osm/rail.json"]!),
    load<{ kinds: string[]; rows: [x: number, z: number, kind: number, height: number, crown: number, trunk: number][] }>(treesUrl),
    load<(Door & { kind: string })[]>(optional["../../../data/osm/openings.json"]!),
  ]);
  const evergreen = trees.kinds.map((kind) => /spruce|pine/.test(kind));
  const stems = [
    // Below an evergreen the branches keep the snow off the ground.
    ...trees.rows.map(([x, z, kind, , crown, trunk]): [number, number, number] => [x, z, evergreen[kind] ? crown * 0.5 : trunk + 0.6]),
    ...[...city.lamps, ...mapped.lamps, ...city.signs].map(([x, z]): [number, number, number] => [x, z, 0.6]),
  ];
  const tiles = new Tiles(city, mapped, tracks, stems, openings.filter((o) => o.kind === "door"));
  return { city, mapped, tiles, rough: tiles.rough() };
})();

const half = halves();
let maker: Maker | null = null;
let tiles: [number, number][] = [];
let chunks: string[] = [];
let busy = false;

self.onmessage = ({ data }: MessageEvent<Ask>) => {
  answer(data).catch((e: unknown) => post({ problem: `Streets worker: ${e instanceof Error ? e.stack : String(e)}` }));
};

async function answer(data: Ask): Promise<void> {
  if ("start" in data) {
    const { city, mapped, tiles: map, rough } = await ready;
    maker = new Maker(city, mapped, map, data.start.frame, data.start.grid, data.start.perMetre);
    post({ plan: maker.plan(rough) });
  } else ({ tiles, chunks } = data);
  if (maker && !busy) await work(maker);
}

/** One job at a time, listening for newer wishes in between. */
async function work(maker: Maker): Promise<void> {
  busy = true;
  try {
    while (job(maker)) await pause();
  } finally {
    busy = false;
  }
}

/** Makes the next thing on the list; false when there is nothing left. */
function job(maker: Maker): boolean {
  const tile = tiles.shift();
  if (tile) {
    const numbers = maker.heights.tile(...tile)!.slice();
    const floats = Uint16Array.from(numbers, (v) => half[v + 32768]!);
    post({ tile, numbers, floats }, [numbers.buffer, floats.buffer]);
    return true;
  }
  const chunk = chunks.shift();
  if (!chunk) return false;
  const near = chunk.endsWith("+");
  const name = chunk.replace("+", "");
  const parts = maker.chunk(name, near);
  post({ chunk: name, near, parts }, parts.flatMap(([, p]) => Object.values(p).map((list) => (list as Uint8Array).buffer)));
  return true;
}

const channel = new MessageChannel();
const pause = () => new Promise<void>((done) => {
  channel.port1.onmessage = () => done();
  channel.port2.postMessage(0);
});
