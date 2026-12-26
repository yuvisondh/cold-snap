/*
 * Bakes the downloaded motion into web/public/people/motion.bin: for every clip and frame, where each of
 * the 22 bones is, relative to the pose the bodies were modelled in.
 *   node blender/people/motion.mjs
 * One bone in one frame is 7 int16: rotation xyzw / 32767, then position xyz in metres / 8192.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { AnimationMixer, Matrix4, Object3D, Quaternion, Vector3 } from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";

const root = new URL("../../", import.meta.url).pathname.replaceAll("%20", " ");
const raw = `${root}data/raw/people/`;
const out = `${root}web/public/people/`;

export const BONES = [
  "Pelvis", "Spine", "Spine1", "Spine2", "Neck", "Head",
  "L Clavicle", "L UpperArm", "L Forearm", "L Hand", "R Clavicle", "R UpperArm", "R Forearm", "R Hand",
  "L Thigh", "L Calf", "L Foot", "L Toe0", "R Thigh", "R Calf", "R Foot", "R Toe0",
];
/** Frames per second kept: feet need more than standing still. */
const FPS = { run: 60, gait: 30, still: 10 };
/** name, file, seconds to keep (0 = all), looping kind. Still clips are cut where the pose returns closest to its start. */
const CLIPS = [
  ["walk", "walk_neutral_01", 0], ["walk2", "walk_neutral_02", 0], ["stroll", "walk_stroll_01", 0], ["slow", "walk_slow_01", 0],
  ["brisk", "walk_fast_01", 0], ["jog", "run_slow_01", 0], ["run", "run_fast_01", 0],
  ["idle", "idle_neutral_01", 9], ["breathe", "idle_breathe_02", 6], ["talk", "gestic_talk_neutral_01", 11],
  ["listen", "gestic_listen_neutral_01", 9], ["phone", "cell_phone_textmessage", 8], ["sit", "sit_chair_idle_neutral_01", 9],
];

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const model = { f: "female-adult-08", m: "male-adult-16" };
/** The files are in centimetres under a 0.01 scale. Drop the scale so only place and turn remain, in metres. */
const place = (node) => {
  const [at, turn, scale] = [new Vector3(), new Quaternion(), new Vector3()];
  node.matrixWorld.decompose(at, turn, scale);
  return new Matrix4().compose(at, turn, new Vector3(1, 1, 1));
};
/**
 * Recorded feet creep a little while they stand. Gives the forward shift of the whole body, per frame, that holds
 * the standing foot still; frames without a standing foot lie between their neighbours.
 */
function steady(poses, travel) {
  const n = poses.length;
  const shift = Array(n).fill(null).map(() => []);
  for (const toe of [BONES.indexOf("L Toe0"), BONES.indexOf("R Toe0")]) {
    const path = poses.map((m, f) => [m[toe].elements[13], m[toe].elements[14]]);
    const lowest = Math.min(...path.map((p) => p[0]));
    const down = path.map((p) => p[0] < lowest + 0.008);
    const first = down.findIndex((d, f) => d && !down[(f + n - 1) % n]);
    for (let k = 0, run = []; k <= n; k++) {
      const f = (first + k) % n;
      if (k < n && down[f]) run.push([f, path[f][1] + (first + k >= n ? travel : 0)]);
      else if (run.length) {
        const middle = run.reduce((s, r) => s + r[1], 0) / run.length;
        run.forEach(([g, z]) => shift[g].push(middle - z));
        run = [];
      }
    }
  }
  const known = shift.map((s) => (s.length ? s.reduce((a, b) => a + b) / s.length : null));
  return known.map((v, f) => {
    if (v !== null) return v;
    let [a, b] = [1, 1];
    while (known[(f - a + n * 2) % n] === null) a++;
    while (known[(f + b) % n] === null) b++;
    return (known[(f - a + n * 2) % n] * b + known[(f + b) % n] * a) / (a + b);
  });
}
const clips = [];
const chunks = [];
const fingers = {};
/** Where every joint sits in the pose the bodies were modelled in, metres. */
const joints = {};
let row = 0;

for (const sex of ["f", "m"]) {
  const doc = await io.read(`${raw}${model[sex]}.plain.glb`);
  const top = new Object3D();
  const nodes = new Map();
  const build = (from, parent) => {
    const node = new Object3D();
    node.name = from.getName().replaceAll(" ", "_");
    node.position.fromArray(from.getTranslation());
    node.quaternion.fromArray(from.getRotation());
    node.scale.fromArray(from.getScale());
    parent.add(node);
    nodes.set(node.name, node);
    from.listChildren().forEach((c) => build(c, node));
  };
  doc.getRoot().getDefaultScene().listChildren().forEach((c) => build(c, top));
  top.updateMatrixWorld(true);
  const bones = BONES.map((b) => nodes.get(`Bip01_${b.replaceAll(" ", "_")}`));
  joints[sex] = bones.map((b) => new Vector3().setFromMatrixPosition(place(b)).toArray().map((v) => +v.toFixed(4)));
  const unbind = bones.map((b) => place(b).invert());
  const fingerUnbind = new Map([...nodes].map(([n, o]) => [n, place(o).invert()]));
  const pelvis = nodes.get("Bip01_Pelvis");
  const rest = new Map([...nodes].map(([n, o]) => [n, o.quaternion.clone()]));

  for (const [name, file, keep] of CLIPS) {
    const bytes = readFileSync(`${raw}${sex}_${file}.fbx`);
    const source = new FBXLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), "");
    const [clip] = source.animations;
    const mixer = new AnimationMixer(source);
    mixer.clipAction(clip).play();
    const get = (n) => source.getObjectByName(n);
    const pose = (t) => {
      mixer.setTime(Math.min(t, clip.duration - 1e-5));
      source.updateMatrixWorld(true);
      // Every bone keeps this body's own length; only turning is copied. The pelvis also takes the clip's place.
      for (const [n, node] of nodes) {
        const from = get(n);
        if (from && n !== "Bip01" && n !== "Bip01_Pelvis") node.quaternion.copy(from.quaternion);
        else if (rest.has(n)) node.quaternion.copy(rest.get(n));
      }
      const from = get("Bip01_Pelvis");
      pelvis.quaternion.copy(from.getWorldQuaternion(new Quaternion()));
      pelvis.position.copy(from.getWorldPosition(new Vector3()));
      pelvis.parent.matrixWorld.makeScale(0.01, 0.01, 0.01);
      pelvis.updateMatrixWorld(true);
      return bones.map(place);
    };
    let seconds = clip.duration;
    if (keep) {
      // Cut a long still clip where it is nearest to its first pose, so the loop has no jump.
      const first = pose(0);
      let best = Infinity;
      for (let t = keep * 0.6; t < Math.min(keep, clip.duration - 0.1); t += 1 / 30) {
        const gap = pose(t).reduce((s, m, i) => s + new Vector3().setFromMatrixPosition(m).distanceTo(new Vector3().setFromMatrixPosition(first[i])), 0);
        if (gap < best) [best, seconds] = [gap, t];
      }
    }
    const frames = Math.max(8, Math.round(seconds * (keep ? FPS.still : /jog|run/.test(name) ? FPS.run : FPS.gait)));
    const start = new Vector3().setFromMatrixPosition(pose(0)[0]);
    const travel = new Vector3().setFromMatrixPosition(pose(seconds)[0]).sub(start);
    const stride = keep ? 0 : Math.hypot(travel.x, travel.z);
    const poses = Array.from({ length: frames }, (_, f) => pose((f / frames) * seconds));
    const seam = pose(seconds).map((m, i) => new Quaternion().setFromRotationMatrix(m).invert().premultiply(new Quaternion().setFromRotationMatrix(poses[0][i])));
    const block = new Int16Array(frames * BONES.length * 7);
    const last = BONES.map(() => null);
    const shift = keep ? null : steady(poses, travel.z);
    poses.forEach((matrices, f) => {
      const done = f / frames;
      matrices.forEach((m, b) => {
        // Spread what is left of the seam over the last third of a still clip.
        const fade = keep ? Math.max(0, (done - 0.66) / 0.34) : 0;
        const at = new Vector3().setFromMatrixPosition(m);
        if (!keep) at.x -= travel.x * done, at.z += shift[f] - travel.z * done;
        const turn = new Quaternion().setFromRotationMatrix(m);
        if (fade) turn.premultiply(new Quaternion().slerp(seam[b], fade * fade * (3 - 2 * fade)));
        const skin = new Matrix4().compose(at, turn, new Vector3(1, 1, 1)).multiply(unbind[b]);
        const q = new Quaternion().setFromRotationMatrix(skin);
        const p = new Vector3().setFromMatrixPosition(skin);
        if (last[b] && last[b].dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        last[b] = q;
        block.set([q.x * 32767, q.y * 32767, q.z * 32767, q.w * 32767, p.x * 8192, p.y * 8192, p.z * 8192].map(Math.round), (f * BONES.length + b) * 7);
      });
    });
    if (name === "idle") {
      // Hands are modelled flat and wide open. Keep how relaxed fingers sit relative to the hand for people.py.
      pose(1);
      fingers[sex] = {};
      for (const side of ["L", "R"]) {
        const hand = nodes.get(`Bip01_${side}_Hand`);
        const handRest = unbind[BONES.indexOf(`${side} Hand`)].clone().invert();
        const carry = handRest.multiply(place(hand).invert());
        for (const [n, node] of nodes) {
          if (n.startsWith(`Bip01_${side}_Finger`)) fingers[sex][n.replaceAll("_", " ")] = carry.clone().multiply(place(node)).multiply(fingerUnbind.get(n)).elements;
        }
      }
    }
    chunks.push(block);
    clips.push({ name, sex, row, frames, seconds: +seconds.toFixed(3), stride: +stride.toFixed(4) });
    row += frames;
    console.log(sex, name, `${frames} frames`, `${seconds.toFixed(2)} s`, stride ? `${stride.toFixed(2)} m, ${(stride / seconds).toFixed(2)} m/s, sideways ${travel.x.toFixed(3)}` : "");
  }
}
writeFileSync(`${raw}fingers.json`, JSON.stringify(fingers));
mkdirSync(out, { recursive: true });
writeFileSync(`${out}motion.bin`, Buffer.concat(chunks.map((c) => Buffer.from(c.buffer))));
writeFileSync(`${out}motion.json`, JSON.stringify({ bones: BONES, joints, rows: row, clips }));
console.log(`${row} frames, ${((row * BONES.length * 14) / 1e3).toFixed(0)} kB`);
