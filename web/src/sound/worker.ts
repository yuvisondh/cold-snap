import indoorUrl from "../../../data/osm/indoor.json?url";
import roadsUrl from "../../../data/osm/roads.json?url";
import treesUrl from "../../../data/city/trees.json?url";
import type { Rect } from "../world/terrain";
import { survey, type Fixed } from "./around";
import { cook, recorded } from "./recipes";
import { open, type Cuts } from "./recorded";
import recordedUrl from "./recorded.bin?url";

/** Makes the sounds the page asks for by name, one after the other, and a map of what is where for an area. */
export type Ask = string | Rect;
export type Answer = { name: string; sounds: Float32Array[] } | { fixed: Fixed };

const post = (answer: Answer, move: ArrayBufferLike[] = []) => (self as unknown as Worker).postMessage(answer, move as ArrayBuffer[]);
const load = (url: string) => fetch(url).then((r) => r.json());

let cuts: Promise<Cuts | undefined> | undefined;
/** Loaded when the first sound asks for it. Without it everything is made in code. */
const recordings = () => (cuts ??= fetch(recordedUrl).then(async (r) => (r.ok ? open(new Int8Array(await r.arrayBuffer())) : undefined)).catch(() => undefined));

self.addEventListener("message", ({ data }: MessageEvent<Ask>) => {
  if (typeof data === "string") {
    const make = (from?: Cuts) => {
      const sounds = cook(data, from);
      post({ name: data, sounds }, sounds.map((s) => s.buffer));
    };
    return void (recorded(data) ? recordings().then(make) : make());
  }
  void Promise.all([load(treesUrl), load(indoorUrl), load(roadsUrl)]).then(([trees, indoor, roads]) => post({ fixed: survey({ trees, indoor, roads }, data) }));
});
