/*
 * Opens the built site, walks through the main flows and saves a picture of every state it passes.
 *   npx vite build && node web/src/ui/check.mjs <folder> [flow,flow] [size,size]
 * SCENE=snow|cold|july|october|night|july-night sets weather and hour for flows with the campus, QUERY=backend=webgl adds to the address,
 * and CALM=1 asks for less motion, as a visitor's system can. Fails on page errors, sideways scrolling,
 * controls under 44 px, covered controls or missing names, and when a short state shows more than Hick's law allows.
 */
import { preview } from "vite";
import { chromium } from "playwright-core";
import { dayOf, setScene } from "./scene.mjs";

const [folder = ".", only, sizes = "phone,laptop"] = process.argv.slice(2);
/** `wide` is a phone on its side, `zoom` the laptop screen at 200%, `text` a tablet with text at twice the size. */
const SIZES = { phone: [375, 812], wide: [812, 375], tablet: [768, 1024], laptop: [1470, 840], zoom: [735, 420], text: [768, 1024] };

const face = (p, name) => p.waitForSelector(`#ui[data-face="${name}"]`, { state: "attached", timeout: 15000 });
const press = (p, name) => p.locator("#surface").getByRole("button", { name, exact: true }).click();
const ask = async (p, text) => { await p.keyboard.press("/"); await p.keyboard.type(text); await p.waitForTimeout(350); };

/** Reads the minutes beside the first place found, picks it, and makes sure that its card says the same. */
async function pick(p) {
  const listed = await (await p.waitForFunction(() => document.querySelector("#surface .when[data-to]")?.textContent)).jsonValue();
  await p.locator("#surface .line").first().click(); await face(p, "place"); await p.waitForSelector(".strip");
  const card = await p.locator("#surface .heading .figure").textContent();
  if (card !== listed) throw new Error(`The list says ${listed}, the card says ${card}`);
}

/** Each flow starts on a fresh page without 3D and calls `see` for every picture. */
const FLOWS = {
  start: async (p, see) => { await see("arrive"); await p.locator("#where").click(); await face(p, "search"); await p.waitForTimeout(300); await see("empty"); },
  search: async (p, see) => {
    await ask(p, "libary"); await see("found"); await pick(p); await see("place");
    await p.keyboard.press("Escape"); await ask(p, "zzzz"); await see("nothing");
  },
  way: async (p, see) => {
    await ask(p, "ict 121"); await p.keyboard.press("Enter"); await face(p, "place"); await p.waitForSelector(".strip"); await see("place");
    await press(p, "More"); await face(p, "way"); await see("more"); await p.getByText("Steps", { exact: true }).click(); await see("steps");
    await press(p, "Go"); await face(p, "hand"); await see("first"); await press(p, "Next"); await see("next");
  },
  train: async (p, see) => {
    await ask(p, "c-train"); await p.keyboard.press("Enter"); await face(p, "place"); await p.waitForSelector("p.line"); await see("station");
    await p.keyboard.press("Escape"); await p.keyboard.press("t"); await face(p, "trains"); await see("trains");
    await p.getByText("Buses", { exact: true }).click(); await see("buses"); await p.getByText("Getting to campus").click();
    await p.fill("#origin", "Chinook"); await press(p, "Show"); await p.locator("#surface [role=status] b").first().scrollIntoViewIfNeeded(); await see("campus");
  },
  race: async (p, see) => { await p.keyboard.press("r"); await face(p, "today"); await see("today"); await press(p, "Ranks"); await face(p, "board"); await p.waitForTimeout(600); await see("board"); },
  menu: async (p, see) => {
    await press(p, "Menu"); await see("menu"); await press(p, "Passport"); await face(p, "passport"); await see("passport");
    await p.getByText("All places").click(); await see("places");
    await p.locator(".stamps button", { hasText: "TFDL" }).click(); await face(p, "place"); await p.keyboard.press("Escape");
    await press(p, "Menu"); await press(p, "Settings"); await face(p, "settings"); await see("settings");
    await p.getByText("Picture and sound").click(); await see("picture"); await p.getByText("Credits and data").click(); await see("credits");
  },
};

/** What has the keyboard focus, as a screen reader would name it, and whether the focus can be seen. */
const focused = (p) => p.evaluate(() => {
  const e = document.activeElement;
  if (e === document.body) return { name: "", ring: true };
  // A switch shows its focus on the switch itself.
  const style = getComputedStyle(e.matches(".toggle") ? e.querySelector("i") : e);
  return { name: e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent ?? e.textContent.trim(), ring: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 };
});
/** Presses Tab until the named thing has focus. Every stop on the way must show its focus. */
async function tabTo(p, name) {
  const passed = [];
  for (let i = 0; i < 60; i++) {
    const at = await focused(p);
    if (at.name.startsWith(name)) return;
    await p.keyboard.press("Tab");
    const next = await focused(p);
    passed.push(next.name.slice(0, 30));
    if (!next.ring && !/^$|^Where to/.test(next.name) && next.name.length < 200) throw new Error(`focus cannot be seen on ${next.name}`);
  }
  throw new Error(`Tab never reached ${name}. It passed: ${passed.join(" | ")}`);
}
/** A whole visit without a mouse. */
FLOWS.keys = async (p, see) => {
  await tabTo(p, "Where to?");
  await p.keyboard.type("olympic");
  await p.keyboard.press("ArrowDown");
  if (!(await focused(p)).name.includes("Olympic Oval")) throw new Error("the arrow did not reach the first place");
  await p.keyboard.press("Enter");
  await face(p, "place");
  await p.waitForFunction(() => document.activeElement.textContent === "Go", null, { timeout: 2000 })
    .catch(async () => { throw new Error(`focus did not move to Go but to "${(await focused(p)).name}"`); });
  await tabTo(p, "More");
  await p.keyboard.press("Enter");
  await face(p, "way");
  await tabTo(p, "Indoors");
  await tabTo(p, "No stairs");
  await p.keyboard.press("Space");
  await see("way");
  await p.keyboard.press("Escape");
  if (!/^(arrive|rest)$/.test(await p.evaluate(() => document.querySelector("#ui").dataset.face))) throw new Error("Escape did not close the panel");
  await tabTo(p, "Menu");
  await p.keyboard.press("Enter");
  await tabTo(p, "Passport");
  await p.keyboard.press("Enter");
  await face(p, "passport");
  await tabTo(p, "All places");
  await p.keyboard.press("Enter");
  await tabTo(p, "Biological Sciences");
  await p.keyboard.press("t");
  await face(p, "trains");
  await tabTo(p, "Buses");
  await p.keyboard.press("Enter");
  await tabTo(p, "Bus stop");
  await tabTo(p, "Getting to campus");
};
/** A phone on a slow connection: 1.6 Mbit/s, 150 ms away, a processor four times slower. The map must be there in good time. */
FLOWS.slow = async (p) => {
  const devtools = await p.context().newCDPSession(p);
  await devtools.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 });
  await devtools.send("Network.setCacheDisabled", { cacheDisabled: true });
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await p.goto(p.url().replace("3d=off", ""));
  await p.waitForFunction(() => performance.getEntriesByName("map").length, null, { timeout: 30000 });
  const { ms, kb } = await p.evaluate(() => ({ ms: performance.getEntriesByName("map")[0].startTime, kb: performance.getEntriesByType("resource").reduce((sum, r) => sum + r.encodedBodySize, 0) / 1024 }));
  console.log(`map on screen after ${(ms / 1000).toFixed(1)} s and ${Math.round(kb)} KB`);
};

/** These load the 3D campus, so they only run when asked for by name. */
const stand = async (p, x, z, heading, y) => {
  await p.evaluate((at) => { window.world.teleport = at; }, { x, z, heading, y });
  await p.waitForFunction(() => !window.world.teleport);
  await p.waitForTimeout(2600);
};
/** Walks ahead for a moment, with a thumb on a phone and the W key elsewhere. */
async function stroll(p, ms, during) {
  if (!(await p.evaluate(() => matchMedia("(pointer: coarse)").matches))) {
    await p.keyboard.down("w"); await p.waitForTimeout(ms); await during(); return p.keyboard.up("w");
  }
  const thumb = await p.context().newCDPSession(p);
  const put = (type, ...at) => thumb.send("Input.dispatchTouchEvent", { type, touchPoints: at });
  const { height } = p.viewportSize();
  await put("touchStart", { x: 96, y: height - 170 });
  await put("touchMove", { x: 104, y: height - 208 });
  await p.waitForTimeout(ms); await during(); await put("touchEnd");
}
const WORLD = {
  /** Every state on foot, on one page. */
  tour: async (p, see) => {
    await face(p, "arrive"); await see("arrive");
    await stroll(p, 1500, () => see("walking"));
    await face(p, "rest"); await see("rest");
    await ask(p, "lib"); await see("search");
    await pick(p); await see("place");
    await press(p, "Go"); await p.waitForTimeout(2600); await see("go");
    await p.locator("button.cue").click(); await face(p, "pause"); await see("choices"); await press(p, "Walk me"); await face(p, "way"); await see("way"); await p.waitForSelector('#ui[data-face="cue"]', { state: "attached", timeout: 60000 }); await see("turn");
    await p.evaluate(() => {
      // Forty metres away, on the side that is farthest from the way.
      const { player: { x, z }, route } = window.world;
      const points = route.steps.flatMap((s) => s.points);
      const spots = [...Array(12).keys()].map((i) => ({ x: x + 40 * Math.sin(i), z: z + 40 * Math.cos(i), heading: 200 }));
      const far = (s) => Math.min(...points.map((q) => Math.hypot(q.x - s.x, q.z - s.z)));
      window.world.teleport = spots.sort((a, b) => far(b) - far(a))[0];
    });
    await face(p, "lost"); await see("lost");
    // A new way is planned, and whoever stands still is asked what they want.
    await face(p, "pause"); await press(p, "End");
    // On the platform, where the next train is all there is to know.
    await stand(p, 442.1, -221.3, 200, 5); await face(p, "rest"); await see("station");
  },
  panels: async (p, see) => {
    await p.keyboard.press("r"); await face(p, "today"); await p.waitForTimeout(800); await see("today");
    await p.keyboard.press("Escape"); await p.waitForTimeout(2300); await press(p, "Menu"); await see("menu");
    await press(p, "Settings"); await face(p, "settings"); await see("settings");
    await p.locator("summary", { hasText: "More weather" }).click(); await see("weather");
    await p.keyboard.press("Escape"); await p.keyboard.press("m"); await p.waitForTimeout(900); await see("map");
  },
};

/** Runs in the page: things a picture cannot show. */
function audit() {
  const problems = [];
  if (document.documentElement.scrollWidth > innerWidth) problems.push("the page scrolls sideways");
  const ui = document.querySelector("#ui");
  const seen = [...document.querySelectorAll("#ui button, #ui a, #ui input, #ui select, #ui summary")].filter((e) => {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || e.closest(".reader") || (e.tagName !== "SUMMARY" && e.closest("details:not([open])")) || (ui.dataset.away === "true" && e.closest("#surface"))) return false;
    const box = e.closest(".top + *")?.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && (!box || (r.top >= box.top - 1 && r.bottom <= box.bottom + 1));
  });
  for (const e of seen) {
    const r = e.getBoundingClientRect();
    const name = e.getAttribute("aria-label") || e.textContent.trim() || e.labels?.[0]?.textContent || e.title;
    if (!name) problems.push(`no name: ${e.outerHTML.slice(0, 90)}`);
    // Links inside a sentence are allowed to be as tall as the text, and a switch or a choice is pressed by its label.
    const target = e.matches("[type=radio]") ? e.parentElement.getBoundingClientRect() : r;
    if ((target.width < 43.5 || target.height < 41) && !(e.tagName === "A" && e.closest("p, li"))) problems.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: ${name}`);
    const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.y + r.height / 2)));
    if (top && !e.contains(top) && !top.contains(e)) problems.push(`covered: ${name} by ${top.className || top.tagName}`);
    if (r.left < -1 || r.right > innerWidth + 1) problems.push(`outside the screen: ${name}`);
  }
  // The thumb controls are free of the surface, and nothing drawn over the campus lies on them.
  const surface = document.querySelector("#surface").getBoundingClientRect();
  for (const e of document.querySelectorAll(".pad-ring, .pad-button")) {
    const r = e.getBoundingClientRect(), name = e.textContent || "the thumb ring";
    if (!r.width) continue;
    if (ui.dataset.view === "map") problems.push(`${name} over the map`);
    if (ui.dataset.away !== "true" && r.left < surface.right && r.right > surface.left && r.top < surface.bottom && r.bottom > surface.top) problems.push(`${name} touches the surface`);
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) problems.push(`${name} leaves the screen`);
    if (Number(getComputedStyle(e).zIndex) <= Math.max(...[...document.querySelectorAll(".frost, .chill, .breath")].map((x) => Number(getComputedStyle(x).zIndex) || 0))) problems.push(`${name} under the ice`);
  }
  const limit = ui.dataset.face === "search" ? 5 : 3;
  if (document.querySelector("#surface").dataset.sheet !== "true" && seen.length > limit) problems.push(`${seen.length} choices at once in "${ui.dataset.face}"`);
  for (const e of document.querySelectorAll("#ui :is(h2, h3, b, p, span, button)")) {
    if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth && getComputedStyle(e).overflow === "hidden" && !e.closest(".reader, .line")) problems.push(`cut text: ${e.textContent.trim().slice(0, 40)}`);
  }
  return problems.map((text) => `${ui.dataset.face || "clear"}: ${text}`);
}

const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const address = `http://localhost:${server.httpServer.address().port}`;
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
let failed = false;
try {
  const flows = only ? only.split(",") : Object.keys(FLOWS);
  const jobs = sizes.split(",").flatMap((size) => flows.map((flow) => [size, flow]));
  // Three light pages at a time, or one that loads the campus.
  await Promise.all((flows.some((f) => f in WORLD) ? [0] : [0, 1, 2]).map(async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [size, flow] = job;
      const [width, height] = SIZES[size];
      const phone = size === "phone" || size === "wide";
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: phone, isMobile: phone, timezoneId: "America/Edmonton", ...(process.env.CALM && { reducedMotion: "reduce" }) });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      const problems = [];
      page.on("pageerror", (e) => problems.push(String(e).slice(0, 300)));
      page.on("console", (m) => m.type() === "error" && !m.location().url.includes("/api/") && problems.push(m.text().slice(0, 300)));
      let shots = 0;
      const see = async (what) => {
        await page.waitForTimeout(400);
        problems.push(...(await page.evaluate(audit)));
        await page.screenshot({ path: `${folder}/${flow}-${size}-${++shots}-${what}.jpg`, type: "jpeg", quality: 88, timeout: 60000 });
      };
      try {
        await dayOf(page, process.env.SCENE);
        await page.goto(`${address}/?${flow in WORLD ? `tier=${phone ? "phone" : "laptop"}${process.env.QUERY ? `&${process.env.QUERY}` : ""}` : "3d=off"}`);
        await page.waitForSelector("#ui");
        if (size === "text") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        if (flow in WORLD) { await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 }); await setScene(page, process.env.SCENE); }
        await page.waitForTimeout(900);
        await { ...FLOWS, ...WORLD }[flow](page, see);
      } catch (error) {
        problems.push(String(error).slice(0, 400));
        await see("failed").catch(() => {});
      }
      console.log(`${flow} ${size}: ${problems.length ? `\n  ${[...new Set(problems)].join("\n  ")}` : "ok"}`);
      failed ||= problems.length > 0;
      await context.close();
    }
  }));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
