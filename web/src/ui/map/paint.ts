import { SPOTS } from "../search";
import { font } from "../fonts";
import type { MapState } from "./map";

/** Ice is outside and ember is inside, here and everywhere else in the interface. */
export const COLOURS = {
  day: {
    ground: "#ebe8e0", road: "#fbfaf6", parking: "#dedad0", walk: "#f5f2eb", city: "#d5d1c6", campus: "#5d6d64", shadow: "#14201b1f",
    code: "#ffffff", name: "#1f2b27", halo: "#f5f2eb", outside: "#2f5d4c", inside: "#b45a2c", casing: "#fbfaf6", me: "#1f2b27", way: "#3c7694",
  },
  night: {
    ground: "#171d1b", road: "#35403b", parking: "#1f2724", walk: "#28322e", city: "#2e3833", campus: "#a7b3ab", shadow: "#00000060",
    code: "#14201b", name: "#f0ede5", halo: "#14201b", outside: "#c9dfd2", inside: "#e59a68", casing: "#14201b", me: "#f0ede5", way: "#8fbdd6",
  },
};
export const LINE_RED = "#b32b36";

export interface Painter {
  g: CanvasRenderingContext2D;
  w: number;
  h: number;
  c: (typeof COLOURS)["day"];
  /** Pixels per metre. */
  scale: number;
  mini: boolean;
  /** How wide a place is, in metres. */
  width: (id: string) => number;
  state: MapState;
  at: (x: number, z: number) => [number, number];
}

export function paintRoute({ g, c, mini, state: { route, step }, at }: Painter): void {
  if (!route) return;
  const width = mini ? 4 : 6;
  const trace = (points: { x: number; z: number }[]) => {
    g.beginPath();
    points.forEach((p, i) => g[i ? "lineTo" : "moveTo"](...at(p.x, p.z)));
    g.stroke();
  };
  g.lineJoin = g.lineCap = "round";
  g.strokeStyle = c.casing;
  g.lineWidth = width + 5;
  for (const s of route.steps) trace(s.points);
  g.lineWidth = width;
  route.steps.forEach((s, i) => {
    g.globalAlpha = i < step ? 0.35 : 1;
    g.strokeStyle = s.kind === "indoor" ? c.inside : s.kind === "stairs" ? c.me : c.way;
    // Shape as well as colour: outside is solid, inside is dashed, stairs are short bars.
    g.lineCap = s.kind === "outdoor" ? "round" : "butt";
    g.setLineDash(s.kind === "indoor" ? [width * 1.7, width * 0.7] : s.kind === "stairs" ? [2.5, 2.5] : []);
    trace(s.points);
  });
  g.globalAlpha = 1;
  g.setLineDash([]);
  const end = route.steps.at(-1)?.points.at(-1);
  if (!end) return;
  const [x, y] = at(end.x, end.z);
  const r = mini ? 7 : 11;
  g.fillStyle = c.me;
  g.strokeStyle = c.casing;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(x, y);
  g.arc(x, y - r * 1.8, r, Math.PI * 0.8, Math.PI * 0.2);
  g.closePath();
  g.stroke();
  g.fill();
  g.fillStyle = c.casing;
  g.beginPath();
  g.arc(x, y - r * 1.8, r * 0.38, 0, 7);
  g.fill();
}

/** How wide an outline is, in its own units. Outlines hold only "M" (from the corner), "l" (from the last point) and "z". */
export function widthOf(outline: string): [west: number, east: number] {
  let x = 0, west = Infinity, east = -Infinity;
  for (const [, command, numbers] of outline.matchAll(/([Ml])([-\d\s]+)/g)) {
    for (const [i, n] of numbers!.match(/-?\d+/g)!.entries()) {
      if (i % 2) continue;
      x = command === "M" ? Number(n) : x + Number(n);
      west = Math.min(west, x);
      east = Math.max(east, x);
    }
  }
  return [west, east];
}

/** Codes stand on their buildings, so far away only the large ones have room for theirs. The others come with zooming in. */
export function paintLabels({ g, w, h, c, scale, mini, width, state, at }: Painter): void {
  const { selected } = state;
  const taken: [number, number, number, number][] = [];
  const claim = (left: number, top: number, right: number, bottom: number) => {
    if (taken.some(([l, t, r, b]) => right > l && left < r && bottom > t && top < b)) return false;
    taken.push([left, top, right, bottom]);
    return true;
  };
  const write = (text: string, x: number, y: number, fill: string, edge: string) => {
    g.strokeStyle = edge;
    g.strokeText(text, x, y);
    g.fillStyle = fill;
    g.fillText(text, x, y);
  };
  const size = mini ? 12 : scale > 1.2 ? 18 : scale > 0.7 ? 15 : 13;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  const rank = (id: string, use: string) => (id === selected?.id ? -1e6 : use === "transit" ? -1e5 : -width(id));
  const shown = [...SPOTS].sort((a, b) => rank(a.id, a.use) - rank(b.id, b.use));
  const names: [string, number, number, boolean][] = [];
  for (const spot of shown) {
    const [x, y] = at(spot.x, spot.z);
    if (x < -40 || y < -20 || x > w + 40 || y > h + 20) continue;
    const chosen = spot === selected;
    if (spot.use === "transit") {
      stationSign(g, x, y, mini ? 8 : 12, c.casing);
      taken.push([x - 14, y - 14, x + 14, y + 14]);
    } else {
      if (scale < 0.42 && !chosen) continue;
      g.font = font(size);
      const half = g.measureText(spot.id).width / 2 + 2;
      if (!chosen && width(spot.id) * scale < half * 1.6) continue;
      if (!claim(x - half - 2, y - size / 2 - 2, x + half + 2, y + size / 2 + 2)) continue;
      g.lineWidth = 3;
      write(spot.id, x, y + 1, c.code, chosen ? c.outside : c.campus);
      if (state.found.has(spot.id) && !mini) g.fillRect(x - half + 2, y + size / 2 + 1, half * 2 - 4, 2);
    }
    if (!mini && (scale > 1.5 || chosen)) names.push([spot.name, x, y + size + 9, chosen]);
  }
  g.font = font(13, 550);
  g.lineWidth = 4;
  for (const [name, x, y, chosen] of names) {
    const half = g.measureText(name).width / 2;
    // The name of the chosen place is always whole, even with its building at the edge.
    const middle = chosen ? Math.min(Math.max(x, half + 8), w - half - 8) : x;
    if (claim(middle - half, y - 8, middle + half, y + 8) || chosen) write(name, middle, y, c.name, c.halo);
  }
}

function stationSign(g: CanvasRenderingContext2D, x: number, y: number, r: number, edge: string): void {
  g.beginPath();
  g.roundRect(x - r, y - r, r * 2, r * 2, 4);
  g.strokeStyle = edge;
  g.lineWidth = 3;
  g.stroke();
  g.fillStyle = LINE_RED;
  g.fill();
  g.fillStyle = "#ffffff";
  g.font = font(r * 1.6);
  g.fillText("C", x, y + 1);
}

export function paintDots({ g, w, h, c, mini, state: { me, selected, vehicles, ghosts }, at }: Painter): void {
  const turned = (x: number, z: number, heading: number, shape: () => void, fill: string) => {
    g.save();
    g.translate(...at(x, z));
    g.rotate((heading * Math.PI) / 180);
    g.beginPath();
    shape();
    g.strokeStyle = c.casing;
    g.lineWidth = 4;
    g.stroke();
    g.fillStyle = fill;
    g.fill();
    g.restore();
  };
  for (const v of vehicles) {
    const half = v.kind === "train" ? 14 : 7;
    turned(v.x, v.z, v.heading, () => g.roundRect(-3.5, -half, 7, half * 2, 2), v.kind === "train" ? LINE_RED : c.name);
  }
  for (const ghost of ghosts) turned(ghost.x, ghost.z, 0, () => g.arc(0, 0, 5, 0, 7), "#6f8593");
  // On the small map a goal out of sight becomes an arrow at the edge.
  if (mini && selected && me) {
    const [x, y] = at(selected.x, selected.z);
    const [dx, dy] = [x - w / 2, y - h / 2];
    const reach = Math.min((w / 2 - 15) / Math.abs(dx), (h / 2 - 15) / Math.abs(dy));
    if (reach < 1) {
      const edge = { x: me.x + (selected.x - me.x) * reach, z: me.z + (selected.z - me.z) * reach };
      turned(edge.x, edge.z, (Math.atan2(dx, -dy) * 180) / Math.PI, () => { g.moveTo(0, -10); g.lineTo(9, 7); g.lineTo(-9, 7); g.closePath(); }, c.outside);
    }
  }
  if (me) {
    turned(me.x, me.z, me.heading, () => {
      g.moveTo(0, -12);
      g.lineTo(9, 9);
      g.lineTo(0, 4.500);
      g.lineTo(-9, 9);
      g.closePath();
    }, c.me);
  }
}
