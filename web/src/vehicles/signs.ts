import { CanvasTexture, InstancedBufferAttribute, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshStandardNodeMaterial, PlaneGeometry, SRGBColorSpace } from "three/webgpu";
import { attribute, mix, texture, uv, vec2 } from "three/tsl";
import { shared } from "../world/shared";

export interface Sign {
  /** Lower left corner of the sign, x to the right, y up, z towards the reader. */
  matrix: Matrix4;
  width: number;
  height: number;
  text: string;
  /** White on blue, amber dots on black, or white on black. */
  style: "blue" | "led" | "plain";
}

const [WIDTH, ROW, ROWS] = [512, 64, 32];

/**
 * Every sign in the module, drawn at once. Each different text gets one row of a shared picture;
 * a sign that changes its text takes a free row.
 */
export class Signs {
  readonly mesh: InstancedMesh;
  private readonly context: OffscreenCanvasRenderingContext2D;
  private readonly picture: CanvasTexture<OffscreenCanvas>;
  private readonly rows = new Map<string, number>();
  private readonly spot: InstancedBufferAttribute;
  private readonly scaled = new Matrix4();
  private readonly size = new Matrix4();

  constructor(private readonly capacity: number) {
    const canvas = new OffscreenCanvas(WIDTH, ROW * ROWS);
    this.context = canvas.getContext("2d")!;
    this.picture = new CanvasTexture(canvas);
    Object.assign(this.picture, { colorSpace: SRGBColorSpace, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, anisotropy: 8 });
    const plane = new PlaneGeometry(1, 1).translate(0.5, 0.5, 0);
    // Row in the picture, and whether the sign makes its own light.
    this.spot = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    plane.setAttribute("spot", this.spot);
    const material = new MeshStandardNodeMaterial({ roughness: 0.4 });
    const spot = attribute<"vec4">("spot", "vec4");
    const ink = texture(this.picture, vec2(uv().x, spot.x.add(uv().y.mul(1 / ROWS)))).rgb;
    material.colorNode = ink.mul(mix(1, 0.15, spot.y));
    // Station boards are lit from inside at night; dot displays are always on.
    material.emissiveNode = ink.mul(mix(shared.night.mul(0.9), 1.8, spot.y));
    this.mesh = new InstancedMesh(plane, material, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  private row(text: string, style: Sign["style"]): number {
    const key = `${style}:${text}`;
    const known = this.rows.get(key);
    if (known !== undefined) return known;
    if (this.rows.size >= ROWS) this.rows.clear();
    const row = this.rows.size;
    this.rows.set(key, row);
    const { context: c } = this;
    const y = row * ROW;
    c.save();
    c.beginPath();
    c.rect(0, y, WIDTH, ROW);
    c.clip();
    c.fillStyle = style === "blue" ? "#16325c" : "#08090a";
    c.fillRect(0, y, WIDTH, ROW);
    c.fillStyle = style === "led" ? "#ffa31a" : "#f4f3ee";
    c.font = style === "led" ? "700 50px 'Arial Narrow', Arial, sans-serif" : "600 40px Helvetica, Arial, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, WIDTH / 2, y + ROW / 2 + 2, WIDTH - 24);
    if (style === "led") {
      // Dark grid lines turn the letters into dots.
      c.fillStyle = "rgb(4 5 6 / 0.75)";
      for (let i = 0; i < WIDTH; i += 5) c.fillRect(i, y, 1.6, ROW);
      for (let i = 0; i < ROW; i += 5) c.fillRect(0, y + i, WIDTH, 1.6);
    }
    c.restore();
    this.picture.needsUpdate = true;
    return row;
  }

  set(index: number, sign: Sign): void {
    if (index >= this.capacity) return;
    this.scaled.copy(sign.matrix).multiply(this.size.makeScale(sign.width, sign.height, 1));
    this.mesh.setMatrixAt(index, this.scaled);
    // Canvas rows count from the top, texture v from the bottom.
    this.spot.setXY(index, 1 - (this.row(sign.text, sign.style) + 1) / ROWS, sign.style === "led" ? 1 : 0);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.spot.needsUpdate = true;
  }
}
