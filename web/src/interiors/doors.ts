import { BoxGeometry, BufferGeometry, Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshPhysicalNodeMaterial, type Material, type Object3D } from "three/webgpu";
import type { Door } from "./plan";

/** Doors that can be in sight at once; 13 is the most within 75 m anywhere on campus. */
const MOST = 16;
/** Bars of one door: four per leaf and three for the frame. */
const BARS = 11;
const WIDE = 1.16;
const HIGH = 2.28;
/** Dark aluminium, for buildings whose model names no metal at the door. */
const METAL = "#4a4e51";
/** Metres from which a door opens. */
const NOTICE = 3.2;
const DARK = new Color(METAL);

interface Spot { x: number; z: number }

/**
 * The sliding glass doors at public entrances. They open for whoever comes close. The building models have holes there,
 * so doors are drawn from outside too. As long as the real room is too far away to be drawn, the leaves are of the same
 * glass as the building's windows, which paints a room behind itself.
 */
export class Leaves {
  readonly objects: Object3D[];
  private readonly glass: InstancedMesh;
  private readonly bars: InstancedMesh;
  private readonly far: InstancedMesh;
  /** How far each door is open, 0 to 1, and how far its wall stands behind the City's. */
  private readonly open = new Map<Door, number>();
  private readonly depth = new Map<Door, number>();
  private readonly metal = new Map<Door, Color>();
  private readonly tint = new InstancedBufferAttribute(new Float32Array(MOST * BARS * 3), 3);
  private readonly matrix = new Matrix4();

  constructor(private readonly doors: Door[], metal: Material, windows: Material) {
    // Coated double glazing: it dims the hall and mirrors the sky.
    const pane = new MeshPhysicalNodeMaterial({ color: 0x0c1213, roughness: 0.03, metalness: 0, ior: 2.2, transparent: true, opacity: 0.42, depthWrite: false });
    const box = () => new BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0);
    this.glass = new InstancedMesh(box(), pane, MOST * 2);
    this.bars = new InstancedMesh(box().setAttribute("tint", this.tint), metal, MOST * BARS);
    this.far = new InstancedMesh(leaves(), windows, MOST);
    this.objects = [this.far, this.bars, this.glass];
    for (const mesh of this.objects) mesh.frustumCulled = false;
  }

  /** Fits a door to a finished building model: to its wall, `metres` behind the City's, and to the metal of its frames. */
  fit(x: number, z: number, metres: number, metal = METAL): void {
    for (const d of this.doors) {
      if (Math.hypot(d.x - x, d.z - z) > 0.2) continue;
      this.depth.set(d, Math.min(Math.max(metres, -0.5), 2.8));
      this.metal.set(d, new Color(`#${metal.split("#")[1]}`));
    }
  }

  /** Doors within `reach` of the camera are drawn; those within `room` have their real room behind them. */
  update(dt: number, person: Spot, camera: Spot, reach: number, room: number): void {
    let [panes, bars, far] = [0, 0, 0];
    const put = (d: Door, mesh: InstancedMesh, index: number, u: number, up: number, w: number, h: number, t: number, out = 0.05) => {
      const [ux, uz, o] = [d.az, -d.ax, out - (this.depth.get(d) ?? 0)];
      const fit = (d.h ?? 2.5) / 2.5;
      this.matrix.set(
        ux * w, 0, d.ax * t, d.x + ux * u + d.ax * o,
        0, h * fit, 0, d.y + up * fit,
        uz * w, 0, d.az * t, d.z + uz * u + d.az * o,
        0, 0, 0, 1);
      mesh.setMatrixAt(index, this.matrix);
    };
    for (const d of this.doors) {
      const away = Math.hypot(d.x - camera.x, d.z - camera.z);
      if (away > reach || bars >= MOST * BARS) continue;
      const wanted = Math.hypot(d.x - person.x, d.z - person.z) < NOTICE ? 1 : 0;
      const before = this.open.get(d) ?? wanted;
      const now = before + Math.min(Math.max(wanted - before, -dt / 1.1), dt / 0.7);
      this.open.set(d, now);
      const slide = now * now * (3 - 2 * now) * 1.02;
      const { r, g, b } = this.metal.get(d) ?? DARK;
      for (let k = 0; k < BARS; k++) this.tint.setXYZ(bars + k, r, g, b);
      for (const u of [-WIDE - slide, slide]) {
        if (away <= room) put(d, this.glass, panes++, u + 0.04, 0.03, WIDE - 0.08, HIGH - 0.06, 0.012);
        put(d, this.bars, bars++, u, 0.015, 0.05, HIGH, 0.045);
        put(d, this.bars, bars++, u + WIDE - 0.05, 0.015, 0.05, HIGH, 0.045);
        put(d, this.bars, bars++, u + 0.05, 0.015, WIDE - 0.1, 0.12, 0.045);
        put(d, this.bars, bars++, u + 0.05, HIGH - 0.05, WIDE - 0.1, 0.06, 0.045);
      }
      // The frame fills the hole and no more: names and house numbers stand right above it.
      put(d, this.bars, bars++, -1.25, 0, 0.08, 2.5, 0.2, -0.05);
      put(d, this.bars, bars++, 1.17, 0, 0.08, 2.5, 0.2, -0.05);
      put(d, this.bars, bars++, -1.17, 2.3, 2.34, 0.2, 0.2, -0.05);
      if (away > room) put(d, this.far, far++, 0, 0, 1, 1, 1);
    }
    for (const [mesh, count] of [[this.glass, panes], [this.bars, bars], [this.far, far]] as const) {
      mesh.count = count;
      mesh.visible = count > 0;
      if (count) mesh.instanceMatrix.needsUpdate = true;
    }
    this.tint.needsUpdate = bars > 0;
  }
}

/** Two closed leaves with what the window glass wants to know: metres in the room behind, and where in its pane each corner is. */
function leaves(): BufferGeometry {
  const corners = [-WIDE, 0].flatMap((u) => ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([a, b]) => ({ x: u + 0.04 + a * (WIDE - 0.08), y: 0.03 + b * (HIGH - 0.06), a, b })));
  const geometry = new BufferGeometry();
  const set = (name: string, size: number, row: (c: (typeof corners)[number]) => number[]) => geometry.setAttribute(name, new Float32BufferAttribute(corners.flatMap(row), size));
  set("position", 3, (c) => [c.x, c.y, 0]);
  set("normal", 3, () => [0, 0, 1]);
  set("uv", 2, (c) => [c.x + 3.5, c.y]);
  set("color", 4, (c) => [1, c.a, 0.35 - c.b * 0.25, 0.5]);
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geometry;
}
