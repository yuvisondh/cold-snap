import type { Building } from "./buildings";
import type { Rect } from "./terrain";

export interface Surface {
  /** Later areas lie over earlier ones. "grass" takes old paving away. */
  kind: "road" | "paved" | "sidewalk" | "concrete" | "path" | "gravel" | "water" | "grass";
  /** Concrete laid as pavers with charcoal bands. */
  pavers?: true;
  /** Outline first, then holes, as [x, z]. */
  rings: [number, number][][];
}

export type GroundKind = Surface["kind"] | "building";

const KINDS: GroundKind[] = ["grass", "road", "paved", "sidewalk", "concrete", "path", "gravel", "water", "building"];

/** What is on the ground at any point of the campus, at half-metre detail. */
export class GroundMap {
  private readonly cols: number;
  private readonly rows: number;
  private readonly kinds: Uint8Array;
  private readonly scale = 2;

  constructor(surfaces: Surface[], buildings: Building[], readonly area: Rect) {
    this.cols = (area.maxX - area.minX) * this.scale;
    this.rows = (area.maxZ - area.minZ) * this.scale;
    const canvas = new OffscreenCanvas(this.cols, this.rows);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const fill = (kind: GroundKind, rings: (readonly number[])[][], z: number) => {
      // The kind is stored in red, spaced out so blended edge pixels round to a real kind.
      context.fillStyle = `rgb(${KINDS.indexOf(kind) * 28} 0 0)`;
      context.beginPath();
      for (const ring of rings) {
        ring.forEach((p, i) => context[i ? "lineTo" : "moveTo"]((p[0]! - area.minX) * this.scale, (p[z]! - area.minZ) * this.scale));
        context.closePath();
      }
      context.fill("evenodd");
    };
    for (const surface of surfaces) fill(surface.kind, surface.rings, 1);
    for (const { faces, over } of buildings) if (over === undefined) for (const face of faces) fill("building", [face], 2);
    const pixels = context.getImageData(0, 0, this.cols, this.rows).data;
    this.kinds = Uint8Array.from({ length: this.cols * this.rows }, (_, i) => Math.round(pixels[i * 4]! / 28));
  }

  kindAt(x: number, z: number): GroundKind {
    const col = Math.floor((x - this.area.minX) * this.scale);
    const row = Math.floor((z - this.area.minZ) * this.scale);
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return "grass";
    return KINDS[this.kinds[row * this.cols + col]!]!;
  }
}
