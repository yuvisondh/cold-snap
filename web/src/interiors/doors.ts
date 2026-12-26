import { BoxGeometry, InstancedMesh, Matrix4, MeshPhysicalNodeMaterial, type Material, type Object3D } from "three/webgpu";
import type { Door } from "./plan";

/** Doors that can be seen at once. */
const MOST = 8;
const WIDE = 1.16;
const HIGH = 2.28;

/** The sliding glass doors at public entrances. They open for whoever comes close. */
export class Leaves {
  readonly objects: Object3D[];
  private readonly glass: InstancedMesh;
  private readonly bars: InstancedMesh;
  /** How far each door is open, 0 to 1. */
  private readonly open = new Map<Door, number>();
  private readonly matrix = new Matrix4();

  constructor(private readonly doors: Door[], metal: Material) {
    const pane = new MeshPhysicalNodeMaterial({ color: 0x9fb4b8, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false });
    this.glass = new InstancedMesh(new BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0), pane, MOST * 2);
    // Four bars per leaf.
    this.bars = new InstancedMesh(new BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0), metal, MOST * 8);
    this.objects = [this.glass, this.bars];
    for (const mesh of [this.glass, this.bars]) mesh.frustumCulled = false;
  }

  /** `near` is where the camera is; doors further than `reach` are left out. Returns whether any door is in sight. */
  update(dt: number, person: { x: number; z: number }, near: { x: number; z: number }, reach: number): boolean {
    let [panes, bars] = [0, 0];
    // Along the wall, up, and out of the building.
    const put = (d: Door, mesh: InstancedMesh, index: number, u: number, up: number, w: number, h: number, t: number) => {
      const [ux, uz, out] = [d.az, -d.ax, 0.05];
      this.matrix.set(
        ux * w, 0, d.ax * t, d.x + ux * u + d.ax * out,
        0, h, 0, d.y + up,
        uz * w, 0, d.az * t, d.z + uz * u + d.az * out,
        0, 0, 0, 1);
      mesh.setMatrixAt(index, this.matrix);
    };
    for (const d of this.doors) {
      if (Math.hypot(d.x - near.x, d.z - near.z) > reach || panes >= MOST * 2) continue;
      const wanted = Math.hypot(d.x - person.x, d.z - person.z) < 3.2 ? 1 : 0;
      const before = this.open.get(d) ?? wanted;
      const now = before + Math.min(Math.max(wanted - before, -dt / 1.1), dt / 0.7);
      this.open.set(d, now);
      const slide = now * now * (3 - 2 * now) * 1.02;
      for (const u of [-WIDE - slide, slide]) {
        put(d, this.glass, panes++, u + 0.04, 0.03, WIDE - 0.08, HIGH - 0.06, 0.012);
        put(d, this.bars, bars++, u, 0.015, 0.05, HIGH, 0.045);
        put(d, this.bars, bars++, u + WIDE - 0.05, 0.015, 0.05, HIGH, 0.045);
        put(d, this.bars, bars++, u + 0.05, 0.015, WIDE - 0.1, 0.12, 0.045);
        put(d, this.bars, bars++, u + 0.05, HIGH - 0.05, WIDE - 0.1, 0.06, 0.045);
      }
    }
    this.glass.count = panes;
    this.bars.count = bars;
    this.glass.visible = this.bars.visible = panes > 0;
    this.glass.instanceMatrix.needsUpdate = this.bars.instanceMatrix.needsUpdate = true;
    return panes > 0;
  }
}
