/*
 * One walk, the same way every time: from where every visitor starts over the paths, through the Hunter Student Commons, over the
 * plaza, through MacEwan Hall and out again. Made for pace.mjs, which says what the graphics chip had to build meanwhile.
 */

/** World x and z. Planned once by the site's own directions (preferring indoors), so it goes through doors that exist. */
const WAY = [
  [120, 0], [103.6, -33.8], [70.1, -15], [57, -15.2], [45.5, -17.6], [43.8, -16], [40.1, -14.4], [-4.8, 11.7], [0.9, 21.7], [-8.6, 26.4],
  [-17.2, 31.3], [-29, 12], [-40.5, 6.8], [-46.5, -4], [-51.9, -11.4], [-70, -25.1], [-69.1, -30.8], [-69.7, -39.5], [-71.1, -48.1], [-77.6, -62.7],
  [-77.2, -97], [-42.3, -97], [-33, -99.5], [-31.6, -100], [-31.6, -103.3], [-34.6, -112.3],
];

/** To be run in the page before its own scripts. Keeps the time of every picture, every pipeline and every long picture that Chrome reports. */
export function watch() {
  const seen = (window.seen = { pictures: [], built: [], long: [] });
  const tick = (now) => { seen.pictures.push(now); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  new PerformanceObserver((list) => {
    for (const { startTime, duration, scripts } of list.getEntries()) {
      const worst = [...scripts].sort((a, b) => b.duration - a.duration)[0];
      seen.long.push({ at: startTime, ms: duration, script: worst ? `${worst.invoker} ${worst.duration.toFixed(0)} ms` : "no script" });
    }
  }).observe({ type: "long-animation-frame", buffered: true });

  // Which thing three.js is building a pipeline for. Known from the moment the page hands out its world.
  let thing = null;
  let world;
  Object.defineProperty(window, "world", {
    configurable: true,
    get: () => world,
    set(value) {
      world = value;
      const { backend } = world.renderer, build = backend.createRenderPipeline;
      backend.createRenderPipeline = function (renderObject, promises) {
        thing = renderObject;
        try { return build.call(this, renderObject, promises); } finally { thing = null; }
      };
    },
  });
  const device = globalThis.GPUDevice?.prototype;
  if (!device) return;
  for (const name of ["createRenderPipeline", "createRenderPipelineAsync"]) {
    const make = device[name];
    device[name] = function (how) {
      const target = world?.renderer.getRenderTarget(), colours = [...(how.fragment?.targets ?? [])];
      let top = thing?.object;
      while (top?.parent && !top.userData.module) top = top.parent;
      const one = {
        at: performance.now(), picture: seen.pictures.length, blocking: name === "createRenderPipeline",
        material: (how.label || "no name").replace(/^renderPipeline_/, ""),
        thing: thing ? [top?.userData.module, thing.object.name].filter(Boolean).join(" ") : "",
        pass: target?.depthTexture?.name || (colours.length > 1 ? "picture" : target?.texture?.name) || (colours.length ? colours.map((c) => c.format).join("+") : "shadow"),
        ms: 0,
      };
      seen.built.push(one);
      // The chip's process answers questions in order, so this answer comes once the pipeline is built.
      if (one.blocking) this.pushErrorScope("internal");
      const made = make.call(this, how);
      if (one.blocking) void this.popErrorScope().then(() => (one.ms = performance.now() - one.at));
      return made;
    };
  }
}

/** To be run in the page. Holds W and looks along the way like somebody with a mouse. Gives back the seconds it took, or where it got stuck. */
export function walk(way) {
  const canvas = document.getElementById("view"), { world } = window;
  const press = (on) => document.body.dispatchEvent(new KeyboardEvent(on ? "keydown" : "keyup", { code: "KeyW", key: "w", bubbles: true }));
  Object.defineProperty(document, "pointerLockElement", { configurable: true, get: () => canvas });
  const begun = performance.now();
  let next = 1, best = Infinity, since = begun;
  return new Promise((done) => {
    const end = (answer) => { press(false); delete document.pointerLockElement; done(answer); };
    const step = (now) => {
      const { x, z } = world.player, { elements: e } = world.camera.matrixWorld;
      let away = Math.hypot(way[next][0] - x, way[next][1] - z);
      if (away < 0.7) {
        if (++next === way.length) return end({ seconds: (now - begun) / 1000 });
        [best, since] = [Infinity, now];
        away = Math.hypot(way[next][0] - x, way[next][1] - z);
      }
      if (away < best - 0.3) [best, since] = [away, now];
      if (now - since > 8000) return end({ seconds: (now - begun) / 1000, stuck: `${x.toFixed(1)}, ${z.toFixed(1)}, before point ${next}` });
      const turn = Math.atan2(way[next][0] - x, z - way[next][1]) - Math.atan2(-e[8], e[10]);
      const near = Math.atan2(Math.sin(turn), Math.cos(turn));
      // First turns, then walks.
      press(Math.abs(near) < 0.9);
      // 0.0022 radians for every pixel, see player/controls.ts. At most a quick turn of the head, 4 radians a second.
      canvas.dispatchEvent(new PointerEvent("pointermove", { movementX: Math.max(-0.067, Math.min(0.067, near * 0.2)) / 0.0022 }));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/** What was built between two moments of the page, in lines for people. */
export function tell({ pictures, built, long }, from, to) {
  const gaps = pictures.slice(1).map((t, i) => ({ at: pictures[i], ms: t - pictures[i] })).filter(({ at }) => at >= from && at < to);
  const sorted = gaps.map(({ ms }) => ms).sort((a, b) => a - b), share = (s) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * s))].toFixed(1);
  const second = (at) => ((at - from) / 1000).toFixed(1).padStart(6);
  const mine = built.filter(({ at }) => at >= from && at < to), slow = long.filter(({ at }) => at >= from && at < to).sort((a, b) => b.ms - a.ms);
  const worst = gaps.reduce((a, b) => (b.ms > a.ms ? b : a));
  const lines = [
    `${gaps.length} pictures: ${share(0.5)} ms middle, ${share(0.95)} ms slow, ${share(0.99)} ms at 99 %, longest ${worst.ms.toFixed(0)} ms at ${second(worst.at).trim()} s`,
    `${mine.filter((p) => p.blocking).length} pipelines in the middle of a picture, ${mine.filter((p) => !p.blocking).length} beside it`,
  ];
  // The chip's process falls behind first, so the pause may come one or two pictures later.
  const pause = (p) => Math.max(...[-1, 0, 1, 2].map((k) => (pictures[p.picture + k] ?? 0) - (pictures[p.picture + k - 1] ?? 0)));
  for (const p of mine) lines.push(`${second(p.at)} s ${p.blocking ? `in the picture, built in ${p.ms.toFixed(0)} ms,` : "beside it,"} picture ${pause(p).toFixed(0)} ms | ${p.pass} | ${p.material} | ${p.thing}`);
  lines.push(`${slow.length} long pictures over 50 ms by Chrome's own record`);
  for (const l of slow.slice(0, 12)) lines.push(`${second(l.at)} s ${l.ms.toFixed(0)} ms, ${l.script}, pipelines ${built.filter((p) => p.blocking && p.at >= l.at && p.at < l.at + l.ms).length}`);
  return lines;
}

export { WAY };
