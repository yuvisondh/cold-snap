/** An upright box people cannot walk through: its middle, its size along x, y and z, and its turn around y. */
export type Block = [x: number, y: number, z: number, w: number, h: number, d: number, turn: number];

/** Between two points on the ground, `wide` across. */
export function block(ax: number, az: number, bx: number, bz: number, wide: number, low: number, high: number): Block {
  return [(ax + bx) / 2, (low + high) / 2, (az + bz) / 2, Math.hypot(bx - ax, bz - az), high - low, wide, Math.atan2(-(bz - az), bx - ax)];
}
