import type { BufferGeometry } from "three/webgpu";
import { join, whole, type Baked, type Part } from "./build";
import type { Kind } from "./shell";

/** One square of rooms, and what is made of it. */
export type Wish = readonly [kind: Kind, name: string];

/** Milliseconds a frame spends on rooms that are in sight, and on rooms that will be. */
const NOW = 2;
const AHEAD = 1;
/** Frames that finished rooms wait for the surfaces of new materials, so that one that never gets ready cannot hold them back. */
const PATIENCE = 90;
/** Milliseconds after which rooms that nobody asked for again are forgotten, and between two searches for them. */
const FORGET = 60_000;
const SEARCH = 5_000;

/** The first triangle of a part. */
const sample = (p: Part): Part => ({
  position: p.position.slice(0, 9), normal: p.normal.slice(0, 9), uv: p.uv.slice(0, 6),
  tint: p.tint.slice(0, 12), color: p.color.slice(0, 12), sheet: p.sheet.slice(0, 6), index: p.index.slice(0, 3),
});

/**
 * Makes rooms a little in every frame and joins them into one geometry per material. What is on the screen stays there
 * until all that takes its place is ready.
 */
export class Rooms {
  private readonly made = { shell: new Map<string, Baked>(), far: new Map<string, Baked>(), details: new Map<string, Baked>() };
  /** When each of them was last asked for. */
  private readonly asked = new WeakMap<Baked, number>();
  private searched = 0;
  private making: { wish: Wish; work: Generator<void, Baked> } | null = null;
  private joining: Generator<void> | null = null;
  /** What each material's geometry was joined from. */
  private readonly shown = new Map<string, Part[]>();
  private key = "";
  private waited = 0;

  /** `ready` says whether a material that was shown or handed over can be drawn without holding up a frame, and `keep` hears which squares are still in use. */
  constructor(
    private readonly make: (kind: Kind, name: string) => Generator<void, Baked>,
    private readonly show: (family: string, geometry: BufferGeometry, visible: boolean) => void,
    private readonly ready: (family: string) => boolean,
    private readonly keep: (names: ReadonlySet<string>) => void = () => {},
  ) {}

  /** Makes everything again, bit by bit, because the floors got wet or dry. */
  renew(): void {
    for (const kind of [this.made.shell, this.made.far]) kind.clear();
    if (this.making?.wish[0] !== "details") this.making = null;
    this.key = "";
  }

  /** One frame's work: first on what is in sight, then on what comes `next`. After a `jump` everything has to be there at once. */
  update(wanted: Wish[], next: Wish[], jump: boolean): void {
    const start = performance.now();
    const key = wanted.join();
    // Not while old squares wait on the screen for new ones.
    if (start - this.searched > SEARCH && key === this.key && !this.joining && !this.making) this.forget([...wanted, ...next], start);
    const missing = (list: Wish[]) => list.find(([kind, name]) => !this.made[kind].has(name));
    for (;;) {
      const late = this.joining !== null || key !== this.key;
      if (this.joining) {
        if (this.joining.next().done) this.joining = null;
      } else if (this.making) {
        const { wish: [kind, name], work } = this.making;
        const { done, value } = work.next();
        if (done) {
          this.made[kind].set(name, value);
          this.making = null;
          this.introduce(value);
        }
      } else {
        const wish = missing(late ? wanted : next);
        if (wish) this.making = { wish, work: this.make(...wish) };
        else if (late) {
          const parts = wanted.map(([kind, name]) => this.made[kind].get(name)!);
          if (!jump && !parts.every((baked) => [...baked.keys()].every(this.ready)) && this.waited++ < PATIENCE) return;
          [this.joining, this.key, this.waited] = [this.swap(parts), key, 0];
        } else return;
      }
      if (performance.now() - start > (late ? (jump ? Infinity : NOW) : AHEAD)) return;
    }
  }

  private forget(asked: Wish[], now: number): void {
    this.searched = now;
    for (const [kind, name] of asked) {
      const baked = this.made[kind].get(name);
      if (baked) this.asked.set(baked, now);
    }
    for (const made of Object.values(this.made)) {
      for (const [name, baked] of made) {
        const last = this.asked.get(baked);
        if (last === undefined) this.asked.set(baked, now);
        else if (now - last > FORGET) made.delete(name);
      }
    }
    this.keep(new Set([...asked.map(([, name]) => name), ...Object.values(this.made).flatMap((made) => [...made.keys()])]));
  }

  /** Hands over a hidden triangle of each new material, so that its surface is ready before it is in sight. */
  private introduce(baked: Baked): void {
    for (const [family, part] of baked) {
      if (this.shown.has(family)) continue;
      this.shown.set(family, []);
      this.show(family, whole(join([sample(part)])), false);
    }
  }

  /** Joins the materials whose rooms changed, one after the other. Each of them shows a whole picture at any time. */
  private *swap(parts: Baked[]): Generator<void> {
    const families = new Map<string, Part[]>([...this.shown.keys()].map((family) => [family, []]));
    for (const baked of parts) {
      for (const [family, part] of baked) {
        const list = families.get(family);
        if (list) list.push(part);
        else families.set(family, [part]);
      }
    }
    for (const [family, list] of families) {
      const old = this.shown.get(family) ?? [];
      if (list.length === old.length && list.every((part, i) => part === old[i])) continue;
      this.shown.set(family, list);
      this.show(family, yield* join(list), list.length > 0);
      yield;
    }
  }
}
