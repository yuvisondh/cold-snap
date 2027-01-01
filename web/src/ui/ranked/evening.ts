import type { Door } from "../../ranked";
import { h } from "../dom";
import { saved } from "../state";
import { clockScene, revealScene, usual } from "./reveal/scene";
import { boxFor, createStage, type Free, type Pictures, type Scene, type Stage } from "./reveal/stage";
import { createStill } from "./reveal/still";
import { planFor, type Given } from "./reveal/timeline";
import { orderOf, TABLE, type Order } from "./reveal/windows";

/*
 * The evening behind the daily round: loads its pictures, keeps them fitting while the window changes, and draws while something
 * moves. The pages work without it, too: until the pictures are there, and where they never come, the words stand on the night alone.
 */

export type Season = "snow" | "july";
/** What the near pictures show of the far ones, and where the tower stands in them (qa/evening/views.mjs). */
const REGION = [0.42, 0.3, 0.38, 0.38] as const, TOWER = [0.594, 0.335, 0.12, 0.3] as const;
const FILES = { day: "day.webp", gold: "gold.webp", dusk: "dusk.webp", farDark: "far-dark.webp", farLit: "far-lit.webp", farRooms: "far-rooms.png", nearDark: "near-dark.webp", nearLit: "near-lit.webp", nearRooms: "near-rooms.png" } as const;
const NEAR = ["nearDark", "nearLit", "nearRooms"] as const;
type Name = keyof typeof FILES;
type Size = "small" | "full";
const saves = () => !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
/** Small pictures for a phone, for the fast picture, and for somebody who saves data. */
export const sizeFor = (width: number, height: number, thrifty: boolean): Size => (thrifty || Math.min(width, height) < 600 ? "small" : "full");

export const givenOf = (door: Door): Given => ({ points: door.points, others: door.others, players: door.players, gem: door.gem, ai: door.aiIdea, spare: !door.counts });
const blank = () => new Uint8Array(TABLE * TABLE * 4);
const ease = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

export interface Evening {
  element: HTMLElement;
  /** The first picture is there at once. This brings the others, when somebody begins to play. */
  load(): void;
  /** What to show from now on, and what else moves with it. */
  show(scene: () => Scene, beat?: () => void): void;
  /** A page to read: by day, or in a night where only the moon is left. */
  rest(dark: boolean, beat?: () => void): void;
  /** The part of the page without words. */
  free(): Free;
  /** Which window is yours at a door. Null while there are no windows yet. */
  order(door: number, ai: boolean): Order | null;
  /** Whether the night can be drawn yet. */
  readonly ready: boolean;
  /** The tower as each answer left it. Empty until it is ready. */
  towers(doors: Door[]): HTMLCanvasElement[];
  readonly night: Uint8Array;
  readonly last: Scene | null;
  /** The last picture of an answer comes at once: less motion was asked for, or this browser cannot draw it moving. */
  readonly calm: boolean;
  end(): void;
}

/** `words`: the part of the page that a tall screen keeps under the tower. */
export function createEvening(season: Season, root: () => HTMLElement, words: () => Element | null): Evening {
  const wanted = (): Size => sizeFor(innerWidth, innerHeight, saved.quality === "low" || saves());
  const url = (size: Size, name: Name) => `/ranked/${season}/${size}/${FILES[name]}`;
  const first = h("img", { class: "first", alt: "", src: url(wanted(), "day"), decoding: "async" });
  const element = h("div", { class: "evening", "aria-hidden": "true" }, first);
  let stage: Stage | null = null, canvas: HTMLCanvasElement | null = null, has: Size | null = null, still = false, ended = false, loading: Size | null = null;
  let windows: Pictures["windows"] = [], night: Uint8Array = blank(), orders = new Map<string, Order>();
  let scene: (() => Scene) | null = null, beat: (() => void) | null = null, last: Scene | null = null;
  const dark = blank();

  async function bring(size: Size): Promise<void> {
    if (loading || ended) return;
    loading = size;
    const get = async (name: Name) => { const reply = await fetch(url(size, name)); if (!reply.ok) throw new Error(`${name}: ${reply.status}`); return reply.blob(); };
    const list = async () => { const reply = await fetch(`/ranked/${season}/windows.json`); if (!reply.ok) throw new Error(`windows: ${reply.status}`); return reply.json() as Promise<Pictures["windows"]>; };
    const all = async (names: Name[]) => Object.fromEntries(await Promise.all(names.map(async (name) => [name, await get(name)] as const))) as Record<Name, Blob>;
    try {
      const names = Object.keys(FILES) as Name[], far = names.filter((name) => !(NEAR as readonly Name[]).includes(name));
      still ||= !document.createElement("canvas").getContext("webgl2");
      const [found, pictures] = await Promise.all([list(), all(still ? far : names)]);
      if (ended) return;
      const next = h("canvas", { class: still ? "plain" : null }), more = { windows: found, region: REGION, tower: TOWER };
      // It has to be in the page to know its size.
      (canvas ?? first).after(next);
      let made: Stage;
      try { made = still ? await createStill(next, { ...pictures, ...more }) : await createStage(next, { ...pictures, ...more }); }
      catch (error) {
        next.remove();
        if (still) throw error;
        // The chip is there and does not manage. The plain canvas does.
        console.warn(error); still = true; loading = null;
        return void await bring("small");
      }
      if (ended) return made.free();
      next.addEventListener("webglcontextlost", () => { if (canvas === next && !ended) stage = null, still = true, void bring("small"); });
      stage?.free(); canvas?.remove();
      if (!windows.length) night = usual(found.length);
      [stage, canvas, has, windows, drawn] = [made, next, size, found, ""];
      stage.resize(share);
      requestAnimationFrame(() => next.classList.add("on"));
    } catch (error) { if (!ended) console.error(error); }
    finally { if (loading === size) loading = null; }
  }

  /** Whether the page is clearly taller than wide, which changes where everything stands (ranked.css). */
  let tall = false, area: Free = [0.4, 0.05, 0.42, 0.72];
  function measure(): void {
    const { clientWidth: w, clientHeight: high } = root();
    if (!w || !high) return;
    tall = high > w * 1.1;
    root().dataset.tall = String(tall);
    // Under the points, and above the words.
    const top = tall ? Math.min(0.58, (words()?.getBoundingClientRect().top ?? high * 0.55) / high) : 0;
    area = tall ? [0.04, 0.19, 0.92, Math.max(0.3, top - 0.21)] : [0.4, 0.05, 0.42, 0.72];
    const [x, , wide] = boxFor(w, high, { free: area, back: 1, focus: 0, lift: 0 }, TOWER);
    first.style.objectPosition = `${wide < 1 ? (x / (1 - wide)) * 100 : 50}% 50%`;
  }
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
    measure();
    stage?.resize(share);
    drawn = "";
    // A window that has grown gets the large pictures. The small ones stay until those are there.
    if (has === "small" && !still && wanted() === "full") void bring("full");
  });

  const free = () => area;
  const settle = () => { measure(); drawn = ""; };
  let drawn = "", before = 0, late = 0, share = saved.quality === "low" ? 0.75 : 1, on = 0;
  const hash = (table: Uint8Array | null) => { let all = 0; if (table) for (let i = 0; i < table.length; i += 4) all = (all * 31 + table[i]!) | 0; return all; };
  function frame(now: number): void {
    if (ended) return;
    // Another page took its place: it rests until it is back.
    on = requestAnimationFrame(frame);
    if (!element.isConnected) return;
    // Twelve late pictures in a row while something moves: from then on fewer points, down to half of them each way.
    late = drawn !== "" && moved && now - before > 24 && now - before < 200 ? late + 1 : 0; before = now;
    if (late > 12 && share > 0.5 && stage && !still) late = 0, share = Math.max(0.5, share * 0.75), stage.resize(share), drawn = "";
    beat?.();
    moved = false;
    if (!scene) return;
    last = scene();
    if (!stage) return;
    // The plain canvas is slow, so the evening falls in small steps there.
    const fine = still ? 1 : 3;
    const key = `${last.evening.toFixed(fine)} ${last.night.toFixed(fine)} ${last.back.toFixed(4)} ${last.dawn.toFixed(3)} ${last.glow.toFixed(3)} ${last.star.toFixed(3)} ${last.ring.toFixed(2)} ${last.hush.toFixed(3)} ${last.focus.toFixed(3)} ${last.lift.toFixed(3)} ${last.lanterns < 0 || last.lanterns > 7 ? "" : last.lanterns} ${last.free.join()} ${hash(last.lamps)}`;
    if (key === drawn) return;
    drawn = key; moved = true;
    stage.draw(last);
  }
  let moved = false;

  const api: Evening = {
    element,
    load() {
      const size = still ? "small" : wanted();
      if (!has) void bring(size);
    },
    show(next, also) { scene = next; beat = also ?? null; settle(); },
    rest(night, also) {
      const from = last, began = performance.now(), calm = api.calm;
      api.show(() => {
        const t = calm ? 1 : ease((performance.now() - began) / 420);
        return night ? { ...clockScene(0, free(), dark), evening: from?.evening ?? 2, night: Math.max(from?.night ?? 0, t), hush: Math.max(from?.hush ?? 0, t), dawn: (from?.dawn ?? 0) * (1 - t) }
          : { ...clockScene(null, free(), api.night), night: (from?.night ?? 0) * (1 - t), evening: (from?.evening ?? 0) * (1 - t) };
      }, also);
    },
    free,
    order(door, ai) {
      if (windows.length < 2) return null;
      const key = `${door} ${ai}`;
      if (!orders.has(key)) orders.set(key, orderOf(windows, door * 7 + 3, ai));
      return orders.get(key)!;
    },
    towers(doors) {
      if (!stage || !canvas) return [];
      const style = canvas.style.cssText, out: HTMLCanvasElement[] = [];
      canvas.style.cssText = "width:300px;height:430px;inset:auto";
      stage.resize();
      for (const door of doors) {
        const table = blank(), order = api.order(door.door, door.aiIdea)!, close: Free = [0.02, 0.05, 0.96, 0.8];
        let one: Scene = { ...clockScene(0, close, table), evening: 2, night: 1, back: 0, hush: 0.7 };
        if (door.state === "fits") one = { ...revealScene(planFor(givenOf(door), true), order, Infinity, { evening: 2, night: 1 }, close, table), back: 0, focus: 0, lift: 0, star: door.points >= 80 && !door.gem ? 0.7 : 0 };
        stage.draw(one);
        const small = h("canvas", { width: canvas.width, height: canvas.height });
        small.getContext("2d")!.drawImage(canvas, 0, 0);
        out.push(small);
      }
      canvas.style.cssText = style;
      stage.resize(share);
      drawn = "";
      return out;
    },
    get ready() { return !!stage; },
    get night() { return night; },
    get last() { return last; },
    get calm() { return saved.reducedMotion || still; },
    end() {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(on);
      sizes?.disconnect();
      stage?.free();
      stage = canvas = null;
      element.replaceChildren();
    },
  };
  requestAnimationFrame(() => { if (!ended) sizes?.observe(root()); });
  on = requestAnimationFrame(frame);
  return api;
}
