/*
 * Opens the built site, walks through the main flows and saves a picture of every state it passes.
 *   npx vite build && node web/src/ui/check.mjs <folder> [flow,flow] [size,size]
 * SCENE=snow|cold|july|october|night|july-night sets weather and hour for flows with the campus, QUERY=backend=webgl adds to the address,
 * LETTERS=1 doubles the letters at any size,
 * SEASON=july|snow shows the daily round in that season, whatever it is outside. CALM=1 asks for less motion and CONTRAST=1 for more contrast, as a visitor's system can. Fails on page errors, sideways scrolling,
 * controls under 44 px, covered controls or missing names, when a short state shows more than Hick's law allows, and with the
 * campus and in the daily round also when words reach less than 4.5 to 1, or icons less than 3 to 1, against what lies behind them.
 */
import { createServer, preview } from "vite";
import { chromium } from "playwright-core";
import { setScene } from "./scene.mjs";

const [folder = ".", only, sizes = "phone,tablet,laptop,text"] = process.argv.slice(2);
/** `wide` is a phone on its side, `square` an old screen, `zoom` the laptop screen at 200%, `text` a tablet with text at twice the size. `800x600` works too. */
const SIZES = { iphone: [390, 844], hd: [1280, 720], mac: [1440, 900], phone: [375, 812], small: [360, 740], wide: [812, 375], tablet: [768, 1024], laptop: [1470, 840], square: [1024, 768], zoom: [735, 420], text: [768, 1024] };

const face = (p, name) => p.waitForSelector(`#ui[data-face="${name}"]`, { state: "attached", timeout: 15000 });
const press = (p, name) => p.locator("#surface").getByRole("button", { name, exact: true }).click();
/** An icon of the row at the top right. The weather's name goes on with the temperature. */
const icon = (p, name) => p.locator(`.row button[aria-label^="${name}"]`).click();
/** Explore or Ranked, on the first page. */
const enter = (p, name) => p.locator(".entry", { hasText: name }).click();
const ask = async (p, text) => { await p.keyboard.press("/"); await p.keyboard.type(text); await p.waitForTimeout(350); };

/** Reads the minutes beside the first place found, picks it, and makes sure that its card says the same. */
async function pick(p) {
  const listed = await (await p.waitForFunction(() => document.querySelector("#surface .fact[data-to]")?.textContent)).jsonValue();
  await p.locator("#surface .places .card").first().click(); await face(p, "place"); await p.waitForSelector(".strip");
  const card = await p.locator("#surface .heading .figure").textContent();
  if (card !== listed) throw new Error(`The list says ${listed}, the card says ${card}`);
}

/** Each flow starts on a fresh page without 3D and calls `see` for every picture. */
const FLOWS = {
  start: async (p, see) => {
    await see("start"); await enter(p, "Ranked"); await face(p, "ranked"); await says(p, "questions"); await see("ranked"); await p.keyboard.press("Escape"); await face(p, "");
    await enter(p, "Explore"); await face(p, "find"); await see("map"); await p.locator("#where").click(); await face(p, "search"); await p.waitForTimeout(300); await see("empty");
    await p.keyboard.press("Escape");
    // A narrow map has no room for the name, so there the map goes the way it came.
    await ((await p.locator(".plate").isVisible()) ? p.locator(".plate").click() : icon(p, "Map")); await p.waitForSelector('#ui[data-view="start"]', { state: "attached" });
  },
  /** Every icon does its work in one press, also while there is no campus yet. */
  row: async (p, see) => {
    const label = (id) => p.locator(`.row .${id}`).getAttribute("aria-label");
    const want = async (what, ok) => { if (!(await ok)) throw new Error(what); };
    await icon(p, "Weather"); await face(p, "weather"); await see("weather");
    await p.locator(".kinds label", { hasText: "Rain" }).click(); await want("rain does not show in the row", label("weather").then((l) => /11°, .*[Rr]ain/.test(l)));
    // The first page has one light only, so night and day are for the map and the campus.
    await want("the first page offers another light", p.locator(".row .light").isVisible().then((on) => !on));
    await icon(p, "Sound"); await face(p, "sound"); await see("sound");
    await press(p, "Sound off"); await want("the sound is not off", label("sound").then((l) => l === "Sound, off"));
    await icon(p, "Sound"); await want("a second press does not close the panel", face(p, "").then(() => true));
    await p.keyboard.press("p"); await face(p, "paused"); await see("paused"); await press(p, "Continue"); await face(p, "");
    await icon(p, "Map"); await face(p, "find"); await see("map");
    const before = await label("light");
    await icon(p, before); await want("night and day do not change places", label("light").then((l) => l !== before));
    await icon(p, "Map"); await face(p, "");
  },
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
  settings: async (p, see) => {
    await p.keyboard.press("p"); await press(p, "Settings"); await face(p, "settings"); await see("settings");
    await p.getByText("Credits and data").click(); await see("credits");
    // The drawing leads back to where it was opened.
    await press(p, "Controls"); await face(p, "controls"); await see("controls"); await p.keyboard.press("Escape"); await face(p, "settings"); await p.keyboard.press("Escape"); await face(p, "paused");
  },
};

/** A calendar file as somebody would give it, with invented classes. */
const calendar = (...events) => ({ name: "classes.ics", mimeType: "text/calendar", buffer: Buffer.from(["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((lines) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n")) });
const WEEKLY = "RRULE:FREQ=WEEKLY;UNTIL=20991231T000000Z";
/** From the search to the classes: a broken file, a good one, a typed class, and all of it gone. */
FLOWS.classes = async (p, see) => {
  const line = () => p.locator("#surface").getByRole("button", { name: "My classes", exact: true }), file = p.locator("#surface input[type=file]");
  await ask(p, "edc 281"); await line().waitFor(); await see("room"); await p.keyboard.press("Escape");
  await ask(p, "zqzq 301"); await line().click(); await face(p, "classes"); await see("none");
  await file.setInputFiles({ name: "photo.ics", mimeType: "text/calendar", buffer: Buffer.from("no calendar <b>at all</b>") }); await says(p, "No calendar is in this file."); await see("broken");
  await file.setInputFiles(calendar(
    ["SUMMARY:ZQZQ 301 <img src=x onerror=alert(1)>", "LOCATION:EDC 281", "DTSTART;TZID=America/Edmonton:20270111T090000", `${WEEKLY};BYDAY=MO,WE,FR`],
    ["SUMMARY:ZQZQ 302", "LOCATION:Science Theatres 148", "DTSTART;TZID=America/Edmonton:20270112T143000", `${WEEKLY};BYDAY=TU,TH`],
    ["SUMMARY:ZQZQ 303", "LOCATION:Online", "DTSTART;TZID=America/Edmonton:20270112T180000", WEEKLY]));
  await says(p, "2 classes found. 1 left out"); await see("read");
  await p.locator("#surface summary").click(); await p.getByLabel("Room").fill("zzzz"); await press(p, "Add"); await says(p, "No building found."); await see("typing");
  await p.getByLabel("Room").fill("ict 121"); await p.getByLabel("Mon", { exact: true }).check(); await p.getByLabel("Begins").fill("16:00"); await press(p, "Add"); await says(p, "is added."); await see("added"); await p.getByText("The class is added.").waitFor();
  await p.keyboard.press("Escape"); await ask(p, "edc 281"); if (await line().count()) throw new Error("the line stays for a room though there are classes");
  await p.keyboard.press("Escape"); await p.reload(); await p.waitForLoadState("networkidle"); await p.keyboard.press("p"); await press(p, "Settings"); await face(p, "settings"); await see("settings"); await line().click(); await face(p, "classes");
  if (await p.locator("#surface .times li").count() !== 3) throw new Error("the classes are not there after coming back");
  await press(p, "Remove all"); await says(p, "All classes are removed."); await see("removed");
  if (await p.evaluate(() => localStorage.getItem("cold-snap-classes"))) throw new Error("something of the classes stays on the device");
  await p.keyboard.press("Escape"); await ask(p, "olympic oval"); await pick(p); await press(p, "More"); await face(p, "way"); await p.getByText("About", { exact: true }).click(); await p.getByText("May change on holidays.").scrollIntoViewIfNeeded(); await see("hours");
};

/** What has the keyboard focus, as a screen reader would name it, and whether the focus can be seen. */
const focused = (p) => p.evaluate(() => {
  const e = document.activeElement;
  if (e === document.body) return { name: "", ring: true };
  // A switch shows its focus on the switch itself.
  const style = getComputedStyle(e.matches(".toggle") ? e.querySelector("i") : e);
  const by = document.getElementById(e.getAttribute("aria-labelledby"))?.textContent;
  return { name: e.getAttribute("aria-label") ?? by ?? e.labels?.[0]?.textContent ?? e.textContent.trim(), ring: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 };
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
  await tabTo(p, "Explore");
  await p.keyboard.press("Enter");
  await face(p, "find");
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
  await face(p, "find");
  // A panel of the row opens and closes by key, and the focus goes back to its icon.
  await tabTo(p, "Sound");
  await p.keyboard.press("Enter");
  await face(p, "sound");
  await tabTo(p, "Loudness");
  await p.keyboard.press("Escape");
  await face(p, "find");
  if ((await focused(p)).name !== "Sound") throw new Error(`Escape left the focus on "${(await focused(p)).name}"`);
  await tabTo(p, "Pause");
  await p.keyboard.press("Enter");
  await tabTo(p, "Settings");
  await p.keyboard.press("Enter");
  await face(p, "settings");
  await tabTo(p, "Less movement");
  await p.keyboard.press("t");
  await face(p, "trains");
  await tabTo(p, "Buses");
  await p.keyboard.press("Enter");
  await tabTo(p, "Bus stop");
  await tabTo(p, "Getting to campus");
};
/** The answers to each made-up question, the most common first. Yesterday's round, which everybody may read, has the same six. */
const answers = (p) => p.evaluate(async () => Object.fromEntries((await (await fetch("/api/ranked/rounds/latest")).json()).doors.map((d) => [d.question, d.answers.toSorted((a, b) => a.points - b.points).map(({ names, points }) => ({ name: names[0], points }))])));
/** From the end of the round to the board, which must open at its top however far the end was scrolled. */
const toBoard = async (p) => {
  await p.evaluate(() => { const page = document.querySelector(".game"); page.scrollTop = page.scrollHeight; });
  await press(p, "Board"); await says(p, "played.");
  if (await p.evaluate(() => document.querySelector(".game").scrollTop)) throw new Error("the board opens in its middle");
};
const question = async (p, door) => (await p.waitForFunction((n) => document.querySelector("#at")?.textContent.includes(`Question ${n} `) && document.querySelector("#asked").textContent, door)).jsonValue();
/** A text with an answer in it that the server asks back about. */
const inside = (words) => `zz ${words} zz`;
const says = (p, text) => p.waitForFunction((t) => document.querySelector("#surface").textContent.includes(t), text);
/** The evening is there, and nothing of the picture before it is left. */
const evening = (p) => p.waitForFunction(() => { const sky = document.querySelector(".evening canvas.on"); return sky && getComputedStyle(sky).opacity === "1"; }, null, { timeout: 30000 });
/** Whether something can only be seen by scrolling. With letters twice as large that is how it should be. */
const below = (p, what) => p.locator(what).evaluate((e) => parseFloat(getComputedStyle(document.documentElement).fontSize) < 20 && e.getBoundingClientRect().bottom > innerHeight);
/** The button that leads on, which comes when an answer has its level. */
const onward = (p) => p.locator(".foot .press:enabled");
/** The whole of today's round with invented players, on a line that breaks once: the pages before it, one answer for every level, the end and the board. */
FLOWS.ranked = async (p, see) => {
  const known = Object.entries(await answers(p)), field = p.locator(".answer .write"), wishes = new Map();
  // Every level once, the rarest first, each at the question whose list comes nearest to it.
  for (const wish of [85, 100, 10, 40, 60, 60]) {
    const near = known.filter(([asked]) => !wishes.has(asked)).flatMap(([asked, list]) => list.map(({ name, points }) => ({ asked, name, off: Math.abs(points - wish) }))).toSorted((a, b) => a.off - b.off)[0];
    wishes.set(near.asked, near.name);
  }
  await enter(p, "Ranked"); await face(p, "ranked"); await says(p, "Six questions"); await p.waitForFunction(() => document.querySelector(".evening .first").naturalWidth); await see("start");
  await press(p, "How to play"); await says(p, "Hidden gem"); await see("rules");
  if (await below(p, ".levels")) throw new Error("the levels run off the page");
  await press(p, "Back"); await says(p, "Six questions"); await press(p, "Start");
  for (let door = 1; door <= 6; door++) {
    const right = wishes.get(await question(p, door)), top = () => p.locator("#asked").evaluate((e) => Math.round(e.getBoundingClientRect().top));
    if (door === 1) {
      await evening(p); await see("question"); const before = await top();
      await field.fill("zzzz"); await field.press("Enter"); await says(p, "not on our list"); await see("wrong");
      await field.fill(inside(right)); await field.press("Enter"); await says(p, `Do you mean ${right}?`); await see("mean"); await press(p, "No"); await says(p, "Try another.");
      if (Math.abs((await top()) - before) > 1) throw new Error(`the question jumps from ${before} to ${await top()}`);
    }
    if (door === 2) await p.context().setOffline(true);
    if (door === 6) { await press(p, "Skip"); await press(p, "Skip this one?"); }
    else if (door === 4) { await field.fill(inside(right)); await field.press("Enter"); await says(p, "Do you mean"); await field.press("Enter"); }
    else { await field.fill(right); await field.press("Enter"); }
    if (door === 2) { await says(p, "No connection"); await see("offline"); await p.context().setOffline(false); }
    await onward(p).waitFor(); await p.waitForTimeout(700);
    if (door === 6) { await says(p, "Skipped"); if (/Many said/.test(await p.locator("#surface").textContent())) throw new Error("a skipped question tells what many said"); }
    await see(door === 6 ? "skipped" : await p.locator(".result").getAttribute("data-level")); await onward(p).click();
  }
  await says(p, " so far."); await p.waitForTimeout(1200); await see("end");
  if (await below(p, ".end .ways")) throw new Error("the buttons at the end are below the view");
  await toBoard(p); await says(p, "Show the name on the board?"); await see("asked"); await press(p, "Yes"); await says(p, "On the board you are"); await p.waitForTimeout(600);
  // The board is new every quarter of an hour: the first of these runs finds itself on it, the next ones came after it was made.
  await p.waitForFunction(() => /\(you\)|You are \d+\w+ of \d+ with \d+\. The board shows it in \d+ min\./.test(document.querySelector("#surface").textContent));
  console.log(`  on the board already: ${await p.locator("#surface [aria-current=true]").count() === 1}`); await see("board");
  await press(p, "Show all"); await says(p, "Without the clock"); await see("all");
  await press(p, "Yesterday"); await see("yesterday"); await press(p, "Term"); await see("term");
  // Opened again it shows the round, and from there the first page is one press away.
  await p.keyboard.press("Escape"); await face(p, ""); await enter(p, "Ranked"); await says(p, "Final at nine tomorrow."); await press(p, "Back"); await says(p, "Your round"); await see("after");
  await press(p, "How to play"); await p.getByText("More", { exact: true }).click(); await see("keep"); await press(p, "Forget me"); await says(p, "Start"); await see("forgotten");
};
/** The dots on the first page: none before today's round, then one for each question, gold when it is done, also after coming back. */
FLOWS.dots = async (p, see) => {
  const dots = () => p.locator(".entry .dots i").evaluateAll((all) => all.map((dot) => dot.dataset.done).join(" ")), none = await dots();
  if (none) throw new Error(`dots before the round has begun: ${none}`);
  await enter(p, "Ranked"); await face(p, "ranked"); await says(p, "Six questions"); await p.keyboard.press("Escape"); await face(p, ""); await p.waitForLoadState("networkidle");
  if (await dots()) throw new Error("dots after only looking at the daily round");
  await enter(p, "Ranked"); await says(p, "Six questions"); await press(p, "Start");
  for (const door of [1, 2]) { await question(p, door); await press(p, "Skip"); await press(p, "Skip this one?"); await onward(p).click(); }
  await question(p, 3); await p.keyboard.press("Escape"); await face(p, "");
  const two = async () => { await p.waitForSelector(".entry .dots i", { state: "attached" }); if ((await dots()) !== "true true false false false false") throw new Error(`two questions are done, and the dots say ${await dots()}`); };
  await two(); await see("two"); await p.reload(); await two();
  if (!(await p.getByRole("button", { name: /Ranked.*2 of 6 done|2 of 6 done.*Ranked/ }).count())) throw new Error("a screen reader does not hear how far the round is");
};
/** One question until its sun is down: the gold hour, the hint, the last ten seconds, and the night after them. */
FLOWS.sun = async (p, see) => {
  await enter(p, "Ranked"); await face(p, "ranked"); await says(p, "Six questions"); await press(p, "Start"); await question(p, 1); await evening(p);
  const until = (seconds) => p.waitForFunction((n) => Number(document.querySelector(".clock .loud").textContent) <= n, seconds, { timeout: 50000 });
  await until(19); await press(p, "Hint"); await says(p, "Many begin with"); await see("gold"); await until(6); await see("ten");
  await onward(p).waitFor({ timeout: 20000 }); await says(p, "The sun was faster"); await p.waitForTimeout(500); await see("late");
};
/** The round before, by keyboard alone and without signing in. */
FLOWS.last = async (p, see) => {
  const known = await answers(p), at = async (what) => { const { name } = await focused(p); if (!name.startsWith(what)) throw new Error(`the focus is on "${name}", not on "${what}"`); };
  /** The first page, thing for thing. What the round brings along must not change it. */
  const first = () => p.evaluate(() => [...document.querySelectorAll(".row *, .plate *, .entry, .entry *, .hints *")].map((e) => { const b = e.getBoundingClientRect(), s = getComputedStyle(e); return [e.tagName, e.textContent.trim().slice(0, 20), Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height), s.fontSize, s.color, s.textDecorationLine].join(" "); }));
  await p.waitForTimeout(1500); const before = await first();
  await tabTo(p, "Ranked"); await p.keyboard.press("Enter"); await face(p, "ranked"); await says(p, "Six questions");
  await tabTo(p, "How to play"); await p.keyboard.press("Enter"); await tabTo(p, "More"); await p.keyboard.press("Enter"); await tabTo(p, "Try the last round"); await p.keyboard.press("Enter");
  for (let door = 1; door <= 6; door++) {
    // Mostly the most common answer, and once a rare one that is no gem.
    const text = await question(p, door), right = known[text].toSorted((a, b) => (door === 4 ? Math.abs(a.points - 85) - Math.abs(b.points - 85) : a.points - b.points))[0].name;
    await at(text);
    if (door === 2) { await p.keyboard.type(inside(right)); await p.keyboard.press("Enter"); await says(p, "Do you mean"); await tabTo(p, "No"); await see("mean"); await p.keyboard.press("Enter"); await says(p, "Try another."); await at(text); }
    await p.keyboard.type(right); await p.keyboard.press("Enter");
    // A key while the windows go out shows the end at once, and does not press what comes then.
    if (door === 3) { await p.locator(".result").waitFor(); await p.keyboard.press("Space"); }
    await onward(p).waitFor(); await p.waitForTimeout(400); await at(door === 6 ? "See the round" : "Next"); if (door === 1 || door === 4) await see(await p.locator(".result").getAttribute("data-level")); await p.keyboard.press("Enter");
  }
  await says(p, "The gem:"); await says(p, "Not among your best five."); await p.waitForTimeout(1200); await see("end");
  if ((await p.context().cookies()).length) throw new Error("the last round signs somebody in");
  await p.keyboard.press("Escape"); await face(p, ""); await p.waitForTimeout(1200);
  const after = await first(), other = after.find((thing, i) => thing !== before[i]);
  if (other) throw new Error(`the first page is not as it was: ${other}, before: ${before[after.indexOf(other)]}`);
  await at("Ranked");
};
/** The chip gives up in the middle of a round, and the next visit has no WebGL2 at all: the last picture and the same words, without a single error. */
FLOWS.plain = async (p, see) => {
  const known = await answers(p), field = p.locator(".answer .write");
  const go = async (door, what) => { const right = known[await question(p, door)].at(-1).name; await field.fill(right); await field.press("Enter"); await onward(p).waitFor(); await p.waitForTimeout(400); await see(what); await onward(p).click(); };
  await enter(p, "Ranked"); await face(p, "ranked"); await says(p, "Six questions"); await press(p, "Start"); await question(p, 1); await evening(p);
  await p.evaluate(() => document.querySelector(".evening canvas.on").getContext("webgl2").getExtension("WEBGL_lose_context").loseContext());
  await p.waitForFunction(() => { const all = document.querySelectorAll(".evening canvas"); return all.length === 1 && all[0].getContext("2d"); }, null, { timeout: 30000 }); await evening(p); await see("lost"); await go(1, "gem");
  await p.addInitScript(() => { const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...more) { return kind === "webgl2" ? null : real.call(this, kind, ...more); }; });
  await p.reload(); await p.waitForTimeout(900); await enter(p, "Ranked"); await face(p, "ranked"); await says(p, "Go on"); await press(p, "Go on"); await question(p, 2); await evening(p); await see("question"); await go(2, "reveal");
};
/** The window changes its shape while a question stands: the picture fills it every time, to every rim, and nothing is stretched. */
FLOWS.turn = async (p, see) => {
  await enter(p, "Ranked"); await face(p, "ranked"); await says(p, "Six questions"); await press(p, "Start"); await question(p, 1); await evening(p);
  for (const [width, height] of [[390, 844], [844, 390], [1440, 900], [390, 844]]) {
    await p.setViewportSize({ width, height }); await p.waitForTimeout(1500); await evening(p);
    // A stripe has one colour from the rim inwards, row for row. In a picture of trees, snow and mountains hardly a row has.
    // Only the picture itself: the dark ground of the words has one colour, too.
    const bare = await p.addStyleTag({ content: ".evening ~ * { visibility: hidden !important; }" });
    const shot = (await p.screenshot({ type: "png", scale: "css" })).toString("base64");
    await bare.evaluate((e) => e.remove());
    const smeared = await p.evaluate(async (png) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()), g = new OffscreenCanvas(image.width, image.height).getContext("2d");
      g.drawImage(image, 0, 0);
      const wide = 24, from = Math.round(image.height * 0.25), high = Math.round(image.height * 0.4);
      const flat = (x) => {
        const { data } = g.getImageData(x, from, wide, high);
        let rows = 0;
        for (let y = 0; y < high; y++) {
          let same = true;
          for (let i = 1; i < wide && same; i++) for (let c = 0; c < 3; c++) if (Math.abs(data[(y * wide + i) * 4 + c] - data[y * wide * 4 + c]) > 1) same = false;
          rows += same;
        }
        return rows / high;
      };
      return Math.max(flat(0), flat(image.width - wide));
    }, shot);
    const fits = await p.evaluate(() => { const { width, height } = document.querySelector(".evening canvas.on").getBoundingClientRect(); return width === innerWidth && height === innerHeight; });
    console.log(`  ${width}x${height}: ${Math.round(smeared * 100)} % of the rows have one colour at a rim`); await see(`${width}x${height}`);
    if (!fits || smeared > 0.5) throw new Error(`at ${width}x${height} the picture ${fits ? "is smeared at a rim" : "does not fill the window"}`);
  }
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
  /** The card of the next class: at the start, on foot, when two begin at once, and the walk it starts. */
  lesson: async (p, see) => {
    // Calgary stays six hours behind all year.
    const wall = new Date(Date.now() - 6 * 3_600_000 + 90 * 60_000).toISOString(), one = { course: "ZQZQ 301", spot: "EDC", room: "281", days: [new Date(`${wall.slice(0, 10)}T00:00Z`).getUTCDay()], time: wall.slice(11, 16), from: wall.slice(0, 10), until: "", every: 1, except: [] };
    const have = async (classes) => { await p.evaluate((list) => localStorage.setItem("cold-snap-classes", JSON.stringify(list)), classes); await p.reload(); await p.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 }); await setScene(p, process.env.SCENE); await p.waitForTimeout(900); await enter(p, "Explore"); await p.waitForSelector('#ui[data-view="world"]', { state: "attached" }); await p.waitForTimeout(2600); };
    await enter(p, "Explore"); await p.waitForTimeout(3000); if ((await p.locator("#ui").getAttribute("data-face")) === "class") throw new Error("a card without a class");
    // Over the campus the keys show until somebody has walked, and the sheet must not stand on them.
    await icon(p, "Pause"); await face(p, "paused"); await press(p, "Settings"); await face(p, "settings"); await p.locator("#surface").getByRole("button", { name: "My classes", exact: true }).click(); await face(p, "classes"); await p.locator("#surface summary").click(); await see("sheet");
    await have([one]); await face(p, "class"); await says(p, "from University Station."); await see("start");
    await stroll(p, 1500, async () => {}); await face(p, "class"); await says(p, "from here."); await see("walked");
    await have([one, { ...one, course: "ZQZQ 302", spot: "ST", room: "148" }]); await face(p, "class"); await says(p, "Leave at"); await see("two");
    await press(p, "Or ST 148"); await says(p, "ZQZQ 302"); await says(p, "Leave at"); await see("other");
    await press(p, "Go"); await p.waitForSelector(':is(#ui[data-face="way"], #ui[data-face="cue"], #ui[data-face="pause"])', { state: "attached" }); await p.waitForTimeout(1500); await see("go");
    // The address remembers the place, so it starts without it.
    await p.goto(p.url().split("#")[0]); await p.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 }); await enter(p, "Explore"); await face(p, "class"); await p.locator("#surface").getByRole("button", { name: "Not now" }).click(); await face(p, ""); await p.waitForTimeout(1500);
    if ((await p.locator("#ui").getAttribute("data-face")) === "class") throw new Error("the card comes back at once");
  },
  /** Every other panel over where somebody stands. One SCENE at a time, and on a busy machine one part: PART=weather, place or long. */
  others: async (p, see) => {
    const part = (name) => (process.env.PART ?? name) === name;
    await enter(p, "Explore"); await p.waitForSelector('#ui[data-view="world"]', { state: "attached" }); await p.waitForTimeout(2600);
    if (part("weather")) {
      await icon(p, "Weather"); await face(p, "weather"); await see("weather"); await press(p, "More"); await see("more");
      await icon(p, "Sound"); await face(p, "sound"); await see("sound"); await icon(p, "Sound"); await face(p, "");
    }
    if (part("place")) {
      await icon(p, "Search"); await face(p, "search"); await see("where"); await p.keyboard.press("Escape"); await face(p, "");
      await ask(p, "lib"); await see("search"); await pick(p); await see("place"); await p.keyboard.press("Escape");
      await ask(p, "ict 121"); await p.keyboard.press("Enter"); await face(p, "place"); await p.waitForSelector(".strip"); await press(p, "More"); await face(p, "way"); await see("way"); await p.keyboard.press("Escape");
    }
    if (part("long")) {
      await p.keyboard.press("p"); await face(p, "paused"); await see("paused"); await press(p, "Settings"); await face(p, "settings"); await see("settings");
      await p.keyboard.press("t"); await face(p, "trains"); await see("trains"); await p.getByText("Buses", { exact: true }).click(); await see("buses");
    }
  },
  /** The first page, the weather, the way and the pause in every weather and light, on one page. */
  weathers: async (p, see) => {
    const scenes = (process.env.SCENES ?? "snow,night,july,july-night,rain").split(",");
    for (const scene of scenes) {
      await setScene(p, scene); await see(`start-${scene}`);
      await icon(p, "Weather"); await face(p, "weather"); await see(`weather-${scene}`); await icon(p, "Weather"); await face(p, "");
    }
    await enter(p, "Explore"); await p.waitForTimeout(700); await see("flight"); await p.waitForTimeout(2000);
    await ask(p, "ict 121"); await p.keyboard.press("Enter"); await face(p, "place"); await p.waitForSelector(".strip"); await press(p, "Go");
    await stroll(p, 1500, async () => {}); await face(p, "pause");
    for (const scene of scenes) { await setScene(p, scene); await see(`way-${scene}`); }
    await icon(p, "Pause"); await face(p, "paused"); await see("paused"); await press(p, "Start page"); await see("back");
    if (!(await p.getByRole("button", { name: /^Explore/ }).isVisible())) throw new Error("the start page has lost its two ways in");
  },
  /** The first page always has its evening, the campus never, and nothing jerks on the way between them. */
  evening: async (p, see) => {
    const evening = () => p.evaluate(() => window.world.evening), at = new Set();
    for (const scene of (process.env.SCENES ?? "night,snow,rain,july").split(",")) {
      await setScene(p, scene); await see(scene);
      const now = await evening();
      if (!now) throw new Error(`the first page has lost its evening in ${scene}`);
      at.add(`${await p.locator(".greet img.on").getAttribute("src")} ${now.time} ${now.cloudCover}`);
    }
    // One evening for each season, whatever hour and weather it is.
    if (new Set([...at].map((one) => one.split(" ")[0])).size !== at.size) throw new Error(`more than one evening: ${[...at]}`);
    /** The longest gaps between two frames before and after a press, in milliseconds. */
    const jerks = async (press) => {
      await p.evaluate(() => { const gaps = (window.gaps = []); let last = performance.now(); const tick = (t) => { gaps.push([t, t - last]); last = t; if (window.gaps === gaps) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      await p.waitForTimeout(1500);
      const from = await p.evaluate(() => performance.now());
      await press(); await p.waitForTimeout(3000);
      const [before, after] = await p.evaluate((from) => { const gaps = window.gaps; window.gaps = null; const worst = (list) => list.map(([, ms]) => ms).sort((a, b) => b - a).slice(0, 3).map(Math.round); return [worst(gaps.filter(([t]) => t < from)), worst(gaps.filter(([t]) => t >= from))]; }, from);
      return `longest frames ${before.join(", ")} ms before, ${after.join(", ")} ms after`;
    };
    const cards = () => p.locator(".choices").evaluate((e) => e.getBoundingClientRect().top), stood = await cards();
    console.log(`  in: ${await jerks(() => enter(p, "Explore"))}`);
    if (await evening()) throw new Error("the campus keeps the evening");
    // They fade where they are.
    if (await cards() !== stood) throw new Error(`the cards move from ${stood} to ${await cards()} as they go`);
    await see("campus");
    await p.keyboard.press("p"); await face(p, "paused");
    console.log(`  back: ${await jerks(() => press(p, "Start page"))}`);
    if (!(await evening())) throw new Error("the first page comes back without its evening");
    await see("back");
    // Pressed in and out at once, the last press counts.
    await enter(p, "Explore"); await p.locator(".plate").evaluate((e) => e.click()); await enter(p, "Explore"); await p.waitForTimeout(2600);
    if (await evening()) throw new Error("the campus keeps the evening after a quick turn");
    if (await p.locator(".greet").evaluate((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) throw new Error("the last picture stays over the campus");
  },
  /** Every state on foot, on one page. */
  tour: async (p, see) => {
    await see("start"); await enter(p, "Explore"); await p.waitForSelector('#ui[data-view="world"]', { state: "attached" }); await p.waitForTimeout(2600); await see("arrive");
    await stroll(p, 1500, () => see("walking"));
    await face(p, ""); await see("alone");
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
    await stand(p, 442.1, -221.3, 200, 5); await face(p, "stop"); await see("station");
  },
  panels: async (p, see) => {
    await enter(p, "Explore");
    await icon(p, "Weather"); await face(p, "weather"); await see("kinds"); await press(p, "More"); await see("more"); await icon(p, "Sound"); await face(p, "sound"); await see("sound");
    await icon(p, "Pause"); await face(p, "paused"); await see("paused");
    const at = () => p.evaluate(() => window.world.renderer.info.render.calls);
    const drawn = await at(); await p.waitForTimeout(600);
    if ((await at()) !== drawn) throw new Error("the paused campus goes on drawing");
    await press(p, "Settings"); await face(p, "settings"); await see("settings");
    // The campus runs beside it, so P stops it again and lets it go on.
    await p.keyboard.press("p"); await face(p, "paused"); await p.keyboard.press("p"); await face(p, ""); await p.keyboard.press("m"); await face(p, "find"); await p.waitForTimeout(500); await see("map");
    await p.keyboard.press("m"); await face(p, "");
    // On foot the icons have no words, so a screen reader has to get their names.
    await stroll(p, 1500, async () => {
      const bare = await p.locator(".row button").evaluateAll((all) => all.filter((b) => b.checkVisibility()).every((b) => !b.querySelector(".word").checkVisibility()));
      if (!bare) throw new Error("the words stay while somebody walks");
      const read = await p.locator(".row").ariaSnapshot();
      for (const name of ["Search", "Map", "Weather, ", "(Change to night|Night, change to day)", "Sound", "Pause"]) if (!new RegExp(`button "${name}`).test(read)) throw new Error(`no icon is called ${name}: ${read}`);
    });
    await ask(p, "lib"); await see("results"); await p.keyboard.press("Escape");
    await ask(p, "ict 121"); await p.keyboard.press("Enter"); await face(p, "place"); await p.waitForSelector(".strip"); await see("place");
    await press(p, "More"); await face(p, "way"); await p.getByText("Steps", { exact: true }).click(); await see("steps");
    // One press is there, without a flight in between.
    await press(p, "Go there"); await p.waitForFunction(() => !window.world.teleport); await face(p, "");
    // A machine that cannot keep up gets one offer, and one press takes it.
    await p.evaluate(() => void Object.defineProperty(window.world, "slow", { configurable: true, get: () => true, set() {} }));
    await face(p, "slow"); await see("slow"); await press(p, "Switch"); await face(p, "");
    if ((await p.evaluate(() => window.world.settings.quality)) !== "low") throw new Error("the picture is not the fast one");
    await p.waitForTimeout(900); if ((await p.locator("#ui").getAttribute("data-face")) !== "") throw new Error("the offer comes twice");
    // The words over the fast picture must be as easy to read.
    await ask(p, "ict 121"); await p.keyboard.press("Enter"); await face(p, "place"); await p.waitForSelector(".strip"); await see("fast");
  },
};

/** Runs in the page: things a picture cannot show. */
function audit() {
  const problems = [];
  if (document.documentElement.scrollWidth > innerWidth) problems.push("the page scrolls sideways");
  const ui = document.querySelector("#ui");
  const seen = [...document.querySelectorAll("#ui button, #ui a, #ui input, #ui select, #ui summary")].filter((e) => {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(e).visibility === "hidden" || e.closest(".reader") || (e.tagName !== "SUMMARY" && e.closest("details:not([open])")) || (ui.dataset.away === "true" && e.closest("#surface"))) return false;
    const box = e.closest(`.top + *, [data-face="ranked"] .face`)?.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && (!box || (r.top >= box.top - 1 && r.bottom <= box.bottom + 1));
  });
  for (const e of seen) {
    const r = e.getBoundingClientRect();
    const name = e.getAttribute("aria-label") || e.textContent.trim() || e.labels?.[0]?.textContent || document.getElementById(e.getAttribute("aria-labelledby"))?.textContent || e.title;
    if (!name) problems.push(`no name: ${e.outerHTML.slice(0, 90)}`);
    // Links inside a sentence are allowed to be as tall as the text, and a switch or a choice is pressed by its label.
    const target = e.matches("[type=radio]") ? e.parentElement.getBoundingClientRect() : r;
    if ((target.width < 43.5 || target.height < 41) && !(e.tagName === "A" && e.closest("p, li"))) problems.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: ${name}`);
    const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.y + r.height / 2)));
    if (top && !e.contains(top) && !top.contains(e)) problems.push(`covered: ${name} by ${top.className || top.tagName}`);
    if (r.left < -1 || r.right > innerWidth + 1) problems.push(`outside the screen: ${name}`);
  }
  // The surface leaves the row and the name alone, and the thumb controls are free of all of them.
  const surface = document.querySelector("#surface").getBoundingClientRect(), shows = ui.dataset.away !== "true" && surface.width > 0;
  const meets = (a, b) => a.width > 0 && b.width > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const box = (name) => { const e = document.querySelector(name); return getComputedStyle(e).visibility === "hidden" ? new DOMRect() : e.getBoundingClientRect(); };
  for (const other of [".row", ".plate", ".hints"]) if (shows && meets(surface, box(other))) problems.push(`the surface touches ${other}`);
  if (meets(box(".row"), box(".plate"))) problems.push("the row touches the name");
  for (const e of document.querySelectorAll(".pad-ring, .pad-button")) {
    const r = e.getBoundingClientRect(), name = e.textContent || "the thumb ring";
    if (!r.width) continue;
    if (ui.dataset.view === "map") problems.push(`${name} over the map`);
    if (shows && meets(r, surface)) problems.push(`${name} touches the surface`);
    for (const other of [".row", ".hints"]) if (meets(r, box(other))) problems.push(`${name} touches ${other}`);
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) problems.push(`${name} leaves the screen`);
  }
  if (ui.dataset.full === "true" && (surface.width < innerWidth || surface.height < innerHeight)) problems.push(`a page of its own that leaves ${innerWidth - surface.width}x${innerHeight - surface.height} open`);
  // The name of a level is one line, and the page would cut it off without a word.
  const level = document.querySelector("#surface .level span:last-child")?.getBoundingClientRect();
  if (level && level.right > innerWidth - 8) problems.push(`the name of the level is ${Math.round(level.right - innerWidth + 8)} px too wide`);
  // Nothing in the round is smaller than 14 points, on a phone and over a title 13. Elsewhere 13, and 11 inside a drawing, as large as it stands on the screen.
  const phone = Math.min(innerWidth, innerHeight) < 420;
  for (const e of ui.querySelectorAll("*")) {
    const drawn = e instanceof SVGTextContentElement, size = parseFloat(getComputedStyle(e).fontSize) * (drawn ? e.getScreenCTM().a : 1), least = drawn ? 11 : phone || ui.dataset.face !== "ranked" || !e.closest("#surface") || e.closest(".over") ? 13 : 14;
    if (size < least - 0.01 && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && e.checkVisibility({ visibilityProperty: true })) problems.push(`small text, ${size.toFixed(1)} px: ${e.textContent.trim().slice(0, 40)}`);
  }
  // No word stands behind the sound and the way out. What is scrolled there lies under a dark band. A line is higher than its letters by a fifth at each end.
  const knobs = document.querySelector('.game:not([data-scrolled="true"]) .knobs')?.getBoundingClientRect(), range = document.createRange();
  if (knobs) for (let walk = document.createTreeWalker(document.querySelector(".game .view"), NodeFilter.SHOW_TEXT), node; (node = walk.nextNode());) {
    range.selectNode(node);
    if (node.data.trim() && node.parentElement.checkVisibility({ visibilityProperty: true }) && [...range.getClientRects()].some((r) => meets(new DOMRect(r.x, r.y + r.height * 0.2, r.width, r.height * 0.6), knobs))) problems.push(`behind the sound button: ${node.data.trim().slice(0, 40)}`);
  }
  // Whoever answers must see the question.
  const asked = document.querySelector("#surface #asked"), pane = document.querySelector("#surface .face")?.getBoundingClientRect();
  if (asked && shows) for (const e of [asked, document.querySelector("#surface .answer")]) {
    const r = e.getBoundingClientRect();
    if (r.top < pane.top - 1 || r.bottom > Math.min(pane.bottom, innerHeight) + 1) problems.push(`out of sight: ${e.id || e.className}`);
  }
  // A field with its button is one thing to do, and so are a switch with its positions and a line of tabs. The weather has one place, with seven kinds, "More" and the link to its source: pictures to look at, not steps to weigh. What "More" opens, or a fold, somebody has asked for.
  const limit = { search: 7, weather: 9 }[ui.dataset.face] ?? 3, offered = new Set(seen.filter((e) => !e.closest(".row, .plate, .hints, .knobs, .more, details > div") && !(ui.dataset.away === "false" && e.closest(".entry"))).map((e) => e.closest(".answer, .segments, .tabs") ?? e)).size;
  if (document.querySelector("#surface").dataset.sheet !== "true" && offered > limit) problems.push(`${offered} choices at once in "${ui.dataset.face}"`);
  for (const e of document.querySelectorAll("#ui :is(h2, h3, b, p, span, button)")) {
    // A picture grows a little under the mouse and may be cut by its card. Words may not, so they are measured without it.
    const pictures = [...e.querySelectorAll(":scope > img")];
    for (const one of pictures) one.style.display = "none";
    const cut = e.scrollWidth > e.clientWidth + 2;
    for (const one of pictures) one.style.display = "";
    if (cut && e.clientWidth && getComputedStyle(e).overflow === "hidden" && !e.closest(".reader, .line")) problems.push(`cut text: ${e.textContent.trim().slice(0, 40)}`);
  }
  return problems.map((text) => `${ui.dataset.face || "clear"}: ${text}`);
}

/**
 * How well each word and icon stands out, by its worst letter: measured in a picture without them, against the lightest and
 * the darkest hundredth behind each letter and two points around it. The line it stands in is higher than the letter itself.
 */
async function faint(p) {
  const words = await p.evaluate(() => [...document.querySelectorAll(".row, .plate, .hints, .name, .entry, #surface, .pad-button")].flatMap((ground) => {
    const pen = new OffscreenCanvas(1, 1).getContext("2d"), found = [], walk = document.createTreeWalker(ground, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      // The arrow of a line that folds is drawn at its end.
      const arrow = node.nodeType === 1 && node.matches("summary"), icon = arrow || (node.nodeType === 1 && node.matches("svg.icon")), e = node.nodeType === 1 ? node : node.parentElement;
      if (!(icon || (node.nodeType === 3 && node.data.trim())) || e.closest(`.reader, .tip, :disabled`) || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange(); range.selectNode(node);
      const { x, y, width, height } = range.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize), letters = arrow ? [[x + width - rem * 1.1, y + height / 2 - rem * 0.55, rem * 1.1, rem * 1.1]] : icon ? [[x, y, width, height]] : [...node.data].flatMap((letter, i) => {
        if (!letter.trim()) return [];
        range.setStart(node, i); range.setEnd(node, i + letter.length);
        const b = range.getBoundingClientRect(), style = getComputedStyle(e);
        if (!b.width) return [];
        pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const m = pen.measureText(style.textTransform === "uppercase" ? letter.toUpperCase() : letter), size = b.height / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
        return [[b.x, b.y + (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent) * size - 2, b.width, (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) * size + 4]];
      });
      // What has scrolled out of a long panel cannot be read, and need not be.
      const part = e.closest(`.top + *, [data-face="ranked"] .face`)?.getBoundingClientRect();
      if (part && (y < part.top || y + height > part.bottom)) continue;
      const band = e.closest('.game[data-scrolled="true"] .view') && document.querySelector(".knobs").getBoundingClientRect().bottom;
      if (band && y < band + 20) continue;
      if (width > 1 && x >= 0 && y >= 0 && x + width <= innerWidth && y + height <= innerHeight) found.push({ what: arrow ? `the arrow of ${e.textContent.trim()}` : icon ? `the icon of ${e.closest("button")?.getAttribute("aria-label") ?? e.parentElement.textContent}` : node.data.trim(), need: icon ? 3 : 4.5, colour: getComputedStyle(e).color, letters });
    }
    return found;
  }));
  const bare = await p.addStyleTag({ content: ":is(.row, .plate, .hints, .name, .entry, #surface) *, .pad-button { color: transparent !important; transition: none !important; } .icon { stroke: transparent !important; }" });
  const shot = (await p.screenshot({ type: "png", scale: "css", timeout: 60000 })).toString("base64");
  await bare.evaluate((e) => e.remove());
  return p.evaluate(async ([png, list]) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()), g = new OffscreenCanvas(image.width, image.height).getContext("2d", { willReadFrequently: true });
    g.drawImage(image, 0, 0);
    const light = (c) => { const [r, gr, b] = [...c].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * gr + 0.0722 * b; };
    const worst = ({ colour, letters }) => Math.min(...letters.map((box) => {
      const { data } = g.getImageData(...box.map(Math.round).map((v, i) => (i > 1 ? Math.max(1, v) : v))), behind = [];
      for (let i = 0; i < data.length; i += 4) behind.push(light(data.subarray(i, i + 3)));
      behind.sort((a, b) => a - b);
      const own = light(colour.match(/[\d.]+/g).slice(0, 3).map(Number)), end = Math.floor(behind.length / 100);
      return Math.min(...[behind[end], behind[behind.length - 1 - end]].map((l) => (Math.max(own, l) + 0.05) / (Math.min(own, l) + 0.05)));
    }));
    const all = list.map((part) => ({ ...part, least: worst(part) })), words = all.filter(({ need }) => need > 3);
    return { least: Math.min(...words.map((w) => w.least)), faint: all.filter(({ least, need }) => least < need - 0.05).map(({ what, least }) => `${what.slice(0, 40)} only ${least.toFixed(1)} to 1`) };
  }, [shot, words]);
}

// The built page has no server of its own, so the one of `npm run dev` answers for the round. It must start first, to be in development.
// It only listens to its own page, so it has to hear this page's address.
const flows = only ? only.split(",") : Object.keys(FLOWS), round = flows.some((f) => f in FLOWS) ? await createServer({ server: { port: 0 }, logLevel: "error" }) : null;
await round?.listen();
const server = await preview({ preview: { port: 0, ...(round && { proxy: { "/api/ranked": { target: `http://localhost:${round.httpServer.address().port}`, changeOrigin: false } } }) }, logLevel: "error" });
const address = `http://localhost:${server.httpServer.address().port}`;
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
let failed = false;
try {
  const jobs = sizes.split(",").flatMap((size) => flows.map((flow) => [size, flow]));
  // Three light pages at a time, or one that loads the campus.
  await Promise.all((flows.some((f) => f in WORLD) ? [0] : [0, 1, 2]).map(async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [size, flow] = job;
      const [width, height] = SIZES[size] ?? size.split("x").map(Number);
      const phone = Math.min(width, height) < 420;
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: phone, isMobile: phone, timezoneId: "America/Edmonton", ...(process.env.CALM && { reducedMotion: "reduce" }), ...(process.env.CONTRAST && { contrast: "more" }) });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      const problems = [];
      page.on("pageerror", (e) => problems.push(String(e).slice(0, 300)));
      page.on("console", (m) => m.type() === "error" && !m.location().url.includes("/api/") && !m.text().includes("ERR_INTERNET_DISCONNECTED") && problems.push(m.text().slice(0, 300)));
      let shots = 0;
      const least = [];
      const measured = flow in WORLD || ["ranked", "sun", "last", "turn", "plain"].includes(flow);
      const see = async (what) => {
        await page.waitForTimeout(400);
        problems.push(...(await page.evaluate(audit)));
        await page.screenshot({ path: `${folder}/${flow}-${size}-${++shots}-${what}.jpg`, type: "jpeg", quality: 88, timeout: 60000 });
        if (measured) await page.waitForTimeout(flow in WORLD ? 900 : 0), await faint(page).then((read) => { least.push(`${what} ${read.least.toFixed(1)}`); problems.push(...read.faint.map((text) => `${what}: ${text}`)); });
      };
      if (process.env.SEASON) await page.route(/\/ranked\/(snow|july)\//, (route) => route.continue({ url: route.request().url().replace(/\/(snow|july)\//, `/${process.env.SEASON}/`) }));
      // Letters twice as large, set where people set them, in the browser.
      if (size === "text" || process.env.LETTERS) await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
      try {
        await page.goto(`${address}/?${flow in WORLD ? `tier=${phone ? "phone" : "laptop"}${process.env.QUERY ? `&${process.env.QUERY}` : ""}` : "3d=off"}`);
        await page.waitForSelector("#ui");
        if (flow in WORLD) { await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 }); await setScene(page, process.env.SCENE); }
        // Snow outside makes every walk longer, so today's weather must be here before two numbers are compared.
        if (!(flow in WORLD)) await page.waitForLoadState("networkidle");
        await page.waitForTimeout(900);
        await { ...FLOWS, ...WORLD }[flow](page, see);
      } catch (error) {
        problems.push(String(error).slice(0, 400));
        await see("failed").catch(() => {});
      }
      console.log(`${flow} ${size}: ${problems.length ? `\n  ${[...new Set(problems)].join("\n  ")}` : "ok"}`);
      if (least.length) console.log(`  worst letter of each picture, to 1: ${least.join(", ")}`);
      failed ||= problems.length > 0;
      await context.close();
    }
  }));
} finally {
  await browser.close();
  await server.close();
  await round?.close();
}
process.exit(failed ? 1 : 0);
