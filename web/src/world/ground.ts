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

/** Rows of the picture read at a time. */
const STRIP = 64;

/** What is on the ground at any point of the campus, at half-metre detail. */
export class GroundMap {
  private readonly cols: number;
  private readonly rows: number;
  /** Two points in one byte, the first in the low half. */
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
    this.kinds = new Uint8Array(Math.ceil((this.cols * this.rows) / 2));
    // The whole picture is 47 MB, so it is read in strips and then let go, not left for the browser to clear some day.
    for (let top = 0; top < this.rows; top += STRIP) {
      const { data } = context.getImageData(0, top, this.cols, Math.min(STRIP, this.rows - top));
      for (let i = 0, at = top * this.cols; i < data.length; i += 4, at++) {
        const kind = Math.round(data[i]! / 28);
        // The faintest edges of an area on open grass come back too red, past the last kind. They are grass.
        if (kind < KINDS.length) this.kinds[at >> 1]! |= kind << ((at & 1) * 4);
      }
    }
    canvas.width = canvas.height = 0;
  }

  kindAt(x: number, z: number): GroundKind {
    const col = Math.floor((x - this.area.minX) * this.scale);
    const row = Math.floor((z - this.area.minZ) * this.scale);
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return "grass";
    const at = row * this.cols + col;
    return KINDS[(this.kinds[at >> 1]! >> ((at & 1) * 4)) & 15]!;
  }
}
