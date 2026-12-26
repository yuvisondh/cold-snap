import buildingsUrl from "../../../data/city/buildings.json?url";
import surfacesUrl from "../../../data/city/surfaces.json?url";
import streetsUrl from "../../../data/city/streets.json?url";
import terrainUrl from "../../../data/city/terrain.bin?url";
import groundUrl from "../../../data/osm/ground.json?url";
import plantingUrl from "../../../data/osm/planting.json?url";
import roadsUrl from "../../../data/osm/roads.json?url";
import courtsUrl from "../../../data/osm/surfaces.json?url";
import type { Building } from "../world/buildings";
import type { Rect } from "../world/terrain";
import { heightReader, paintMaps, type Picture } from "./maps";
import { unpackLayers, unpackLeaves } from "./textures";

/** What load.ts asks for once, and gets back in three messages: leaves, the four maps, the surface layers. */
export interface Order {
  tier: "laptop" | "phone";
  rect: Rect;
}
export type Delivery = Partial<Record<"cover" | "around" | "across" | "lanes" | "leaves" | "layers", Picture[]>>;

const send = (delivery: Delivery) =>
  postMessage(delivery, { transfer: Object.values(delivery).flatMap((sizes) => sizes.map((s) => s.data.buffer as ArrayBuffer)) });

addEventListener("message", async ({ data: { tier, rect } }: MessageEvent<Order>) => {
  // The page has just loaded the same files, so these come from the browser's cache.
  const files = Promise.all([
    ...[surfacesUrl, courtsUrl, groundUrl, plantingUrl, streetsUrl, buildingsUrl, roadsUrl].map((url) => fetch(url).then((r) => r.json())),
    fetch(terrainUrl).then((r) => r.arrayBuffer()),
  ]);
  send({ leaves: await unpackLeaves(tier) });
  const [surfaces, courts, outlines, { rounds }, { drains }, buildings, roads, heights] = await files;
  const { lanes, across, around, cover } = paintMaps([...surfaces, ...courts], { ...outlines, rounds, drains }, buildings.filter((b: Building) => b.over === undefined), heightReader(new Uint16Array(heights)), roads, rect, tier === "phone");
  send({ lanes: [lanes], across: [across], around: [around], cover: [cover] });
  send({ layers: [await unpackLayers(tier)] });
});
