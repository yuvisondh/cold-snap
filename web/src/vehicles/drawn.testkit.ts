import { readFileSync } from "node:fs";
import frame from "../../../data/city/terrain.json";
import { gridOf, type CityStreets, type MappedStreets, type Tracks } from "../streets/heights";
import { Maker } from "../streets/maker";
import { Tiles } from "../streets/tiles";
import { Terrain } from "../world/terrain";
import { onDeck } from "./overpass";

/** The ground under wheels as the page has it, without a browser: road level, curbs, gutters and lumps, not the bare survey. */
const url = (path: string) => new URL(`../../../data/${path}`, import.meta.url);
const read = <T>(path: string): T => JSON.parse(readFileSync(url(path), "utf8"));
const bytes = readFileSync(url("city/terrain.bin"));
export const terrain = new Terrain(new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
export const city = read<CityStreets>("city/streets.json");
const mapped = read<MappedStreets>("osm/streets.json");
const { heights } = new Maker(city, mapped, new Tiles(city, mapped, read<Tracks>("osm/rail.json")), frame, gridOf(terrain, frame), 4);
export const drawn = heights.heightAt;

/** What roads and roads over the bridge get on the page once the camera is near. */
const survey = (x: number, z: number) => terrain.heightAt(x, z);
export const ground = { rough: survey, exact: drawn };
export const bridge = { rough: onDeck(survey), exact: onDeck(survey, drawn) };
/** Whether a place is on the bridge rather than on the ground. */
export const bridged = (x: number, z: number) => onDeck(survey, () => null)(x, z) !== null;
