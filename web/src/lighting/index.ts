import { Sphere, Vector3, type InstancedMesh, type Mesh } from "three/webgpu";
import { shared } from "../world/shared";
import { shownLight, type Module, type World } from "../world/world";
import { Ahead } from "./ahead";
import { Bounce } from "./bounce";
import { BOUNCED, CampusLight, DARK } from "./campus-light";
import { CampusMap } from "./campus";
import { Clouds } from "./clouds";
import { Cover } from "./cover";
import { Sky, type Daylight } from "./daylight";
import { aside } from "./gpu";
import { airLight, Beams, thickness } from "./haze";
import { Image } from "./image";
import { Lamps } from "./lamps";
import { light } from "./light";
import { Mirror } from "./mirror";
import { GroundMist } from "./mist";
import { lendModules } from "./modules";
import { Pace } from "./pace";
import { Shadows } from "./shadows";
import { SkyView } from "./sky";
import { moonAt, starTurn, sunAt } from "./sun";

/** Colours the sky calculation hands to the shaders. */
const PUBLIC = ["sunColour", "skyLight", "groundLight", "haze"] as const;
const OWN = ["clearSun", "lowCloudSun", "highCloudSun", "cloudShade"] as const;
/** Frames in which everything is brought up to date at once, at the start and after a jump in time. */
const RUSH = 12;
/** Frames drawn before anything is made ready ahead of time. The page counts as ready after 60. */
const SETTLED = 90;
/** How near a thing must be for a phone to make it ready, in metres. */
const CLOSE = 120;

/**
 * Sun, sky, clouds, shadows, bounce light, lamps, haze and the finished picture.
 * `?fx=shadows,bounce,occlusion,beams,bloom,temporal,haze,mist,mirror,ahead` switches parts off, to see and time what each one does.
 */
export async function create(world: World): Promise<Module> {
  const { renderer, scene, camera } = world;
  lendModules(renderer);
  const query = new URLSearchParams(location.search);
  const off = new Set(query.get("fx")?.split(","));
  const rich = world.tier === "laptop";
  const eye = new Vector3();

  const sky = new Sky();
  // Small pieces, one in every frame, keep the frames even. The phone paints one in every other frame.
  const pieces = rich ? 64 : 16;
  const clouds = rich ? new Clouds(1280, pieces, 40, 4) : new Clouds(512, pieces, 20, 2);
  const view = new SkyView(clouds, rich ? 512 : 256);
  const map = new CampusMap(world);
  const lamps = new Lamps(map, rich);
  const cover = new Cover(map);
  const bounce = off.has("bounce") ? null : new Bounce(map, cover, view, lamps);
  const shadows = new Shadows(
    rich
      ? { radii: [14, 60, 260], ahead: [0.55, 0.35, 0], size: 2048, order: [0, 1, 0, 2, 0, 1, 0, 1], search: 5, taps: 6 }
      : { radii: [25, 110], ahead: [0.5, 0.2], size: 1024, order: [0, -1, 0, 1, 0, -1], search: 0, taps: 0 },
    map,
    renderer.reversedDepthBuffer,
  );
  const mirror = rich && !off.has("mirror") && !off.has("temporal") ? new Mirror(view, 512, renderer.reversedDepthBuffer) : null;
  // Surfaces are flat colours until their pictures have loaded.
  void (world.material("ground") as { ready?: Promise<void> }).ready?.then(() => mirror?.renew());
  const sun = new CampusLight({ campus: map, sky: view, clouds, shadows: off.has("shadows") ? null : shadows, bounce, lamps, mirror });
  if (!off.has("haze")) scene.fogNode = airLight(view, map, rich ? clouds.noise : null);

  const temporal = rich && !off.has("temporal");
  const image = new Image({
    reversed: renderer.reversedDepthBuffer,
    temporal,
    occlusion: rich && !off.has("occlusion"),
    bloom: !off.has("bloom"),
    beams: rich && !off.has("beams") ? (depth, at) => new Beams(depth, at, clouds, shadows) : null,
    mist: rich && !off.has("mist") ? (depth, at) => new GroundMist(depth, at, map, clouds, shadows) : null,
    crossed: off.has("shadows") ? null : (place) => shadows.crossed(place),
  });
  const pace = new Pace(query.has("at") || query.has("view"), temporal ? 2 : 0);

  // A phone keeps to what is close, so that textures of things nobody walks up to never fill its memory.
  const ball = new Sphere();
  const near = (thing: Mesh) => {
    if (rich || !thing.frustumCulled) return true;
    // Many things drawn as one keep their common extent themselves.
    const extent = "boundingSphere" in thing ? (thing as InstancedMesh) : thing.geometry;
    if (!extent.boundingSphere) extent.computeBoundingSphere();
    return ball.copy(extent.boundingSphere!).applyMatrix4(thing.matrixWorld).distanceToPoint(eye) < CLOSE;
  };
  const ahead = off.has("ahead") ? null : new Ahead({
    colour: (things) => image.prepare(renderer, scene, camera, things),
    shadow: (things) => (off.has("shadows") ? [] : shadows.prepare(renderer, scene, things)),
  }, near);
  if (ahead) world.prepare = (thing) => {
    camera.getWorldPosition(eye);
    return ahead.prepare(thing);
  };

  let day: Daylight | null = null;
  let work: Generator<void, Daylight> | null = null;
  /** What the sky on screen was worked out for. */
  let madeFor = { time: 0, cover: 0, snow: 0 };
  /** How many of those frames are left. */
  let rush = 0;
  /** For how many frames without a pause the light has jumped, as while somebody drags the hour. */
  let dragged = 0;
  /** Whether the last frame had sun or moon enough for shadows. */
  let shaded = false;
  /** Where the last picture was taken from. */
  const seen = new Vector3();
  const looking = new Vector3();
  let frame = 0;
  /** When sun, moon and stars were last put in their places. */
  let placed = 0;
  let exposure = 1;

  const begin = () => {
    const { time, weather } = shownLight(world);
    madeFor = { time, cover: weather.cloudCover, snow: weather.snowDepth };
    return sky.steps(time, weather);
  };
  const apply = (next: Daylight, atOnce: boolean) => {
    day = next;
    view.load(sky);
    view.setVeil(next.skyLight.map((c) => (c / Math.PI) * 0.92));
    aside(renderer, () => map.shine(renderer, next.source.direction));
    bounce?.refresh(atOnce);
    mirror?.renew();
  };

  return {
    objects: [sun, view.mesh],

    update(dt) {
      const { time, weather } = shownLight(world);
      const away = Math.abs(time - madeFor.time);
      const changed = Math.abs(weather.cloudCover - madeFor.cover) + Math.abs(weather.snowDepth - madeFor.snow) * 4;
      if (!day || away > 4 * 60_000 || changed > 0.5) {
        rush = RUSH;
        dragged++;
        work = null;
        mirror?.restart();
        clouds.restart();
        const steps = begin();
        for (let step = steps.next(); ; step = steps.next()) if (step.done) { apply(step.value, true); break; }
      } else {
        dragged = 0;
        // The sun crosses its own width in two minutes. Half a minute between new skies is never seen.
        if (!work && (away > 25_000 || changed > 0.012)) work = begin();
        const step = work?.next();
        if (step?.done) {
          work = null;
          apply(step.value, false);
        }
      }
      if (rush > 0) rush--;
      world.settling = rush;

      // Colours glide to the newest sky.
      const ease = rush ? 1 : 1 - Math.exp(-dt / 0.6);
      const next = day!;
      const blend = (value: { r: number; g: number; b: number }, to: readonly number[]) => {
        value.r += (to[0]! - value.r) * ease;
        value.g += (to[1]! - value.g) * ease;
        value.b += (to[2]! - value.b) * ease;
      };
      for (const name of PUBLIC) blend(shared[name].value, next[name]);
      for (const name of OWN) blend(light[name].value, next[name]);
      shared.night.value += (next.night - shared.night.value) * ease;
      light.opening.value += (next.opening - light.opening.value) * ease;
      light.fill.value += (next.fill - light.fill.value) * ease;
      // Half a second moves the sun by less than anyone can see, and working out the moon leaves a lot to clean up.
      if (rush || Math.abs(time - placed) > 500) {
        placed = time;
        const [sunNow, moonNow] = [sunAt(time), moonAt(time)];
        light.sun.value.fromArray(sunNow.direction);
        light.moon.value.fromArray(moonNow.direction);
        light.moonLit.value = moonNow.lit;
        light.starTurn.value = starTurn(time);
      }
      shared.sunDirection.value.copy(next.source === next.sun ? light.sun.value : light.moon.value);

      const air = thickness(weather);
      light.haze.value = air.air;
      light.groundHaze.value = air.drift;
      light.cover.value = weather.cloudCover;
      light.arch.value += ((isChinook({ time, weather }) ? 1 : 0) - light.arch.value) * (rush ? 1 : 1 - Math.exp(-dt / 20));
      // Walking in or out of a building, the eye needs about a second to adapt.
      const { indoors, x, y, z } = world.player;
      const there = indoors ? world.indoor?.lightAt(x, y, z) : undefined;
      const { sunColour, sunDirection } = shared;
      // Sunlight that floor and walls throw back, as on the walls themselves.
      const thrown = there ? there[3] * BOUNCED * Math.max(sunDirection.value.y, 0) : 0;
      const room = there && [there[0] + sunColour.value.r * thrown, there[1] + sunColour.value.g * thrown, there[2] + sunColour.value.b * thrown, there[3]];
      light.indoor.value.set(room?.[0] ?? 0, room?.[1] ?? 0, room?.[2] ?? 0, room?.[3] ?? -1);
      const wanted = room ? indoorExposure(room, next) : next.exposure;
      exposure = rush ? wanted : exposure * (wanted / exposure) ** (1 - Math.exp(-dt / 0.9));
      clouds.drift(dt, time, weather.windFrom);
      lamps.update(world);
      camera.getWorldPosition(eye);
      view.mesh.position.copy(eye);
    },

    render() {
      frame++;
      const now = rush > 0;
      // Places of things are worked out once for the shadows and the picture together.
      scene.updateMatrixWorld();
      scene.matrixWorldAutoUpdate = false;
      if (frame === 1 && bounce) cover.draw(renderer, scene);
      // The first pictures come first.
      if (frame > SETTLED && !now) ahead?.update(scene);
      // After a cut the whole sky is painted at once, as soon as the weather has followed, because everything is lit by it.
      const whole = now && (frame < RUSH || rush === RUSH - 2 || (dragged > 0 && dragged % 4 === 0));
      // No piece in the frame before: the whole sky would take it for a sky of the same light, and keep half of the old one.
      const changed = clouds.update(renderer, whole, rush === RUSH - 1 ? 0 : now || rich ? 1 : frame % 2);
      if (changed && !now) bounce?.refresh(false);
      if (now || frame % 8 === 0) view.update(renderer);
      bounce?.update(renderer, now ? 24 : rich || frame % 2 ? 1 : 0);
      const bright = shared.sunColour.value.g > DARK;
      if (!off.has("shadows") && bright) shadows.update(renderer, scene, eye, camera.getWorldDirection(looking), shared.sunDirection.value, now || !shaded);
      shaded = bright;
      image.setScale(pace.scale(world.settings.quality));
      world.slow = pace.slow;
      // Only a real cut starts a new picture: other light, or the eye in another place. Nothing on campus moves 5 m in a frame.
      image.render(renderer, scene, camera, exposure, pace.dt, rush === RUSH - 1 || eye.distanceTo(seen) > 5, now);
      seen.copy(eye);
      if (!now) mirror?.update(renderer, scene, image.outputs, eye, pace.dt);
      scene.matrixWorldAutoUpdate = true;
    },
  };
}

/** Exposure for a room: mostly set by its own light, held back a little so that daylight outside keeps its shape. */
function indoorExposure([r, g, b, open]: readonly number[], { skyLight, exposure }: Daylight): number {
  const lit = 0.2126 * r! + 0.7152 * g! + 0.0722 * b! + skyLight[1] * open!;
  const room = 0.62 / (lit / Math.PI + 0.028) ** 0.72;
  return room ** 0.75 * Math.min(exposure, 2 * room) ** 0.25;
}

/** Warm, strong west wind in the cold half of the year: the sky shows a great arch of cloud over a clear western edge. */
function isChinook({ weather, time }: Pick<World, "time" | "weather">): boolean {
  const month = new Date(time).getMonth();
  const { windFrom, windSpeed, temperature, cloudCover } = weather;
  return windFrom > 200 && windFrom < 320 && windSpeed > 8 && temperature > 0 && (month > 8 || month < 4) && cloudCover > 0.2 && cloudCover < 0.95;
}
