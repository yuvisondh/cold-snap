import { h, room } from "./dom";
import { under } from "./screen";
import { saved } from "./state";
import { isHot } from "./words";

/** One straight piece of a frost fern, in units of the shorter screen side. `at` is how cold it must be to show. */
interface Needle { x: number; y: number; dx: number; dy: number; at: number; wide: number }

/** Repeatable random numbers, so the frost does not jump when the window changes. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ferns that start at the window's edge and grow inwards, with side needles at 60 degrees as real ice has. */
function growFerns(w: number, h: number): Needle[] {
  const random = seeded(7);
  const needles: Needle[] = [];
  const short = Math.min(w, h);
  const branch = (x: number, y: number, angle: number, length: number, start: number, end: number, depth: number) => {
    const pieces = Math.max(3, Math.round(length / (short * 0.016)));
    const step = length / pieces;
    for (let i = 0; i < pieces; i++) {
      const at = start + ((end - start) * i) / pieces;
      angle += (random() - 0.5) * 0.16;
      const dx = Math.cos(angle) * step;
      const dy = Math.sin(angle) * step;
      needles.push({ x, y, dx, dy, at, wide: (depth === 0 ? 2.1 : 1.1) * (1 - i / pieces) + 0.5 });
      x += dx;
      y += dy;
      if (depth < 2 && i > 0) {
        const reach = length * (depth ? 0.3 : 0.42) * (1 - i / pieces) * (0.6 + random() * 0.6);
        for (const side of [-1, 1]) if (random() < 0.86) branch(x, y, angle + side * (Math.PI / 3), reach, at, Math.min(1, at + (end - start) * 0.5), depth + 1);
      }
    }
  };
  const around = 2 * (w + h);
  const count = Math.round(around / (short * 0.12));
  for (let i = 0; i < count; i++) {
    let p = ((i + random()) / count) * around;
    let x = 0, y = 0, inwards = 0;
    if (p < w) [x, y, inwards] = [p, 0, Math.PI / 2];
    else if ((p -= w) < h) [x, y, inwards] = [w, p, Math.PI];
    else if ((p -= h) < w) [x, y, inwards] = [p, h, -Math.PI / 2];
    else [x, y, inwards] = [0, p - w, 0];
    // Corners freeze first and furthest, as they do on a real window.
    const corner = 1 - Math.min(Math.min(x, w - x) + Math.min(y, h - y), short * 0.5) / (short * 0.5);
    const start = random() * 0.5 * (1 - corner);
    branch(x, y, inwards + (random() - 0.5) * 0.9, short * (0.1 + random() * 0.13 + corner * 0.16), start, Math.min(1, start + 0.5), 0);
  }
  return needles;
}

const canvas = h("canvas", { class: "frost", "aria-hidden": "true", hidden: true });
const chill = h("div", { class: "chill", "aria-hidden": "true" });
const breath = h("div", { class: "breath", "aria-hidden": "true" });
under.append(chill, canvas, breath);

let needles: Needle[] = [];
let grownFor = "";
let drawn = -1;

/** `cold` is 0 (fine) to 1 (frozen, soaked or overheated). Ice only grows when it freezes. Redraws only when it changed enough to see. */
export function frost(cold: number, feelsLike = 0): void {
  chill.style.opacity = String(Math.min(0.92, cold ** 1.2));
  chill.dataset.hot = String(isHot({ feelsLike }));
  canvas.hidden = feelsLike > 2 || cold < 0.02;
  if (canvas.hidden) { drawn = -1; return; }
  const { width, height } = room;
  const size = `${width}x${height}`;
  if (size !== grownFor) {
    grownFor = size;
    canvas.width = width;
    canvas.height = height;
    needles = growFerns(width, height);
    drawn = -1;
  }
  if (Math.abs(cold - drawn) < 0.012) return;
  drawn = cold;
  const g = canvas.getContext("2d")!;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.lineCap = "round";
  for (const [offset, colour] of [[1.2, "#1b3a4a40"], [0, "#f4f8f7b3"]] as const) {
    g.strokeStyle = colour;
    // Lines of one width are drawn together: thousands of needles, a handful of strokes.
    for (const wide of [0.7, 1.3, 2.1]) {
      g.lineWidth = wide;
      g.beginPath();
      for (const n of needles) {
        if (n.at > cold || Math.abs(n.wide - wide) > 0.4) continue;
        g.moveTo(n.x + offset, n.y + offset);
        g.lineTo(n.x + n.dx + offset, n.y + n.dy + offset);
      }
      g.stroke();
    }
  }
}

let nextBreath = 0;
/** A cloud of breath now and then, faster when running and thicker when cold. */
export function breathe(seconds: number, speed: number, show: boolean): void {
  nextBreath -= seconds;
  if (nextBreath > 0 || saved.reducedMotion) return;
  nextBreath = speed > 4.5 ? 1.7 : speed > 2 ? 2.3 : 3.6;
  if (!show) return;
  breath.animate([
    { opacity: 0, scale: 0.35, easing: "ease-out" },
    { opacity: 0.75, offset: 0.25, easing: "ease-out" },
    { opacity: 0, scale: 1.35, translate: "-50% -9vmin" },
  ], 1600);
}
