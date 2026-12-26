/**
 * University station in its own metres: `a` runs along the platform (towards downtown), `b` across it (towards the houses).
 * The origin and directions are fitted to the City's 3D shape of the station (id 1371864).
 */
export const STATION = { x: 434.5, z: -226.5, along: [0.4433, 0.8964], across: [0.8964, -0.4433] } as const;

/** Platform ends, edges and height: from OpenStreetMap, moved to the City survey, and the City's 2 m elevation grid. */
export const PLATFORM = {
  start: -41, end: 63.8, west: -2.82, east: 5.45,
  /** Height at `start` and rise per metre along `a`. */
  y: 5.24, slope: -0.0037,
  /** Platform above rail top, so train floors meet it. */
  step: 0.98,
};

/** Station metres for a world position. */
export function across(x: number, z: number): [a: number, b: number] {
  const [dx, dz] = [x - STATION.x, z - STATION.z];
  return [dx * STATION.along[0] + dz * STATION.along[1], dx * STATION.across[0] + dz * STATION.across[1]];
}
