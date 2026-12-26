import { CapsuleGeometry, Group, Mesh, SphereGeometry, type BufferGeometry, type Material } from "three/webgpu";

/** What a drawn character needs to move like the person does. See `body` in index.ts. */
export interface Pose {
  /** The feet, smoothed for drawing. */
  x: number; y: number; z: number;
  /** Compass degrees the chest faces. */
  heading: number;
  speed: number;
  /** Strides made: a whole number when the left foot lands, .5 when the right one does. */
  stride: number;
  /** Radians, to the right and forward. */
  leanSide: number;
  leanForward: number;
  /** Seconds since the feet left the ground, 0 on it. */
  air: number;
  /** 1 when slipping or landing hard, fading to 0. */
  stumble: number;
}

/** A plain walking figure, shown until the crowd module draws the real character. */
export class Figure {
  readonly group = new Group();
  private readonly upper = new Group();
  private readonly legs: [Group, Group][] = [];
  private readonly arms: Group[] = [];

  constructor(material: (name: string) => Material) {
    const coat = material("fabric#27455c");
    const trousers = material("fabric#23262b");
    const skin = material("plastic#b98a6c");
    const hat = material("fabric#8f2f2a");
    const part = (geometry: BufferGeometry, look: Material, y: number, parent: Group) => {
      const mesh = new Mesh(geometry, look);
      mesh.position.y = y;
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    this.group.add(this.upper);
    this.upper.position.y = 0.9;
    part(new CapsuleGeometry(0.17, 0.38, 6, 14), coat, 0.3, this.upper).scale.set(1.15, 1, 0.8);
    part(new SphereGeometry(0.105, 18, 14), skin, 0.71, this.upper).scale.y = 1.18;
    part(new SphereGeometry(0.118, 18, 10, 0, Math.PI * 2, 0, 1.75), hat, 0.745, this.upper);
    for (const side of [-1, 1]) {
      const hip = new Group();
      hip.position.set(side * 0.1, 0.9, 0);
      part(new CapsuleGeometry(0.078, 0.3, 4, 10), trousers, -0.21, hip);
      const knee = new Group();
      knee.position.y = -0.43;
      part(new CapsuleGeometry(0.058, 0.3, 4, 10), trousers, -0.2, knee);
      const boot = part(new CapsuleGeometry(0.052, 0.14, 4, 8), trousers, -0.42, knee);
      boot.rotation.x = Math.PI / 2;
      boot.position.z = -0.05;
      hip.add(knee);
      this.group.add(hip);
      this.legs.push([hip, knee]);

      const arm = new Group();
      arm.position.set(side * 0.25, 0.5, 0);
      part(new CapsuleGeometry(0.055, 0.42, 4, 10), coat, -0.24, arm);
      this.upper.add(arm);
      this.arms.push(arm);
    }
  }

  update({ x, y, z, heading, speed, stride, leanSide, leanForward, air, stumble }: Pose): void {
    this.group.position.set(x, y + Math.abs(Math.sin(stride * 2 * Math.PI)) * 0.012 * speed, z);
    this.group.rotation.set(-leanForward, (-heading * Math.PI) / 180, -leanSide, "YXZ");
    const swing = air > 0.05 ? 0.5 : Math.min(0.18 + speed * 0.12, 0.85) * Math.min(speed / 0.6, 1);
    this.legs.forEach(([hip, knee], i) => {
      const phase = (stride + i * 0.5) * 2 * Math.PI;
      hip.rotation.x = Math.cos(phase) * swing;
      knee.rotation.x = -Math.max(0, -Math.sin(phase)) * swing * 1.9 - swing * 0.15;
      this.arms[i]!.rotation.x = -Math.cos(phase) * swing * 0.8 - 0.1;
      this.arms[i]!.rotation.z = (i ? 1 : -1) * (0.12 + stumble * 0.9);
    });
    this.upper.rotation.y = Math.cos(stride * 2 * Math.PI) * swing * 0.18;
  }
}
