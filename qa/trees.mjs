/*
 * Checks that the pictures drawn for far plants have leaves in them, and not only bare wood.
 *   node qa/trees.mjs ["tier=phone" ...]        uses the last `vite build`
 * Reads the sheet of pictures itself, so light, weather and view do not matter. Fails when any kind has too few leaves. Reeds have none, only blades.
 */
import { preview } from "vite";
import { chromium } from "playwright-core";

/** Share of a picture that leaves must cover. The thinnest kind, see the printed list, has about twice as much. */
const LEAST = 0.04;

const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const { port } = server.httpServer.address();
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"],
});
let failed = false;
try {
  for (const options of process.argv.length > 2 ? process.argv.slice(2) : [""]) {
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.log("  error:", String(e).slice(0, 300)));
    await page.goto(`http://localhost:${port}/?only=nature&${options}`);
    await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
    const kinds = await page.evaluate(async () => {
      const { scene, renderer } = window.world;
      const { target, rows, names, first } = scene.getObjectByName("far plants").userData;
      const { width, height } = target;
      const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
      const [stride, tall] = [pixels.length / height, height / rows];
      const leaves = new Array(rows).fill(0);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[y * stride + x * 4 + 2] > 127) leaves[Math.floor(y / tall)] += 1 / (width * tall);
      // Two kinds may share their shapes: a kind ends where the next other shape begins.
      return names.map((name, i) => [name, Math.min(...leaves.slice(first[i], first.slice(i).find((f) => f > first[i])))]);
    });
    const bare = kinds.filter(([name, share]) => share < LEAST && name !== "reed").map(([name]) => name);
    console.log(`${options || "laptop"}: ${kinds.map(([name, share]) => `${name} ${(share * 100).toFixed(0)}%`).join(", ")}${bare.length ? `\n  too few leaves: ${bare.join(", ")}` : ""}`);
    failed ||= bare.length > 0;
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
