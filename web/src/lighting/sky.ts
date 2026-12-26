import {
  BackSide, Color, DataTexture, DataUtils, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicNodeMaterial, RepeatWrapping, RGBAFormat,
  SphereGeometry, Vector3, type WebGPURenderer,
} from "three/webgpu";
import { atan, cameraPosition, dot, float, Fn, fract, If, mix, normalize, positionWorld, smoothstep, texture, uv, vec2, vec3, vec4, sin, cos, floor } from "three/tsl";
import { shared } from "../world/shared";
import { SKY_COLS, SKY_ROWS } from "./atmosphere";
import type { Clouds } from "./clouds";
import type { Sky } from "./daylight";
import { aside, fall, Pass, perFrame, target, type Float, type Vec2, type Vec3, type Vec4 } from "./gpu";
import { light } from "./light";

const BASE = float(0);
/** Where the sky turns around: towards the north, as high as Calgary's latitude. */
const POLE = new Vector3(0, Math.sin((51.078 * Math.PI) / 180), -Math.cos((51.078 * Math.PI) / 180));

const random = (p: Vec3): Float => fract(sin(dot(p, vec3(127.1, 311.7, 74.7))).mul(43758.5453));

/** All directions laid out on a square: the sky fills the middle diamond, the ground its corners. */
export const sphereUv = Fn(([d]: [Vec3]): Vec2 => {
  const p = d.div(d.x.abs().add(d.y.abs()).add(d.z.abs())).toVar();
  const folded = p.zx.abs().oneMinus().mul(vec2(p.x.greaterThanEqual(0).select(1, -1), p.z.greaterThanEqual(0).select(1, -1)));
  return p.y.lessThan(0).select(folded, p.xz).mul(0.5).add(0.5);
}) as unknown as (d: Vec3) => Vec2;

/** The direction at a place on that square. */
export const sphereDirection = (place: Vec2): Vec3 => {
  const f = place.mul(2).sub(1).toVar();
  const y = float(1).sub(f.x.abs()).sub(f.y.abs()).toVar();
  const under = y.negate().max(0);
  return normalize(vec3(f.x.sub(f.x.sign().mul(under)), y, f.y.sub(f.y.sign().mul(under))));
};

export class SkyView {
  private readonly table: DataTexture;
  private readonly data = new Uint16Array(SKY_COLS * SKY_ROWS * 2 * 4);
  private readonly tableNode;
  private readonly around;
  private readonly aroundPass: Pass;
  private readonly aroundNode;
  /** Sky colour brought down by falling snow and rain. */
  private readonly veil = perFrame(new Color());
  readonly mesh: Mesh;

  constructor(private readonly clouds: Clouds | null, size: number) {
    this.table = new DataTexture(this.data, SKY_COLS, SKY_ROWS * 2, RGBAFormat, HalfFloatType);
    this.table.wrapS = RepeatWrapping;
    this.table.magFilter = this.table.minFilter = LinearFilter;
    this.tableNode = texture(this.table);

    this.around = target("surroundings", size, size, { minFilter: LinearMipmapLinearFilter, generateMipmaps: true });
    this.aroundNode = texture(this.around.texture);
    this.aroundPass = new Pass("surroundings", vec4(this.radiance(sphereDirection(uv()), false).min(60), 1));

    const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
    material.colorNode = vec4(this.radiance(normalize(positionWorld.sub(cameraPosition)), true), 1);
    this.mesh = new Mesh(new SphereGeometry(3600, 24, 12), material);
    this.mesh.name = "Sky";
    this.mesh.frustumCulled = false;
    // Drawn after solid things, so only visible sky costs anything.
    this.mesh.renderOrder = 1000;
  }

  /** Copies freshly calculated sky brightness to the graphics chip. */
  load({ air, dust }: Sky): void {
    for (let i = 0; i < air.length; i++) {
      this.data[i] = DataUtils.toHalfFloat(air[i]!);
      this.data[air.length + i] = DataUtils.toHalfFloat(dust[i]!);
    }
    this.table.needsUpdate = true;
  }

  /** Clear air in a direction, without sun disc or clouds. */
  private clearAir(d: Vec3): Vec3 {
    const col = atan(d.x, d.z.negate()).div(2 * Math.PI);
    const row = d.y.max(0).asin().div(Math.PI / 2).sqrt().mul(SKY_ROWS - 1).add(0.5).div(SKY_ROWS * 2);
    const g = 0.78;
    const towards = d.dot(shared.sunDirection);
    const phase = float((3 / (8 * Math.PI)) * ((1 - g * g) / (2 + g * g))).mul(towards.mul(towards).add(1)).div(float(1 + g * g).sub(towards.mul(2 * g)).pow(1.5));
    const air = this.tableNode.sample(vec2(col, row)).level(BASE).rgb;
    const dust = this.tableNode.sample(vec2(col, row.add(0.5))).level(BASE).rgb;
    return air.add(dust.mul(phase)) as unknown as Vec3;
  }

  /** Everything seen beyond the campus in a direction. `sharp` adds sun, moon and stars. */
  private radiance(direction: Vec3, sharp: boolean): Vec3 {
    return Fn(() => {
      const d = direction.toVar();
      const air = this.clearAir(d).toVar();
      const colour = air.toVar();
      const upward = vec3(d.x, d.y.max(0.002), d.z).normalize().toVar();
      if (sharp) {
        If(light.opening.greaterThan(20), () => {
          colour.addAssign(stars(d).mul(smoothstep(60, 700, light.opening)).mul(smoothstep(0.02, 0.35, d.y)));
        });
        colour.addAssign(moon(d));
      }
      if (this.clouds) {
        const cloud = this.clouds.at(upward).toVar();
        // The sun shines through thin cloud as a soft bright patch.
        if (sharp) {
          const disc = smoothstep(0.99998, 0.999993, d.dot(light.sun)).mul(700).mul(smoothstep(-0.004, 0.004, d.y));
          colour.addAssign(light.clearSun.mul(disc).mul(shared.sunDirection.dot(light.sun).greaterThan(0.999).select(1, 0)));
        }
        colour.assign(colour.mul(cloud.a).add(cloud.rgb));
      }
      colour.assign(this.land(d, colour, air));
      // Falling snow or rain hides the sky as it hides distant buildings.
      const veiled = light.haze.sub(0.0002).max(0).mul(700).div(d.y.max(0.12)).negate().exp().oneMinus();
      return mix(colour, this.veil, veiled);
    })() as unknown as Vec3;
  }

  /** The Rockies to the west, low hills all round, and hazy plain below the horizon. */
  private land(d: Vec3, colour: Vec3, air: Vec3): Vec3 {
    const angle = atan(d.x, d.z.negate()).toVar();
    // Waves of falling size, each folded to a crest: jagged ridges, no picture needed.
    const crest = (rate: number, shift: number) => float(1).sub(sin(angle.mul(rate).add(shift)).abs());
    const west = smoothstep(-2.75, -2.3, angle).mul(fall(-1.15, -0.75, angle));
    const peaks = crest(11, 0.4).mul(0.45).add(crest(29, 1.7).mul(0.28)).add(crest(67, 0.2).mul(0.17)).add(crest(151, 2.1).mul(0.1));
    const ridge = peaks.mul(0.0145).add(0.0035).mul(west);
    const hills = sin(angle.mul(5).add(1)).mul(0.0012).add(sin(angle.mul(23)).mul(0.0007)).add(sin(angle.mul(71).add(2)).mul(0.0004)).add(0.0035);
    const edge = d.y.fwidth().max(0.0004);
    const plain = shared.groundLight.div(Math.PI);
    const snowy = smoothstep(0.004, 0.012, d.y).mul(0.75).add(0.25);
    const face = light.clearSun.mul(sin(angle.mul(83)).mul(0.12).add(0.3)).add(shared.skyLight.mul(0.6)).div(Math.PI).mul(snowy);
    const far = mix(air.mul(vec3(0.86, 0.94, 1.02)), face, 0.24);
    const withPeaks = mix(colour, far, smoothstep(edge.negate(), edge, ridge.sub(d.y)).mul(fall(0.0004, 0.0012, light.haze)));
    const near = mix(air, plain.mul(vec3(0.7, 0.72, 0.75)), 0.35);
    const withHills = mix(withPeaks, near, smoothstep(edge.negate(), edge, hills.sub(d.y)));
    // Below the horizon the ground runs out to where the haze takes it.
    const reach = cameraPosition.y.add(20).max(2).div(d.y.negate().max(0.0005));
    return mix(withHills, mix(plain, air, reach.div(-5000).exp().oneMinus()), smoothstep(0, 0.004, d.y.negate())) as unknown as Vec3;
  }

  /**
   * Sky, cloud and land in a direction, blurred by `blur` (0 sharp to 1 the average of half the world).
   * For reflections, haze and light probes.
   */
  soft(d: Vec3, blur: Float): Vec3 {
    return this.aroundNode.sample(sphereUv(d)).level(blur.mul(6)).rgb as unknown as Vec3;
  }

  update(renderer: WebGPURenderer): void {
    aside(renderer, () => this.aroundPass.run(renderer, this.around));
  }

  setVeil(colour: readonly number[]): void {
    this.veil.value.setRGB(colour[0]!, colour[1]!, colour[2]!);
  }
}

function moon(d: Vec3): Vec3 {
  return Fn(() => {
    const centre = light.moon;
    const side = normalize(centre.cross(vec3(0, 1, 0))).toVar();
    const above = side.cross(centre);
    // A little larger than life, as people remember it.
    const place = vec2(d.dot(side), d.dot(above)).div(0.0062).toVar();
    const r2 = place.dot(place).toVar();
    const shape = fall(0.94, 1, r2).mul(d.dot(centre).greaterThan(0.9).select(1, 0));
    const depth = r2.oneMinus().max(0).sqrt();
    const face = side.mul(place.x).add(above.mul(place.y)).sub(centre.mul(depth));
    const seas = sin(place.x.mul(5).add(1.3)).mul(sin(place.y.mul(4).sub(0.6))).mul(0.16).add(sin(place.x.mul(11)).mul(sin(place.y.mul(13))).mul(0.06)).add(0.84);
    const lit = smoothstep(-0.05, 0.25, face.dot(light.sun)).mul(seas);
    // Pale by day, bright at night.
    const glow = light.opening.div(700).min(1).mul(1.6).add(0.12);
    return vec3(1, 0.97, 0.9).mul(shape).mul(lit).mul(glow).mul(smoothstep(-0.01, 0.03, centre.y));
  })() as unknown as Vec3;
}

function stars(direction: Vec3): Vec3 {
  return Fn(() => {
    const pole = perFrame(POLE);
    const [c, s] = [cos(light.starTurn), sin(light.starTurn)];
    const d = direction.mul(c).add(pole.cross(direction).mul(s)).add(pole.mul(pole.dot(direction)).mul(c.oneMinus())).toVar();
    const total = vec3(0).toVar();
    // Over a city only the brightest few hundred show.
    const [cells, share] = [38, 0.972];
    const cell = floor(d.mul(cells)).toVar();
    const luck = random(cell).toVar();
    If(luck.greaterThan(share), () => {
      const spot = cell.add(vec3(random(cell.add(3.1)), random(cell.add(5.7)), random(cell.add(9.2))).mul(0.6).add(0.2)).div(cells);
      const away = normalize(spot).distance(d).div(0.00075);
      const bright = luck.sub(share).div(1 - share).pow(6).mul(0.55).add(0.012);
      const warm = random(cell.add(1.9));
      total.addAssign(mix(vec3(0.75, 0.86, 1.15), vec3(1.15, 0.95, 0.75), warm).mul(away.mul(away).negate().exp()).mul(bright));
    });
    return total;
  })() as unknown as Vec3;
}

export type { Vec4 };
