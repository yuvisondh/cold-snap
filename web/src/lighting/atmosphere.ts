/**
 * Light scattered by clear air, worked out on the processor so the same numbers feed shaders, tests and other modules.
 * Method: Hillaire 2020, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique". Lengths are kilometres.
 */
export type Rgb = [number, number, number];

const GROUND = 6361.1;
const TOP = 6460;
/** Calgary is about 1.1 km up, so the air above it is thinner than at the sea. */
const SITE = 1.1;
const RAYLEIGH: Rgb = [0.005802, 0.013558, 0.0331];
const OZONE: Rgb = [0.00065, 0.001881, 0.000085];
/** Dry prairie air carries little dust. */
const MIE_SCATTER = 0.0026;
const MIE_EXTINCT = 0.0029;
const MIE_HEIGHT = 1.2;
const EYE = GROUND + 0.05;
const GROUND_ALBEDO = 0.25;

/** The sky table: columns are compass directions from north, rows are elevation from the horizon up, packed towards the horizon. */
export const SKY_COLS = 64;
export const SKY_ROWS = 40;
export const rowElevation = (row: number): number => (Math.PI / 2) * (row / (SKY_ROWS - 1)) ** 2;

const T_HEIGHTS = 32;
const T_ANGLES = 128;
const M_SIZE = 16;

const clamp = (x: number, low: number, high: number) => Math.min(Math.max(x, low), high);

/** Distance along a ray from radius `r` to a sphere, or -1. `mu` is the cosine of the angle from straight up. */
function toSphere(r: number, mu: number, sphere: number): number {
  const inside = r * r * (mu * mu - 1) + sphere * sphere;
  if (inside < 0) return -1;
  const far = -r * mu + Math.sqrt(inside);
  const near = -r * mu - Math.sqrt(inside);
  return near > 0 ? near : far;
}

const rayleighAt = (height: number) => Math.exp(-(height + SITE) / 8);
const mieAt = (height: number) => Math.exp(-height / MIE_HEIGHT);
const ozoneAt = (height: number) => Math.max(0, 1 - Math.abs(height + SITE - 25) / 15);

export class Atmosphere {
  private readonly transmittance = new Float32Array(T_HEIGHTS * T_ANGLES * 3);
  private readonly multiple = new Float32Array(M_SIZE * M_SIZE * 3);
  private readonly t: Rgb = [0, 0, 0];

  constructor() {
    this.fillTransmittance();
    this.fillMultiple();
  }

  /** Share of light that survives from the edge of space to radius `r`, coming from an angle with cosine `mu`. */
  through(r: number, mu: number, out: Rgb): Rgb {
    const horizon = -Math.sqrt(Math.max(0, 1 - (GROUND / r) ** 2));
    // The sun is half a degree wide, so it fades over the horizon instead of switching off.
    const visible = clamp((mu - horizon) / 0.0093 + 0.5, 0, 1);
    const row = Math.sqrt(clamp((r - GROUND) / (TOP - GROUND), 0, 1)) * (T_HEIGHTS - 1);
    const col = Math.sqrt(clamp((mu - horizon) / (1 - horizon), 0, 1)) * (T_ANGLES - 1);
    const [i, j] = [Math.min(Math.floor(row), T_HEIGHTS - 2), Math.min(Math.floor(col), T_ANGLES - 2)];
    const [a, b] = [row - i, col - j];
    const table = this.transmittance;
    for (let c = 0; c < 3; c++) {
      const at = (y: number, x: number) => table[(y * T_ANGLES + x) * 3 + c]!;
      out[c] = visible * ((at(i, j) * (1 - b) + at(i, j + 1) * b) * (1 - a) + (at(i + 1, j) * (1 - b) + at(i + 1, j + 1) * b) * a);
    }
    return out;
  }

  /** Share of sunlight in space that reaches `height` km above campus, for a sun `elevation` in degrees. */
  sunlight(elevation: number, height = 0.05): Rgb {
    return this.through(GROUND + height, Math.sin((elevation * Math.PI) / 180), [0, 0, 0]);
  }

  private fillTransmittance(): void {
    for (let i = 0; i < T_HEIGHTS; i++) {
      const r = GROUND + (i / (T_HEIGHTS - 1)) ** 2 * (TOP - GROUND);
      const horizon = -Math.sqrt(Math.max(0, 1 - (GROUND / r) ** 2));
      for (let j = 0; j < T_ANGLES; j++) {
        const mu = horizon + (j / (T_ANGLES - 1)) ** 2 * (1 - horizon);
        const length = Math.max(toSphere(r + 1e-4, mu, TOP), 0);
        const depth: Rgb = [0, 0, 0];
        const steps = 48;
        for (let s = 0; s < steps; s++) {
          // Short steps first, where the air is thickest.
          const [near, far] = [(s / steps) ** 2 * length, ((s + 1) / steps) ** 2 * length];
          const d = (near + far) / 2;
          const height = Math.sqrt(r * r + d * d + 2 * r * mu * d) - GROUND;
          for (let c = 0; c < 3; c++) {
            depth[c]! += (RAYLEIGH[c]! * rayleighAt(height) + MIE_EXTINCT * mieAt(height) + OZONE[c]! * ozoneAt(height)) * (far - near);
          }
        }
        for (let c = 0; c < 3; c++) this.transmittance[(i * T_ANGLES + j) * 3 + c] = Math.exp(-depth[c]!);
      }
    }
  }

  /** Light that has bounced between air molecules more than once, for each height and sun angle. */
  private fillMultiple(): void {
    const t: Rgb = [0, 0, 0];
    for (let i = 0; i < M_SIZE; i++) {
      const r = GROUND + 0.01 + (i / (M_SIZE - 1)) ** 2 * (TOP - GROUND - 0.02);
      for (let j = 0; j < M_SIZE; j++) {
        const sun = -0.3 + 1.3 * (j / (M_SIZE - 1)) ** 1.5;
        const second: Rgb = [0, 0, 0];
        const spread: Rgb = [0, 0, 0];
        const rays = 48;
        for (let k = 0; k < rays; k++) {
          const mu = 1 - (2 * (k + 0.5)) / rays;
          const around = k * 2.39996;
          const towards = mu * sun + Math.sqrt((1 - mu * mu) * Math.max(0, 1 - sun * sun)) * Math.cos(around);
          const ground = mu < -Math.sqrt(Math.max(0, 1 - (GROUND / r) ** 2));
          const length = Math.max(toSphere(r, mu, ground ? GROUND : TOP), 0);
          const clear: Rgb = [1, 1, 1];
          const steps = 16;
          for (let s = 0; s < steps; s++) {
            const d = ((s + 0.5) / steps) * length;
            const step = length / steps;
            const here = Math.sqrt(r * r + d * d + 2 * r * mu * d);
            const height = here - GROUND;
            this.through(here, clamp((r * sun + d * towards) / here, -1, 1), t);
            for (let c = 0; c < 3; c++) {
              const scatter = RAYLEIGH[c]! * rayleighAt(height) + MIE_SCATTER * mieAt(height);
              const lost = scatter + (MIE_EXTINCT - MIE_SCATTER) * mieAt(height) + OZONE[c]! * ozoneAt(height);
              const kept = Math.exp(-lost * step);
              const share = (scatter * (1 - kept)) / Math.max(lost, 1e-9);
              second[c]! += (clear[c]! * share * t[c]!) / rays / (4 * Math.PI);
              spread[c]! += (clear[c]! * share) / rays;
              clear[c]! *= kept;
            }
          }
          if (ground) {
            const height = GROUND;
            const cosine = clamp((r * sun + length * towards) / height, -1, 1);
            this.through(height, cosine, t);
            for (let c = 0; c < 3; c++) second[c]! += (clear[c]! * t[c]! * Math.max(cosine, 0) * GROUND_ALBEDO) / Math.PI / rays;
          }
        }
        for (let c = 0; c < 3; c++) this.multiple[(i * M_SIZE + j) * 3 + c] = second[c]! / (1 - spread[c]!);
      }
    }
  }

  private multipleAt(r: number, sun: number, c: number): number {
    const row = Math.sqrt(clamp((r - GROUND) / (TOP - GROUND), 0, 1)) * (M_SIZE - 1);
    const col = clamp((sun + 0.3) / 1.3, 0, 1) ** (1 / 1.5) * (M_SIZE - 1);
    const [i, j] = [Math.min(Math.floor(row), M_SIZE - 2), Math.min(Math.floor(col), M_SIZE - 2)];
    const [a, b] = [row - i, col - j];
    const at = (y: number, x: number) => this.multiple[(y * M_SIZE + x) * 3 + c]!;
    return (at(i, j) * (1 - b) + at(i, j + 1) * b) * (1 - a) + (at(i + 1, j) * (1 - b) + at(i + 1, j + 1) * b) * a;
  }

  /**
   * Adds the light one sky row receives from a sun or moon of strength 1 to `air`, and the part scattered by dust to
   * `dust`. Dust light still needs the phase function, which shaders apply because it is too sharp for a small table.
   */
  addRow(row: number, direction: readonly number[], strength: number, air: Float32Array, dust: Float32Array): void {
    const elevation = rowElevation(row);
    const [up, flat] = [Math.sin(elevation), Math.cos(elevation)];
    const length = toSphere(EYE, up, TOP);
    const t = this.t;
    const sunUp = direction[1]!;
    const steps = 20;
    // Air and dust density do not depend on the compass direction, so each step is prepared once per row.
    const here: number[] = [];
    const weights: number[] = [];
    const clear: Rgb = [1, 1, 1];
    for (let s = 0; s < steps; s++) {
      const [near, far] = [(s / steps) ** 2 * length, ((s + 1) / steps) ** 2 * length];
      const d = (near + far) / 2;
      const r = Math.sqrt(EYE * EYE + d * d + 2 * EYE * up * d);
      const height = r - GROUND;
      here.push(d, r);
      for (let c = 0; c < 3; c++) {
        const rayleigh = RAYLEIGH[c]! * rayleighAt(height);
        const mie = MIE_SCATTER * mieAt(height);
        const lost = rayleigh + MIE_EXTINCT * mieAt(height) + OZONE[c]! * ozoneAt(height);
        const kept = Math.exp(-lost * (far - near));
        const share = (clear[c]! * (1 - kept)) / Math.max(lost, 1e-9);
        weights.push(rayleigh * share, mie * share);
        clear[c]! *= kept;
      }
    }
    for (let col = 0; col < SKY_COLS; col++) {
      const azimuth = (col / SKY_COLS) * 2 * Math.PI;
      const towards = Math.sin(azimuth) * flat * direction[0]! + up * sunUp - Math.cos(azimuth) * flat * direction[2]!;
      const phase = (3 / (16 * Math.PI)) * (1 + towards * towards) * strength;
      const at = (row * SKY_COLS + col) * 4;
      for (let s = 0; s < steps; s++) {
        const [d, r] = [here[s * 2]!, here[s * 2 + 1]!];
        const sun = clamp((EYE * sunUp + d * towards) / r, -1, 1);
        this.through(r, sun, t);
        for (let c = 0; c < 3; c++) {
          const rayleigh = weights[(s * 3 + c) * 2]!;
          const mie = weights[(s * 3 + c) * 2 + 1]!;
          air[at + c]! += rayleigh * phase * t[c]! + (rayleigh + mie) * this.multipleAt(r, sun, c) * strength;
          dust[at + c]! += mie * t[c]! * strength;
        }
      }
    }
  }
}

/** How strongly dust scatters light by angle: Henyey-Greenstein with the Cornette-Shanks correction. */
export function dustPhase(cosine: number, g = 0.78): number {
  const k = (3 / (8 * Math.PI)) * ((1 - g * g) / (2 + g * g));
  return (k * (1 + cosine * cosine)) / (1 + g * g - 2 * g * cosine) ** 1.5;
}
