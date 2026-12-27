/** A closed line of points in world metres. */
type Ring = [number, number][];

/** An outline on the ground, holes included. */
export class Area {
  readonly bounds = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };

  constructor(private readonly rings: Ring[]) {
    for (const [x, z] of rings[0]!) {
      const { x0, z0, x1, z1 } = this.bounds;
      this.bounds = { x0: Math.min(x0, x), z0: Math.min(z0, z), x1: Math.max(x1, x), z1: Math.max(z1, z) };
    }
  }

  /** Metres from the nearest edge for a point inside, 0 for a point outside. */
  depth(x: number, z: number): number {
    const { x0, z0, x1, z1 } = this.bounds;
    if (x < x0 || x > x1 || z < z0 || z > z1) return 0;
    let inside = false;
    let nearest = Infinity;
    for (const ring of this.rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, az] = ring[j]!;
        const [bx, bz] = ring[i]!;
        if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
        const [dx, dz] = [bx - ax, bz - az];
        const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0), 1);
        nearest = Math.min(nearest, Math.hypot(ax + dx * t - x, az + dz * t - z));
      }
    }
    return inside ? nearest : 0;
  }
}

/** data/osm/ground.json, the parts plants care about. */
export interface GroundFile {
  prairie: Ring[][];
  beds: Ring[][];
}

/** Grass keeps this far from the walking width of stairs: the side walls, and half a metre in which the lawn's map blends. */
const BESIDE = 0.6;

/** Where the grass is left long, where bark covers the soil, and where stairs do. */
export class Planted {
  readonly prairie: Area[];
  private readonly beds: Area[];
  private readonly stairs: Area[];

  /** `stairs`: width first, then the line along the middle as x, z, x, z. */
  constructor(ground: GroundFile, private readonly rounds: [number, number, number][], stairs: number[][] = []) {
    this.prairie = ground.prairie.map((r) => new Area(r));
    this.beds = ground.beds.map((r) => new Area(r));
    this.stairs = stairs.flatMap(([width, ...line]) => Array.from({ length: line.length / 2 - 1 }, (_, i) => {
      const [ax, az, bx, bz] = line.slice(i * 2, i * 2 + 4) as [number, number, number, number];
      const far = Math.hypot(bx - ax, bz - az);
      const [dx, dz] = [(bx - ax) / far, (bz - az) / far];
      const corner = (along: number, side: number): [number, number] => {
        const aside = side * (width! / 2 + BESIDE);
        return [ax + dx * along + dz * aside, az + dz * along - dx * aside];
      };
      return new Area([[corner(-BESIDE, 1), corner(far + BESIDE, 1), corner(far + BESIDE, -1), corner(-BESIDE, -1)]]);
    }));
  }

  /** Metres from the edge of the prairie grass, 0 outside it. */
  long(x: number, z: number): number {
    return Math.max(0, ...this.prairie.map((a) => a.depth(x, z)));
  }

  /** On stairs or a deck. The ground map does not know them and calls half of them grass. */
  firm(x: number, z: number): boolean {
    return this.stairs.some((a) => a.depth(x, z) > 0);
  }

  bark(x: number, z: number): boolean {
    return this.beds.some((a) => a.depth(x, z) > 0) || this.rounds.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r);
  }
}
