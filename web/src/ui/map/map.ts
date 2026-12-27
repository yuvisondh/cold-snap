import type { Route, Vehicle } from "../../contracts";
import { SPOTS, type Spot } from "../search";
import dataUrl from "./campus.json?url";
import { COLOURS, paintDots, paintLabels, paintRoute, widthOf, type Painter } from "./paint";

interface MapData {
  /** Metres per unit in the path strings. */
  unit: number;
  road: string;
  parking: string;
  walk: string;
  city: string;
  /** City shape id to outline, for buildings that hold a place. */
  campus: Record<string, string>;
}

export interface MapState {
  me: { x: number; z: number; heading: number } | null;
  selected: Spot | null;
  route: Route | null;
  /** Index of the step being walked. Steps before it are faded. */
  step: number;
  vehicles: Vehicle[];
  ghosts: { x: number; z: number }[];
  found: Set<string>;
}

/** Where the map has data, world metres. The view never leaves it, so no blank paper shows. */
const LIMITS = { minX: -1248, maxX: 600, minZ: -744, maxZ: 848 };
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** The 2D campus map: the whole page before 3D starts, a corner map afterwards. */
export class CampusMap {
  readonly canvas = document.createElement("canvas");
  state: MapState = { me: null, selected: null, route: null, step: -1, vehicles: [], ghosts: [], found: new Set() };
  night = false;
  /** True once someone has moved the map by hand. */
  touched = false;
  /** A small map follows the person and cannot be dragged. */
  mini = false;
  /** A tap: on a building, or beside one. */
  onPick: (spot: Spot | null) => void = () => {};
  /** Pixels covered by the surface, so that what is shown fits beside it. */
  inset = { left: 0, right: 0, top: 0, bottom: 0 };

  private centre = { x: 40, z: -90 };
  /** Pixels per metre. */
  private scale = 0.8;
  private size = { w: 0, h: 0, dpr: 1 };
  private readonly widths = new Map<string, number>();
  private shapes: { road: Path2D; parking: Path2D; walk: Path2D; city: Path2D; campus: Map<string, Path2D> } | null = null;
  private unit = 0.5;
  private readonly base = document.createElement("canvas");
  private baseView = { x: 0, z: 0, scale: 0, night: false, w: 0, h: 0 };
  private queued = false;
  private hidden = true;
  private settle = 0;
  private flight = 0;
  private readonly context = this.canvas.getContext("2d")!;

  constructor() {
    this.canvas.addEventListener("wheel", (e) => {
      if (this.mini) return;
      e.preventDefault();
      this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.offsetX, e.offsetY);
    }, { passive: false });
    this.canvas.addEventListener("keydown", (e) => this.key(e));
    this.listenForDrags();
    new ResizeObserver(([entry]) => this.resize(entry!.contentRect)).observe(this.canvas);
    // The browser empties both pictures when it takes the graphics chip away.
    for (const each of [this.canvas, this.base]) each.addEventListener("contextrestored", () => {
      this.baseView.scale = 0;
      this.draw();
    });
  }

  async load(): Promise<void> {
    const response = await fetch(dataUrl);
    if (!response.ok) throw new Error(`Map data: ${response.status}`);
    const data = (await response.json()) as MapData;
    this.unit = data.unit;
    this.shapes = {
      road: new Path2D(data.road), parking: new Path2D(data.parking), walk: new Path2D(data.walk), city: new Path2D(data.city),
      campus: new Map(Object.entries(data.campus).map(([id, d]) => [id, new Path2D(d)])),
    };
    for (const { id, shapes = [] } of SPOTS) {
      const sides = shapes.flatMap((shape) => (data.campus[shape] ? widthOf(data.campus[shape]) : []));
      if (sides.length) this.widths.set(id, (Math.max(...sides) - Math.min(...sides)) * data.unit);
    }
    this.baseView.scale = 0;
    this.paint();
  }

  /** A map that is out of sight has no size. It is not drawn then, and once more when it comes back. */
  private resize({ width, height }: { width: number; height: number }): void {
    const w = Math.round(width), h = Math.round(height);
    this.hidden = !w || !h;
    if (this.hidden) return;
    if (w !== this.size.w || h !== this.size.h) {
      const dpr = Math.min(devicePixelRatio, 2);
      this.size = { w, h, dpr };
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.paint();
  }

  private get middle() {
    return { x: this.size.w / 2, y: this.size.h / 2 };
  }
  private toScreen(x: number, z: number): [number, number] {
    const m = this.middle;
    return [m.x + (x - this.centre.x) * this.scale, m.y + (z - this.centre.z) * this.scale];
  }
  private toWorld(px: number, py: number): { x: number; z: number } {
    const m = this.middle;
    return { x: this.centre.x + (px - m.x) / this.scale, z: this.centre.z + (py - m.y) / this.scale };
  }

  /** Moves until all points are visible. `still` skips the movement. */
  fit(points: { x: number; z: number }[], still = false): void {
    if (!this.size.w) this.resize({ width: this.canvas.clientWidth, height: this.canvas.clientHeight });
    if (!points.length || !this.size.w) return;
    const xs = points.map((p) => p.x);
    const zs = points.map((p) => p.z);
    const [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const { left, right, top, bottom } = this.inset;
    const wide = Math.max(80, this.size.w - left - right - 80);
    const tall = Math.max(80, this.size.h - top - bottom - 80);
    const scale = clamp(Math.min(wide / Math.max(east - west, 60), tall / Math.max(south - north, 60)), 0.3, 2.2);
    this.glide({ x: (west + east) / 2 - (left - right) / 2 / scale, z: (north + south) / 2 - (top - bottom) / 2 / scale, scale }, still);
  }

  /** The heart of campus, for the first look. */
  home(still = true): void {
    // A narrow screen cannot hold all of it, so it keeps the station, where most people arrive.
    const west = this.size.w < 600 ? -280 : -480;
    this.fit([{ x: west, z: -350 }, { x: 440, z: 340 }], still);
  }

  /** The closest view that is filled by the map. */
  private bound({ x, z, scale }: { x: number; z: number; scale: number }): { x: number; z: number; scale: number } {
    const { w, h } = this.size;
    const s = clamp(scale, Math.max(w / (LIMITS.maxX - LIMITS.minX), h / (LIMITS.maxZ - LIMITS.minZ)), 6);
    return {
      scale: s,
      x: clamp(x, LIMITS.minX + w / 2 / s, LIMITS.maxX - w / 2 / s),
      z: clamp(z, LIMITS.minZ + h / 2 / s, LIMITS.maxZ - h / 2 / s),
    };
  }

  private glide(aim: { x: number; z: number; scale: number }, still: boolean): void {
    cancelAnimationFrame(this.flight);
    const to = this.bound(aim);
    const from = { ...this.centre, scale: this.scale };
    const start = performance.now();
    const step = (now: number) => {
      const t = still ? 1 : clamp((now - start) / 420, 0, 1);
      const eased = 1 - (1 - t) ** 3;
      this.centre = { x: from.x + (to.x - from.x) * eased, z: from.z + (to.z - from.z) * eased };
      this.scale = from.scale * (to.scale / from.scale) ** eased;
      this.paint();
      if (t < 1) this.flight = requestAnimationFrame(step);
    };
    if (still) step(start);
    else this.flight = requestAnimationFrame(step);
  }

  zoom(by: number, px = this.middle.x, py = this.middle.y): void {
    cancelAnimationFrame(this.flight);
    const before = this.toWorld(px, py);
    this.scale = this.bound({ ...this.centre, scale: this.scale * by }).scale;
    const after = this.toWorld(px, py);
    this.pan(before.x - after.x, before.z - after.z);
  }

  private pan(dx: number, dz: number): void {
    const { x, z } = this.bound({ x: this.centre.x + dx, z: this.centre.z + dz, scale: this.scale });
    this.centre = { x, z };
    this.draw();
  }

  private key(e: KeyboardEvent): void {
    const step = 60 / this.scale;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => this.pan(-step, 0), ArrowRight: () => this.pan(step, 0), ArrowUp: () => this.pan(0, -step), ArrowDown: () => this.pan(0, step),
      "+": () => this.zoom(1.3), "=": () => this.zoom(1.3), "-": () => this.zoom(1 / 1.3), "0": () => this.home(false),
    };
    if (this.mini || !moves[e.key]) return;
    e.preventDefault();
    moves[e.key]!();
  }

  /** One finger or the mouse drags, two fingers zoom, a tap picks a building. */
  private listenForDrags(): void {
    const fingers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    this.canvas.addEventListener("pointerdown", (e) => {
      if (this.mini) return;
      this.canvas.setPointerCapture(e.pointerId);
      if (!fingers.size) moved = 0;
      fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    });
    this.canvas.addEventListener("pointermove", (e) => {
      const last = fingers.get(e.pointerId);
      if (!last) return;
      const next = { x: e.offsetX, y: e.offsetY };
      const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
      cancelAnimationFrame(this.flight);
      this.touched = true;
      if (other) {
        const spread = Math.hypot(next.x - other.x, next.y - other.y) / Math.max(1, Math.hypot(last.x - other.x, last.y - other.y));
        this.zoom(spread, (next.x + other.x) / 2, (next.y + other.y) / 2);
      }
      const share = this.scale * (other ? 2 : 1);
      this.pan((last.x - next.x) / share, (last.y - next.y) / share);
      moved += Math.hypot(next.x - last.x, next.y - last.y);
      fingers.set(e.pointerId, next);
    });
    const lift = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId) || fingers.size || moved > 8 || e.type !== "pointerup") return;
      this.onPick(this.spotAt(e.offsetX, e.offsetY));
    };
    // One finger can zoom too: twice closer, and from the closest view back to all of campus.
    this.canvas.addEventListener("dblclick", (e) => (this.scale > 3 ? this.home(false) : this.zoom(2, e.offsetX, e.offsetY)));
    this.canvas.addEventListener("pointerup", lift);
    this.canvas.addEventListener("pointercancel", lift);
  }

  private spotAt(px: number, py: number): Spot | null {
    const at = this.toWorld(px, py);
    const nearest = (list: Spot[]) => list.map((spot) => ({ spot, d: Math.hypot(spot.x - at.x, spot.z - at.z) })).sort((a, b) => a.d - b.d)[0];
    const holds = (spot: Spot) => spot.shapes?.some((id) => {
      const path = this.shapes?.campus.get(id);
      return path && this.context.isPointInPath(path, at.x / this.unit, at.z / this.unit, "evenodd");
    });
    this.context.setTransform(1, 0, 0, 1, 0, 0);
    // Several places can share one City shape, so the closest centre wins.
    const inside = nearest(SPOTS.filter(holds));
    if (inside) return inside.spot;
    const close = nearest(SPOTS);
    return close && close.d * this.scale < 30 ? close.spot : null;
  }

  /** Follows the person on the small map. */
  follow(x: number, z: number): void {
    this.centre = { x, z };
    this.scale = 0.62;
  }

  /** Draws on the next frame, however often it is called. */
  draw(): void {
    if (this.queued || this.hidden) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.paint(); });
  }

  /** Ground and buildings are kept as a picture larger than the view, so that moving is only a copy. */
  private refreshBase(sharp: boolean): void {
    const { w, h, dpr } = this.size;
    const margin = this.mini ? 1.8 : 1.25;
    const { x, z } = this.toWorld(w / 2, h / 2);
    const old = this.baseView;
    const ratio = old.scale ? this.scale / old.scale : 0;
    const reach = (margin * ratio - 1) / 2;
    const covered = old.w === w && old.h === h && old.night === this.night &&
      Math.abs(x - old.x) * this.scale <= w * reach + 1 && Math.abs(z - old.z) * this.scale <= h * reach + 1;
    if (covered && (Math.abs(ratio - 1) < 0.001 || (!sharp && ratio < 1.8))) return;

    this.baseView = { x, z, scale: this.scale, night: this.night, w, h };
    this.base.width = Math.round(w * margin * dpr);
    this.base.height = Math.round(h * margin * dpr);
    const g = this.base.getContext("2d")!;
    const c = COLOURS[this.night ? "night" : "day"];
    g.fillStyle = c.ground;
    g.fillRect(0, 0, this.base.width, this.base.height);
    if (!this.shapes) return;
    const k = this.scale * dpr;
    g.setTransform(k * this.unit, 0, 0, k * this.unit, this.base.width / 2 - x * k, this.base.height / 2 - z * k);
    const fill = (path: Path2D, colour: string) => { g.fillStyle = colour; g.fill(path, "evenodd"); };
    const campus = [...this.shapes.campus.values()];
    fill(this.shapes.parking, c.parking);
    fill(this.shapes.walk, c.walk);
    fill(this.shapes.road, c.road);
    fill(this.shapes.city, c.city);
    // A short shadow lifts the campus off the page, as on a printed trail map.
    g.save();
    g.translate(5, 6);
    for (const path of campus) fill(path, c.shadow);
    g.restore();
    for (const path of campus) fill(path, c.campus);
  }

  private paint(): void {
    const { w, h, dpr } = this.size;
    if (!w || this.hidden) return;
    this.refreshBase(false);
    clearTimeout(this.settle);
    if (Math.abs(this.scale / this.baseView.scale - 1) > 0.001) this.settle = window.setTimeout(() => { this.refreshBase(true); this.draw(); }, 140);

    const g = this.context;
    const ratio = this.scale / this.baseView.scale;
    const at = this.toWorld(w / 2, h / 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.base,
      (w * dpr - this.base.width * ratio) / 2 + (this.baseView.x - at.x) * this.scale * dpr,
      (h * dpr - this.base.height * ratio) / 2 + (this.baseView.z - at.z) * this.scale * dpr,
      this.base.width * ratio, this.base.height * ratio);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const painter: Painter = {
      g, w, h, c: COLOURS[this.night ? "night" : "day"], scale: this.scale, mini: this.mini, state: this.state, width: (id) => this.widths.get(id) ?? 0,
      at: (x, z) => this.toScreen(x, z),
    };
    this.paintSelected(painter);
    paintRoute(painter);
    paintLabels(painter);
    paintDots(painter);
  }

  private paintSelected({ g, c, at }: Painter): void {
    const paths = this.state.selected?.shapes?.map((id) => this.shapes?.campus.get(id)) ?? [];
    g.save();
    g.translate(...at(0, 0));
    g.scale(this.scale * this.unit, this.scale * this.unit);
    g.fillStyle = c.outside;
    for (const path of paths) if (path) g.fill(path, "evenodd");
    g.restore();
  }
}
