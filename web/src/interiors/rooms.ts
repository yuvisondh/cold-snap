import type { BufferGeometry } from "three/webgpu";
import { join, whole, type Baked, type Part } from "./build";
import type { Kind } from "./shell";

/** One square of rooms, and what is made of it. */
export type Wish = readonly [kind: Kind, name: string];

/** Milliseconds a frame spends on rooms that are in sight, on them while the next ones on the way are missing, and on rooms that will be. */
const NOW = 2;
const SOON = 6;
const AHEAD = 1;
/** Frames that finished rooms wait for the surfaces of new materials, so that one that never gets ready cannot hold them back. */
const PATIENCE = 90;
/** Milliseconds between two changes of the picture for rooms that are not close by. Each joins nearly all geometries anew. */
const REST = 500;
/** Milliseconds after which rooms that nobody asked for again are forgotten, and between two searches for them. */
const FORGET = 60_000;
const SEARCH = 5_000;

/** The first triangle of a part. */
const sample = (p: Part): Part => ({
  position: p.position.slice(0, 9), normal: p.normal.slice(0, 9), uv: p.uv.slice(0, 6),
  tint: p.tint.slice(0, 12), color: p.color.slice(0, 12), sheet: p.sheet.slice(0, 6), index: p.index.slice(0, 3),
});

/** The place a wish fills on the screen: near and far rooms of a square take turns, the things in it have their own. */
const placeOf = ([kind, name]: Wish) => (kind === "details" ? `${name} details` : name);

/**
 * Makes rooms a little in every frame and joins them into one geometry per material. What is on the screen stays there
 * until what takes its place is ready.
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
  /** What fills each place on the screen. */
  private drawn = new Map<string, Baked>();
  private key = "";
  private waited = 0;
  private changed = 0;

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

  /**
   * One frame's work: first on what is in sight, then on what comes `next`. After a `jump` everything has to be there at
   * once. Someone who walks always wants more, so the wishes are shown in `steps`: the first so many as soon as they are
   * ready, however many of the others are missing. Those of the first step are where someone stands, and come at once;
   * those of the second are next on the way, those of the third close by. All others come every `REST` at most.
   */
  update(wanted: Wish[], next: Wish[], jump: boolean, steps: readonly number[] = []): void {
    const start = performance.now();
    // The order says what comes first, and changes whenever someone turns. It makes no other picture.
    const key = wanted.map(String).sort().join();
    // Not while old squares wait on the screen for new ones.
    if (start - this.searched > SEARCH && key === this.key && !this.joining && !this.making) this.forget([...wanted, ...next], start);
    const made = ([kind, name]: Wish) => this.made[kind].get(name);
    const waits = (baked?: Baked) => baked !== undefined && ![...baked.keys()].every(this.ready);
    this.waited = key !== this.key && wanted.some((wish) => waits(made(wish))) ? this.waited + 1 : 0;
    /** What is made for a wish and may be shown. */
    const fit = (wish: Wish) => (jump || this.waited > PATIENCE || !waits(made(wish)) ? made(wish) : undefined);
    /** How many of the wishes come before the first that is not so. */
    const first = (so: (wish: Wish) => boolean) => {
      const end = wanted.findIndex((wish) => !so(wish));
      return end < 0 ? wanted.length : end;
    };
    /** Whether nothing is on the screen in the place of one of the first `n` wishes, though its surfaces are ready. */
    const empty = (n = 0) => wanted.slice(0, n).some((wish) => !this.drawn.has(placeOf(wish)) && !waits(made(wish)));
    const rested = jump || !steps.length || start - this.changed > REST;
    /** Whether something was finished since the last look at what can be shown. */
    let news = true;
    for (;;) {
      const late = this.joining !== null || key !== this.key;
      if (late && news && !this.joining) {
        const fits = first((wish) => fit(wish) !== undefined);
        const drawn = first((wish) => made(wish) !== undefined && this.drawn.get(placeOf(wish)) === made(wish));
        if ((rested && fits === wanted.length) || (!jump && steps.some((n, i) => (rested || i < 3) && drawn < n && n <= fits))) {
          this.changed = start;
          this.joining = this.swap(new Map(wanted.flatMap((wish) => {
            const baked = fit(wish) ?? this.drawn.get(placeOf(wish));
            return baked ? [[placeOf(wish), baked] as const] : [];
          })));
          if (fits === wanted.length) this.key = key;
        }
      }
      news = false;
      if (this.joining) {
        if (this.joining.next().done) [this.joining, news] = [null, true];
      } else if (this.making) {
        const { wish: [kind, name], work } = this.making;
        const { done, value } = work.next();
        if (done) {
          this.made[kind].set(name, value);
          [this.making, news] = [null, true];
          this.introduce(value);
        }
      } else {
        const wish = (late && wanted.find((wish) => !made(wish))) || next.find((wish) => !made(wish));
        if (!wish) return;
        this.making = { wish, work: this.make(...wish) };
      }
      if (empty(steps[0])) continue;
      if (performance.now() - start > (!late ? AHEAD : jump ? Infinity : empty(steps[1]) ? SOON : NOW)) return;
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
  private *swap(places: Map<string, Baked>): Generator<void> {
    const families = new Map<string, Part[]>([...this.shown.keys()].map((family) => [family, []]));
    for (const baked of places.values()) {
      for (const [family, part] of baked) {
        const list = families.get(family);
        if (list) list.push(part);
        else families.set(family, [part]);
      }
    }
    for (const [family, list] of families) {
      const old = new Set(this.shown.get(family));
      if (list.length === old.size && list.every((part) => old.has(part))) continue;
      this.shown.set(family, list);
      this.show(family, yield* join(list), list.length > 0);
      yield;
    }
    this.drawn = places;
  }
}
