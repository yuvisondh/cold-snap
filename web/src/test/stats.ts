export interface Summary {
  mean: number;
  median: number;
  p95: number;
}

export interface Result {
  backend: string;
  tier: string;
  width: number;
  height: number;
  loadSeconds: number;
  calls: number;
  triangles: number;
  /** Time between frames, in milliseconds. */
  frame: Summary;
  /** Time the graphics chip spent per frame, where the browser can report it. */
  gpu: Summary | null;
}

export function summarise(values: number[]): Summary | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!;
  return { mean: values.reduce((a, b) => a + b) / values.length, median: at(0.5), p95: at(0.95) };
}
