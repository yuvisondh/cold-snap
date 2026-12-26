/**
 * A run is stored as where the player was five times a second. Times are not stored at all: sample 10 is always
 * 2.0 seconds in, so a recording cannot run backwards or claim a different time than its own length.
 *
 * Layout, base64 encoded: start x, y, z as three 32-bit numbers, then three bytes per sample:
 * step in x, step in z, and step in y doubled with the lowest bit set when indoors. Everything counts in 2 cm.
 */
export interface Sample { x: number; y: number; z: number; indoors: boolean }

export const SAMPLES_PER_SECOND = 5;
/** Ten minutes: long enough to shuffle the whole way frozen. */
export const MAX_SAMPLES = 600 * SAMPLES_PER_SECOND;
const UNIT = 0.02;
const HEADER = 12;
/** Base64 characters in the longest allowed recording. */
export const MAX_RECORDING = Math.ceil((HEADER + MAX_SAMPLES * 3) / 3) * 4;

type Units = [x: number, y: number, z: number];
const metres = ([x, y, z]: Units, indoors: boolean): Sample => ({ x: x * UNIT, y: y * UNIT, z: z * UNIT, indoors });

export class Recorder {
  private readonly bytes: number[] = [];
  private at: Units | null = null;

  /** Stores a sample and returns it as a replay will see it, or null when it is too far from the last one to be a step. */
  add({ x, y, z, indoors }: Sample): Sample | null {
    const next: Units = [Math.round(x / UNIT), Math.round(y / UNIT), Math.round(z / UNIT)];
    if (!next.every(Number.isFinite)) return null;
    if (!this.at) {
      const head = new DataView(new ArrayBuffer(HEADER));
      next.forEach((value, i) => head.setInt32(i * 4, value));
      this.bytes.push(...new Uint8Array(head.buffer));
    } else {
      const dx = next[0] - this.at[0], dz = next[2] - this.at[2];
      if (Math.abs(dx) > 127 || Math.abs(dz) > 127) return null;
      // A long fall may outrun the format for a moment; the height catches up over the next samples.
      const dy = Math.max(-64, Math.min(63, next[1] - this.at[1]));
      next[1] = this.at[1] + dy;
      this.bytes.push(dx & 255, dz & 255, ((dy << 1) & 254) | (indoors ? 1 : 0));
    }
    this.at = next;
    return metres(next, indoors);
  }

  get text(): string {
    let binary = "";
    for (const byte of this.bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }
}

/** All samples of a recording, or null when the text is not one. */
export function decode(text: string): Sample[] | null {
  if (text.length > MAX_RECORDING) return null;
  let binary: string;
  try { binary = atob(text); } catch { return null; }
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  if (bytes.length < HEADER + 3 || (bytes.length - HEADER) % 3) return null;
  const view = new DataView(bytes.buffer);
  const at: Units = [view.getInt32(0), view.getInt32(4), view.getInt32(8)];
  const samples = [metres(at, false)];
  for (let i = HEADER; i < bytes.length; i += 3) {
    at[0] += view.getInt8(i);
    at[2] += view.getInt8(i + 1);
    at[1] += view.getInt8(i + 2) >> 1;
    samples.push(metres(at, (bytes[i + 2]! & 1) === 1));
  }
  return samples;
}

/** Recordings being shown as ghosts, so they are unpacked once and not every frame. */
const open = new Map<string, Sample[] | null>();

export interface Ghost extends Sample { /** Compass degrees, clockwise from north. */ heading: number }

/** Where a recorded runner was at a moment, smoothly between samples. Stays at the finish afterwards. */
export function ghostAt(recording: string, ms: number): Ghost | null {
  if (!open.has(recording)) {
    if (open.size > 20) open.clear();
    open.set(recording, decode(recording));
  }
  const samples = open.get(recording);
  if (!samples) return null;
  const last = samples.length - 1;
  const time = Math.max(0, Math.min(last, (ms / 1000) * SAMPLES_PER_SECOND));
  const i = Math.min(last - 1, Math.floor(time));
  const t = time - i;
  const a = samples[Math.max(0, i - 1)]!, b = samples[i]!, c = samples[i + 1]!, d = samples[Math.min(last, i + 2)]!;
  // Catmull-Rom curve through the samples.
  const curve = (axis: "x" | "y" | "z") =>
    b[axis] + 0.5 * t * (c[axis] - a[axis] + t * (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis] + t * (3 * (b[axis] - c[axis]) + d[axis] - a[axis])));
  // Face along the curve; when standing still, keep facing the way of the latest real step.
  let dx = (c.x - a.x) * (1 - t) + (d.x - b.x) * t;
  let dz = (c.z - a.z) * (1 - t) + (d.z - b.z) * t;
  for (let step = i; step > 0 && Math.abs(dx) + Math.abs(dz) < 0.1; step--) {
    dx = samples[step]!.x - samples[step - 1]!.x;
    dz = samples[step]!.z - samples[step - 1]!.z;
  }
  return { x: curve("x"), y: curve("y"), z: curve("z"), indoors: c.indoors, heading: ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360 };
}
