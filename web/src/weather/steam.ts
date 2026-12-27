import { InstancedBufferAttribute, type Mesh, type Node, type Vector2 } from "three/webgpu";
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
 * `thick` how white it is, `seen` how far away in metres it still shows.
 */
const KINDS: Record<string, { puffs: number; life: number; lift: number; jet: number; wind: number; thick: number; seen: number }> = {
  plant: { puffs: 90, life: 34, lift: 3.6, jet: 9, wind: 1.1, thick: 0.62, seen: 4000 },
  stack: { puffs: 22, life: 9, lift: 1.5, jet: 5, wind: 1, thick: 0.36, seen: 700 },
  vent: { puffs: 12, life: 6, lift: 0.9, jet: 1.5, wind: 0.85, thick: 0.26, seen: 350 },
  tunnel: { puffs: 34, life: 7, lift: 0.75, jet: 0.7, wind: 0.45, thick: 0.24, seen: 260 },
  manhole: { puffs: 14, life: 4.5, lift: 0.5, jet: 0.4, wind: 0.4, thick: 0.2, seen: 200 },
};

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
      looks.push(kind.thick * (half ? 1.35 : 1), kind.seen, number, 0);
      from.push(number);
    }
  });
  const attribute = (values: number[]) => instancedBufferAttribute(new InstancedBufferAttribute(new Float32Array(values), 4), "vec4") as unknown as Node<"vec4">;
  const [mouth, way, look] = [attribute(mouths), attribute(ways), attribute(looks)];
  const past = uniformArray(since, "vec2");

  // Many puffs thin out early and a few live long, so the column is close-set at the mouth and loose at its end.
  const own = air.random(20);
  const life = way.x.mul(own.mul(own).mul(0.82).add(0.18)).toVar() as unknown as F;
  const turns = air.clock.div(life).add(air.random(21)).toVar();
  const age = fract(turns).mul(life).toVar() as unknown as F;
  // A new throw of the dice each time a puff starts again.
  const dice = (salt: number) => hash(instanceIndex.add(floor(turns).toUint().mul(7919)).add(salt * 100_003)) as F;
  const speed = air.carried.length().mul(way.w).max(1);
  // Briggs' rule for warm plumes: height grows with time to the power 2/3, and less in strong wind.
  const lift = way.y.mul(speed.pow(-0.33)).toVar();
  const radius = (t: F) => mouth.w.min(0.7).mul(0.9).add(lift.mul(t.pow(0.667)).mul(0.36)).add(speed.mul(t).mul(0.045)) as unknown as F;
  const [angle, out] = [dice(22).mul(6.283), dice(23).sqrt().mul(mouth.w.sub(0.6).max(0.02))];
  const start = mouth.xyz.add(vec3(angle.cos().mul(out), 0, angle.sin().mul(out)));
  const born = air.clock.sub(age).toVar();
  /** Where the puff is at age t, when the wind has carried the air `gone` metres since it left. */
  const place = (t: F, gone: V2): V3 => {
    const jet = t.mul(-2.2).exp().oneMinus().div(2.2).mul(way.z);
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
  const before = place(age.sub(air.step).max(0) as unknown as F, gone.sub(air.carried.mul(air.step)) as unknown as V2);
  return { at, before, age, life, radius: radius(age), mouth, look, seed: dice(27), count: from.length, from };
}

/** White plumes over stacks, roof vents, tunnel vents and manholes in the cold. One draw; nothing is loaded or drawn while it is mild. */
export class Steam {
  private readonly past = new Past();
  private readonly amount = uniform(0);
  private readonly mark = uniform(0);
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
    if (this.asked) return;
    this.asked = true;
    void vents(this.heightAt).then((list) => this.add((this.mesh = this.build(list))), (error: unknown) => console.warn("No steam:", error));
  }

  private build(list: Vent[]): Mesh {
    const { air } = this;
    const material = cardMaterial();
    // Plumes far away stand in the haze like everything else.
    material.fog = true;
    const { at, before, age, life, radius, mouth, look, seed, count } = puff(air, list, this.past.since, this.mark as unknown as F, this.half);
    const share = age.div(life);
    const gap = cameraPosition.sub(at).length();
    // The colder it is, the longer the drops last before the dry air takes them.
    const lasts = mix(float(0.35), float(1), this.amount);
    const thin = mouth.w.min(0.7).div(radius).pow(0.55);
    const alpha = look.x.mul(this.amount.sqrt()).mul(thin).mul(smoothstep(0, 0.05, share)).mul(smoothstep(lasts.mul(0.25), lasts, share).oneMinus())
      .mul(smoothstep(look.y.mul(0.6), look.y, gap).oneMinus()).mul(smoothstep(0.5, 3.5, gap)).toVar();
    const corner = positionGeometry.xy;
    const size = select(alpha.lessThan(0.006), 0, radius.mul(2)).toVar();
    const [right, up] = [(cameraWorldMatrix as Node<"mat4">).mul(vec4(1, 0, 0, 0)).xyz, (cameraWorldMatrix as Node<"mat4">).mul(vec4(0, 1, 0, 0)).xyz];
    const spot = at.add(right.mul(corner.x).mul(size)).add(up.mul(corner.y).mul(size)).toVar();
    material.positionNode = spot;
    material.mrtNode = motion(air, at, before);

    const uv = varying(corner.mul(2)) as unknown as V2;
    const round = uv.length();
    // Two layers of noise that slide past each other make the edges curl and break up.
    const swirl = varying(vec2(seed, seed.mul(7.3).fract()));
    const old = varying(share);
    const coarse = air.noise.sample(uv.mul(0.16).add(swirl).add(vec2(0, old.mul(-0.12))));
    const fine = air.noise.sample(uv.mul(0.43).sub(swirl).add(vec2(old.mul(0.2), 0)));
    const body = coarse.r.mul(0.65).add(fine.g.mul(0.35)).sub(0.5).mul(2.6).add(round.oneMinus()).sub(old.mul(0.4));
    const dense = smoothstep(0, old.mul(0.6).add(0.85), body).mul(smoothstep(0.72, 1, round).oneMinus()).toVar();
    // Mouths at the ground: the card must not end in a line where it meets the pavement.
    const above = varying(spot.y.sub(mouth.y));
    material.opacityNode = dense.mul(varying(alpha)).mul(smoothstep(-0.05, varying(radius.mul(0.5)), above));

    // Each puff is shaded like a soft ball. Low sun behind it shines through the thin parts.
    const ball = vec3(uv.x.add(coarse.b.sub(0.5).mul(0.9)), uv.y.add(coarse.a.sub(0.5).mul(0.9)), round.mul(round).oneMinus().max(0).sqrt()).normalize();
    const sun = varying((cameraViewMatrix as Node<"mat4">).mul(vec4(shared.sunDirection, 0)).xyz);
    const top = varying((cameraViewMatrix as Node<"mat4">).mul(vec4(0, 1, 0, 0)).xyz);
    const through = varying(at.sub(cameraPosition).normalize().dot(shared.sunDirection).max(0).pow(6));
    const facing = ball.dot(sun).mul(0.5).add(0.5);
    const lit = facing.mul(facing).mul(0.85).add(0.1).add(through.mul(dense.mul(-0.7).add(1)).mul(2.6));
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
