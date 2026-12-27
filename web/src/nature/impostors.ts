import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type Object3D, type Texture } from "three/webgpu";
import { atan, attribute, cameraProjectionMatrix, float, floor, Fn, fract, int, length, max, mix, normalLocal, normalize, positionWorld, select, smoothstep, texture, varyingProperty, vec2, vec3, vec4 } from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { frame, photograph, view, type Pictures } from "./pictures";
import type { Plant } from "./place";
import { across, airy, along, BUDGET, column, cornerGeometry, facing, grain, juicy, laden, leafiness, leaning, settle, shapeOf, toned, viewer, type F, type Library, type V3, type V4 } from "./plants";

/** Heights of the eye the pictures are taken from, in radians above level. */
const PITCH = [0.06, 0.74];
const TALL = 1.6;
/** WebGPU allows no texture taller than this without asking. */
const SHEET = 8192;

/**
 * Far plants are pictures of the near ones, taken once the leaves are painted: bare wood in one, leaves in the other, so
 * one set of pictures serves every season. All far plants together are a single draw.
 */
export class Impostors {
  readonly objects: Object3D[];
  readonly pictures: Pictures;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly shadowGeometry = new InstancedBufferGeometry();
  private readonly data: InstancedBufferAttribute[];
  private readonly cells: { x: number; z: number; plants: Plant[] }[] = [];
  private at = { x: Infinity, z: Infinity };
  /** The next list while it is made. The graphics card shows the last one until then. */
  private making: Generator<undefined, void> | null = null;

  constructor(world: World, library: Library, plants: Plant[], twigs: Texture) {
    const phone = world.tier === "phone";
    const turns = phone ? 4 : 6;
    const wide = BUDGET[world.tier].tile;
    const columns = turns * PITCH.length;
    const shots = library.shapes.flatMap((_, row) => Array.from({ length: columns }, (_, column) => (
      { shape: row, column, row, cell: library.cells[row]!, angle: ((column % turns) * Math.PI * 2) / turns, pitch: PITCH[Math.floor(column / turns)]! })));
    this.pictures = photograph(world, library, shots, columns, library.shapes.length, wide, Math.min(Math.round(wide * TALL), Math.floor(SHEET / library.shapes.length)), "parts", twigs);

    const corners = cornerGeometry(1);
    this.data = ["place", "form", "detail"].map((name) => {
      const buffer = new InstancedBufferAttribute(new Float32Array(plants.length * 4), 4);
      for (const geometry of [this.geometry, this.shadowGeometry]) geometry.setAttribute(name, buffer);
      return buffer;
    });
    for (const geometry of [this.geometry, this.shadowGeometry]) {
      geometry.setIndex(corners.index);
      geometry.setAttribute("position", corners.blank);
      geometry.setAttribute("normal", corners.blank);
      geometry.instanceCount = 0;
    }

    const make = (shadow: boolean) => {
      const parts = pictureParts(library, this.pictures.target.texture, turns, shadow, world.tier);
      const material = airy(world, (world.material("leaf") as SurfaceMaterial).with(parts), 0.6);
      material.positionNode = parts.position;
      const mesh = new Mesh(shadow ? this.shadowGeometry : this.geometry, material);
      mesh.frustumCulled = false;
      mesh.layers.set(shadow ? 1 : 0);
      mesh.castShadow = shadow;
      mesh.receiveShadow = !shadow;
      return mesh;
    };
    this.objects = [make(false), make(true)];
    // For qa/trees.mjs, which counts the leaves in every row.
    Object.assign(this.objects[0]!, { name: "far plants", userData: { target: this.pictures.target, rows: library.shapes.length, names: library.names, first: library.first } });

    const size = 48;
    const cells = new Map<string, Plant[]>();
    for (const plant of plants) {
      const key = `${Math.floor(plant.x / size)},${Math.floor(plant.z / size)}`;
      const cell = cells.get(key);
      if (cell) cell.push(plant);
      else cells.set(key, [plant]);
    }
    for (const [key, list] of cells) {
      const [i, j] = key.split(",").map(Number) as [number, number];
      // Trees first, so shrubs can be left out where they are too far to see.
      this.cells.push({ x: (i + 0.5) * size, z: (j + 0.5) * size, plants: list.sort((a, b) => b.importance - a.importance) });
    }
  }

  /** Makes a new list when the viewer has moved a good way: for a walker a piece per frame, after a jump at once. */
  update(eye: { x: number; z: number }): void {
    const moved = Math.hypot(eye.x - this.at.x, eye.z - this.at.z);
    if (!this.making && moved >= 10) {
      this.at = { x: eye.x, z: eye.z };
      this.making = this.list(this.at);
    }
    do {
      if (this.making?.next().done) this.making = null;
    } while (this.making && moved > 50);
  }

  /** Puts nearby plants first, which is all shadows need. */
  private *list(eye: { x: number; z: number }): Generator<undefined, void> {
    const away = (c: { x: number; z: number }) => Math.hypot(c.x - eye.x, c.z - eye.z);
    this.cells.sort((a, b) => away(a) - away(b));
    const [place, form, detail] = this.data.map((d) => d.array as Float32Array) as [Float32Array, Float32Array, Float32Array];
    let count = 0;
    let shadows = 0;
    for (const [n, cell] of this.cells.entries()) {
      if (n % 50 === 0) yield;
      const distance = away(cell);
      for (const p of cell.plants) {
        if (p.trunk === 0 && distance > 60 + 330 * p.importance) break;
        const i = count++ * 4;
        place[i] = p.x, place[i + 1] = p.y, place[i + 2] = p.z, place[i + 3] = p.turn;
        form[i] = p.wide, form[i + 1] = p.tall, form[i + 2] = p.shape, form[i + 3] = p.kind;
        detail[i] = p.luck, detail[i + 1] = p.importance;
      }
      if (distance < 250) shadows = count;
    }
    this.geometry.instanceCount = count;
    this.shadowGeometry.instanceCount = shadows;
    for (const buffer of this.data) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, count * 4);
      buffer.needsUpdate = true;
    }
  }
}

const place = attribute<"vec4">("place", "vec4");
const form = attribute<"vec4">("form", "vec4");
const detail = attribute<"vec4">("detail", "vec4");

function pictureParts(library: Library, pictures: Texture, turns: number, shadow: boolean, tier: World["tier"]) {
  const budget = BUDGET[tier];
  const rows = library.shapes.length;
  const columns = turns * PITCH.length;
  const uvA = varyingProperty("vec2", "vPicA");
  const uvB = varyingProperty("vec2", "vPicB");
  /** Share of the next view round, how much of the plant shows, leaves left, luck. */
  const mixOut = varyingProperty("vec4", "vPicMix");
  const barkOut = varyingProperty("vec3", "vPicBark");
  const twigOut = varyingProperty("vec3", "vPicTwig");
  const leafOut = varyingProperty("vec3", "vPicLeaf");
  const fallOut = varyingProperty("vec3", "vPicFall");
  const needles = varyingProperty("float", "vPicNeedles");
  const topOut = varyingProperty("float", "vPicTop");

  const position = Fn(() => {
    const size = shapeOf(library, form.z, 1).toVar();
    const root = place.xyz;
    const middle = root.add(vec3(0, size.x.mul(form.y).mul(0.5), 0));
    const eye = facing(middle).toVar();
    const angle = atan(eye.x, eye.z).toVar();
    const high = eye.y.asin().greaterThan(detail.x.mul(0.16).add(0.3));
    const pitch = select(high, float(PITCH[1]!), float(PITCH[0]!)).toVar();
    const { right, up } = view(angle, pitch);
    const box = frame(size.x, size.y, pitch);
    const x = across.mul(box.half);
    const y = box.low.add(along.mul(box.high));
    const flat = right.mul(x).add(up.mul(y)).mul(vec3(form.x, form.y, form.x)).toVar();
    const p = root.add(flat).add(leaning(detail.x).mul(flat.y));

    const turn = fract(angle.sub(place.w).div(Math.PI * 2).add(1)).mul(turns).toVar();
    const first = floor(turn);
    const at = vec2(across.mul(0.5).add(0.5), along.oneMinus());
    const tile = (t: F) => vec2(t.mod(turns).add(select(high, float(turns), float(0))), form.z).add(at).div(vec2(columns, rows));
    uvA.assign(tile(first));
    uvB.assign(tile(first.add(1)));

    const near = length(viewer.sub(root).mul(vec3(1, 0.6, 1))).div(detail.y).toVar();
    // The widest shadow map shows every tree as a picture; the sharp ones only those without a built shadow.
    const widest = column(cameraProjectionMatrix, 0).x.lessThan(2 / 150);
    const shown = shadow ? select(widest, float(1), smoothstep(budget.shadow * 0.85, budget.shadow, near)) : smoothstep(budget.impostor, budget.impostor * 1.2, near);
    const kind = int(form.w).mul(4);
    const leaf = library.kind(kind.add(2)).toVar();
    const fall = library.kind(kind.add(3)).toVar();
    const luck = detail.x.mul(0.24).add(0.88);
    mixOut.assign(vec4(smoothstep(0.35, 0.65, fract(turn)), shown, leafiness(fall.w, detail.x), detail.x));
    barkOut.assign(library.kind(kind).rgb.mul(detail.x.mul(0.3).add(0.85)));
    const twig = library.kind(kind.add(1)).toVar();
    twigOut.assign(toned(mix(twig.rgb, leaf.rgb, juicy(twig.w)), detail.x, twig.w));
    leafOut.assign(leaf.rgb.mul(luck));
    fallOut.assign(fall.rgb.mul(luck));
    needles.assign(fall.w);
    // Snow lies on top of the boughs, so more of it shows from above.
    topOut.assign(smoothstep(0, 0.8, eye.y).mul(0.14).add(laden(fall.w, size.x.mul(form.y))));
    // Rounded like a crown: the edges face sideways, the top faces the sky.
    normalLocal.assign(normalize(right.mul(across.mul(0.85)).add(vec3(0, along.mul(0.95).add(0.05), 0)).add(eye.mul(0.75))));
    return settle(select(shown.lessThan(0.004), vec3(0, -1e4, 0), p));
  })();

  const noise = grain(!shadow && tier === "laptop").toVar();
  const at = select(fract(noise.mul(7.13)).lessThan(mixOut.x), uvB, uvA).toVar();
  const slope = [uvA.dFdx(), uvA.dFdy()] as const;
  const picture = texture(pictures, at).grad(...slope).toVar();
  const [wood, leaves] = [picture.rg, picture.ba];
  const leafCover = leaves.x.mul(mixOut.z).mul(1.15).clamp(0, 1);
  const woodCover = wood.x.mul(1.25).clamp(0, 1);
  const cover = leafCover.add(woodCover.mul(leafCover.oneMinus()));
  const isLeaf = leafCover.div(max(cover, 0.001)).toVar();
  const shown = cover.mul(mixOut.y).greaterThan(shadow ? noise.mul(0.7).add(0.15) : tier === "phone" ? noise.mul(0.4).add(0.3) : noise.mul(0.92).add(0.04));
  const tone = wood.y.div(max(wood.x, 0.001));
  const shade = leaves.y.div(max(leaves.x, 0.001));
  // A crown is full of dark gaps where leaves shade each other. The light falls on a flat picture here, so the gaps are
  // painted: the deeper a twig sits in the crown, the darker, and less light comes through from behind. Needles are
  // finer than any pixel here, so all their small shadows are in their colour.
  const bare = smoothstep(needles.mul(-0.15).add(0.35), needles.mul(-0.15).add(0.95), shade).mul(needles.mul(-0.12).add(0.72)).add(0.22);
  // In snow an evergreen has no black gaps: snow lies in them too and the white ground lights them from below. One
  // pixel holds many needles, so between the white patches they are dusted, not bare.
  const dusted = shared.snowCover.mul(needles).toVar();
  const gaps = mix(bare, float(0.85), dusted.mul(0.65)).toVar();
  const picked = select(isLeaf.greaterThan(fract(noise.mul(3.71)).mul(0.6).add(0.2)), float(1), float(0));
  return {
    position,
    // The leaf surface takes only its patches of snow and frost from here: they must change with height too.
    uv: vec2(positionWorld.y.mul(0.26), positionWorld.y.mul(0.2)),
    tint: mix(mix(twigOut, barkOut, tone), mix(leafOut, vec3(0.5, 0.52, 0.55), dusted.mul(0.16)), picked) as V3,
    // Leaves deep in a crown turn duller and browner than those outside.
    autumn: fallOut.mul(mix(vec3(0.68, 0.6, 0.6), vec3(1.2, 1.16, 1.1), smoothstep(0.35, 0.95, shade))) as V3,
    wear: vec4(mix(float(1), shade, picked), 0, 0, mixOut.w) as V4,
    leaf: vec4(mix(float(0.48), gaps.mul(needles.mul(-0.12).add(0.48)), picked), picked.mul(0.6), needles.mul(0.3).add(0.49), select(shown, float(1), float(0))) as V4,
    // Snow in patches on the open side of the crown, dark between them, less on bare wood.
    snow: mix(float(0.35), shade.sub(0.45).mul(1.3).add(0.47).add(needles.mul(0.1)).add(topOut), picked) as F,
  };
}
