import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace } from "three/webgpu";

/** Lower left and upper right corner of a picture in the sheet. */
export type Frame = readonly [u0: number, v0: number, u1: number, v1: number];
type Pen = OffscreenCanvasRenderingContext2D;

const SIZE = 2048;
const SANS = "Helvetica, Arial, sans-serif";

/** Student clubs that do not exist, with the colours of their posters. */
const CLUBS: [title: string, text: string, back: string, ink: string][] = [
  ["Night Sky Club", "Telescopes on the roof\nThursday 9 pm", "#16213e", "#f6e7b4"],
  ["Board Game\nTuesdays", "Bring a friend\nor find one", "#f2c14e", "#2b2118"],
  ["Chess & Chai", "Every Wednesday\nFree tea", "#e9dfc9", "#7a2e1d"],
  ["Bike Kitchen", "Fix it yourself,\ntools are here", "#d7e6ea", "#1f4e5f"],
  ["Open Mic", "Friday 7 pm\nAll voices", "#b3262e", "#fff3df"],
  ["Knit Night", "Learn to make\nyour own toque", "#c9d6c3", "#3c5a40"],
  ["Robot League", "Build it. Break it.\nBuild it again.", "#2d3a45", "#6fd3c7"],
  ["Used Book\nSale", "Texts from $5\nMon to Wed", "#ffffff", "#1a1a1a"],
  ["Choir Auditions", "No experience\nneeded", "#5d3a6b", "#f7dff0"],
  ["Chinook Film\nSociety", "Blizzard Week:\nfour cold classics", "#0f0f12", "#e8e8e8"],
  ["Climb On", "Beginners' evening\nShoes provided", "#e2703a", "#fffaf0"],
  ["Study Table", "First-year math\nand physics help", "#dfeaf6", "#24476b"],
  ["Swing Dance", "Lesson at 6\nBand at 8", "#efc6b2", "#6b1f3a"],
  ["Debate Night", "Should snow days\nexist?", "#f7f3e8", "#b3262e"],
  ["Plant Swap", "Take a cutting,\nleave a cutting", "#e6efd9", "#2f6b3a"],
  ["Lost: one\nblue thermos", "Dented, but\nmuch loved", "#fdfdfb", "#2f5fa8"],
];
const FOOD: [name: string, dishes: string, back: string, ink: string][] = [
  ["Prairie Bowl", "Rice bowls   Noodles   Dumplings", "#7a2e1d", "#ffe9c4"],
  ["The Warm Mug", "Coffee   Hot chocolate   Cinnamon buns", "#2f4a3c", "#f3ead7"],
  ["Foothills Grill", "Burgers   Fries   Veggie chili", "#1f1f23", "#f2b632"],
  ["Spice Route", "Curry   Samosas   Naan", "#c8641e", "#fff6e6"],
  ["Slice of Life", "Pizza   Salad   Garlic knots", "#e9e2d0", "#a3281f"],
];

/** Everything written or pictured indoors, drawn once into one image when the site starts. No logos, no real clubs. */
export class Sheet {
  readonly texture: CanvasTexture<OffscreenCanvas>;
  readonly posters: Frame[] = [];
  readonly menus: Frame[] = [];
  readonly vending: Frame[] = [];
  readonly rooms: Frame[] = [];
  readonly screens: Frame[] = [];
  readonly arrows: Record<"left" | "up" | "right", Frame>;
  readonly exit: Frame;
  readonly frog: Frame;
  readonly mural: Frame;
  private readonly names = new Map<string, { frame: Frame; wide: number }>();
  private x = 0;
  private y = 0;
  private row = 0;

  /** `detail` below 1 makes a smaller picture for phones. */
  constructor(private readonly detail: number, names: string[]) {
    const canvas = new OffscreenCanvas(SIZE * detail, SIZE * detail);
    const pen = canvas.getContext("2d")!;
    pen.scale(detail, detail);
    pen.fillStyle = "#777";
    pen.fillRect(0, 0, SIZE, SIZE);

    for (const club of CLUBS) this.posters.push(this.draw(pen, 220, 300, (p) => poster(p, club, this.posters.length), 0.9));
    for (const food of FOOD) this.menus.push(this.draw(pen, 640, 150, (p) => menu(p, food), 0.75));
    for (const back of ["#b3262e", "#20518a"]) this.vending.push(this.draw(pen, 260, 420, (p) => machine(p, back)));
    this.frog = this.draw(pen, 420, 420, frog);
    this.mural = this.draw(pen, 760, 300, mountains);
    for (const [title, text] of [["Welcome back", "Stay inside: follow the corridors"], ["Tonight", "Open mic, 7 pm"], ["Lost?", "Look for the signs above"]]) {
      this.screens.push(this.draw(pen, 320, 190, (p) => screen(p, title!, text!)));
    }
    this.arrows = {
      left: this.draw(pen, 64, 64, (p) => arrow(p, 180), 0.8),
      up: this.draw(pen, 64, 64, (p) => arrow(p, -90), 0.8),
      right: this.draw(pen, 64, 64, (p) => arrow(p, 0), 0.8),
    };
    this.exit = this.draw(pen, 200, 90, exit);
    for (let i = 0; i < 40; i++) this.rooms.push(this.draw(pen, 90, 44, (p) => plate(p, String(100 + ((i * 37) % 300)))));
    for (const name of names) {
      pen.font = `600 38px ${SANS}`;
      const wide = Math.min(Math.ceil(pen.measureText(name).width) + 24, 760);
      this.names.set(name, { wide: wide / 60, frame: this.draw(pen, wide, 60, (p) => {
        p.fillStyle = "#20262c";
        p.fillRect(0, 0, wide, 60);
        write(p, name, 12, 31, `600 38px ${SANS}`, "#f4f3ee", "left", wide - 24);
      }, 0.8) });
    }
    this.texture = new CanvasTexture(canvas);
    Object.assign(this.texture, { colorSpace: SRGBColorSpace, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, anisotropy: 8 });
  }

  /** A name as white letters on a dark panel, and its width for a height of 1. */
  name(text: string): { frame: Frame; wide: number } {
    return this.names.get(text)!;
  }

  private draw(pen: Pen, wide: number, tall: number, paint: (pen: Pen) => void, scale = 1): Frame {
    const [w, h] = [wide * scale, tall * scale];
    if (this.x + w > SIZE) [this.x, this.y, this.row] = [0, this.y + this.row + 4, 0];
    const { x, y } = this;
    if (y + h > SIZE) throw new Error("The indoor picture sheet is full");
    pen.save();
    pen.translate(x, y);
    pen.beginPath();
    pen.rect(0, 0, w, h);
    pen.clip();
    pen.scale(scale, scale);
    paint(pen);
    pen.restore();
    this.x += w + 4;
    this.row = Math.max(this.row, h);
    // Half a pixel in, so neighbours never show.
    const e = 0.5 / this.detail;
    return [(x + e) / SIZE, 1 - (y + h - e) / SIZE, (x + w - e) / SIZE, 1 - (y + e) / SIZE];
  }
}

function write(pen: Pen, text: string, x: number, y: number, font: string, ink: string, align: CanvasTextAlign = "center", wide?: number): void {
  Object.assign(pen, { font, fillStyle: ink, textAlign: align, textBaseline: "middle" });
  pen.fillText(text, x, y, wide);
}

function poster(p: Pen, [title, text, back, ink]: (typeof CLUBS)[number], i: number): void {
  p.fillStyle = back;
  p.fillRect(0, 0, 220, 300);
  p.fillStyle = p.strokeStyle = ink;
  p.lineWidth = 6;
  // A simple picture made of shapes, different for each club.
  const [x, y] = [110, 178];
  p.globalAlpha = 0.9;
  for (let k = 0; k < 5; k++) {
    p.beginPath();
    if (i % 4 === 0) p.arc(x + (k - 2) * 34, y + Math.sin(k * 2 + i) * 20, 7 + ((k * 7 + i) % 14), 0, 7);
    else if (i % 4 === 1) p.rect(28 + k * 34, y - 26 + ((k * 13 + i * 5) % 30), 26, 26);
    else if (i % 4 === 2) p.arc(x, y + 34, 14 + k * 15, Math.PI, 0);
    else p.moveTo(24 + k * 36, y + 34), p.lineTo(42 + k * 36, y - 36 + ((k * 17 + i) % 28)), p.lineTo(60 + k * 36, y + 34);
    if (i % 4 === 2) p.stroke();
    else p.fill();
  }
  p.globalAlpha = 1;
  title.split("\n").forEach((line, k) => write(p, line, 110, 40 + k * 32, `800 30px ${SANS}`, ink, "center", 200));
  text.split("\n").forEach((line, k) => write(p, line, 110, 244 + k * 24, `500 19px ${SANS}`, ink, "center", 200));
}

function menu(p: Pen, [name, dishes, back, ink]: (typeof FOOD)[number]): void {
  p.fillStyle = back;
  p.fillRect(0, 0, 640, 150);
  write(p, name, 320, 58, `800 58px ${SANS}`, ink, "center", 600);
  write(p, dishes, 320, 117, `500 26px ${SANS}`, ink, "center", 600);
}

function machine(p: Pen, back: string): void {
  p.fillStyle = back;
  p.fillRect(0, 0, 260, 420);
  p.fillStyle = "#e9f1f5";
  p.fillRect(16, 20, 170, 330);
  const colours = ["#d8452e", "#2f7dc0", "#f0b429", "#3b9a5b", "#7d4a9a", "#e8e2d2", "#33302e"];
  for (let r = 0; r < 6; r++) {
    p.fillStyle = "#9fb0b8";
    p.fillRect(16, 68 + r * 54, 170, 5);
    for (let c = 0; c < 7; c++) {
      p.fillStyle = colours[(r * 3 + (c >> 1)) % 7]!;
      p.fillRect(22 + c * 23.5, 30 + r * 54, 18, 37);
      p.fillStyle = "rgba(255,255,255,.55)";
      p.fillRect(24 + c * 23.5, 42 + r * 54, 14, 7);
    }
  }
  p.fillStyle = "#14181b";
  p.fillRect(202, 90, 42, 120);
  p.fillRect(20, 368, 162, 34);
  p.fillStyle = "#6fe08c";
  p.fillRect(208, 98, 30, 14);
}

function screen(p: Pen, title: string, text: string): void {
  p.fillStyle = "#12324a";
  p.fillRect(0, 0, 320, 190);
  p.fillStyle = "#1d4f70";
  p.fillRect(0, 130, 320, 60);
  write(p, title, 20, 66, `800 44px ${SANS}`, "#ffffff", "left", 280);
  write(p, text, 20, 160, `500 22px ${SANS}`, "#dcecf5", "left", 280);
}

function arrow(p: Pen, degrees: number): void {
  p.fillStyle = "#20262c";
  p.fillRect(0, 0, 64, 64);
  p.translate(32, 32);
  p.rotate((degrees * Math.PI) / 180);
  Object.assign(p, { strokeStyle: "#f0b429", lineWidth: 7, lineCap: "round", lineJoin: "round" });
  p.beginPath();
  p.moveTo(-18, 0);
  p.lineTo(18, 0);
  p.moveTo(4, -14);
  p.lineTo(18, 0);
  p.lineTo(4, 14);
  p.stroke();
}

/** The green sign over exits, as usual in Canada: a person running to a door. */
function exit(p: Pen): void {
  p.fillStyle = "#0f8a4c";
  p.fillRect(0, 0, 200, 90);
  p.fillStyle = "#f4fff8";
  p.fillRect(130, 12, 42, 66);
  p.fillStyle = "#0f8a4c";
  p.fillRect(138, 20, 26, 58);
  Object.assign(p, { strokeStyle: "#f4fff8", fillStyle: "#f4fff8", lineWidth: 9, lineCap: "round", lineJoin: "round" });
  p.beginPath();
  p.arc(92, 19, 8, 0, 7);
  p.fill();
  p.beginPath();
  for (const [x, y] of [[84, 32], [74, 54], [88, 62], [82, 78]] as const) p.lineTo(x, y);
  p.moveTo(74, 54);
  p.lineTo(60, 70);
  p.lineTo(46, 68);
  p.moveTo(84, 34);
  p.lineTo(104, 46);
  p.moveTo(82, 34);
  p.lineTo(64, 40);
  p.stroke();
}

function plate(p: Pen, text: string): void {
  p.fillStyle = "#e9e6dd";
  p.fillRect(0, 0, 90, 44);
  write(p, text, 45, 24, `700 28px ${SANS}`, "#23282d");
}

/** Our own frog for the Social Sciences stairs, in thick wall paint. */
function frog(p: Pen): void {
  p.fillStyle = "#ddd6c2";
  p.fillRect(0, 0, 420, 420);
  const blob = (colour: string, x: number, y: number, w: number, h: number, turn = 0) => {
    p.fillStyle = colour;
    p.beginPath();
    p.ellipse(x, y, w, h, turn, 0, 7);
    p.fill();
  };
  blob("#3f8f4a", 120, 300, 70, 40, 0.5);
  blob("#3f8f4a", 300, 300, 70, 40, -0.5);
  blob("#54a85c", 210, 255, 105, 92);
  blob("#cfe2a0", 210, 285, 66, 56);
  blob("#54a85c", 210, 160, 92, 62);
  blob("#54a85c", 150, 108, 30, 30);
  blob("#54a85c", 270, 108, 30, 30);
  blob("#fbf7e6", 150, 106, 20, 20);
  blob("#fbf7e6", 270, 106, 20, 20);
  blob("#1f1f1f", 154, 108, 9, 12);
  blob("#1f1f1f", 266, 108, 9, 12);
  Object.assign(p, { strokeStyle: "#245c2e", lineWidth: 6, lineCap: "round" });
  p.beginPath();
  p.arc(210, 150, 56, 0.35, Math.PI - 0.35);
  p.stroke();
  // Boots and a scarf: it lives in Calgary.
  p.fillStyle = "#b3262e";
  p.fillRect(130, 204, 160, 22);
  p.fillRect(262, 214, 26, 70);
  p.fillStyle = "#33302e";
  p.fillRect(120, 336, 62, 34);
  p.fillRect(238, 336, 62, 34);
}

/** A wall painting: prairie, foothills and mountains in flat colours. */
function mountains(p: Pen): void {
  const land = (colour: string, points: number[]) => {
    p.fillStyle = colour;
    p.beginPath();
    p.moveTo(0, 300);
    points.forEach((y, i) => p.lineTo((i * 760) / (points.length - 1), y));
    p.lineTo(760, 300);
    p.fill();
  };
  p.fillStyle = "#f0b27a";
  p.fillRect(0, 0, 760, 300);
  p.fillStyle = "#f7e2b5";
  p.beginPath();
  p.arc(560, 96, 44, 0, 7);
  p.fill();
  land("#7d8fa6", [170, 90, 140, 60, 130, 84, 160, 70, 120, 150]);
  land("#4f6d7a", [200, 160, 190, 150, 176, 158, 190, 170, 200]);
  land("#5c7f56", [230, 214, 226, 208, 222, 214, 232]);
  land("#d9a441", [262, 254, 266, 258, 264]);
}
