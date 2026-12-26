import frame from "../../../data/city/terrain.json";
import gridUrl from "../../../data/city/terrain.bin?url";
import cityUrl from "../../../data/city/dressing.json?url";
import { gridOf, type MappedStreets } from "../streets/heights";
import type { Look, Packed } from "../streets/shape";
import { Terrain } from "../world/terrain";
import { Maker, type Dressing, type Level, type Plan } from "./maker";

/** Squares the page misses right now, most urgent first: "col,row,level". Replaces what was asked before. */
export type Ask = string[];
export type Answer =
  | { plan: Plan }
  | { chunk: string; level: Level; parts: [Look, Packed][] }
  | { problem: string };

const post = (answer: Answer, move: ArrayBufferLike[] = []) => (self as unknown as Worker).postMessage(answer, move as ArrayBuffer[]);

const load = async <T>(url: string) => (await fetch(url)).json() as Promise<T>;
const optional = import.meta.glob("../../../data/osm/{streets,dressing}.json", { query: "?url", import: "default", eager: true }) as Record<string, string>;

/** Starts with the page, long before the page needs it. */
const ready = (async () => {
  const [grid, city, mapped, osm] = await Promise.all([
    fetch(gridUrl).then((r) => r.arrayBuffer()), load<Dressing>(cityUrl),
    load<MappedStreets>(optional["../../../data/osm/streets.json"]!), load<Dressing>(optional["../../../data/osm/dressing.json"]!),
  ]);
  const maker = new Maker([city, osm], mapped, frame, gridOf(new Terrain(new Uint16Array(grid)), frame));
  post({ plan: maker.plan() });
  return maker;
})();
const failed = (e: unknown) => post({ problem: `Dressing worker: ${e instanceof Error ? e.stack : String(e)}` });
ready.catch(failed);

let wishes: Ask = [];
let busy = false;

self.onmessage = ({ data }: MessageEvent<Ask>) => {
  wishes = data;
  if (!busy) work().catch(failed);
};

/** One square at a time, listening for newer wishes in between. */
async function work(): Promise<void> {
  busy = true;
  try {
    const maker = await ready;
    for (let wish = wishes.shift(); wish; wish = wishes.shift()) {
      const [col, row, level] = wish.split(",") as [string, string, string];
      const chunk = `${col},${row}`;
      const parts = maker.chunk(chunk, Number(level) as Level);
      post({ chunk, level: Number(level) as Level, parts }, parts.flatMap(([, p]) => Object.values(p).map((list) => (list as Uint8Array).buffer)));
      await pause();
    }
  } finally {
    busy = false;
  }
}

const channel = new MessageChannel();
const pause = () => new Promise<void>((done) => {
  channel.port1.onmessage = () => done();
  channel.port2.postMessage(0);
});
