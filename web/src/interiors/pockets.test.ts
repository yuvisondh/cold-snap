import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { MeshBasicMaterial } from "three/webgpu";
import { site, plan } from "../player/site.testkit";
import { TICK } from "../player/walker";
import { Leaves, stand, type Swing } from "./doors";
import { MODELS, modelsAround } from "./models.testkit";
import type { Door } from "./plan";

/**
 * Who beside a door is shut in by its leaves? The doors are the ones where the open leaf stands nearest to another wall.
 *   A   somebody stands there while the door opens for them, as on the page. This case decides.
 *   A2  the door is open, they walk in behind the leaf, stand, the door shuts as far as it can and opens again.
 *   B   the leaf stands fully open and does not move.
 * Way out: walks of 1.5 s in 32 directions, up to three legs, until 1.2 m away; again with a jump at the start of each leg if that fails.
 * Shut in: 1.2 m without leaves, but not with them. Who gets out only by jumping counts as shut in and is told apart.
 * Only places count that somebody can come to, from in front of the door or from the room, with the leaves at any of five angles.
 * Before every run a pen of four leaves stands round one place at the first door: whoever is in it must be found, or the run does not count.
 */
const GRID = 0.2, SNOW = [0, 0.2];
/** Building, x and z of the door. */
const DOORS: readonly [string, number, number][] = [["SB", 16.94, -148.96], ["RC", -133.5, 163.06]];
const chosen = DOORS.map(([place, x, z]) => plan.doors.filter((d) => d.place === place).reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a)));
const SIDE = 2.4, OUT = 2, FREE = 1.2, LEG = 90, KEEP = 8;
const world = (d: Door, u: number, o: number) => ({ x: d.x + d.az * u + d.ax * o, z: d.z - d.ax * u + d.az * o });
interface At { x: number; y: number; z: number; open: number }

test("the measurement finds everybody in a pen of leaves", async () => {
  const [found, places] = await measure(chosen.slice(0, 1), SNOW.slice(0, 1), { at: [0, 1.2], grid: 0.4, part: [-0.1, 0.1, 0.8, 0.9] });
  expect(places).toBeGreaterThan(0);
  expect(found).toBe(places);
}, 900_000);

test("who is shut in beside a door", async () => {
  const [found, , crossed] = await measure(chosen, SNOW, null);
  expect([found, crossed]).toEqual([0, 0]);
}, 900_000);

/** Measures at doors, or at one door with a pen round the place `at`. Gives how many places are shut in, how many were tried, and how often somebody went through a leaf. */
async function measure(chosen: readonly Door[], snows: readonly number[], trap: { at: [number, number]; grid: number; part: [number, number, number, number] } | null): Promise<[number, number, number]> {
  const depths = existsSync(MODELS) ? await modelsAround([...chosen]) : new Map<Door, { depth: number }>();
  const step = trap?.grid ?? GRID, [r0, r1, r2, r3] = trap?.part ?? [-9, 9, -9, 9];
  let [found, places, crossed] = [0, 0, 0];
  for (const snow of snows) {
    const { walker, obstacles, footing, heightAt } = await site(snow);
    const leaves = new Leaves(plan.doors, new MeshBasicMaterial(), new MeshBasicMaterial());
    let solid = true, pen: typeof leaves.solid = [];
    (obstacles as unknown as { source: { indoor: { readonly leaves: typeof leaves.solid } } }).source.indoor = { get leaves() { return solid ? [...leaves.solid, ...pen] : []; } };
    const swings = (leaves as unknown as { swings: Map<Door, Swing> }).swings;
    for (const d of chosen) {
      const began = performance.now();
      if (trap) {
        const c = world(d, ...trap.at);
        pen = [[0.6, 0, 0, 1], [-0.6, 0, 0, 1], [0, 0.6, 1, 0], [0, -0.6, 1, 0]].map(([x, z, ux, uz]) => ({ x: c.x + x!, y: d.y - 0.5, z: c.z + z!, ux: ux!, uz: uz!, long: 1.3, high: 3, thick: 0.05 }) as (typeof pen)[number]);
      }
      const update = (dt: number) => {
        const { x, z, speed } = walker;
        Object.assign((leaves as unknown as { last: object }).last, { x, z });
        leaves.update(dt, { x, z, speed }, [], { x, z }, 75, 45);
        const s = swings.get(d);
        if (s) s.depth = depths.get(d)?.depth ?? 0;
      };
      const front = world(d, 0, (d.inwards ? -1 : 1) * 2.2);
      walker.place(front.x, front.z, 0, d.inwards ? d.y : heightAt(front.x, front.z));
      update(0);
      const s = swings.get(d)!, way = s.inwards ? -1 : 1, wall = stand(1, 0, s.inwards, s.depth).pin[1];
      // "page": the door does what it does on the page. "shut": as if it had not seen them. "still": the leaf does not move.
      let mood: "page" | "shut" | "still" = "page";
      const move = s.move.bind(s);
      s.move = (dt, wanted, people) => { if (mood !== "still") move(dt, wanted && mood === "page", people); };
      // Twice: the first time only brings the leaves to where they are now, so that nobody is put into the old ones and set beside them.
      const set = (p: At) => {
        [walker.x, walker.y, walker.z] = [p.x, p.y, p.z];
        Object.assign(walker as unknown as object, { safe: { x: p.x, y: p.y, z: p.z }, put: { x: p.x, z: p.z } });
        obstacles.indoors = footing.floorAt(p.x, p.z, p.y) !== null;
      };
      const put = (p: At) => { for (let k = 0; k < 2; k++) { s.open = p.open; walker.place(p.x, p.z, 0, p.y); set(p); update(0); obstacles.finish(p.x, p.z); } };
      const here = (): At => ({ x: walker.x, y: walker.y, z: walker.z, open: s.open });
      let through = 0;
      /** On which side of each leaf the walker stands, 0 beside its ends. */
      const sides = () => (solid ? leaves.solid : []).map((l) => {
        const [x, z] = [walker.x - l.x, walker.z - l.z];
        return Math.abs(x * l.ux + z * l.uz) < l.long / 2 ? Math.sign(x * l.uz - z * l.ux) : 0;
      });
      const tick = (angle: number, push: number, jump: boolean) => {
        const before = sides();
        update(TICK);
        walker.step({ angle, push, pace: 0, jump }, { speed: 1, sprint: true });
        const after = sides();
        if (before.length === after.length && before.some((side, i) => side * after[i]! < 0)) through++;
      };
      const from = (p: At) => Math.hypot(walker.x - p.x, walker.z - p.z);
      /** Metres that somebody gets away from a place, 1.2 at most. */
      let took = 0;
      const away = (p: At, jump: boolean, legs = 3, least = 0) => {
        let best = 0, ends: { at: At; far: number; ticks: number }[] = [{ at: p, far: 0, ticks: 0 }];
        for (let leg = 0; leg < legs; leg++) {
          const next: { at: At; far: number; ticks: number }[] = [];
          for (const end of ends) for (let k = 0; k < 32; k++) {
            put(end.at);
            // The way straight out comes first, it is free at most places.
            const angle = (Math.round(((Math.atan2(d.ax * way, -d.az * way) / (2 * Math.PI) + 1) % 1) * 256) + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 8 + 256) & 255;
            // Whoever has not moved a centimetre in a quarter of a second stands still for good.
            let [x, z] = [walker.x, walker.z];
            let t = 0;
            for (; t < LEG; t++) {
              tick(angle, 15, jump && t === 0);
              took = end.ticks + t + 1;
              if (from(p) >= FREE) return FREE;
              if (t % 15 < 14) continue;
              if (t > 30 && Math.hypot(walker.x - x, walker.z - z) < 0.01) break;
              [x, z] = [walker.x, walker.z];
            }
            next.push({ at: here(), far: from(p), ticks: end.ticks + t });
          }
          next.sort((a, b) => b.far - a.far);
          best = Math.max(best, next[0]!.far);
          if (best < least) return best;
          ends = [];
          for (const e of next) if (ends.length < KEEP && ends.every((f) => Math.hypot(f.at.x - e.at.x, f.at.z - e.at.z) > 0.08)) ends.push(e);
        }
        return best;
      };
      const tally = { A: 0, A2: 0, B: 0 }, held: Record<string, string[]> = { A: [], A2: [], B: [] }, hops: Record<string, string[]> = { A: [], A2: [], B: [] }, anyway: Record<string, string[]> = { A: [], A2: [], B: [] }, pushed: string[] = [];
      let [most, longest] = [0, { ticks: 0, name: "" }];
      const slow = (name: string) => { if (took > longest.ticks) longest = { ticks: took, name }; };
      const judge = (what: "A" | "A2" | "B", name: string) => {
        tally[what]++;
        const now = here();
        if (away(now, false, 1) >= FREE) return slow(name);
        // Without leaves a place is the same for all three cases. Who cannot even go 0.3 m in any direction stands in a niche.
        solid = false;
        const alone = !(["A", "A2", "B"] as const).some((c) => anyway[c]!.includes(name)) && away(now, false, 3, 0.3) >= FREE;
        solid = true;
        const list = !alone ? anyway : away(now, false) >= FREE ? null : away(now, true) >= FREE ? hops : held;
        if (!list) slow(name);
        put(now);
        if (!list) return;
        if (list !== anyway) found++;
        list[what]!.push(name);
        console.log(`  ${d.place} ${what} ${name} ${list === anyway ? "closed anyway" : list === hops ? "ONLY BY JUMPING" : "SHUT IN"}, stands at ${now.x.toFixed(2)}, ${now.z.toFixed(2)}, leaf open ${(now.open * 100).toFixed(0)} %, ${((performance.now() - began) / 1000).toFixed(0)} s`);
      };
      // Where can anybody be at all? All spots that hang together with the front of the door or the room behind it, with the leaves at five angles.
      const reached = new Set<string>(), cell = 0.1, name2 = (a: number, b: number) => `${a},${b}`;
      for (const open of [0, 0.25, 0.5, 0.75, 1]) {
        mood = "still";
        put({ ...front, y: d.inwards ? d.y : heightAt(front.x, front.z), open });
        const seen = new Set<string>(), next: [a: number, b: number, y: number, room: boolean][] = [[0, way * 22, d.y, d.inwards ?? false], [0, way * -22, d.y, !d.inwards]];
        while (next.length) {
          const [a, b, was, room] = next.pop()!, key = name2(a, b);
          if (seen.has(key) || Math.abs(a) > 34 || Math.abs(b) > 34) continue;
          const q = world(d, a * cell, b * cell), floor = footing.floorAt(q.x, q.z, was), y = floor ?? heightAt(q.x, q.z);
          // Between the room and the open air there is only the door.
          if (room !== (floor !== null) && (Math.abs(a) > 13 || Math.abs(b) > 9) || Math.abs(y - was) > 0.4) continue;
          seen.add(key);
          obstacles.indoors = floor !== null;
          if (obstacles.blocked(q.x, y, q.z)) continue;
          reached.add(key);
          for (const [i, k] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) next.push([a + i, b + k, y, floor !== null]);
        }
      }
      let hidden = 0;
      const [n, m] = [Math.round(SIDE / step), Math.round(OUT / step)];
      for (let i = -n; i <= n; i++) for (let k = 0; k <= m; k++) {
        if (i * step < r0 || i * step > r1 || k * step < r2 || k * step > r3) continue;
        const [u, o] = [i * step, wall + way * k * step], q = world(d, u, o), name = `${u.toFixed(2)}/${o.toFixed(2)}`;
        mood = "page";
        put({ ...front, y: d.inwards ? d.y : heightAt(front.x, front.z), open: 0 });
        obstacles.finish(q.x, q.z);
        const floor = footing.floorAt(q.x, q.z, d.y), y = floor ?? heightAt(q.x, q.z);
        obstacles.indoors = floor !== null;
        if (Math.abs(y - d.y) > 0.6 || obstacles.blocked(q.x, y, q.z)) continue;
        const p: At = { ...q, y, open: 0 };
        put(p);
        if (from(p) > 0.03) continue;
        // Between a wall of the building and a wall of the room nobody ever stands.
        if (!trap && !reached.has(name2(Math.round(u / cell), Math.round(o / cell)))) { hidden++; continue; }
        // A: stands there while the door opens.
        const wait = (ticks: number) => { let moved = 0; for (let t = 0; t < ticks; t++) tick(0, 0, false), (moved = Math.max(moved, from(p))); return moved; };
        solid = false;
        const alone = wait(72);
        solid = true;
        put(p);
        const moved = wait(72);
        most = Math.max(most, moved - alone);
        if (moved > alone + 0.01) pushed.push(`${name} by ${(moved - alone).toFixed(3)}`);
        judge("A", name);
        // A2 and B: is there room at all while the leaf stands fully open?
        mood = "still";
        put({ ...front, y: d.inwards ? d.y : heightAt(front.x, front.z), open: 1 });
        obstacles.finish(q.x, q.z);
        obstacles.indoors = floor !== null;
        if (obstacles.blocked(q.x, y, q.z)) continue;
        put({ ...p, open: 1 });
        if (from(p) > 0.03) continue;
        judge("B", name);
        // A2: from where can they walk in? Tried at one place in four of a fine grid: it costs most, and it only finds places that B finds too.
        if (step < 0.15 && (i % 2 || k % 2)) continue;
        let came = false;
        for (let c = 0; c < 16 && !came; c++) {
          mood = "still";
          const start = { x: q.x + 1.4 * Math.sin((c * Math.PI) / 8), z: q.z - 1.4 * Math.cos((c * Math.PI) / 8) };
          const ground = footing.floorAt(start.x, start.z, d.y) ?? heightAt(start.x, start.z);
          if (Math.abs(ground - y) > 0.4 || obstacles.blocked(start.x, ground, start.z)) continue;
          put({ ...start, y: ground, open: 1 });
          for (let t = 0; t < 150 && !came; t++) tick(((c * 16) + 128) & 255, 15, false), (came = from(p) < 0.04);
        }
        if (!came) continue;
        const at = here();
        put(at);
        for (const [what, ticks] of [["page", 60], ["shut", 160], ["page", 60]] as const) { mood = what; for (let t = 0; t < ticks; t++) tick(0, 0, false); }
        judge("A2", name);
      }
      if (swings.get(d) !== s) throw new Error("another leaf");
      delete (s as Partial<Swing>).move;
      console.log(`${d.place} (${d.x}, ${d.z}), snow ${snow}, wall ${wall.toFixed(2)}: ` + (["A", "A2", "B"] as const).map((c) => `${c} ${tally[c]} places, shut in ${held[c]!.length}${held[c]!.length ? ` (${held[c]!.slice(0, 6).join(" ")})` : ""}, only by jumping ${hops[c]!.length}${hops[c]!.length ? ` (${hops[c]!.slice(0, 4).join(" ")})` : ""}, closed anyway ${anyway[c]!.length}${anyway[c]!.length ? ` (${anyway[c]!.slice(0, 6).join(" ")})` : ""}`).join("; ") + `; pushed over 1 cm ${pushed.length}${pushed.length ? ` (${pushed.slice(0, 4).join(", ")})` : ""}, most ${most.toFixed(3)} m; longest way out ${(longest.ticks * TICK).toFixed(2)} s (${longest.name}); through a leaf ${through}; between two walls ${hidden}, not tried; ${trap ? "PEN" : "door"}; ${((performance.now() - began) / 1000).toFixed(0)} s`);
      places += tally.A + tally.A2 + tally.B;
      crossed += through;
    }
  }
  return [found, places, crossed];
}
