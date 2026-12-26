import { BoxGeometry, InstancedMesh, Matrix4, MeshPhysicalNodeMaterial, type Material, type Object3D } from "three/webgpu";
import type { Door } from "./plan";

/** Doors that can be in sight at once; 13 is the most within 75 m anywhere on campus. */
const MOST = 16;
/** Bars of one door: four per leaf and three for the frame. */
const BARS = 11;
const WIDE = 1.16;
const HIGH = 2.28;
/** Metres from which a door opens. */
const NOTICE = 3.2;

interface Spot { x: number; z: number }

/**
 * The sliding glass doors at public entrances. They open for whoever comes close. The building models have holes there,
 * so doors are drawn from outside too: with a dim box behind them as long as the real room is too far away to be drawn.
 */
export class Leaves {
  readonly objects: Object3D[];
  private readonly glass: InstancedMesh;
  private readonly bars: InstancedMesh;
  private readonly backs: InstancedMesh;
  /** How far each door is open, 0 to 1, and how far its wall stands behind the City's. */
  private readonly open = new Map<Door, number>();
  private readonly depth = new Map<Door, number>();
  private readonly matrix = new Matrix4();

  constructor(private readonly doors: Door[], metal: Material, dim: Material) {
    const pane = new MeshPhysicalNodeMaterial({ color: 0x9fb4b8, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false });
    const box = () => new BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0);
    this.glass = new InstancedMesh(box(), pane, MOST * 2);
    this.bars = new InstancedMesh(box(), metal, MOST * BARS);
    // Turned inside out, so that only the far sides show.
    this.backs = new InstancedMesh(box().scale(1, 1, -1), dim, MOST);
    this.objects = [this.backs, this.bars, this.glass];
    for (const mesh of [this.glass, this.bars, this.backs]) mesh.frustumCulled = false;
  }

  /** Moves a door to the wall of a finished building model, `metres` behind the City's wall. */
  setBack(x: number, z: number, metres: number): void {
    for (const d of this.doors) if (Math.hypot(d.x - x, d.z - z) < 0.2) this.depth.set(d, Math.min(Math.max(metres, -0.5), 2.8));
  }

  /** Doors within `reach` of the camera are drawn; those within `room` have their real room behind them. */
  update(dt: number, person: Spot, camera: Spot, reach: number, room: number): void {
    let [panes, bars, backs] = [0, 0, 0];
    const put = (d: Door, mesh: InstancedMesh, index: number, u: number, up: number, w: number, h: number, t: number, out = 0.05) => {
      const [ux, uz, o] = [d.az, -d.ax, out - (this.depth.get(d) ?? 0)];
      this.matrix.set(
        ux * w, 0, d.ax * t, d.x + ux * u + d.ax * o,
        0, h, 0, d.y + up,
        uz * w, 0, d.az * t, d.z + uz * u + d.az * o,
        0, 0, 0, 1);
      mesh.setMatrixAt(index, this.matrix);
    };
    for (const d of this.doors) {
      const away = Math.hypot(d.x - camera.x, d.z - camera.z);
      if (away > reach || panes >= MOST * 2) continue;
      const wanted = Math.hypot(d.x - person.x, d.z - person.z) < NOTICE ? 1 : 0;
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
      put(d, this.bars, bars++, -1.27, 0, 0.1, 2.52, 0.3, 0);
      put(d, this.bars, bars++, 1.17, 0, 0.1, 2.52, 0.3, 0);
      put(d, this.bars, bars++, -1.17, 2.3, 2.34, 0.22, 0.3, 0);
      if (away > room) put(d, this.backs, backs++, -1.2, 0, 2.4, 2.4, 1.2, -0.62);
    }
    for (const [mesh, count] of [[this.glass, panes], [this.bars, bars], [this.backs, backs]] as const) {
      mesh.count = count;
      mesh.visible = count > 0;
      if (count) mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
