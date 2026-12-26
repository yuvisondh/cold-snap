import type { World } from "../world/world";
import { seeded } from "../world/random";
import { chooseColours, chooseFigures, Wardrobe, type Season } from "./figures";
import { SLOTS, type Library } from "./library";
import type { ClipName, Motion } from "./motion";
import { CrowdRenderer, type Actor } from "./renderer";
import { makePose } from "./people";

/**
 * A line-up for pictures and measurements: ?people=line,<season>,<clip>,<spacing>,<columns>
 * People stand in rows in front of the camera, facing it.
 */
export function lineUp(world: World, library: Library, motion: Motion, options: string[]): { renderer: CrowdRenderer; update: (dt: number) => void } {
  const [, season = "cold", clip = "idle", spacing = "1.1", columns = "10", turn = "0", count = "60"] = options;
  const random = seeded(7);
  const wardrobe = new Wardrobe(library, chooseFigures(library, season as Season, world.tier === "laptop" ? 64 : 32, random), world.tier === "laptop");
  const renderer = new CrowdRenderer(world, library, motion, wardrobe, 256);
  const actors: Actor[] = [];
  const colours = renderer.colours.image.data as unknown as Float32Array;
  for (let i = 0; i < Number(count); i++) {
    const figure = wardrobe.figures[i % wardrobe.figures.length]!;
    chooseColours(figure, random, colours, i * SLOTS.length * 4);
    const pose = makePose(motion.clip(figure.sex, clip as ClipName), random);
    actors.push({ row: i, figure, pose, shown: true, seed: random() });
  }
  renderer.recolour();
  void library.loadDetail().then(() => wardrobe.compose(0));
  let clock = 0;
  return {
    renderer,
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
        a.pose.y = world.heightAt(a.pose.x, a.pose.z);
        a.pose.heading = heading + Number(turn);
        a.pose.phase = a.seed + clock / a.pose.clip.seconds;
      });
      renderer.update(actors);
    },
  };
}
