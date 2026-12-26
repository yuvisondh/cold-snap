import type { Weather } from "../contracts";
import type { Challenge, Result } from "../game";
import { font } from "./fonts";
import { degrees, raceTime } from "./format";
import { words } from "./words";

const short = (id: string) => (id === "STATION" ? "C-Train" : id);

/** The result as a race bib, 1080 by 1350. It shows when you were inside, never where. */
export async function shareImage(race: Challenge, result: Result, weather: Weather): Promise<Blob | null> {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const write = (text: string, x: number, y: number, style: string, colour: string, align: CanvasTextAlign = "left", widest = 940) => {
    g.font = style;
    g.fillStyle = colour;
    g.textAlign = align;
    g.fillText(text, x, y, widest);
  };
  g.fillStyle = "#2f5d4c";
  g.fillRect(0, 0, 1080, 1350);
  // Safety netting behind the bib.
  g.strokeStyle = "#ffffff14";
  g.lineWidth = 5;
  for (let i = -1350; i < 1080; i += 54) {
    g.beginPath();
    g.moveTo(i, 0); g.lineTo(i + 1350, 1350);
    g.moveTo(i + 1350, 0); g.lineTo(i, 1350);
    g.stroke();
  }
  g.fillStyle = "#f6f3ec";
  g.beginPath();
  g.roundRect(70, 90, 940, 1110, 14);
  g.fill();
  for (const [x, y] of [[112, 132], [968, 132], [112, 1158], [968, 1158]] as const) {
    g.fillStyle = "#d5d1c6";
    g.beginPath(); g.arc(x, y, 18, 0, 7); g.fill();
    g.fillStyle = "#22372f";
    g.beginPath(); g.arc(x, y, 10, 0, 7); g.fill();
  }
  const ink = "#1f2b27";
  write("Cold Snap", 540, 176, font(52), ink, "center");
  write(race.number ? `No. ${race.number}` : "Practice", 540, 330, font(140, 600), "#2f5d4c", "center");
  g.fillStyle = ink;
  g.fillRect(130, 375, 820, 7);
  write(short(race.from.id), 130, 490, font(92), ink, "left", 340);
  write(short(race.to.id), 950, 490, font(92), ink, "right", 340);
  g.strokeStyle = ink;
  g.lineWidth = 13;
  g.lineCap = g.lineJoin = "round";
  g.beginPath();
  g.moveTo(480, 455); g.lineTo(600, 455);
  g.moveTo(560, 415); g.lineTo(600, 455); g.lineTo(560, 495);
  g.stroke();
  write(raceTime(result.ms), 540, 800, font(250, 550), ink, "center", 840);

  const wide = (820 - 10 * (result.blocks.length - 1)) / result.blocks.length;
  result.blocks.forEach((block, i) => {
    const x = 130 + i * (wide + 10);
    const inside = block === "🟧";
    g.save();
    g.beginPath();
    g.roundRect(x, 870, wide, 90, 8);
    g.clip();
    g.fillStyle = inside ? "#c4683a" : "#5e9dbd";
    g.fillRect(x, 870, wide, 90);
    // Striped as well as orange, so inside can be told apart without colour.
    if (inside) {
      g.strokeStyle = "#e6b088";
      g.lineWidth = 9;
      for (let s = x - 90; s < x + wide; s += 34) { g.beginPath(); g.moveTo(s, 965); g.lineTo(s + 100, 865); g.stroke(); }
    }
    g.restore();
  });
  const inside = Math.round(result.indoorShare * 100);
  write(`${inside}% inside, ${100 - inside}% outside`, 130, 1035, font(44), ink);
  write(`${words(weather)}, felt like ${degrees(weather.feelsLike)}`, 130, 1100, font(44, 500), "#46524c");
  write("University of Calgary campus, unofficial student project", 540, 1285, font(34, 550), "#ffffff", "center");
  return new Promise((done) => canvas.toBlob(done, "image/png"));
}
