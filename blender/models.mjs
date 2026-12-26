/*
 * Builds the building models that changed.
 *   npm run models                      everything that changed
 *   npm run models -- ES SA             only these, if they changed
 *   npm run models -- ES --force        even if nothing changed
 *   npm run models -- ES --pictures <folder>   also draws quick pictures (always rebuilds)
 *   npm run models -- --copy <folder>   also copies the finished files there
 * A folder without build.py gets a plain building made from its spec.json alone.
 * Output: web/public/models/<ID>-0.glb.gz (near), -1 (middle), -2 (far) and index.json for the site.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { pack } from "./pack.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "web/public/models");
const blender = process.env.BLENDER ?? "/Applications/Blender.app/Contents/MacOS/Blender";
const args = process.argv.slice(2);
const take = (name) => {
  const at = args.indexOf(name);
  return at < 0 ? null : args.splice(at, 2)[1];
};
const copy = take("--copy");
const pictures = take("--pictures");
const force = args.includes("--force") || pictures !== null;
const asked = args.filter((a) => !a.startsWith("--"));

const folder = (id) => join(root, "blender/buildings", id);
const every = readdirSync(join(root, "blender/buildings")).filter((id) => existsSync(join(folder(id), "spec.json")));
for (const id of asked) if (!every.includes(id)) throw new Error(`blender/buildings/${id}/spec.json does not exist`);
const names = asked.length ? asked : every;

const shared = ["blender/kit", "blender", "blender/buildings"].flatMap((d) => readdirSync(join(root, d)).filter((f) => /\.(py|mjs)$/.test(f)).map((f) => join(root, d, f)));
const city = readFileSync(join(root, "data/city/buildings.json"), "utf8");
const shapes = new Map(JSON.parse(city).map((b) => [b.id, b.faces.flat()]));
const holes = join(root, "data/osm/openings.json");
const openings = existsSync(holes) ? JSON.parse(readFileSync(holes, "utf8")) : [];
/** The doors and passages in or next to a place, so that a new door rebuilds only the buildings around it. */
const openingsAt = (id) => {
  const points = JSON.parse(readFileSync(join(folder(id), "spec.json"), "utf8")).shapes.flatMap((s) => shapes.get(s) ?? []);
  const [x0, x1, z0, z1] = [0, 2].flatMap((k) => [Math.min, Math.max].map((f) => points.reduce((m, p) => f(m, p[k]), points[0][k])));
  return openings.filter((o) => o.x > x0 - 2 && o.x < x1 + 2 && o.z > z0 - 2 && o.z < z1 + 2).map(({ id: _, ...o }) => o);
};
const stamp = (id) => {
  const hash = createHash("sha1").update(city).update(JSON.stringify(openingsAt(id)));
  for (const f of [...shared, join(folder(id), "build.py"), join(folder(id), "spec.json")]) hash.update(existsSync(f) ? readFileSync(f) : "none");
  return hash.digest("hex").slice(0, 12);
};

mkdirSync(out, { recursive: true });
const read = (id) => (existsSync(join(out, `${id}.json`)) ? JSON.parse(readFileSync(join(out, `${id}.json`), "utf8")) : null);
const stale = names.filter((id) => force || read(id)?.stamp !== stamp(id));
const changed = stale.length;
let failed = false;

// A few at a time, so that a stopped run keeps what was finished.
while (stale.length) {
  const batch = stale.splice(0, 6);
  const work = mkdtempSync(join(tmpdir(), "models-"));
  try {
    const run = spawnSync(blender, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", join(root, "blender/build.py"), "--", work, ...(pictures ? ["--pictures", resolve(pictures)] : []), ...batch], { encoding: "utf8" });
    for (const id of batch) {
      const file = join(work, `${id}.result.json`);
      const result = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { error: `${run.stdout}\n${run.stderr}`.slice(-3000) };
      if (result.error) {
        console.log(`${id}: FAILED\n${result.error}`);
        failed = true;
        continue;
      }
      const bytes = [];
      for (const level of [0, 1, 2]) {
        const glb = gzipSync(await pack(join(work, `${id}-${level}`)), { level: 9 });
        writeFileSync(join(out, `${id}-${level}.glb.gz`), glb);
        bytes.push(glb.length);
      }
      const { problems, warnings, numbers, seconds, ...info } = result;
      const most = info.triangles[0] > 40000 ? 2_000_000 : 400_000;
      if (bytes[0] > most) problems.push(`the near file is ${Math.round(bytes[0] / 1000)} KB (at most ${most / 1000})`);
      writeFileSync(join(out, `${id}.json`), JSON.stringify({ ...info, bytes, stamp: stamp(id), problems }));
      console.log(`${id}: ${info.triangles.join(" / ")} triangles, ${bytes.map((b) => Math.round(b / 1000)).join(" / ")} KB, ${seconds} s, ` +
        `footprint ${numbers.footprint} (+${numbers.outside}), height error ${numbers.height_error} m, ${numbers.materials} families, ${info.doors.length} doors` +
        [...problems.map((p) => `\n  PROBLEM: ${p}`), ...warnings.slice(0, 6).map((w) => `\n  note: ${w}`), warnings.length > 6 ? `\n  and ${warnings.length - 6} more notes` : ""].join(""));
      failed ||= problems.length > 0;
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// What the site loads: every finished model, whoever built it.
const list = readdirSync(out).filter((f) => f.endsWith(".json") && f !== "index.json").map((f) => JSON.parse(readFileSync(join(out, f), "utf8")));
writeFileSync(join(out, "index.json"), JSON.stringify(list.map(({ id, shapes, ground, low, high, triangles, bytes }) => ({ id, shapes, ground, low, high, triangles, bytes }))));
if (copy) {
  mkdirSync(copy, { recursive: true });
  for (const id of names) for (const f of [`${id}-0.glb.gz`, `${id}-1.glb.gz`, `${id}-2.glb.gz`, `${id}.json`]) if (existsSync(join(out, f))) copyFileSync(join(out, f), join(copy, f));
}
console.log(`${changed ? "" : "Nothing changed. "}${list.length} models in web/public/models`);
process.exit(failed ? 1 : 0);
