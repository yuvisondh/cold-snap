import { loadNav, STATION } from "../nav";
import { seeded } from "../world/random";
import type { Module, World } from "../world/world";
import { lineUp } from "./board";
import { chooseColours, chooseFigures, seasonFor, Wardrobe, type Season } from "./figures";
import { Library, SLOTS } from "./library";
import { Motion } from "./motion";
import { CrowdRenderer } from "./renderer";
import { Crowd, type Cast, type Scene } from "./sim";
import { Ways } from "./ways";

/** Most people at once, how far around the visitor they live, and how many different figures they are made from. */
const SIZE = {
  laptop: { most: 250, reach: 130, figures: 64 },
  phone: { most: 60, reach: 70, figures: 32 },
};
/** People further than this may appear in plain view: they are a few pixels tall. */
const FAR = 110;

export async function create(world: World): Promise<Module> {
  const laptop = world.tier === "laptop";
  const [library, motion, nav] = await Promise.all([Library.load(laptop ? 512 : 256), Motion.load(import.meta.env.BASE_URL), loadNav()]);
  const options = new URLSearchParams(location.search).get("people")?.split(",") ?? [];
  if (options[0] === "line") {
    const board = lineUp(world, library, motion, options);
    Object.assign(window, { crowd: board.renderer });
    return { objects: board.renderer.objects, update: board.update };
  }

  const { most, reach, figures } = SIZE[world.tier];
  const rows = most + 6;
  const random = seeded(Math.floor(Math.random() * 1e9));
  let season: Season = seasonFor(world.weather.feelsLike);
  const dressFor = (season: Season) => new Wardrobe(library, chooseFigures(library, season, figures, random), laptop);
  let wardrobe = dressFor(season);
  const renderer = new CrowdRenderer(world, library, motion, wardrobe, rows);
  const colours = renderer.colours.image.data as unknown as Float32Array;
  const cast = (): Cast => ({
    figures: wardrobe.figures,
    clip: (sex, name) => motion.clip(sex, name),
    landingOf: (clip) => motion.landingOf(clip),
    dress: (person) => {
      chooseColours(person.figure, random, colours, person.row * SLOTS.length * 4);
      renderer.recolour();
      renderer.jumped(person);
    },
  });

  const station = nav.entrances(STATION)[0];
  const places = [...world.places.map(({ id, use, x, z }) => ({ id, use: use as string, x, z })), ...(station ? [{ id: STATION, use: "station", x: station.x, z: station.z }] : [])];
  const ground = { kindAt: (x: number, z: number) => world.ground.kindAt(x, z), heightAt: (x: number, z: number) => world.heightAt(x, z), posts: world.posts };
  const crowd = new Crowd(new Ways(nav, ground.kindAt, places.map((p) => p.id)), places, ground, cast(), rows, random);
  // The finest shapes follow once the campus is on screen. Phones do without them.
  if (laptop) void library.loadDetail().then(() => wardrobe.compose(0)).catch((error: unknown) => console.error("People keep their simpler shapes", error));

  const { camera } = world;
  /** Behind the camera or too far away to be noticed. */
  const hidden = (x: number, z: number) => {
    const [dx, dz] = [x - camera.position.x, z - camera.position.z];
    const distance = Math.hypot(dx, dz);
    if (distance > FAR) return true;
    const e = camera.matrixWorld.elements;
    return distance > 6 && dx * -e[8]! + dz * -e[10]! < -2;
  };
  const scene: Scene = { time: 0, weather: world.weather, x: 0, z: 0, reach, most, hidden, player: null, traffic: [] };
  Object.assign(window, { crowd: { renderer, crowd } });

  return {
    objects: renderer.objects,
    update(dt) {
      const e = camera.matrixWorld.elements;
      // People live around the spot being looked at: ahead of the visitor, or below a camera in the air.
      const height = camera.position.y - world.heightAt(camera.position.x, camera.position.z);
      const ahead = Math.min(reach * 0.35 + Math.max(height, 0) * 1.2, 260);
      const flat = Math.hypot(e[8]!, e[10]!) || 1;
      scene.x = camera.position.x - (e[8]! / flat) * ahead * Math.min(flat * 1.5, 1);
      scene.z = camera.position.z - (e[10]! / flat) * ahead * Math.min(flat * 1.5, 1);
      scene.reach = reach + Math.min(Math.max(height - 5, 0) * 1.5, 150);
      scene.time = world.time;
      scene.weather = world.weather;
      scene.player = height < 30 ? world.player : null;
      const next = seasonFor(world.weather.feelsLike);
      if (next !== season) {
        season = next;
        wardrobe = dressFor(season);
        renderer.wear(wardrobe);
        crowd.recast(cast());
      }
      renderer.snowing.value = world.weather.precipitation === "snow" ? world.weather.intensity : 0;
      crowd.update(Math.min(dt, 0.1), scene);
      renderer.update(crowd.people);
    },
  };
}
