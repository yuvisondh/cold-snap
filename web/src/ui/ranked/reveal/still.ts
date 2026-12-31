/**
 * The same evening where the browser has no WebGL2: the pictures are laid over each other by the plain canvas, and the windows of the
 * night are worked out once for each picture, not sixty times a second. The page then shows the last picture of an answer at once.
 */
import { boxFor, fitted, type Pictures, type Scene, type Stage } from "./stage";
import { TABLE } from "./windows";

/** What it needs: the pictures from far away. */
export type Far = Pick<Pictures, "day" | "gold" | "dusk" | "farDark" | "farLit" | "farRooms" | "windows" | "tower">;

/** The night with the windows as the table says, point by point: the dark picture, and over it the light of every window that is on. */
export function nightOf(dark: Uint8ClampedArray, lit: Uint8ClampedArray, rooms: Uint8ClampedArray, table: Uint8Array | null, { hush, dawn }: Pick<Scene, "hush" | "dawn">, into: Uint8ClampedArray): Uint8ClampedArray {
  const quiet = 0.45 + 0.55 * hush, warm = [1.95 + 0.15 * dawn, 1.34 - 0.04 * dawn, 0.68 - 0.13 * dawn] as const, moon = [0.9 - 0.28 * hush, 0.97 - 0.15 * hush, 1.12 + 0.04 * hush] as const;
  for (let i = 0; i < into.length; i += 4) {
    const room = (rooms[i]! + 256 * rooms[i + 1]!) % (TABLE * TABLE), on = table ? table[room * 4]! / 255 : 0, mine = table?.[room * 4 + 1] ? 1.5 : 1;
    // What shines by itself, such as street lamps, steps back with the crowd.
    const high = Math.max(dark[i]!, dark[i + 1]!, dark[i + 2]!), dim = 1 - quiet * Math.max(0, Math.min(1, (high - 51) / 77)) * (1 - 61 / Math.max(61, high));
    for (let c = 0; c < 3; c++) into[i + c] = dark[i + c]! * dim * moon[c]! + Math.max(0, lit[i + c]! - dark[i + c]!) * on * warm[c]! * mine;
    into[i + 3] = 255;
  }
  return into;
}

/** The red morning of a hidden gem over that night: it comes up behind the mountains, as the shader in stage.ts paints it. */
export function morningOver(night: Uint8ClampedArray, dusk: Uint8ClampedArray, width: number, dawn: number): Uint8ClampedArray {
  const tint = [1.25, 0.62, 0.3] as const, glow = [0.34, 0.13, 0.02] as const, height = night.length / 4 / width;
  for (let row = 0, i = 0; row < height; row++) {
    const y = (row + 0.5) / height, near = Math.max(0, Math.min(1, Math.abs(y - 0.34) / 0.42)), sky = 1 - near * near * (3 - 2 * near);
    const rise = Math.max(0, Math.min(1, dawn * 1.6 - Math.abs(y - 0.36) * 1.4)), much = rise * (0.5 + 0.35 * sky), rim = rise * Math.exp(-(((y - 0.345) / 0.06) ** 2));
    for (let column = 0; column < width; column++, i += 4) {
      const wave = rim * (0.7 + 0.3 * Math.sin((column / width) * 9));
      for (let c = 0; c < 3; c++) night[i + c] = 255 * (1 - (1 - night[i + c]! / 255) * (1 - (dusk[i + c]! / 255) ** 2 * tint[c]! * much) + glow[c]! * wave);
    }
  }
  return night;
}

export async function createStill(canvas: HTMLCanvasElement, pictures: Far): Promise<Stage> {
  const g = canvas.getContext("2d")!;
  const [day, gold, dusk, farDark, farLit, farRooms] = await Promise.all((["day", "gold", "dusk", "farDark", "farLit", "farRooms"] as const).map((name) => createImageBitmap(pictures[name], { colorSpaceConversion: name === "farRooms" ? "none" : "default", premultiplyAlpha: "none" }))) as [ImageBitmap, ImageBitmap, ImageBitmap, ImageBitmap, ImageBitmap, ImageBitmap];
  const { windows, tower } = pictures, evening = [day, gold, dusk];
  const night = document.createElement("canvas"), n = night.getContext("2d", { willReadFrequently: true })!;
  night.width = farDark.width; night.height = farDark.height;
  const read = (image: ImageBitmap) => { n.drawImage(image, 0, 0, night.width, night.height); const { data } = n.getImageData(0, 0, night.width, night.height); image.close(); return data; };
  n.imageSmoothingEnabled = false;
  const dark = read(farDark), lit = read(farLit), rooms = read(farRooms), made = n.createImageData(night.width, night.height);
  let known = "";
  const boxOf = (scene: Scene) => boxFor(canvas.width, canvas.height, scene, tower, scene.focus ? windows[scene.yours]! : tower);
  const find = (window: number, scene: Scene): [number, number] => {
    const [x, y, w, h] = boxOf(scene), one = windows[window] ?? windows[0]!;
    return [(one[0] - x) / w, (one[1] - y) / h];
  };
  const resize = (share = 1) => { [canvas.width, canvas.height] = fitted(canvas, share); };
  resize();
  return {
    resize, find,
    draw(scene) {
      const [x, y, w, h] = boxOf(scene), { width, height } = canvas, now = Math.max(0, Math.min(2, scene.evening)), step = Math.floor(now);
      const lay = (image: ImageBitmap | HTMLCanvasElement, share: number) => { if (share > 0) g.globalAlpha = Math.min(1, share), g.drawImage(image, x * image.width, y * image.height, w * image.width, h * image.height, 0, 0, width, height); };
      lay(evening[step]!, 1); lay(evening[Math.min(2, step + 1)]!, now - step);
      if (scene.night > 0) {
        const key = `${scene.hush.toFixed(2)} ${scene.dawn.toFixed(2)} ${scene.lamps ? scene.lamps.reduce((sum, one) => (sum * 31 + one) | 0, 7) : ""}`;
        if (key !== known) {
          known = key;
          nightOf(dark, lit, rooms, scene.lamps, scene, made.data);
          if (scene.dawn > 0) n.drawImage(dusk, 0, 0, night.width, night.height), morningOver(made.data, n.getImageData(0, 0, night.width, night.height).data, night.width, scene.dawn);
          n.putImageData(made, 0, 0);
        }
        lay(night, scene.night);
        const shine = Math.max(scene.glow * 0.5, scene.star) * (1 - scene.dawn) * scene.night;
        if (shine > 0) {
          const [mx, my] = find(scene.yours, scene), far = Math.min(width, height) * 0.16, light = g.createRadialGradient(mx * width, my * height, 0, mx * width, my * height, far);
          light.addColorStop(0, "rgb(255 190 90 / 0.8)"); light.addColorStop(0.12, "rgb(255 170 70 / 0.34)"); light.addColorStop(1, "rgb(255 160 60 / 0)");
          g.globalAlpha = Math.min(1, shine); g.globalCompositeOperation = "lighter"; g.fillStyle = light; g.fillRect(0, 0, width, height); g.globalCompositeOperation = "source-over";
        }
      }
      g.globalAlpha = 1;
    },
    free() { for (const image of evening) image.close(); canvas.width = canvas.height = 0; },
  };
}
