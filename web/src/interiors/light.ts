import type { Light, V3 } from "./build";
import type { Values } from "./lightsheet";
import { boxOf, contains, Edge, heightOf, type Piece, type Plan } from "./plan";

/** `power` is the strength against one ceiling panel, and `up` the metres above it to the ceiling, for lamps that hang. */
export interface Lamp { x: number; y: number; z: number; colour: V3; power: number; up?: number }
/**
 * An opening that lets daylight in: a window, a glass door or a glass roof. (nx, ny, nz) points into the room, and
 * `strength` is how much daylight falls through it, against 1 for a window.
 */
export interface Opening { x: number; y: number; z: number; nx: number; ny: number; nz: number; area: number; strength?: number }

const CELL = 4;
const REACH = 8;
const key = (c: number, r: number) => c * 100_000 + r;

class Grid<T> {
  private readonly cells = new Map<number, T[]>();
  private readonly around = new Map<number, T[]>();

  add(x: number, z: number, item: T): void {
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
    const list = this.cells.get(k);
    if (!list) this.cells.set(k, [item]);
    else if (list.at(-1) !== item) list.push(item);
  }

  cell(x: number, z: number): readonly T[] {
    return this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? [];
  }

  /** Everything in this cell and those within REACH of it. Ask only when all is added: the answer is kept. */
  near(x: number, z: number): readonly T[] {
    const [column, row] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    const k = key(column, row);
    let list = this.around.get(k);
    if (!list) {
      this.around.set(k, (list = []));
      const n = REACH / CELL;
      for (let c = column - n; c <= column + n; c++) for (let r = row - n; r <= row + n; r++) list.push(...(this.cells.get(key(c, r)) ?? []));
    }
    return list;
  }
}

interface Barrier { x1: number; z1: number; x2: number; z2: number; low: number; high: number }

/** Light in rooms, worked out per corner of the geometry: lamps that are not behind a wall, daylight, and what the walls throw back. */
export class RoomLight {
  private readonly lamps = new Grid<Lamp>();
  private readonly openings = new Grid<Opening>();
  private readonly walls = new Grid<Barrier>();
  /** Sports halls: rows of floodlights light everything evenly. */
  private readonly even: { piece: Piece; box: ReturnType<typeof boxOf> }[];

  constructor({ pieces, walls }: Plan) {
    this.even = pieces.filter((p) => p.use === "ice").map((piece) => ({ piece, box: boxOf(piece.rings[0]!) }));
    for (const [i, x1, z1, x2, z2, kind] of walls) {
      if (kind === Edge.Step || kind === Edge.Header) continue;
      const piece = pieces[i]!;
      const [a, b] = [heightOf(piece, x1, z1), heightOf(piece, x2, z2)];
      const barrier = { x1, z1, x2, z2, low: Math.min(a, b), high: Math.max(a, b) + piece.h };
      const n = Math.ceil(Math.hypot(x2 - x1, z2 - z1) / (CELL / 2));
      for (let k = 0; k <= n; k++) this.walls.add(x1 + ((x2 - x1) * k) / n, z1 + ((z2 - z1) * k) / n, barrier);
    }
  }

  addLamp(lamp: Lamp): void {
    this.lamps.add(lamp.x, lamp.z, lamp);
  }

  addOpening(opening: Opening): void {
    this.openings.add(opening.x, opening.z, opening);
  }

  at = (x: number, y: number, z: number, nx: number, ny: number, nz: number): Light => this.gather(x, y, z, nx, ny, nz).light;

  /** The same without the colour of the lamps, and with the way to the windows. */
  values = (x: number, y: number, z: number, nx: number, ny: number, nz: number): Values => {
    const { light, lamps, way } = this.gather(x, y, z, nx, ny, nz);
    return [lamps, light[3], ...way];
  };

  /** Whether two places of about the same height see each other. */
  open(x1: number, z1: number, x2: number, z2: number, y: number): boolean {
    return !this.hidden(x1, z1, x2, z2, y);
  }

  private gather(x: number, y: number, z: number, nx: number, ny: number, nz: number): { light: Light; lamps: number; way: readonly [x: number, z: number] } {
    // Walls and floor give back about a third; ceilings see mostly the bright floor.
    let [r, g, b, sky] = [0.05, 0.05, 0.05, 0];
    let [lamps, seen, east, south] = [0.05, 0, 0, 0];
    // Start a little off the surface, so a wall does not shade itself.
    const [px, pz] = [x + nx * 0.06, z + nz * 0.06];
    if (this.even.some(({ piece, box }) => px > box[0] && px < box[1] && pz > box[2] && pz < box[3] && y > piece.y! - 0.3 && contains(piece.rings, px, pz))) {
      const share = ny > 0.5 ? 1 : ny < -0.5 ? 0.62 : 0.8;
      return { light: [2.5 * share, 2.6 * share, 2.75 * share, 0.02], lamps: 2.6 * share, way: [0, 0] };
    }
    for (const lamp of this.lamps.near(x, z)) {
      const [dx, dy, dz] = [lamp.x - x, lamp.y - y, lamp.z - z];
      // What is above hanging lamps gets their light from the floor.
      if (dy < (ny < -0.5 ? -6 : -(lamp.up ?? 0.4)) || dy > 14) continue;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (dx * dx + dz * dz > REACH * REACH || this.hidden(px, pz, lamp.x, lamp.z, y)) continue;
      const d = Math.sqrt(d2);
      const from = Math.max(dy, 0) / d;
      const onto = Math.max((dx * nx + dy * ny + dz * nz) / d, 0);
      const fade = 1 - (d2 / (REACH * REACH + 9)) ** 2;
      const direct = (6.2 * lamp.power * from * onto) / (d2 + 0.35);
      // Light that has bounced once has no direction left.
      const flat = dx * dx + dz * dz;
      const again = (lamp.power * (ny < -0.5 ? 3.4 : 1.6 + 0.9 * from)) / (flat + dy * dy * (ny < -0.5 ? 0 : 1) + (ny < -0.5 ? 7 : 5));
      const all = (direct + again) * Math.max(fade, 0);
      r += lamp.colour[0] * all;
      g += lamp.colour[1] * all;
      b += lamp.colour[2] * all;
      lamps += all;
    }
    for (const o of this.openings.near(x, z)) {
      const [dx, dy, dz] = [o.x - x, o.y - y, o.z - z];
      const d2 = dx * dx + dy * dy + dz * dz + 0.2;
      const d = Math.sqrt(d2);
      const from = Math.max(-(dx * o.nx + dy * o.ny + dz * o.nz) / d, 0);
      if (!from || Math.abs(dy) > 12 || this.hidden(px, pz, o.x + o.nx * 0.1, o.z + o.nz * 0.1, y)) continue;
      const onto = Math.max((dx * nx + dy * ny + dz * nz) / d, 0);
      // Light walls all round a glass roof throw much of its light to and fro.
      const share = (o.area * from * (onto + (o.ny ? 0.35 : 0.12))) / (Math.PI * d2 + o.area);
      seen += share;
      sky += share * (o.strength ?? 1);
      east -= o.nx * share;
      south -= o.nz * share;
    }
    if (seen > 0.9) sky *= 0.9 / seen;
    return { light: [r, g, b, sky], lamps, way: seen ? [east / seen, south / seen] : [0, 0] };
  }

  /** Whether a wall stands between two points of the same room height. */
  private hidden(x1: number, z1: number, x2: number, z2: number, y: number): boolean {
    const steps = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1)) / (CELL / 2)) || 1;
    let last: readonly Barrier[] | undefined;
    for (let k = 0; k <= steps; k++) {
      const list = this.walls.cell(x1 + ((x2 - x1) * k) / steps, z1 + ((z2 - z1) * k) / steps);
      if (list === last) continue;
      last = list;
      for (const w of list) {
        if (y < w.low - 0.3 || y > w.high + 0.3) continue;
        const [ex, ez] = [w.x2 - w.x1, w.z2 - w.z1];
        const [dx, dz] = [x2 - x1, z2 - z1];
        const side = dx * ez - dz * ex;
        if (Math.abs(side) < 1e-9) continue;
        const t = ((w.x1 - x1) * ez - (w.z1 - z1) * ex) / side;
        const s = ((w.x1 - x1) * dz - (w.z1 - z1) * dx) / side;
        if (t > 0.001 && t < 0.999 && s > -0.001 && s < 1.001) return true;
      }
    }
    return false;
  }
}
