import { BoxGeometry, BufferGeometry, Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshPhysicalNodeMaterial, type Material, type Object3D } from "three/webgpu";
import type { Door } from "./plan";

/** Doors that can be drawn at once; 47 is the most that the buildings around one place have. */
const MOST = 48;
/** Bars of one door: six per leaf and three for the frame. */
const BARS = 15;
/** One leaf, in metres. Its foot hangs clear of doorsteps, which stand up to 3 cm above the sill. */
export const LEAF = { wide: 1.16, high: 2.255, thick: 0.045, foot: 0.04 };
const { wide: WIDE, high: HIGH, thick: THICK, foot: FOOT } = LEAF;
/** Metres from the middle of the door to the pin of a leaf, on the inner edge of the frame. */
const PIN = 1.165;
/** A shut leaf stands this far out from its wall. */
const OUT = 0.05;
/** Seconds to open and, by the closer above the door, to shut. */
const OPENS = 0.8;
const SHUTS = 2.4;
/** Dark aluminium, for buildings whose model names no metal at the door. */
const METAL = "#4a4e51";
const DARK = new Color(METAL);
/** Metres from which a door opens for the visitor, how much earlier for each metre per second, and for people of the crowd. */
const NOTICE = 3.2;
const EARLY = 0.7;
const GUEST = 2.4;
/** Metres between the middle of a person and a leaf that moves towards them. */
const ROOM = 0.34;
/** Metres in one frame that are a jump: doors near its end stand open already. */
const JUMP = 8;
/** Metres from the visitor within which leaves are solid, and how many leaves that can be. */
const TOUCH = 6;
const SOLID = 8;
interface Spot { x: number; z: number }
/** A leaf as something solid: the middle of its foot, the way along it, and its size. */
export interface Leaf { x: number; y: number; z: number; ux: number; uz: number; long: number; high: number; thick: number }
/** A building's box, as in models/index.json. */
export interface Box { low: number[]; high: number[] }

/**
 * How far the wall of a finished building model stands behind a door. The model tells it for the place where the door was when
 * it was built, which may lie up to 0.7 m farther out or in. Null if the model means another door.
 */
export function behind(d: Door, [x, z, metres]: readonly [x: number, z: number, metres: number, ...rest: unknown[]]): number | null {
  const [u, o] = [(x - d.x) * d.az - (z - d.z) * d.ax, (x - d.x) * d.ax + (z - d.z) * d.az];
  return Math.abs(u) > 0.2 || Math.abs(o) > 0.7 ? null : Math.min(Math.max(metres - o, -0.5), 2.8);
}

/** Seen from above, with u to the right for someone outside and o outwards: the pin, the way along the leaf and the way through it. */
export interface Stand { pin: [u: number, o: number]; along: [u: number, o: number]; through: [u: number, o: number] }

/**
 * Where a leaf stands when it is turned by `angle`. The pin is on the face towards which the leaf opens, so an open leaf
 * lies within its own hole and never in the wall beside it.
 */
export function stand(side: -1 | 1, angle: number, inwards: boolean, depth: number): Stand {
  const way = inwards ? -1 : 1;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  return { pin: [side * PIN, OUT - depth + (way * THICK) / 2], along: [-side * cos, way * sin], through: [side * way * sin, cos] };
}

/** Metres from a person at `u`, `o` to a leaf, seen from above. */
export function apart({ pin, along }: Stand, u: number, o: number): number {
  const [x, y] = [u - pin[0], o - pin[1]];
  const on = Math.min(Math.max(x * along[0] + y * along[1], 0), WIDE);
  return Math.hypot(x - along[0] * on, y - along[1] * on);
}

const turned = (open: number, d: Door) => (open * open * (3 - 2 * open) * (d.widest ?? 90) * Math.PI) / 180;

/** One door that opens, waits and shuts. It is `open` from 0 to 1. */
export class Swing {
  open = 0;
  readonly inwards: boolean;

  constructor(readonly door: Door, public depth = 0) {
    this.inwards = door.inwards ?? false;
  }

  /** Moves on by `dt` seconds. A leaf never moves towards somebody who stands in its way: it waits until they have gone. */
  move(dt: number, wanted: boolean, people: Spot[]): void {
    const next = wanted ? Math.min(this.open + dt / OPENS, 1) : Math.max(this.open - dt / SHUTS, 0);
    if (next === this.open) return;
    const { x, z, ax, az } = this.door;
    for (const side of [-1, 1] as const) {
      const [now, then] = [this.open, next].map((open) => stand(side, turned(open, this.door), this.inwards, this.depth)) as [Stand, Stand];
      for (const p of people) {
        const [u, o] = [(p.x - x) * az - (p.z - z) * ax, (p.x - x) * ax + (p.z - z) * az];
        const left = apart(then, u, o);
        if (left < ROOM && left < apart(now, u, o)) return;
      }
    }
    this.open = next;
  }

  get angle(): number {
    return turned(this.open, this.door);
  }

  /** Whether a leaf would stand too close to somebody. */
  touches(open: number, people: Spot[]): boolean {
    const { x, z, ax, az } = this.door;
    return ([-1, 1] as const).some((side) => {
      const s = stand(side, turned(open, this.door), this.inwards, this.depth);
      return people.some((p) => apart(s, (p.x - x) * az - (p.z - z) * ax, (p.x - x) * ax + (p.z - z) * az) < ROOM);
    });
  }
}

/**
 * The glass doors at public entrances, two leaves that swing. They open for whoever comes close. The building models have
 * holes there, so doors are drawn from outside too. As long as the real room is too far away to be drawn, the leaves are of
 * the same glass as the building's windows, which paints a room behind itself.
 */
export class Leaves {
  readonly objects: Object3D[];
  private readonly glass: InstancedMesh;
  private readonly bars: InstancedMesh;
  private readonly far: InstancedMesh;
  /** The leaves beside the visitor, always the same list. The nearest doors come first. */
  readonly solid: Leaf[] = [];
  private readonly made = Array.from({ length: SOLID }, (): Leaf => ({ x: 0, y: 0, z: 0, ux: 1, uz: 0, long: WIDE, high: HIGH, thick: THICK }));
  /** Every door that was drawn, and what the finished building model says about it. */
  private readonly swings = new Map<Door, Swing>();
  private readonly fitted = new Map<Door, { depth: number; metal: Color; box: Box }>();
  private readonly tint = new InstancedBufferAttribute(new Float32Array(MOST * BARS * 3), 3);
  private readonly matrix = new Matrix4();
  private readonly last: Spot = { x: Infinity, z: 0 };
  /** What is on screen now, and whether something about it changed. */
  readonly shown: { swing: Swing; open: number; near: boolean }[] = [];
  private stale = true;
  /** People beside the door that is looked at. */
  private readonly close: Spot[] = [];

  constructor(private readonly doors: Door[], metal: Material, windows: Material) {
    // Coated double glazing: it dims the hall and mirrors the sky.
    const pane = new MeshPhysicalNodeMaterial({ color: 0x0c1213, roughness: 0.03, metalness: 0, ior: 2.2, transparent: true, opacity: 0.42, depthWrite: false });
    const box = () => new BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0);
    this.glass = new InstancedMesh(box(), pane, MOST * 2);
    this.bars = new InstancedMesh(box().setAttribute("tint", this.tint), metal, MOST * BARS);
    this.far = new InstancedMesh(leaves(), windows, MOST);
    this.objects = [this.far, this.bars, this.glass];
    for (const mesh of this.objects) mesh.frustumCulled = false;
  }

  /** Fits a door to a finished building model: to its wall, `metres` behind the City's, to the metal of its frames and to its box. */
  fit(x: number, z: number, metres: number, metal = METAL, box: Box): void {
    for (const d of this.doors) {
      const depth = behind(d, [x, z, metres]);
      if (depth === null) continue;
      this.fitted.set(d, { depth, metal: new Color(`#${metal.split("#")[1]}`), box });
      const swing = this.swings.get(d);
      if (swing) swing.depth = depth;
      this.stale = true;
    }
  }

  /**
   * Doors of buildings within `reach` of the camera are drawn, because their models have holes; those within `room` have their
   * real room behind them. Doors open for the visitor and for `others`.
   */
  update(dt: number, person: Spot & { speed: number }, others: Iterable<Spot>, camera: Spot, reach: number, room: number): void {
    if (Math.hypot(person.x - this.last.x, person.z - this.last.z) > JUMP) this.swings.clear();
    [this.last.x, this.last.z] = [person.x, person.z];
    const notice = Math.max(NOTICE, 1.6 + EARLY * person.speed);
    let count = 0;
    for (const d of this.doors) {
      const fitted = this.fitted.get(d);
      const away = Math.hypot(d.x - camera.x, d.z - camera.z);
      if (Math.min(away, fitted ? beside(fitted.box, camera) : away) > reach || count === MOST) continue;
      let wanted = Math.hypot(d.x - person.x, d.z - person.z) < notice;
      this.close.length = 0;
      if (wanted) this.close.push(person);
      // Nobody can see who goes through a door further away.
      if (away < room + GUEST) for (const p of others) if (Math.hypot(d.x - p.x, d.z - p.z) < GUEST) this.close.push(p);
      wanted ||= this.close.length > 0;
      let swing = this.swings.get(d);
      if (!swing) {
        this.swings.set(d, (swing = new Swing(d, fitted?.depth)));
        // A leaf is solid: it does not begin where somebody stands, if there is room for them while it is shut.
        swing.open = wanted && (!swing.touches(1, this.close) || swing.touches(0, this.close)) ? 1 : 0;
      }
      swing.move(dt, wanted, this.close);
      // Most doors stand still: they are only placed again when one moves, comes or goes.
      const shown = (this.shown[count++] ??= { swing, open: -1, near: false });
      const near = away <= room;
      if (shown.swing === swing && shown.open === swing.open && shown.near === near) continue;
      Object.assign(shown, { swing, open: swing.open, near });
      this.stale = true;
    }
    if (count !== this.shown.length) this.stale = true;
    this.shown.length = count;
    if (this.stale) this.draw();
    this.stale = false;
    this.harden(person);
  }

  /** Says where the leaves of the doors beside the visitor stand. */
  private harden(person: Spot): void {
    this.solid.length = 0;
    const away = ({ door }: Swing) => Math.hypot(door.x - person.x, door.z - person.z);
    const near = this.shown.map(({ swing }) => swing).filter((s) => away(s) < TOUCH).sort((a, b) => away(a) - away(b));
    for (const { door: d, angle, inwards, depth } of near.slice(0, SOLID / 2)) for (const side of [-1, 1] as const) {
      const { pin, along, through } = stand(side, angle, inwards, depth);
      const [half, middle] = [WIDE / 2, inwards ? THICK / 2 : -THICK / 2];
      const [u, o] = [0, 1].map((k) => pin[k]! + along[k]! * half + through[k]! * middle) as [number, number];
      const leaf = this.made[this.solid.length]!;
      Object.assign(leaf, { x: d.x + d.az * u + d.ax * o, y: d.y + FOOT, z: d.z - d.ax * u + d.az * o, ux: d.az * along[0] + d.ax * along[1], uz: -d.ax * along[0] + d.az * along[1] });
      this.solid.push(leaf);
    }
  }

  private draw(): void {
    let [panes, bars, far] = [0, 0, 0];
    for (const { swing: { door: d, angle, inwards, depth }, near } of this.shown) {
      const { r, g, b } = this.fitted.get(d)?.metal ?? DARK;
      const from = bars;
      const middle = inwards ? THICK / 2 : -THICK / 2;
      for (const side of [-1, 1] as const) {
        const { pin, along, through } = stand(side, angle, inwards, depth);
        /** A part of the leaf: `a` metres from its pin, `up` from the sill, `t` out from its middle. */
        const hang = (mesh: InstancedMesh, index: number, a: number, up: number, w: number, h: number, thick = THICK, t = 0) =>
          this.set(mesh, index, d, pin[0] + along[0] * a + through[0] * (middle + t), pin[1] + along[1] * a + through[1] * (middle + t), along[0], along[1], up, w, h, thick);
        hang(this.bars, bars++, 0, FOOT, 0.06, HIGH);
        hang(this.bars, bars++, WIDE - 0.06, FOOT, 0.06, HIGH);
        hang(this.bars, bars++, 0.06, FOOT, WIDE - 0.12, 0.14);
        hang(this.bars, bars++, 0.06, HIGH + FOOT - 0.07, WIDE - 0.12, 0.07);
        if (!near) continue;
        hang(this.glass, panes++, 0.04, FOOT + 0.02, WIDE - 0.08, HIGH - 0.04, 0.012);
        // A bar to push on one face, a handle to pull on the other.
        hang(this.bars, bars++, 0.06, 1, WIDE - 0.12, 0.045, 0.03, inwards ? 0.045 : -0.045);
        hang(this.bars, bars++, WIDE - 0.1, 0.85, 0.028, 0.5, 0.03, inwards ? -0.05 : 0.05);
      }
      // The frame fills the hole and no more: names and house numbers stand right above it.
      for (const [u, up, w, h] of [[-1.25, 0, 0.08, 2.5], [1.17, 0, 0.08, 2.5], [-1.17, 2.3, 2.34, 0.2]] as const) this.set(this.bars, bars++, d, u, -0.05 - depth, 1, 0, up, w, h, 0.2);
      if (!near) this.set(this.far, far++, d, 0, OUT - depth, 1, 0, 0, 1, 1, 1);
      for (let k = from; k < bars; k++) this.tint.setXYZ(k, r, g, b);
    }
    for (const [mesh, count] of [[this.glass, panes], [this.bars, bars], [this.far, far]] as const) {
      mesh.count = count;
      mesh.visible = count > 0;
      if (count) mesh.instanceMatrix.needsUpdate = true;
    }
    this.tint.needsUpdate = bars > 0;
  }

  /** Places a box of `w`, `h` and `thick` metres that begins `u` to the right of a door and `o` out from it and runs along `du`, `dout`. */
  private set(mesh: InstancedMesh, index: number, d: Door, u: number, o: number, du: number, dout: number, up: number, w: number, h: number, thick: number): void {
    const [lx, lz] = [d.az * du + d.ax * dout, -d.ax * du + d.az * dout];
    this.matrix.set(
      lx * w, 0, -lz * thick, d.x + d.az * u + d.ax * o,
      0, h, 0, d.y + up,
      lz * w, 0, lx * thick, d.z - d.ax * u + d.az * o,
      0, 0, 0, 1);
    mesh.setMatrixAt(index, this.matrix);
  }
}

/** Metres from a camera to a building's box, seen from above. */
const beside = ({ low, high }: Box, { x, z }: Spot) => Math.hypot(Math.max(low[0]! - x, 0, x - high[0]!), Math.max(low[2]! - z, 0, z - high[2]!));

/** Two shut leaves with what the window glass wants to know: metres in the room behind, and where in its pane each corner is. */
function leaves(): BufferGeometry {
  const corners = [-WIDE, 0].flatMap((u) => ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([a, b]) => ({ x: u + 0.04 + a * (WIDE - 0.08), y: FOOT + 0.02 + b * (HIGH - 0.04), a, b })));
  const geometry = new BufferGeometry();
  const set = (name: string, size: number, row: (c: (typeof corners)[number]) => number[]) => geometry.setAttribute(name, new Float32BufferAttribute(corners.flatMap(row), size));
  set("position", 3, (c) => [c.x, c.y, 0]);
  set("normal", 3, () => [0, 0, 1]);
  set("uv", 2, (c) => [c.x + 3.5, c.y]);
  set("color", 4, (c) => [1, c.a, 0.35 - c.b * 0.25, 0.5]);
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geometry;
}
