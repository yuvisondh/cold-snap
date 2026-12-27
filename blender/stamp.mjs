/*
 * Says whether a building has to be built again: a short code made from everything it depends on.
 * A method of the kit counts only for the buildings that lead to a call of `.name`, a script shared by buildings only
 * where its name appears, so adding a part to the kit leaves finished buildings alone. check.py counts for none: it
 * judges models and changes nothing in them. Never call a method of the kit through getattr: this would not see it.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const text = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "none");
const files = (folder, ending) => readdirSync(folder).filter((f) => ending.test(f)).sort().map((f) => join(folder, f));

/** The parts of `pieces` that `start` leads to. A piece without a name always counts. */
export function reached(pieces, start) {
  const found = new Set(pieces.filter((p) => !p.name)), words = new Set();
  const read = (code) => { for (const word of code.match(/\.?\w+/g) ?? []) words.add(word).add(word.replace(".", "")); };
  for (const code of [start, ...[...found].map((p) => p.text)]) read(code);
  for (let before = -1; before < found.size;) {
    before = found.size;
    for (const p of pieces) {
      if (found.has(p) || !words.has(p.name)) continue;
      found.add(p);
      read(p.text);
    }
  }
  return pieces.filter((p) => found.has(p));
}

/** Cuts a Python file into its methods, named ".method", and pieces without a name for everything outside them. */
export const methods = (python) => python.split(/^(?=(?: {4})?\S)/m).map((piece) => {
  const method = /^ {4}def (?!__)(\w+)/.exec(piece);
  return { name: method && `.${method[1]}`, text: piece.trimEnd() };
});

export function stamps(root) {
  const pieces = [
    ...files(join(root, "blender"), /^(?!check\.py$).*\.(py|mjs)$/).map((f) => ({ text: text(f) })),
    ...files(join(root, "blender/kit"), /\.py$/).flatMap((f) => methods(text(f))),
    ...files(join(root, "blender/buildings"), /\.py$/).map((f) => ({ name: basename(f, ".py"), text: text(f) })),
  ];
  // Only what kit/city.py reads: a note on a shape in the City's file rebuilds nothing.
  const faces = JSON.parse(text(join(root, "data/city/buildings.json"))).map((b) => [b.id, b.faces]);
  const city = JSON.stringify(faces);
  const shapes = new Map(faces.map(([id, f]) => [id, f.flat()]));
  const holes = join(root, "data/osm/openings.json");
  const openings = existsSync(holes) ? JSON.parse(text(holes)) : [];
  /** The doors and passages in or next to a place, so that a new door rebuilds only the buildings around it. */
  const openingsAt = (spec) => {
    const points = JSON.parse(spec).shapes.flatMap((s) => shapes.get(s) ?? []);
    const [x0, x1, z0, z1] = [0, 2].flatMap((k) => [Math.min, Math.max].map((f) => points.reduce((m, p) => f(m, p[k]), points[0][k])));
    return openings.filter((o) => o.x > x0 - 2 && o.x < x1 + 2 && o.z > z0 - 2 && o.z < z1 + 2).map(({ id: _, ...o }) => o);
  };
  return (id) => {
    const script = text(join(root, "blender/buildings", id, "build.py")), spec = text(join(root, "blender/buildings", id, "spec.json"));
    const hash = createHash("sha1").update(city).update(JSON.stringify(openingsAt(spec))).update(script).update(spec);
    for (const p of reached(pieces, script)) hash.update(p.text);
    return hash.digest("hex").slice(0, 12);
  };
}
