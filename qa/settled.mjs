/** Waits until nothing new has been loaded for three seconds, because far trees, rooms and land arrive after the first frames. */
export async function settled(page, limit = 30000) {
  const start = Date.now();
  let before = "";
  for (let same = 0; same < 6 && Date.now() - start < limit; ) {
    await page.waitForTimeout(500);
    const now = await page.evaluate(() => { const m = window.world.renderer.info.memory; return `${m.geometries} ${m.textures}`; });
    same = now === before ? same + 1 : 0;
    before = now;
  }
  return Date.now() - start < limit;
}
