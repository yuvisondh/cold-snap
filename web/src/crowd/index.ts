import { loadNav, STATION } from "../nav";
import { body, plantFeet, strideLength } from "../player";
import { stops } from "../transit";
import { Group } from "three/webgpu";
import { seeded } from "../world/random";
import { shared } from "../world/shared";
import type { Module, World } from "../world/world";
import { Animals } from "./animals";
import { follow } from "./avatar";
import { lineUp } from "./board";
import { Breath } from "./breath";
import { calgary } from "./schedule";
import { Clutter } from "./clutter";
import { chooseColours, chooseFigures, seasonFor, Wardrobe, type Season } from "./figures";
import { offerGhost } from "./ghost";
import { Library, SLOTS } from "./library";
import { Marks } from "./marks";
import { Motion } from "./motion";
import { makePose } from "./people";
import { CrowdRenderer, type Actor } from "./renderer";
import { Riders } from "./riders";
import { Crowd, type Cast, type Scene } from "./sim";
import { visitorColours, visitorFigure, visitorSeed } from "./visitor";
import { Ways } from "./ways";

export { ghostFigure, strideMetres, type GhostFigure } from "./ghost";

/** Most people at once, how far around the visitor they live, and how many different figures they are made from. */
const SIZE = {
  laptop: { most: 250, reach: 130, figures: 64 },
  phone: { most: 60, reach: 70, figures: 32 },
};
/** People further than this may appear in plain view: they are a few pixels tall. */
const FAR = 110;

export async function create(world: World): Promise<Module> {
  const laptop = world.tier === "laptop";
  const [library, motion, nav] = await Promise.all([Library.load(laptop ? 512 : 256, laptop), Motion.load(import.meta.env.BASE_URL), loadNav()]);
  const options = new URLSearchParams(location.search).get("people")?.split(",") ?? [];
  if (options[0] === "line") {
    const board = lineUp(world, library, motion, options);
    Object.assign(window, { crowd: board.renderer });
    return { objects: [...board.renderer.objects, ...board.marks.meshes], update: board.update };
  }

  const { most, reach, figures } = SIZE[world.tier];
  // Friends arrive together and passengers all at once, so there are a few places to spare. The last line is the visitor's.
  const places = most + 24;
  const rows = places + 1;
  const random = seeded(Math.floor(Math.random() * 1e9));
  let season: Season = seasonFor(world.weather.feelsLike);
  const rains = () => world.weather.precipitation === "rain" && world.weather.intensity > 0.05;
  let rain = rains();
  const people = Math.floor(random() * 1e9);
  const visitor = visitorSeed();
  const dressFor = (season: Season) => {
    // The last figure is the visitor's.
    const made = new Wardrobe(library, [...chooseFigures(library, season, figures, people, rain), visitorFigure(library, season, visitor, rain)], laptop);
    if (library.detailed) made.compose(0);
    return made;
  };
  let wardrobe = dressFor(season);
  const renderer = new CrowdRenderer(world, library, motion, wardrobe, rows);
  const colours = renderer.colours.image.data as unknown as Float32Array;
  const cast = (): Cast => ({
    figures: wardrobe.figures.slice(0, -1),
    clip: (sex, name) => motion.clip(sex, name),
    landingOf: (clip) => motion.landingOf(clip),
    dress: (person) => {
      chooseColours(person.figure, random, colours, person.row * SLOTS.length * 4);
      renderer.recolour();
      renderer.jumped(person);
    },
  });

  const station = nav.entrances(STATION)[0];
  const goals = [...world.places.map(({ id, use, x, z }) => ({ id, use: use as string, x, z })), ...(station ? [{ id: STATION, use: "station", x: station.x, z: station.z }] : [])];
  const clutter = new Clutter(world.clutter, (x, z) => world.ground.kindAt(x, z));
  clutter.grown();
  const ground = { kindAt: clutter.kindAt, near: clutter.near, heightAt: (x: number, z: number) => world.heightAt(x, z), snowAt: (x: number, z: number) => world.snowAt(x, z), posts: world.posts, seats: world.seats };
  const crowd = new Crowd(new Ways(nav, ground.kindAt, goals.map((p) => p.id)), goals, ground, cast(), places, random);
  const riders = new Riders(crowd, ground, stops.filter((s) => s.kind === "bus" && s.campus), laptop);

  const self: Actor = { row: places, figure: wardrobe.figures[0]!, pose: makePose(motion.clip("m", "breathe"), () => 0.5), shown: true, seed: 0.5 };
  self.finish = (out, at) => plantFeet(self.pose, out, at, (bone, into) => motion.jointAt(self.figure.sex, bone, out, at, into));
  const dressSelf = () => {
    self.figure = wardrobe.figures.at(-1)!;
    self.pose = makePose(motion.clip(self.figure.sex, "breathe"), () => 0.5);
    visitorColours(self.figure, visitor, colours, self.row * SLOTS.length * 4);
    renderer.recolour();
    renderer.jumped(self);
  };
  dressSelf();
  const everybody: Actor[] = [];
  const runner = wardrobe.figures.find((f) => f.sex === "m" && !f.bag && !f.umbrella) ?? wardrobe.figures[0]!;
  offerGhost({ library, motion, outline: wardrobe.outline(runner) });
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
  const scene: Scene = { time: 0, weather: world.weather, x: 0, z: 0, reach, most, hidden, player: null, traffic: world.traffic };
  const animals = await Animals.load(world, random);
  /** Where people are that an animal may notice. */
  const near: { x: number; z: number }[] = [];
  const breath = new Breath(world);
  const marks = new Marks(world, motion);
  Object.assign(window, { crowd: { renderer, crowd, animals, marks, breath, self } });

  return {
    // One group, so that all of it can be hidden at once to see what it costs.
    objects: [new Group().add(...renderer.objects, ...animals.meshes, ...marks.meshes, breath.mesh)],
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
      scene.traffic = world.traffic;
      scene.player = height < 30 ? world.player : null;
      const next = seasonFor(world.weather.feelsLike);
      if (next !== season || rains() !== rain) {
        const same = next === season;
        season = next;
        rain = rains();
        wardrobe = dressFor(season);
        renderer.wear(wardrobe);
        crowd.recast(cast(), same);
        dressSelf();
      }
      renderer.snowing.value = world.weather.precipitation === "snow" ? world.weather.intensity : 0;
      dt = Math.min(dt, 0.1);
      if (clutter.grown()) crowd.makeWay();
      riders.update(scene, world.platform, world.doors);
      crowd.update(dt, scene);
      world.walkers = crowd.walkers;

      follow(self.pose, body, strideLength(body.speed), motion, dt);
      self.shown = body.visible;
      body.drawn = true;
      everybody.length = 0;
      everybody.push(self);
      for (const p of crowd.people) everybody.push(p);
      renderer.update(everybody);
      marks.update(dt, renderer);
      breath.update(dt, self, crowd.people);

      const { x, z } = height < 30 ? world.player : camera.position;
      const { temperature, snowDepth, precipitation } = world.weather;
      near.length = 0;
      near.push(world.player);
      for (const { pose } of crowd.people) if (Math.abs(pose.x - x) < 90 && Math.abs(pose.z - z) < 90) near.push(pose);
      animals.update(dt, { x, z, hidden, people: near, month: calgary(world.time).month, day: shared.night.value < 0.5, temperature, snowDepth, rain: precipitation === "rain" });
    },
  };
}
