/**
 * Draws the evening: the campus from day to night behind the question, and the windows after an answer. All of it is our own pictures,
 * laid over each other by the graphics chip in one go, so nothing has to be blurred, and a weak laptop keeps up.
 */
import { TABLE, type Window } from "./windows";

/** Pictures from one place in the same direction. `near` shows the part `region` of the others, larger. */
export interface Pictures {
  day: Blob; gold: Blob; dusk: Blob; farDark: Blob; farLit: Blob; nearDark: Blob; nearLit: Blob; farRooms: Blob; nearRooms: Blob;
  windows: Window[];
  /** Left, top, width and height as shares of the far picture: what the near one shows, and where the tower stands. */
  region: readonly number[];
  tower: readonly number[];
}
/** The part of the screen that no words cover, as shares: left, top, width, height. */
export type Free = readonly [number, number, number, number];
export interface Scene {
  /** 0 day, 1 gold, 2 dusk. */
  evening: number;
  /** Over it, 0 to 1: the night, with the windows as the table says. */
  night: number;
  /** One point for each window, as `lamps` fills it. */
  lamps: Uint8Array | null;
  /** 0 close to the tower, 1 the whole campus. */
  back: number;
  /** 0: the tower is in the middle of the free part, 1: your window. */
  focus: number;
  /** On a phone held upright, 1 brings the tower up into the free part above the words; 0 keeps the whole sky. */
  lift: number;
  /** How quiet the far city is, 0 to 1. */
  hush: number;
  /** The gem's morning, 0 to 1. */
  dawn: number;
  /** Light around your window, and its rays, 0 to 1. */
  glow: number;
  star: number;
  /** How far the light of the gem has run from your window, on a picture 16 wide and 9 high. 0: it does not run. */
  ring: number;
  yours: number;
  /** Lanterns that rise from the windows: how long they have been on their way in seconds, below 0 none. */
  lanterns: number;
  free: Free;
}

const FAN = `#version 300 es
in vec2 p; out vec2 v;
void main() { v = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0, 1); }`;
const PAINT = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D one, two, farDark, farLit, nearDark, nearLit, farRooms, nearRooms, table, dusk;
uniform vec4 box, region;
uniform vec2 size, yours, mine;
uniform float ring, blend, day, night, hush, dawn, glow, star, close, unit;
const vec3 WARM = vec3(1.95, 1.34, .68), MINE = vec3(3.1, 1.85, .52), COLD = vec3(.4, .86, 1.95);
vec4 lampOf(vec4 id) { int n = int(id.r * 255. + .5) + 256 * int(id.g * 255. + .5); return texelFetch(table, ivec2(n % ${TABLE}, n / ${TABLE}), 0); }
void main() {
  vec2 uv = box.xy + v * box.zw, f = uv;
  vec3 c = mix(texture(one, f).rgb, texture(two, f).rgb, blend);
  // The clear air of the prairie: a little more colour and depth than the camera of the site gives.
  c = clamp(mix(vec3(dot(c, vec3(.3, .59, .11))), c, 1.42), 0., 1.);
  // From the horizon down there is more of it by day, because the ground of the words lies over the campus like haze.
  float near = day * smoothstep(.33, .42, uv.y);
  c = min(mix(c, c * c * (3. - 2. * c), .34 + .4 * near) * (1. + .22 * near), 1.);
  if (night > 0.) {
    vec3 dark = texture(farDark, f).rgb, lit = texture(farLit, f).rgb;
    vec4 s = lampOf(texture(farRooms, f));
    vec2 n = (uv - region.xy) / region.zw, rim = smoothstep(vec2(0), vec2(.05), n) * smoothstep(vec2(0), vec2(.05), 1. - n);
    float w = rim.x * rim.y * close;
    if (w > 0.) {
      dark = mix(dark, texture(nearDark, n).rgb, w); lit = mix(lit, texture(nearLit, n).rgb, w);
      if (w > .5) s = lampOf(texture(nearRooms, n));
    }
    // Around a lit window the air glows a little: the same light once more, from a much smaller copy of the picture.
    vec3 light = max(lit - dark, 0.) + .32 * max(mix(textureLod(farLit, f, 3.).rgb - textureLod(farDark, f, 3.).rgb, textureLod(nearLit, n, 4.5).rgb - textureLod(nearDark, n, 4.5).rgb, w), 0.);
    float high = max(dark.r, max(dark.g, dark.b)), quiet = mix(.45, 1., hush) * smoothstep(.2, .5, high);
    dark = mix(dark, dark * .24 / max(high, .24), quiet);
    // The quieter the campus, the more one sees of the moon: snow, edges and mountains stay, only the lamps are gone.
    dark = pow(dark, vec3(mix(.94, .73, hush))) * mix(vec3(.9, .97, 1.12), vec3(.62, .82, 1.16), hush);
    // With the lamps of the city out, the stars come out.
    vec2 grid = uv * vec2(16, 9) * 11., cell = floor(grid), spot = fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453);
    float shine = fract(spot.x * 91.7 + spot.y * 37.3);
    dark += vec3(.82, .9, 1.) * hush * (1. - dawn) * step(.72, shine) * (shine - .62) * 2.2 * smoothstep(.31, .1, uv.y) * smoothstep(.3, .12, dark.g) * smoothstep(1.35 * unit / size.y * 9. * 11. * box.w * .32, 0., length(grid - cell - .15 - spot * .7));
    vec3 warm = mix(WARM, vec3(2.1, 1.3, .55), dawn);
    vec3 night_ = dark + light * s.r * mix(mix(warm, MINE, s.g * glow), COLD, s.b);
    if (dawn > 0.) {
      // The morning comes up behind the mountains and spreads from there.
      float sky = 1. - smoothstep(.0, .42, abs(uv.y - .34)), rise = clamp(dawn * 1.6 - abs(uv.y - .36) * 1.4, 0., 1.);
      vec3 morning = texture(dusk, f).rgb; morning *= morning * vec3(1.25, .62, .3);
      night_ = 1. - (1. - night_) * (1. - morning * rise * (.5 + .35 * sky));
      night_ += vec3(.34, .13, .02) * rise * exp(-pow((uv.y - .345) / .06, 2.)) * (.7 + .3 * sin(uv.x * 9.));
    }
    if (ring > 0.) {
      vec2 way = (uv - mine) * vec2(16, 9); float front = (length(way) - ring) / (.25 + .16 * ring);
      night_ += (light * 1.4 + dark * .8 + .015) * vec3(1.5, .85, .3) * exp(-front * front) * smoothstep(.335, .37, uv.y) * (size.x > size.y ? mix(.15, 1., smoothstep(.3, .52, v.x)) : 1.); // Behind the words it runs more quietly.
    }
    if (star > 0. && dawn < .5) {
      // What one lamp does in a dark place: the panes beside it, and the snow below the tower.
      vec2 way = (uv - mine) * vec2(16, 9), pool = (uv - vec2(mine.x + .012, .655)) / vec2(.085, .028);
      night_ += (dark * 2.6 + .012) * vec3(1.5, .82, .26) * star * (1. - dawn) * (exp(-dot(way, way) * 3.2) + .75 * exp(-dot(pool, pool)));
    }
    if (glow > 0.) {
      vec2 d = (v - yours) * size; float r = length(d);
      night_ += vec3(1., .66, .22) * glow * (.45 * exp(-r * r / (unit * unit * 6.)) + .24 * exp(-r / (unit * 13.)));
      if (star > 0.) {
        float ray = 0., turn = .3927;
        for (int k = 0; k < 4; k++) { float a = float(k) * .7854 + .12; vec2 e = vec2(cos(a), sin(a)); float along = abs(dot(d, e)), off = abs(dot(d, vec2(-e.y, e.x))), len = unit * (k % 2 == 0 ? 74. : 31.) * star;
          ray += exp(-off * off / (unit * unit * .13)) * pow(max(0., 1. - along / max(len, 1.)), 2.); }
        night_ += vec3(1., .8, .46) * ray * star;
      }
    }
    c = mix(c, night_, night);
  }
  o = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255., 1);
}`;
const RISE = `#version 300 es
in vec4 a; out float k;
uniform vec4 box; uniform vec2 size; uniform float time, unit;
void main() {
  float t = time - a.z * 1.5, up = max(t, 0.);
  vec2 uv = a.xy + vec2(sin(up * 1.3 + a.w * 40.) * .006 + .010 * up * (a.w - .5), -.036 * up - .012 * up * a.w);
  vec2 q = (uv - box.xy) / box.zw;
  k = t < 0. ? 0. : smoothstep(0., .4, t) * (1. - smoothstep(2.6, 4.2 + a.w, t)) * (.75 + .25 * sin(t * 5. + a.w * 60.));
  if (size.x > size.y) k *= mix(.18, 1., max(smoothstep(.3, .48, q.x), smoothstep(.44, .36, q.y)));
  gl_Position = vec4(q.x * 2. - 1., 1. - q.y * 2., 0, 1);
  gl_PointSize = unit * (1.6 + 2.2 * a.w);
}`;
const LANTERN = `#version 300 es
precision mediump float; in float k; out vec4 o;
void main() { float r = length(gl_PointCoord - .5) * 2.; float core = smoothstep(.42, .1, r), halo = pow(max(0., 1. - r), 2.) * .5; o = vec4(vec3(1., .74, .34) * (core + halo) * k, 0); }`;
const SLOTS = ["day", "gold", "dusk", "farDark", "farLit", "nearDark", "nearLit", "farRooms", "nearRooms"] as const;

export interface Stage { draw(scene: Scene): void; /** `share` below 1 draws fewer points, for a graphics chip that cannot keep up. */ resize(share?: number): void; /** Where a window is on the screen now, in shares. */ find(window: number, scene: Scene): [number, number]; free(): void }

/** What of the far picture fills the screen: left, top, width, height. */
export function boxFor(width: number, height: number, { free: [x, y, w, h], back, focus, lift }: Pick<Scene, "free" | "back" | "focus" | "lift">, tower: readonly number[], yours: readonly number[] = tower): [number, number, number, number] {
  const [tx, ty, tw, th] = tower as [number, number, number, number], ratio = (width / height) * (9 / 16);
  const [cx, cy] = [tx + tw / 2 + (yours[0]! - tx - tw / 2) * focus, ty + th / 2 + (yours[1]! - ty - th / 2) * focus];
  // The picture is as high as an upright phone. Only when less of it is shown can the tower go up, away from the words.
  const upright = ratio < 0.6, reach = Math.min(1, 1 / ratio), most = upright ? reach + (Math.min(reach, (1 - cy) / (1 - y - h / 2)) - reach) * lift : reach;
  const close = Math.min(most, upright ? Math.max(most * 0.72, tw / (w * ratio)) : Math.max((th * 1.12) / h, (tw * 1.25) / (w * ratio)));
  const high = close * (most / close) ** back, wide = high * ratio;
  const fit = (value: number, size: number) => Math.max(0, Math.min(1 - size, value));
  return [fit(cx - (x + w / 2) * wide, wide), fit(cy - (y + h / 2) * high, high), wide, high];
}

/** So many points a canvas draws. More than the pictures have would only cost time. */
export function fitted({ clientWidth, clientHeight }: HTMLCanvasElement, share: number): [number, number] {
  const w = clientWidth || 1, h = clientHeight || 1, scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.7e6 / (w * h))) * share;
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}

export async function createStage(canvas: HTMLCanvasElement, pictures: Pictures): Promise<Stage> {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: false });
  if (!gl) throw new Error("no webgl2");
  const make = (vertex: string, fragment: string) => {
    const program = gl.createProgram()!;
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, code); gl.compileShader(shader); gl.attachShader(program, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
    }
    gl.linkProgram(program);
    const names = new Map<string, WebGLUniformLocation | null>();
    return { program, of: (name: string) => { if (!names.has(name)) names.set(name, gl.getUniformLocation(program, name)); return names.get(name)!; } };
  };
  const paint = make(FAN, PAINT), rise = make(RISE, LANTERN);
  // Always the whole picture: a phone is turned and a window is widened, and then a part of it would end in the middle of the page.
  const textures = await Promise.all(SLOTS.map(async (name, slot) => {
    const rooms = name.endsWith("Rooms");
    const options: ImageBitmapOptions = { colorSpaceConversion: rooms ? "none" : "default", premultiplyAlpha: "none" };
    const image = await createImageBitmap(pictures[name], options);
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + slot); gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, image);
    image.close();
    const filter = rooms ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, slot > 2 && !rooms ? gl.LINEAR_MIPMAP_LINEAR : filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    if (slot > 2 && !rooms) gl.generateMipmap(gl.TEXTURE_2D);
    return texture;
  }));
  const table = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + SLOTS.length); gl.bindTexture(gl.TEXTURE_2D, table);
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, TABLE, TABLE, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(TABLE * TABLE * 4));

  const sheet = (data: Float32Array<ArrayBuffer>, program: WebGLProgram, name: string, count: number) => {
    const shape = gl.createVertexArray(), place = gl.getAttribLocation(program, name);
    gl.bindVertexArray(shape); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(place); gl.vertexAttribPointer(place, count, gl.FLOAT, false, 0, 0);
    return shape;
  };
  const whole = sheet(new Float32Array([0, 0, 2, 0, 0, 2]), paint.program, "p", 2);
  const { windows, region, tower } = pictures;
  const from = windows.map((_, i) => i).filter((i) => i && windows[i]![2] > 60), many = 260;
  const lanterns = sheet(new Float32Array(Array.from({ length: many }, (_, i) => {
    const one = windows[from[(i * 7919) % from.length]!]!;
    return [one[0], one[1], ((i * 0.61803) % 1), ((i * 0.75488) % 1)];
  }).flat()), rise.program, "a", 4);

  gl.useProgram(paint.program);
  for (const [name, slot] of [["farDark", 3], ["farLit", 4], ["nearDark", 5], ["nearLit", 6], ["farRooms", 7], ["nearRooms", 8], ["table", 9], ["dusk", 2]] as const) gl.uniform1i(paint.of(name), slot);
  gl.uniform4fv(paint.of("region"), region as number[]);

  let less = 1;
  const resize = (share = less) => {
    less = share;
    [canvas.width, canvas.height] = fitted(canvas, less);
  };
  const boxOf = (scene: Scene) => boxFor(canvas.width, canvas.height, scene, tower, scene.focus ? windows[scene.yours]! : tower);
  const find = (window: number, scene: Scene): [number, number] => {
    const [x, y, w, h] = boxOf(scene), one = windows[window] ?? windows[0]!;
    return [(one[0] - x) / w, (one[1] - y) / h];
  };
  resize();
  return {
    resize, find,
    draw(scene) {
      const box = boxOf(scene), evening = Math.max(0, Math.min(2, scene.evening)), step = Math.floor(evening);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.BLEND);
      gl.useProgram(paint.program); gl.bindVertexArray(whole);
      if (scene.lamps) { gl.activeTexture(gl.TEXTURE0 + SLOTS.length); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TABLE, TABLE, gl.RGBA, gl.UNSIGNED_BYTE, scene.lamps); }
      gl.uniform1i(paint.of("one"), step); gl.uniform1i(paint.of("two"), Math.min(2, step + 1));
      gl.uniform1f(paint.of("blend"), evening - step); gl.uniform1f(paint.of("day"), Math.min(1, (2 - evening) * 0.75));
      gl.uniform4fv(paint.of("box"), box);
      gl.uniform2f(paint.of("size"), canvas.width, canvas.height);
      const [x, y] = find(scene.yours, scene);
      gl.uniform2f(paint.of("yours"), x, y); gl.uniform2f(paint.of("mine"), windows[scene.yours]![0], windows[scene.yours]![1]);
      // A tenth of a window's width at any distance would be lost far away, so light around it shrinks slower than the picture.
      const unit = Math.min(canvas.width, canvas.height) * 0.0052 * (1 + 0.5 * (1 - scene.back)) * (canvas.width < canvas.height ? 1.35 : 1);
      gl.uniform1f(paint.of("unit"), unit);
      gl.uniform1f(paint.of("close"), 1);
      for (const name of ["night", "hush", "dawn", "glow", "star", "ring"] as const) gl.uniform1f(paint.of(name), scene[name]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (scene.lanterns >= 0) {
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(rise.program); gl.bindVertexArray(lanterns);
        gl.uniform4fv(rise.of("box"), box); gl.uniform1f(rise.of("time"), scene.lanterns); gl.uniform2f(rise.of("size"), canvas.width, canvas.height); gl.uniform1f(rise.of("unit"), unit * 1.7);
        gl.drawArrays(gl.POINTS, 0, many);
      }
    },
    free() { for (const texture of [...textures, table]) gl.deleteTexture(texture); gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}
