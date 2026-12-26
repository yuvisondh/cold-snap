import type { DepthTexture, Texture } from "three/webgpu";
import {
  acos, cross, dFdx, float, floor, Fn, fract, getScreenPosition, getViewPosition, If, interleavedGradientNoise, ivec2, Loop, mix, normalize, screenCoordinate, select, sin, cos, texture, textureSize, uv, vec2,
  vec3, vec4,
} from "three/tsl";
import { shared } from "../world/shared";
import type { Eye } from "./eye";
import { Pass, target, type Float, type Vec2, type Vec3, type Vec4 } from "./gpu";
import { light } from "./light";

/** How far, in metres, a surface looks around for things that shade it. */
const RADIUS = 1.6;
/** Length in metres of the short rays that find what touches a surface. */
const CLOSE = 0.55;
const BASE = float(0);

/**
 * Small shadows at half size: corners and creases that see less sky (red), and the thin line of shade where a foot or a
 * post meets the ground, too fine for the shadow map (green). Blue keeps the distance, to match edges when enlarging.
 */
export class Occlusion {
  private readonly raw = target("occlusion raw", 1, 1);
  private readonly smooth = target("occlusion", 1, 1);
  private readonly find: Pass;
  private readonly blur: Pass;

  private readonly viewAt: (place: Vec2) => Vec3;

  constructor(depth: DepthTexture, private readonly eye: Eye, parts: Texture) {
    const depths = texture(depth);
    const viewAt = (this.viewAt = (place: Vec2): Vec3 => {
      // The middle of a pixel, where its depth was measured. Between two pixels, level ground would come out bent.
      const middle = floor(place.mul(eye.size)).add(0.5).div(eye.size) as unknown as Vec2;
      return (getViewPosition as unknown as (place: Vec2, depth: Float, back: unknown) => Vec3)(middle, depths.sample(middle).level(BASE).r as unknown as Float, eye.unproject);
    });

    const occlusion = Fn(() => {
      // One of the four pixels here, not the corner between them, which would fall to either side by chance.
      const place = uv().sub(eye.size.reciprocal().mul(0.5)) as unknown as Vec2;
      const p = viewAt(place).toVar();
      const distance = p.z.negate().toVar();
      const shade = float(1).toVar();
      const contact = float(1).toVar();
      If(distance.lessThan(400), () => {
        const dot = eye.size.reciprocal();
        const n = this.facing(place, p as unknown as Vec3).toVar();
        const v = normalize(p.negate()).toVar();
        const noise = interleavedGradientNoise(screenCoordinate.xy.add(light.frame.mul(5.588238))).toVar();
        const step = interleavedGradientNoise(screenCoordinate.yx.add(light.frame.mul(3.7193)).add(37)).toVar();

        const span = float(RADIUS).div(distance).mul(eye.scale).mul(0.5).min(0.16).toVar();
        const aspect = eye.size.y.div(eye.size.x);
        const total = float(0).toVar();
        for (let slice = 0; slice < 2; slice++) {
          const angle = noise.add(slice).mul(Math.PI / 2);
          const way = vec2(cos(angle), sin(angle)).toVar();
          const flat = vec3(way, 0);
          const axis = normalize(cross(flat, v)).toVar();
          const leaning = n.sub(axis.mul(n.dot(axis))).toVar();
          const length = leaning.length().max(0.001).toVar();
          const cosN = leaning.dot(v).div(length).clamp(-1, 1).toVar();
          const lean = acos(cosN).mul(select(leaning.dot(flat.sub(v.mul(flat.dot(v)))).lessThan(0), -1, 1)).toVar();
          const sinN = sin(lean).toVar();
          for (const side of [-1, 1]) {
            const floorCos = cos(lean.add((side * Math.PI) / 2)).toVar();
            const horizon = floorCos.toVar();
            for (let i = 0; i < 3; i++) {
              const far = step.add(i).div(3);
              const spot = place.add(vec2(way.x.mul(aspect), way.y.negate()).mul(span.mul(far.mul(far)).add(dot.y.mul(1.4))).mul(side)).toVar();
              const to = viewAt(spot).sub(p).toVar();
              const reach = to.length().max(0.001).toVar();
              const weight = float(1.25).sub(reach.div(RADIUS).mul(1.25)).saturate();
              horizon.assign(horizon.max(mix(floorCos, to.dot(v).div(reach), weight)));
            }
            const h = acos(horizon.clamp(-1, 1)).mul(side).toVar();
            total.addAssign(length.mul(cosN.add(h.mul(2).mul(sinN)).sub(cos(h.mul(2).sub(lean)))).mul(0.25));
          }
        }
        shade.assign(mix(total.div(2).saturate(), 1, distance.div(400).pow(2)));

        // A short walk towards the sun over what is on the screen.
        const share = texture(parts).sample(place).level(BASE).a;
        If(share.greaterThan(0.05).and(distance.lessThan(60)), () => {
          const sun = eye.view.mul(vec4(shared.sunDirection, 0)).xyz.toVar();
          const long = distance.mul(0.012).add(0.16).toVar();
          const from: Vec3 = p.add(n.mul(distance.mul(0.0015).add(0.004))).toVar();
          Loop(8, ({ i }) => {
            const q = from.add(sun.mul(long.mul(float(i).add(noise).add(0.2).div(8)))).toVar();
            const spot = getScreenPosition(q, eye.project) as unknown as Vec2;
            const ahead = viewAt(spot).z.sub(q.z).toVar();
            If(ahead.greaterThan(distance.mul(0.0012).add(0.003)).and(ahead.lessThan(long.mul(0.9))), () => {
              contact.assign(0);
            });
          });
          contact.assign(mix(contact, 1, distance.div(60).pow(2)));
        });
      });
      return vec4(shade, contact, distance.min(60000), 1);
    })();
    this.find = new Pass("occlusion raw", occlusion);

    const raw = texture(this.raw.texture);
    this.blur = new Pass(
      "occlusion smooth",
      Fn(() => {
        const at = ivec2(screenCoordinate.xy);
        const centre = raw.load(at).toVar();
        const sum = centre.rg.toVar();
        const weight = float(1).toVar();
        for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [-2, 0], [2, 0], [0, -2], [0, 2], [-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const near = raw.load(at.add(ivec2(x, y))).toVar();
          const w = near.b.sub(centre.b).abs().div(centre.b.mul(0.02).add(0.02)).oneMinus().max(0).toVar();
          sum.addAssign(near.rg.mul(w));
          weight.addAssign(w);
        }
        return vec4(sum.div(weight), centre.b, 1);
      })(),
    );
  }

  setSize(width: number, height: number): void {
    const [w, h] = [Math.ceil(width / 2), Math.ceil(height / 2)];
    this.raw.setSize(w, h);
    this.smooth.setSize(w, h);
  }

  run(renderer: Parameters<Pass["run"]>[0]): void {
    this.find.run(renderer, this.raw);
    this.blur.run(renderer, this.smooth);
  }

  /** Direction of the surface, from the closer neighbour on each side, so that edges do not smear. */
  private facing(place: Vec2, p: Vec3): Vec3 {
    const { viewAt } = this;
    const dot = this.eye.size.reciprocal();
    const [l, r] = [viewAt(place.sub(vec2(dot.x, 0)) as unknown as Vec2).toVar(), viewAt(place.add(vec2(dot.x, 0)) as unknown as Vec2).toVar()];
    const [t, b] = [viewAt(place.sub(vec2(0, dot.y)) as unknown as Vec2).toVar(), viewAt(place.add(vec2(0, dot.y)) as unknown as Vec2).toVar()];
    const across = select(l.z.sub(p.z).abs().lessThan(r.z.sub(p.z).abs()), p.sub(l), r.sub(p));
    const down = select(t.z.sub(p.z).abs().lessThan(b.z.sub(p.z).abs()), p.sub(t), b.sub(p));
    return normalize(cross(down, across)) as unknown as Vec3;
  }

  /**
   * The fine shade where feet, bench legs, curbs and snowbanks meet the ground, 0 dark to 1 clear. It is all that ties
   * them to it when no sun does, and only one or two pixels wide, so it is worked out at full size: two short rays into
   * the open side of the surface.
   */
  touch(place: Vec2, p: Vec3, distance: Float): Float {
    return Fn(() => {
      const hits = float(0).toVar();
      If(distance.lessThan(60), () => {
        const n = this.facing(place, p).toVar();
        const noise = interleavedGradientNoise(screenCoordinate.xy.add(light.frame.mul(5.588238))).toVar();
        const step = interleavedGradientNoise(screenCoordinate.yx.add(light.frame.mul(3.7193)).add(37)).toVar();
        const from = p.add(n.mul(distance.mul(0.0015).add(0.004))).toVar();
        for (let ray = 0; ray < 2; ray++) {
          const turn = noise.add(ray * 0.25).mul(Math.PI * 2);
          const height = fract(step.add(ray * 0.618)).mul(1.8).sub(0.9).toVar();
          const flat = height.mul(height).oneMinus().sqrt();
          const way = normalize(n.add(vec3(cos(turn).mul(flat), sin(turn).mul(flat), height))).toVar();
          const found = float(0).toVar();
          Loop(4, ({ i }) => {
            const along = float(i).add(noise).add(0.2).div(4).toVar();
            const q = from.add(way.mul(along.mul(along).mul(CLOSE))).toVar();
            const ahead = this.viewAt(getScreenPosition(q, this.eye.project) as unknown as Vec2).z.sub(q.z).toVar();
            // Nearer hits count for more, so the shade is darkest where things touch.
            If(ahead.greaterThan(distance.mul(0.0012).add(0.003)).and(ahead.lessThan(0.5)), () => {
              found.assign(found.max(along.mul(along).oneMinus().mul(0.5).add(0.5)));
            });
          });
          hits.addAssign(found);
        }
        hits.mulAssign(distance.div(60).pow(2).oneMinus().mul(0.5));
      });
      // Shared with the pixel beside it, whose rays go the other two ways. Otherwise the pattern shows as fine hatching.
      const beside = floor(screenCoordinate.x).mod(2).mul(2).oneMinus();
      return hits.add(dFdx(hits).mul(beside).mul(0.5)).saturate().oneMinus();
    })() as unknown as Float;
  }

  /** Openness and contact light (0 dark to 1 clear) for a full-size pixel at a known distance. */
  at(place: Vec2, distance: Float): Vec2 {
    return enlarge(this.smooth.texture, place, distance, (texel) => texel.b).rg as unknown as Vec2;
  }
}

/** Reads a small picture at full size without colours leaking across edges in depth. */
export function enlarge(small: Texture, place: Vec2, distance: Float, depthOf: (texel: Vec4) => Float): Vec4 {
  const map = texture(small);
  return Fn(() => {
    const size = vec2(textureSize(map) as unknown as Vec2).toVar();
    const spot = place.mul(size).sub(0.5).toVar();
    const corner = spot.floor().toVar();
    const part = spot.sub(corner).toVar();
    const sum = vec4(0).toVar();
    const total = float(0).toVar();
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const texel = map.load(ivec2(corner.add(vec2(x, y)).clamp(vec2(0), size.sub(1)))).toVar();
      const flat = (x ? part.x : part.x.oneMinus()).mul(y ? part.y : part.y.oneMinus());
      const w = flat.add(0.001).div(depthOf(texel as unknown as Vec4).sub(distance).abs().div(distance.mul(0.03).add(0.02)).add(0.05));
      sum.addAssign(texel.mul(w));
      total.addAssign(w);
    }
    return sum.div(total);
  })() as unknown as Vec4;
}
