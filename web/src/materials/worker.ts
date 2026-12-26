import buildingsUrl from "../../../data/city/buildings.json?url";
import surfacesUrl from "../../../data/city/surfaces.json?url";
import terrainUrl from "../../../data/city/terrain.bin?url";
import roadsUrl from "../../../data/osm/roads.json?url";
import type { Rect } from "../world/terrain";
import { heightReader, paintMaps, type Picture } from "./maps";
import { unpackAll } from "./textures";

/** What load.ts asks for once, and gets back in two messages: the four maps, then the pictures from the files. */
export interface Order {
  tier: "laptop" | "phone";
  rect: Rect;
}
export type Delivery = Partial<Record<"cover" | "around" | "across" | "lanes" | "leaves" | "layers", Picture[]>>;

const send = (delivery: Delivery) =>
  postMessage(delivery, { transfer: Object.values(delivery).flatMap((sizes) => sizes.map((s) => s.data.buffer as ArrayBuffer)) });

addEventListener("message", async ({ data: { tier, rect } }: MessageEvent<Order>) => {
  // The page has just loaded the same files, so these come from the browser's cache.
  const [surfaces, buildings, roads, heights] = await Promise.all([
    ...[surfacesUrl, buildingsUrl, roadsUrl].map((url) => fetch(url).then((r) => r.json())),
    fetch(terrainUrl).then((r) => r.arrayBuffer()),
  ]);
  const { lanes, across, around, cover } = paintMaps(surfaces, buildings, heightReader(new Uint16Array(heights)), roads, rect, tier === "phone");
  send({ lanes: [lanes], across: [across], around: [around], cover: [cover] });
  const { leaves, layers } = await unpackAll(tier);
  send({ leaves, layers: [layers] });
});
