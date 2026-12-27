import { attribute, cos, float, Fn, length, max, min, mix, normalLocal, sin, smoothstep, time, vec2, vec3 } from "three/tsl";
import { BufferGeometry, Color, Float32BufferAttribute, Mesh, ShapeUtils, Uint8BufferAttribute, Vector2, type Node } from "three/webgpu";
import type { SurfaceMaterial } from "../materials";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { BANNER } from "./things";

/*
 * Banners on lamp posts and flags on poles, all in one mesh, moved by the wind on the graphics card.
 * Banners are plain fields of colour. Flags are those of Canada and Alberta, simplified, or plain cloth.
 */

export interface Hanging {
  k: "banner" | "flag";
  x: number;
  y: number;
  z: number;
  turn: number;
  /** Height of the pole. */
  n: number;
  /** Height of the flag, where a photograph shows it. */
  w: number | undefined;
  c: string;
}

type Point = [number, number];
const RED = "#c8202b";
const WHITE = "#efeeea";

/** Half of a maple leaf, tip to stem, on a field one high. */
const LEAF: Point[] = [
  [0, 0.4], [0.062, 0.29], [0.12, 0.315], [0.095, 0.13], [0.185, 0.225], [0.205, 0.175], [0.3, 0.19], [0.265, 0.085], [0.31, 0.055], [0.15, -0.09], [0.17, -0.15], [0.012, -0.125], [0.02, -0.33], [0, -0.33],
];
const SHIELD: Point[] = [[0, 0.24], [0.17, 0.24], [0.17, -0.02], [0.13, -0.14], [0, -0.25]];
const mirrored = (half: Point[]): Point[] => [...half, ...half.slice(1, -1).reverse().map(([x, y]): Point => [-x, y])];

/** Colours of the two banners on a post: field, slanted band, foot. */
const BANNERS: Record<string, [string, string, string][]> = {
  red: [["#c4142a", "#d22b42", "#c8468c"], ["#c4142a", "#e9e4e0", "#b5174a"]],
  orange: [["#e6e2d8", "#d5562e", "#5fae95"], ["#d9532c", "#e87a3a", "#d9532c"]],
  gold: [["#e2a51c", "#ece6da", "#d9ae2c"], ["#e2a51c", "#f0c650", "#c9b23c"]],
};

class Cloth {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];
  readonly tint: number[] = [];
  readonly wear: number[] = [];
  /** How the point hangs: share of the way from the pole, share of the way up, side of the cloth, 1 for a flag. */
  readonly hang: number[] = [];
  readonly index: number[] = [];

  /** A patch with corners given in metres across and up from the anchor; `w` and `h` are the whole cloth's size. */
  patch(at: Hanging, points: Point[], triangles: number[][], w: number, h: number, hex: string, side: number, lift = 0): void {
    const flag = at.k === "flag";
    const first = this.position.length / 3;
    const c = new Color(hex);
    const bytes = [c.r, c.g, c.b].map((v) => Math.round(Math.sqrt(v) * 255));
    const [dx, dz] = [Math.cos(at.turn), -Math.sin(at.turn)];
    for (const [u, v] of points) {
      // Flags are laid out by the wind, so only their mast is needed here.
      if (flag) this.position.push(at.x, at.y, at.z);
      else this.position.push(at.x + dx * u - dz * lift * side, at.y + v, at.z + dz * u + dx * lift * side);
      this.normal.push(-dz * side, 0, dx * side);
      this.uv.push(u, v);
      this.tint.push(...bytes, 255);
      this.wear.push(255, 0, 20, 128);
      const from = Math.abs(u) - 0.07;
      this.hang.push(flag ? u : Math.min(Math.max(from / w, 0), 1), flag ? v : Math.min(Math.max((v - BANNER.top) / h + 1, 0), 1), side * (1 + lift), flag ? 1 : 0);
    }
    for (const [i, j, k] of triangles) side > 0 ? this.index.push(first + i!, first + j!, first + k!) : this.index.push(first + i!, first + k!, first + j!);
  }

  /** A rectangle cut into a grid. */
  field(at: Hanging, x0: number, y0: number, x1: number, y1: number, nx: number, ny: number, w: number, h: number, hex: string): void {
    const points: Point[] = [];
    const triangles: number[][] = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) points.push([x0 + ((x1 - x0) * i) / nx, y0 + ((y1 - y0) * j) / ny]);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i;
        triangles.push([a, a + 1, a + nx + 2], [a, a + nx + 2, a + nx + 1]);
      }
    }
    for (const side of [1, -1]) this.patch(at, points, triangles, w, h, hex, side);
  }

  /** A sign sewn on both sides. */
  badge(at: Hanging, outline: Point[], x: number, y: number, size: number, w: number, h: number, hex: string, lift = 0.006): void {
    const points = outline.map(([u, v]): Point => [x + u * size, y + v * size]);
    const flat = points.map(([u, v]) => new Vector2(u, v));
    if (ShapeUtils.isClockWise(flat)) {
      flat.reverse();
      points.reverse();
    }
    const triangles = ShapeUtils.triangulateShape(flat, []);
    for (const side of [1, -1]) this.patch(at, points, triangles, w, h, hex, side, lift);
  }
}

function banner(cloth: Cloth, at: Hanging): void {
  const { wide, high, top } = BANNER;
  const looks = BANNERS[at.c] ?? BANNERS.red!;
  looks.forEach(([field, band, foot], i) => {
    const x0 = i ? 0.07 : -0.07 - wide;
    const low = top - high;
    cloth.field(at, x0, low, x0 + wide, low + 0.26, 3, 2, wide, high, foot);
    cloth.field(at, x0, low + 0.26, x0 + wide, top, 3, 5, wide, high, field);
    cloth.badge(at, [[0, 0.32], [wide, 0.52], [wide, 0.86], [0, 0.6]], x0, low, 1, wide, high, band);
  });
}

function flag(cloth: Cloth, at: Hanging): void {
  // Two to one. Where no photograph shows its size: as large as fits the pole, about a sixth of its height.
  const h = at.w ?? Math.min(Math.max(at.n / 6.2, 0.9), 1.8);
  const w = h * 2;
  const mast: Hanging = { ...at, y: at.y + at.n - 0.22 - h };
  const strip = (from: number, to: number, hex: string) => cloth.field(mast, w * from, 0, w * to, h, Math.max(Math.round((to - from) * 16), 2), 4, w, h, hex);
  if (at.c === "alberta" || at.c === "blue") {
    strip(0, 1, "#0d3b8a");
    cloth.badge(mast, mirrored(SHIELD), w / 2, h / 2, h * 1.05, w, h, "#e9e6da", 0.005);
    cloth.badge(mast, mirrored([[0, -0.02], [0.155, -0.02], [0.12, -0.13], [0, -0.235]]), w / 2, h / 2, h * 1.05, w, h, "#c89b2c", 0.009);
    cloth.badge(mast, mirrored([[0, 0.07], [0.158, 0.05], [0.158, -0.03], [0, -0.03]]), w / 2, h / 2, h * 1.05, w, h, "#3f7a45", 0.009);
    cloth.badge(mast, [[-0.158, 0.145], [0.158, 0.145], [0.158, 0.175], [-0.158, 0.175]], w / 2, h / 2, h * 1.05, w, h, RED, 0.009);
    cloth.badge(mast, [[-0.016, 0.09], [0.016, 0.09], [0.016, 0.228], [-0.016, 0.228]], w / 2, h / 2, h * 1.05, w, h, RED, 0.01);
  } else if (at.c === "plain") {
    strip(0, 1, "#e3b23a");
  } else {
    strip(0, 0.25, RED);
    strip(0.25, 0.75, WHITE);
    strip(0.75, 1, RED);
    cloth.badge(mast, mirrored(LEAF), w / 2, h / 2, h, w, h, RED);
  }
}

/** Moves a point of cloth. Banners are held above and below and belly out; flags stream from the mast or hang down it. */
const blown = /*@__PURE__*/ Fn(() => {
  const hang = attribute<"vec4">("hang", "vec4");
  const rest = attribute<"vec3">("position", "vec3");
  const face = attribute<"vec3">("normal", "vec3");
  const speed = min(length(shared.wind), 18).toVar();
  const blow = shared.wind.div(max(length(shared.wind), 0.01)).toVar();
  const phase = rest.x.mul(1.7).add(rest.z.mul(2.3));
  const side = hang.z.sign();

  // Banner: the middle swells away from the wind, the outer edge flaps a little.
  const belly = sin(hang.y.mul(Math.PI)).mul(mix(float(0.5), 1, hang.x));
  const out = face.xz.mul(side);
  const push = blow.dot(out).mul(speed).mul(0.011).add(sin(time.mul(speed.mul(0.45).add(1.2)).add(phase).add(hang.y.mul(4)).add(hang.x.mul(2))).mul(speed).mul(0.0035));
  const banner = rest.add(vec3(out.x, 0, out.y).mul(belly.mul(push)));
  const bannerNormal = face.add(vec3(0, cos(hang.y.mul(Math.PI)).mul(push).mul(-2.6).mul(side), 0));

  // Flag: how far it is lifted, then folds in the slack and waves in the wind.
  const lift = smoothstep(0.4, 8.5, speed.mul(sin(time.mul(0.7).add(phase)).mul(0.13).add(0.95))).toVar();
  const fall = mix(1.42, 0.1, lift).toVar();
  const [along, down] = [cos(fall), sin(fall)];
  const beat = hang.x.mul(mix(9, 3.6, lift)).sub(time.mul(speed.mul(0.62).add(0.7))).add(hang.y.mul(0.8)).add(phase).toVar();
  const loose = smoothstep(0, 0.7, hang.x);
  const swing = mix(0.055, 0.13, lift).mul(loose);
  const across = vec2(blow.y.negate(), blow.x);
  const wave = sin(beat).mul(swing);
  const proud = hang.z.abs().sub(1).mul(side);
  const reach = hang.x.mul(along).add(0.06);
  // Hanging cloth gathers towards the pole.
  const flat = blow.mul(reach).add(across.mul(wave.add(proud)));
  const flag = vec3(rest.x.add(flat.x), rest.y.add(hang.y).sub(hang.x.mul(down).mul(mix(0.62, 1, lift))), rest.z.add(flat.y));
  const slope = cos(beat).mul(swing).mul(mix(9, 3.6, lift));
  const turned = across.sub(blow.mul(slope)).normalize().mul(side);
  const flagNormal = vec3(turned.x, 0, turned.y);

  normalLocal.assign(mix(bannerNormal, flagNormal, hang.w).normalize());
  return mix(banner, flag, hang.w);
});

/** One mesh with every banner and flag. */
export function createCloth(world: World, hangings: Hanging[]): Mesh {
  const cloth = new Cloth();
  for (const at of hangings) (at.k === "flag" ? flag : banner)(cloth, at);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(cloth.position, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(cloth.normal, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(cloth.uv, 2));
  geometry.setAttribute("hang", new Float32BufferAttribute(cloth.hang, 4));
  geometry.setAttribute("tint", new Uint8BufferAttribute(cloth.tint, 4, true));
  geometry.setAttribute("color", new Uint8BufferAttribute(cloth.wear, 4, true));
  geometry.setIndex(cloth.index);
  const material = (world.material("fabric#vertex") as SurfaceMaterial).with({});
  material.positionNode = blown() as unknown as Node<"vec3">;
  const mesh = new Mesh(geometry, material);
  mesh.name = "dressing cloth";
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
