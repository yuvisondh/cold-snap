import { ACESFilmicToneMapping, GPUTimer, PCFShadowMap, RenderPipeline, WebGPURenderer } from "three/webgpu";
import { float, mix, mrt, output, pass, vec4, velocity } from "three/tsl";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { traa } from "three/addons/tsl/display/TRAANode.js";
import { buildScene, TIERS } from "./scene";
import { summarise, type Result } from "./stats";

/*
 * Phase 0 speed test. Runs the same 10 second walk on WebGPU and then on WebGL.
 * Options: ?tier=laptop|phone, ?backend=webgpu|webgl (one run only), ?view=0..1 (hold still for a picture).
 */
const WARM_UP = 3;
const WALK = 10;
const query = new URLSearchParams(location.search);
const tierName = query.get("tier") === "phone" || (!query.has("tier") && matchMedia("(pointer: coarse)").matches) ? "phone" : "laptop";
const tier = TIERS[tierName];
const single = query.get("backend");
const earlier: Result[] = single ? [] : JSON.parse(sessionStorage.getItem("results") ?? "[]");
const wantWebGL = single ? single === "webgl" : earlier.length === 1;

const element = (id: string) => document.getElementById(id)!;
const say = (text: string) => (element("message").textContent = text);

async function run(): Promise<void> {
  const renderer = new WebGPURenderer({ antialias: false, forceWebGL: wantWebGL, powerPreference: "high-performance" });
  await renderer.init();
  const webgpu = "isWebGPUBackend" in renderer.backend;
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.info.autoReset = false;
  document.body.prepend(renderer.domElement);

  const { scene, skyScene, camera, setView } = await buildScene(tier);
  const resize = () => {
    const [w, h] = [innerWidth, innerHeight];
    renderer.setPixelRatio(Math.min(devicePixelRatio, Math.sqrt((tier.megapixels * 1e6) / (w * h))));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  addEventListener("resize", resize);
  resize();

  const pipeline = new RenderPipeline(renderer);
  const skyPass = pass(skyScene, camera);
  skyPass.setResolutionScale(tier.cloudScale);
  const scenePass = pass(scene, camera, { samples: tier.effects ? 0 : 4 });
  const colour = scenePass.getTextureNode();
  if (tier.effects) {
    scenePass.setMRT(mrt({ output, velocity }));
    const depth = scenePass.getTextureNode("depth");
    // The library rebuilds normals from depth when given null; its types leave that out.
    const occlusion = ao(depth, null as never, camera);
    occlusion.resolutionScale = 0.5;
    occlusion.radius.value = 1.2;
    const shaded = colour.rgb.mul(mix(float(1), occlusion.getTextureNode().r, 0.85));
    const combined = vec4(mix(skyPass.rgb, shaded, colour.a), 1);
    pipeline.outputNode = traa(combined, depth, scenePass.getTextureNode("velocity"), camera);
  } else {
    pipeline.outputNode = vec4(mix(skyPass.rgb, colour.rgb, colour.a), 1);
  }

  const held = query.get("view");
  if (held !== null) {
    setView(Number(held));
    element("panel").hidden = true;
    let frames = 0;
    renderer.setAnimationLoop(() => {
      pipeline.render();
      if (++frames === 40) document.body.dataset.ready = "true";
    });
    return;
  }

  const name = webgpu ? "WebGPU" : "WebGL";
  say(`Test ${earlier.length + 1}${single ? "" : " of 2"}: ${name}. Keep this page open for about 15 seconds.`);
  const loadSeconds = performance.now() / 1000;
  const timer = new GPUTimer(renderer);
  const frameMs: number[] = [];
  const gpuMs: number[] = [];
  let begun = 0;
  let last = 0;
  let calls = 0;
  let triangles = 0;

  await new Promise<void>((done) => {
    renderer.setAnimationLoop((now) => {
      begun ||= now;
      const elapsed = (now - begun) / 1000 - WARM_UP;
      const measuring = elapsed >= 0;
      if (measuring && last) frameMs.push(now - last);
      last = measuring ? now : 0;
      if (elapsed >= WALK) {
        renderer.setAnimationLoop(null);
        return done();
      }
      setView(elapsed / WALK);
      renderer.info.reset();
      timer.begin();
      pipeline.render();
      void timer.end().then((time) => measuring && time && gpuMs.push(time.delta));
      calls = Math.max(calls, renderer.info.render.drawCalls);
      triangles = Math.max(triangles, renderer.info.render.triangles);
    });
  });

  const size = renderer.domElement;
  const result: Result = {
    backend: name, tier: tierName, width: size.width, height: size.height, loadSeconds, calls, triangles,
    frame: summarise(frameMs)!, gpu: summarise(gpuMs),
  };
  const results = [...earlier, result];
  Object.assign(window, { benchResults: results });
  if (!single && results.length === 1 && webgpu) {
    sessionStorage.setItem("results", JSON.stringify(results));
    location.reload();
    return;
  }
  sessionStorage.removeItem("results");
  show(results, webgpu || results.length === 2);
}

function show(results: Result[], hasWebGPU: boolean): void {
  say(hasWebGPU ? "Done. Tap the button and send me the results." : "Done. This browser has no WebGPU, so only WebGL was tested.");
  const rows: [string, (r: Result) => string][] = [
    ["", (r) => r.backend],
    ["Frames per second", (r) => (1000 / r.frame.mean).toFixed(0)],
    ["Slowest 5% of frames", (r) => `${r.frame.p95.toFixed(1)} ms`],
    ["Graphics chip time", (r) => (r.gpu ? `${r.gpu.median.toFixed(1)} ms` : "not available")],
    ["Ready after", (r) => `${r.loadSeconds.toFixed(1)} s`],
  ];
  const table = element("results") as HTMLTableElement;
  for (const [label, value] of rows) {
    const row = table.insertRow();
    row.insertCell().textContent = label;
    for (const result of results) row.insertCell().textContent = value(result);
  }
  table.hidden = false;
  const copy = element("copy") as HTMLButtonElement;
  copy.hidden = false;
  copy.onclick = async () => {
    await navigator.clipboard.writeText(JSON.stringify({ results, screen: [innerWidth, innerHeight, devicePixelRatio], browser: navigator.userAgent }));
    copy.textContent = "Copied";
  };
}

run().catch((error: unknown) => {
  sessionStorage.removeItem("results");
  Object.assign(window, { benchError: String(error) });
  say(`The test could not run: ${error instanceof Error ? error.message : String(error)}`);
  throw error;
});
