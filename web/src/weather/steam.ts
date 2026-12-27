import { InstancedBufferAttribute, Vector2, type Mesh, type Node } from "three/webgpu";
import {
  cameraPosition, cameraViewMatrix, cameraWorldMatrix, float, floor, fract, hash, instancedBufferAttribute, instanceIndex, mix, positionGeometry, select, smoothstep,
  uniform, uniformArray, varying, vec2, vec3, vec4,
} from "three/tsl";
import cityUrl from "../../../data/city/dressing.json?url";
import mappedUrl from "../../../data/osm/dressing.json?url";
import { shared } from "../world/shared";
import { cardMaterial, cards, motion, type Air, type F, type V2, type V3 } from "./air";
import { MARKS, Past, STEP } from "./past";

/** A mouth that steam leaves: kind, x, height, z and radius in metres. */
export type Vent = [kind: string, x: number, y: number, z: number, radius: number];

/**
 * How each kind breathes. `puffs` for each vent on a laptop, `life` in seconds of the oldest puff, `lift` in metres that warm air has
 * risen after one second (it slows down later), `jet` its speed at the mouth, `wind` the share of the forecast wind there,
 * `thick` how white it is at the mouth, `seen` how far away in metres it still shows, `grain` the width in metres of the noise that tears it.
 */
const KINDS: Record<string, { puffs: number; life: number; lift: number; jet: number; wind: number; thick: number; seen: number; grain: number }> = {
  plant: { puffs: 80, life: 15, lift: 3, jet: 12, wind: 1.1, thick: 0.95, seen: 4000, grain: 15 },
  stack: { puffs: 34, life: 6, lift: 1.1, jet: 8, wind: 1, thick: 0.8, seen: 700, grain: 7 },
  vent: { puffs: 12, life: 4, lift: 0.8, jet: 2.5, wind: 0.85, thick: 0.5, seen: 350, grain: 6 },
  tunnel: { puffs: 30, life: 6, lift: 0.75, jet: 0.8, wind: 0.45, thick: 0.4, seen: 260, grain: 7 },
  manhole: { puffs: 12, life: 4, lift: 0.5, jet: 0.5, wind: 0.4, thick: 0.35, seen: 200, grain: 4 },
};
/** How quickly the jet from a mouth is slowed by the air around it, per second. */
const SLOWING = 1.7;

/** Height of the grating on the round concrete vents, in metres above the ground. */
const GRATING = 0.82;

/** Every puff's place and look follow from its number, the clock and the wind's past. `from` tells which vent each belongs to, for check.ts. */
export function puff(air: Air, vents: Vent[], since: Vector2[], mark: F, half: boolean) {
  const [mouths, ways, looks, from]: [number[], number[], number[], number[]] = [[], [], [], []];
  vents.forEach(([name, x, y, z, radius], number) => {
    const kind = KINDS[name]!;
    for (let i = 0; i < (half ? kind.puffs / 2 : kind.puffs); i++) {
      mouths.push(x, y, z, radius);
      ways.push(kind.life, kind.lift, kind.jet, kind.wind);
      looks.push(kind.thick * (half ? 1.35 : 1), kind.seen, number, 1 / kind.grain);
      from.push(number);
    }
  });
  const attribute = (values: number[]) => instancedBufferAttribute(new InstancedBufferAttribute(new Float32Array(values), 4), "vec4") as unknown as Node<"vec4">;
  const [mouth, way, look] = [attribute(mouths), attribute(ways), attribute(looks)];
  const past = uniformArray(since, "vec2");

  // Most puffs thin out early and a few live long, so the column is close-set at the mouth, where it is fast, and loose at its end.
  const own = air.random(20);
  const life = way.x.mul(own.pow(3).mul(0.88).add(0.12)).toVar() as unknown as F;
  const turns = air.clock.div(life).add(air.random(21)).toVar();
  const age = fract(turns).mul(life).toVar() as unknown as F;
  // A new throw of the dice each time a puff starts again.
  const dice = (salt: number) => hash(instanceIndex.add(floor(turns).toUint().mul(7919)).add(salt * 100_003)) as F;
  const speed = air.carried.length().mul(way.w).max(1);
  // Briggs' rule for warm plumes: height grows with time to the power 2/3, and less in strong wind.
  const lift = way.y.mul(speed.pow(-0.33)).toVar();
  const radius = (t: F) => mouth.w.min(0.7).mul(0.9).add(lift.mul(t.pow(0.667)).mul(0.26)).add(speed.mul(t).mul(0.05)) as unknown as F;
  const [angle, out] = [dice(22).mul(6.283), dice(23).sqrt().mul(mouth.w.sub(0.6).max(0.02))];
  const start = mouth.xyz.add(vec3(angle.cos().mul(out), 0, angle.sin().mul(out)));
  const born = air.clock.sub(age).toVar();
  /** Where the puff is at age t, when the wind has carried the air `gone` metres since it left. */
  const place = (t: F, gone: V2): V3 => {
    const jet = t.mul(-SLOWING).exp().oneMinus().div(SLOWING).mul(way.z);
    // Eddies push neighbours the same way, because they left at nearly the same time. They grow with the plume.
    const eddy = air.noise.sample(vec2(born.mul(0.041).add(look.z.mul(0.37)), t.mul(0.012).add(look.z.mul(0.19)))).level(float(0)).rgb.sub(0.5);
    const reach = radius(t).sub(mouth.w.min(0.7).mul(0.9)).mul(air.calm.mul(-0.6).add(3.2));
    const each = vec3(dice(24), dice(25), dice(26)).sub(0.5).mul(radius(t)).mul(0.9);
    return start.add(vec3(gone.x.mul(way.w), jet.add(lift.mul(t.pow(0.667))), gone.y.mul(way.w))).add(eddy.mul(vec3(1, 0.6, 1)).mul(reach)).add(each) as unknown as V3;
  };
  // Up to the newest mark, then from mark to mark.
  const step = select(age.lessThan(mark), age.div(mark.max(0.001)), age.sub(mark).div(STEP).add(1)).min(MARKS - 1.01).toVar();
  const entry = (i: F) => past.element(i.toInt()) as unknown as V2;
  const gone = mix(entry(floor(step)), entry(floor(step).add(1)), fract(step)).toVar() as unknown as V2;
  const at = place(age, gone).toVar() as unknown as V3;
  // Which way it is going, for stretching it.
  const rising = age.mul(-SLOWING).exp().mul(way.z).add(lift.mul(0.667).div(age.max(0.4).pow(0.333)));
  const going = vec3(air.carried.x.mul(way.w), rising, air.carried.y.mul(way.w)) as unknown as V3;
  const before = place(age.sub(air.step).max(0) as unknown as F, gone.sub(air.carried.mul(air.step)) as unknown as V2);
  return { at, before, going, age, life, longest: way.x, radius: radius(age), mouth, look, share: way.w, speed, count: from.length, from };
}

/** White plumes over stacks, roof vents, tunnel vents and manholes in the cold. One draw; nothing is loaded or drawn while it is mild. */
export class Steam {
  private readonly past = new Past();
  private readonly amount = uniform(0);
  private readonly mark = uniform(0);
  private readonly total = uniform(new Vector2());
  private asked = false;
  private mesh: Mesh | null = null;

  constructor(private readonly air: Air, private readonly half: boolean, private readonly heightAt: (x: number, z: number) => number, private readonly add: (mesh: Mesh) => void) {}

  /** `wind` is the forecast wind in metres per second along world x and z, `amount` 0 to 1. */
  update(dt: number, wind: Vector2, amount: number): void {
    this.amount.value = amount;
    if (this.mesh) this.mesh.visible = amount > 0;
    if (amount === 0) return;
    this.air.carried.value.copy(wind);
    this.past.update(dt, wind);
    this.mark.value = this.past.age;
    this.total.value.copy(this.past.total);
    if (this.asked) return;
    this.asked = true;
    void vents(this.heightAt).then((list) => this.add((this.mesh = this.build(list))), (error: unknown) => console.warn("No steam:", error));
  }

  private build(list: Vent[]): Mesh {
    const { air } = this;
    const material = cardMaterial();
    // Plumes far away stand in the haze like everything else.
    material.fog = true;
    const { at, before, going, age, life, longest, radius, mouth, look, share, speed, count } = puff(air, list, this.past.since, this.mark as unknown as F, this.half);
    const gap = cameraPosition.sub(at).length();
    // The colder and stiller it is, the longer the drops last before the dry air takes them.
    const lasts = mix(float(0.3), float(1), this.amount).div(speed.mul(0.09).add(1)).mul(1.25).min(1);
    const old = age.div(life).div(lasts).min(1).toVar();
    const thin = mouth.w.min(0.7).mul(0.9).div(radius).pow(0.8);
    // The few puffs that live long end up alone. They must be faint by then, or each would show as a ball.
    const spread = smoothstep(0.2, 0.85, age.div(longest).div(lasts)).oneMinus();
    const alpha = look.x.mul(this.amount.pow(0.7)).mul(thin).mul(spread).mul(smoothstep(0, 0.03, old)).mul(smoothstep(0.25, 1, old).oneMinus())
      .mul(smoothstep(look.y.mul(0.6), look.y, gap).oneMinus()).mul(smoothstep(0.5, 3.5, gap)).toVar();

    // Cards face the camera and are drawn out along the way the steam is going.
    const corner = positionGeometry.xy;
    const size = select(alpha.lessThan(0.004), 0, radius.mul(2)).toVar();
    const [right, up] = [(cameraWorldMatrix as Node<"mat4">).mul(vec4(1, 0, 0, 0)).xyz, (cameraWorldMatrix as Node<"mat4">).mul(vec4(0, 1, 0, 0)).xyz];
    const seen = vec2(going.dot(right), going.dot(up)).toVar();
    const pace = seen.length().max(0.001).toVar();
    const way = seen.div(pace).toVar();
    const drawn = corner.mul(size).mul(vec2(pace.mul(0.22).min(2).add(1), 1)).toVar();
    const turned = (v: V2) => vec2(way.x.mul(v.x).sub(way.y.mul(v.y)), way.y.mul(v.x).add(way.x.mul(v.y))) as unknown as V2;
    const flat = turned(drawn as unknown as V2).toVar();
    const spot = at.add(right.mul(flat.x)).add(up.mul(flat.y)).toVar();
    material.positionNode = spot;
    material.mrtNode = motion(air, at, before);

    // One noise for the whole plume, carried along by the air and slid through as the steam rises. It tears the plume, not each puff.
    const slice = (p: V3) => vec2(p.x.mul(0.8).add(p.z.mul(0.6)), p.y.mul(0.8).add(p.z.mul(0.8).sub(p.x.mul(0.6)).mul(0.6))).mul(look.w);
    const still = at.sub(vec3(this.total.x, 0, this.total.y).mul(share)) as unknown as V3;
    const cloth = varying(fract(slice(still).add(look.z.mul(0.37))).add(slice(spot.sub(at) as unknown as V3))) as unknown as V2;
    const coarse = air.noise.sample(cloth);
    const fine = air.noise.sample(cloth.mul(2.7).add(0.31));
    const uv = varying(corner.mul(2)) as unknown as V2;
    const worn = varying(old);
    // The noise pulls the outline of old steam apart.
    const round = uv.add(fine.rb.sub(0.5).mul(worn).mul(3)).length().toVar();
    // Young steam holds together. The older it is, the more its shape is the noise's and the less the puff's own, so that it ends in shreds, not in balls.
    const body = coarse.r.mul(0.55).add(fine.g.mul(0.45)).sub(0.5).mul(worn.mul(3.6).add(1)).add(round.oneMinus().mul(worn.mul(-0.6).add(1.2))).add(0.1).sub(worn.mul(0.9));
    const dense = smoothstep(0, worn.mul(0.3).add(1), body).mul(smoothstep(0.35, 1, round).oneMinus()).mul(smoothstep(0.75, 1, uv.length()).oneMinus()).toVar();
    // Mouths at the ground: the card must not end in a line where it meets the pavement.
    const above = varying(spot.y.sub(mouth.y));
    material.opacityNode = dense.mul(varying(alpha)).mul(smoothstep(-0.05, varying(radius.mul(0.5)), above));

    // Each puff is shaded like a soft ball. Low sun behind it shines through the thin parts.
    const side = varying(turned(corner.mul(2) as unknown as V2));
    const ball = vec3(side.x.add(coarse.b.sub(0.5).mul(1.2)), side.y.add(coarse.a.sub(0.5).mul(1.2)), round.mul(round).oneMinus().max(0).sqrt().add(0.3)).normalize();
    const sun = varying((cameraViewMatrix as Node<"mat4">).mul(vec4(shared.sunDirection, 0)).xyz);
    const top = varying((cameraViewMatrix as Node<"mat4">).mul(vec4(0, 1, 0, 0)).xyz);
    const through = varying(at.sub(cameraPosition).normalize().dot(shared.sunDirection).max(0).pow(6));
    const facing = ball.dot(sun).mul(0.5).add(0.5);
    const lit = facing.mul(facing).mul(0.85).add(0.1).add(through.mul(dense.mul(-0.7).add(1)).mul(2.2));
    const sky = mix(shared.groundLight, shared.skyLight, ball.dot(top).mul(0.4).add(0.6)).mul(1.1);
    material.colorNode = sky.add(shared.sunColour.mul(varying(air.sunAt(at))).mul(lit)).add(varying(air.lampsAt(at))).div(Math.PI);
    return cards(material, count);
  }
}

/** All places on campus that steam in the cold. */
export async function vents(heightAt: (x: number, z: number) => number): Promise<Vent[]> {
  const load = (url: string) => fetch(url).then((r) => r.json() as Promise<{ things: { k: string; x: number; z: number; y?: number; n?: number }[] }>);
  const [placed, ...maps] = await Promise.all([import("./vents.json"), load(mappedUrl), load(cityUrl)]);
  const round = maps.flatMap((map) => map.things.filter((t) => t.k === "vent"));
  return [...(placed.default as Vent[]), ...round.map((t): Vent => ["tunnel", t.x, heightAt(t.x, t.z) + GRATING, t.z, (t.n ?? 2.6) / 2 - 0.2])];
}
