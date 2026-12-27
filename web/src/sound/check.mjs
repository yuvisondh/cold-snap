/*
 * Renders scenes of the campus with the installed Google Chrome, measures them and keeps ten seconds of each (24 kHz, 1 MB).
 *   node web/src/sound/check.mjs <folder> [scene ...]     all scenes of check.ts without names; add "loud" for full volume
 * Fails when a wave passes -3 dBFS, more than 24 voices play, a scene is silent, or updating takes too long.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const [folder, ...words] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
const volume = words.includes("loud") ? 1 : 0.6;
const server = await createServer({ configFile: "vite.config.ts", optimizeDeps: { noDiscovery: true }, server: { port: 0, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const { bands, half, rests, truePeak, wav } = await server.ssrLoadModule("/src/sound/measure.testkit.ts");
const { BANDS, weighted } = await server.ssrLoadModule("/src/sound/dsp.ts");
const browser = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
let failed = false;
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => { console.log("FAIL", String(e).slice(0, 400)); failed = true; });
  await page.goto(`${server.resolvedUrls.local[0]}src/sound/check.html`);
  await page.waitForFunction("window.render");
  const names = words.filter((w) => w !== "loud");
  for (const name of names.length ? names : await page.evaluate("window.scenes")) {
    const { sound, voices, made, from, cooking, updating } = await page.evaluate(([n, v]) => window.render(n, v), [name, volume]);
    const all = Buffer.from(sound, "base64");
    const both = new Float32Array(all.buffer, all.byteOffset, all.length / 4);
    const sides = [both.slice(0, both.length / 2), both.slice(both.length / 2)];
    const power = sides.map((s) => weighted(s, 48000, 4800));
    const lufs = (from, to) => { let sum = 0; for (let i = from; i < to; i++) sum += power[0][i] + power[1][i]; return -0.691 + 10 * Math.log10(sum / (to - from) + 1e-12); };
    const seconds = Math.floor(power[0].length / 10);
    const curve = Array.from({ length: seconds }, (_, s) => Math.round(lufs(s * 10, s * 10 + 10)));
    const top = Math.max(...sides.map(truePeak));
    const total = lufs(10, power[0].length);
    const third = bands(sides[0], 48000);
    const strongest = Math.max(...third);
    const quiet = rests(sides[0].slice(from * 48000), 48000);
    const problems = [top > -3 && "too loud", voices > 24 && "too many voices", total < -60 && "silent", updating > 0.3 && "slow", name === "race-cold" && quiet < 0.35 && "no rests between steps and breath"].filter(Boolean);
    failed ||= problems.length > 0;
    console.log(`${problems.length ? `FAIL ${problems.join(", ")}` : "ok  "} ${name}: ${total.toFixed(1)} LUFS, true peak ${top.toFixed(1)} dBFS, ${voices} voices, ${updating.toFixed(3)} ms a frame, ${Math.round(cooking)} ms to make ${made.length} sounds, ${Math.round(quiet * 100)} % rests`);
    console.log(`     each second ${curve.join(" ")}`);
    console.log(`     thirds ${third.map((v, i) => `${Math.round(BANDS[i])}:${Math.round(v - strongest)}`).join(" ")}`);
    writeFileSync(`${folder}/${name}.wav`, wav(sides.map((s) => half(s.slice(from * 48000, (from + 10) * 48000))), 24000));
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
