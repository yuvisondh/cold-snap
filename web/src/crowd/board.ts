import type { World } from "../world/world";
import { seeded } from "../world/random";
import { chooseColours, chooseFigures, Wardrobe, type Season } from "./figures";
import { SLOTS, type Library } from "./library";
import type { ClipName, Motion } from "./motion";
import { Marks } from "./marks";
import { CrowdRenderer, type Actor } from "./renderer";
import { makePose } from "./people";

/**
 * A line-up for pictures and measurements: ?people=line,<season>,<clip>[.<arms>],<spacing>,<columns>,<turn>,<count>,<short steps>
 * People stand in rows in front of the camera, facing it.
 */
export function lineUp(world: World, library: Library, motion: Motion, options: string[]): { renderer: CrowdRenderer; marks: Marks; update: (dt: number) => void } {
  const [, season = "cold", clip = "idle", spacing = "1.1", columns = "10", turn = "0", count = "60", short = "0"] = options;
  const [legs, arms] = clip.split(".") as [ClipName, ClipName?];
  const random = seeded(7);
  const wardrobe = new Wardrobe(library, chooseFigures(library, season as Season, world.tier === "laptop" ? 64 : 32, 7, options.includes("rain")), world.tier === "laptop");
  const renderer = new CrowdRenderer(world, library, motion, wardrobe, 256);
  const marks = new Marks(world, motion);
  const actors: Actor[] = [];
  const colours = renderer.colours.image.data as unknown as Float32Array;
  for (let i = 0; i < Number(count); i++) {
    const figure = wardrobe.figures[i % wardrobe.figures.length]!;
    chooseColours(figure, random, colours, i * SLOTS.length * 4);
    const pose = makePose(motion.clip(figure.sex, legs), random);
    pose.short = Number(short);
    if (arms) Object.assign(pose, { upper: motion.clip(figure.sex, arms), upperShare: 0.96 });
    actors.push({ row: i, figure, pose, shown: true, seed: random() });
  }
  renderer.recolour();
  // Phones have no room for the fine shapes.
  if (world.tier === "laptop") void library.loadDetail().then(() => wardrobe.compose(0));
  let clock = 0;
  return {
    renderer, marks,
    update(dt) {
      clock += dt;
      const { camera } = world;
      const e = camera.matrixWorld.elements;
      const [fx, fz] = [-e[8]!, -e[10]!];
      const l = Math.hypot(fx, fz);
      const heading = (Math.atan2(-fx, fz) * 180) / Math.PI;
      actors.forEach((a, i) => {
        const across = ((i % Number(columns)) - (Number(columns) - 1) / 2) * Number(spacing);
        const ahead = 3.2 + Math.floor(i / Number(columns)) * Number(spacing) * 1.6;
        a.pose.x = camera.position.x + (fx / l) * ahead - (fz / l) * across;
        a.pose.z = camera.position.z + (fz / l) * ahead + (fx / l) * across;
        const snow = world.snowAt(a.pose.x, a.pose.z);
        a.pose.snow = Math.min(snow * 0.55, 0.15);
        a.pose.y = world.heightAt(a.pose.x, a.pose.z) + snow - a.pose.snow;
        a.pose.heading = heading + Number(turn);
        a.pose.phase = a.seed + clock / a.pose.clip.seconds;
      });
      renderer.update(actors);
      marks.update(dt, renderer);
    },
  };
}
