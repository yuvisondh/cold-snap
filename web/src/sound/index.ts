import { onStep } from "../player";
import { underStationRoof } from "../vehicles";
import { shared } from "../world/shared";
import type { Module, World } from "../world/world";
import { Around } from "./around";
import { RATE } from "./dsp";
import { Mixer } from "./mixer";
import { footfall, Scene, type Air } from "./scene";
import type { Answer, Ask } from "./worker";

/*
 * Sound: what campus sounds like. Everything is made in code by worker.ts, each sound when it is first needed.
 *   scene.ts    decides what can be heard here, in dB(A) as in real life
 *   mixer.ts    turns that into at most 24 voices with a volume, a side and a dullness
 *   recipes.ts  names every sound; air, steps, life, machines and body make them
 * Reads: `settings.sound` (0 is off), weather, player steps, traffic, `trains`, doors, race. Writes nothing.
 * Nothing at all happens before the first tap or key, and nothing plays in a hidden tab.
 */

const WAKERS = ["pointerdown", "pointerup", "touchend", "keydown", "keyup"] as const;

export async function create(world: World): Promise<Module> {
  if (typeof Worker === "undefined" || typeof AudioContext === "undefined") return {};
  let sound: Sound | null = null;
  // Kept for the whole visit: a phone call can stop the sound clock, and only a new touch may start it again.
  const wake = () => {
    if (world.settings.sound > 0) (sound ??= new Sound(world)).wake();
  };
  for (const kind of WAKERS) addEventListener(kind, wake, { capture: true, passive: true });
  return { update: (dt) => sound?.update(dt) };
}

class Sound {
  private readonly context: AudioContext;
  private readonly mixer: Mixer;
  private readonly scene: Scene;
  private readonly worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private readonly made = new Map<string, AudioBuffer[] | null>();
  private readonly air: Air = { wind: 0, leaves: 0, autumn: 0, straw: 0, night: 0, snowCover: 0 };
  private resting = false;

  constructor(private readonly world: World) {
    // On an iPhone this keeps to the silent switch and lets the visitor's own music go on.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = "ambient";
    this.context = new AudioContext({ latencyHint: "balanced" });
    this.mixer = new Mixer(this.context, this.shelf);
    const around = new Around(world.buildings, world.places);
    this.scene = new Scene(world, this.mixer, around);
    this.scene.covered = underStationRoof;
    this.worker.addEventListener("message", ({ data }: MessageEvent<Answer>) => {
      if ("fixed" in data) around.fixed = data.fixed;
      else this.made.set(data.name, data.sounds.map((x) => {
        const buffer = this.context.createBuffer(1, x.length, RATE);
        buffer.copyToChannel(x as Float32Array<ArrayBuffer>, 0);
        return buffer;
      }));
    });
    this.ask(world.ground.area);
    // The first steps should not be silent ones.
    this.look();
    for (const surface of ["concrete", this.air.snowCover > 0.3 ? "snow" : "grass"]) this.shelf(footfall(surface, world.weather, this.air)[0]);
    onStep((surface, strength, left) => { if (this.awake) this.scene.step(surface, strength, left, this.air); });
    document.addEventListener("visibilitychange", () => this.settle());
  }

  get awake(): boolean {
    return this.context.state === "running";
  }

  wake(): void {
    if (!this.quiet && !this.awake) void this.context.resume();
  }

  private get quiet(): boolean {
    return document.hidden || this.world.settings.sound === 0;
  }

  private ask(what: Ask): void {
    this.worker.postMessage(what);
  }

  /** Answers a finished sound, or asks for it once. */
  private readonly shelf = (name: string): AudioBuffer[] | null => {
    const sounds = this.made.get(name);
    if (sounds === undefined) this.made.set(name, null), this.ask(name);
    return sounds ?? null;
  };

  /** Fades out and stops the sound clock when nobody should hear anything, and comes back softly. */
  private settle(): void {
    const { quiet } = this;
    this.mixer.loud(quiet ? 0 : this.world.settings.sound, quiet ? 0.12 : 0.6);
    if (quiet === this.resting) return;
    this.resting = quiet;
    if (quiet) setTimeout(() => { if (this.resting) void this.context.suspend(); }, 160);
    else void this.context.resume();
  }

  update(dt: number): void {
    this.settle();
    if (this.resting || !this.awake) return;
    this.look();
    this.scene.update(dt, this.air);
  }

  /** Copies the shader values that matter. */
  private look(): void {
    const { air } = this;
    air.wind = shared.wind.value.length();
    air.leaves = shared.leaves.value;
    air.autumn = shared.autumn.value;
    air.straw = shared.straw.value;
    air.night = shared.night.value;
    air.snowCover = shared.snowCover.value;
  }
}
