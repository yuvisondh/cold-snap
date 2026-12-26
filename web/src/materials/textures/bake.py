"""Draws every surface texture from scratch and saves it next to this file.

    uv run -q --python 3.13 --with numpy --with pillow python web/src/materials/textures/bake.py [layer ...]

Each layer repeats seamlessly and holds four grey pictures in one image (2 x 2):
brightness, slope along u, slope along v, height. Loaded by ../textures.ts.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).parent
N = 1024
QUALITY = 40
Y, X = np.mgrid[0:N, 0:N].astype(np.float32) / N  # Y is v and X is u, both 0..1


# --- Building blocks. Everything wraps around at the edges. ---

def spectrum(seed, slope, low, high=N / 2, stretch=(1, 1)):
    """Noise with a chosen mix of sizes, mean 0, spread 1. `low` and `high` are waves per tile;
    a small number in `stretch` draws the pattern out along that direction (u, v)."""
    f = np.fft.fftfreq(N, 1 / N)
    fx, fy = np.meshgrid(f / stretch[0], f / stretch[1])
    r = np.hypot(fx, fy)
    r[0, 0] = 1
    band = r ** -slope * (r >= low) * np.exp(-((r / high) ** 4))
    band[0, 0] = 0
    white = np.random.default_rng(seed).standard_normal((N, N))
    out = np.fft.ifft2(np.fft.fft2(white) * band).real
    return ((out - out.mean()) / out.std()).astype(np.float32)


def blur(a, pixels):
    f = np.fft.fftfreq(N)
    fx, fy = np.meshgrid(f, f)
    return np.fft.ifft2(np.fft.fft2(a) * np.exp(-2 * (np.pi * pixels) ** 2 * (fx**2 + fy**2))).real.astype(np.float32)


def cells(seed, nx, ny=None, warp=0.0, jitter=1.0):
    """Voronoi cells: distance to the nearest point, distance to the border, and a random number per cell."""
    ny = ny or nx
    rng = np.random.default_rng(seed)
    px, py, value = (rng.random((ny, nx)) - 0.5) * jitter + 0.5, (rng.random((ny, nx)) - 0.5) * jitter + 0.5, rng.random((ny, nx))
    x = X * nx + (spectrum(seed + 1, 1.5, 3, 40) * warp if warp else 0)
    y = Y * ny + (spectrum(seed + 2, 1.5, 3, 40) * warp if warp else 0)
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int)
    first = np.full((N, N), 9.0)
    second = np.full((N, N), 9.0)
    ident = np.zeros((N, N))
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            cx, cy = (ix + dx) % nx, (iy + dy) % ny
            d = np.hypot(ix + dx + px[cy, cx] - x, iy + dy + py[cy, cx] - y)
            near = d < first
            second = np.where(near, first, np.minimum(second, d))
            ident = np.where(near, value[cy, cx], ident)
            first = np.where(near, d, first)
    return first.astype(np.float32), (second - first).astype(np.float32), ident.astype(np.float32)


def ramp(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def unit(a):
    low, high = np.percentile(a, [0.2, 99.8])
    return np.clip((a - low) / (high - low), 0, 1)


def scramble(ident, k):
    """Another random number per cell, from the first."""
    return np.modf(np.sin(ident * 91.7 + k * 12.9) * 4375.5)[0] % 1


def wrap_draw(draw_one, items, box=N):
    """Calls draw_one(dx, dy, item) for every copy that touches the tile, in order."""
    for item in items:
        x, y, reach = item[0], item[1], item[2]
        for dx in (-box, 0, box):
            for dy in (-box, 0, box):
                if -reach < x + dx < box + reach and -reach < y + dy < box + reach:
                    draw_one(dx, dy, item)


def surface(bright, height, metres, depth):
    """`bright` multiplies the base colour (1 = unchanged). `depth` is the full height range in metres."""
    height = unit(height)
    step = metres / N
    du = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * depth / (2 * step)
    dv = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * depth / (2 * step)
    length = np.sqrt(du**2 + dv**2 + 1)
    bright = bright / bright.mean()
    return [np.clip(bright / 2, 0, 1), 0.5 - du / length / 2, 0.5 - dv / length / 2, height]


# --- Surfaces ---

def concrete():
    blotch, mottle, sand = spectrum(1, 1.6, 2, 24), spectrum(2, 1.1, 14, 120), spectrum(3, 0.2, 120)
    f1, _, ident = cells(4, 70)
    holes = ramp(0.16, 0.05, f1) * (ident > 0.86) * scramble(ident, 1)
    hair = ramp(0.02, 0.0, np.abs(spectrum(5, 1.8, 2, 60))) * ramp(0.4, 1.2, spectrum(6, 2, 1, 5))
    bright = 1 + 0.055 * blotch + 0.035 * mottle + 0.03 * sand - 0.45 * holes - 0.12 * hair
    height = 0.5 * blotch + 0.35 * mottle + 0.22 * sand - 7 * holes - 0.8 * hair
    return surface(bright, height, 2.4, 0.006)


def asphalt():
    _, edge, ident = cells(11, 150, warp=0.12)
    stone = ramp(0.04, 0.3, edge)
    _, edge2, ident2 = cells(12, 260)
    fines = ramp(0.05, 0.35, edge2)
    big = stone * (ident > 0.42)
    lost = ramp(1.1, 1.9, spectrum(13, 1, 20, 90))
    tone = 0.68 + big * (0.24 + 0.72 * scramble(ident, 1) ** 2) + (1 - big) * fines * 0.3 * ident2
    bright = tone * (1 + 0.06 * spectrum(14, 1.6, 2, 20)) * (1 - 0.45 * lost)
    height = big * (0.55 + 0.45 * ident) + (1 - big) * fines * 0.3 - 0.6 * lost + 0.03 * spectrum(15, 1.5, 2, 20)
    return surface(bright, height, 1.6, 0.006)


def gravel():
    height = 0.12 * unit(spectrum(20, 1, 20, 200))
    bright = np.full((N, N), 0.42)
    for seed, count, keep, lift in ((21, 74, 0.0, 0.25), (24, 40, 0.18, 0.5), (27, 25, 0.5, 0.72)):
        f1, edge, ident = cells(seed, count, warp=0.16)
        shape = np.sqrt(ramp(0.03, 0.62, edge)) * (ident > keep)
        # Broken stone has flat faces: tilt every stone its own way.
        tilt = (scramble(ident, 2) - 0.5) * np.sin(X * 2 * np.pi * count / 3 + ident * 40) + (scramble(ident, 3) - 0.5) * np.sin(Y * 2 * np.pi * count / 3 + ident * 60)
        top = lift * (shape > 0) + shape * (0.32 + 0.12 * tilt)
        tone = (0.72 + 0.62 * scramble(ident, 1)) * (0.45 + 0.6 * shape) * (1 + 0.09 * spectrum(seed + 5, 1.0, 30, 300))
        above = (top > height) & (shape > 0.12)
        height, bright = np.where(above, top, height), np.where(above, tone, bright * 0.97)
    return surface(bright, height, 1.0, 0.022)


def turf():
    size = N * 2
    tone, tall = Image.new("L", (size, size), 26), Image.new("L", (size, size), 8)
    paint_tone, paint_tall = ImageDraw.Draw(tone), ImageDraw.Draw(tall)
    rng = np.random.default_rng(31)
    clump = blur(rng.standard_normal((N, N)), 36)
    clump /= clump.std()
    total = 30000
    blades = []
    for i in range(total):
        x, y = rng.random(2) * size
        level = i / total
        lean = clump[int(y / 2) % N, int(x / 2) % N]
        angle = 6.28 * rng.random() if rng.random() < 0.55 else lean * 2.2 + rng.normal() * 0.5
        blades.append((x, y, 180, angle, rng.uniform(45, 125) * (0.8 + 0.2 * level), rng.normal() * 0.55, level, rng.normal()))

    def one(dx, dy, blade):
        x, y, _, angle, length, bend, level, luck = blade
        points = [(x + dx, y + dy)]
        for k in range(1, 6):
            a = angle + bend * k / 5
            points.append((points[-1][0] + np.cos(a) * length / 5, points[-1][1] + np.sin(a) * length / 5))
        for k in range(5):
            t = k / 4
            light = (55 + 120 * level + 18 * luck) * (0.62 + 0.45 * t)
            width = max(2, round(6.5 * (1 - 0.62 * t)))
            paint_tone.line([points[k], points[k + 1]], fill=int(np.clip(light, 8, 250)), width=width)
            paint_tall.line([points[k], points[k + 1]], fill=int(np.clip(40 + 170 * level + 40 * np.sin(t * 2.6), 0, 255)), width=width)

    wrap_draw(one, blades, size)
    tone, tall = (np.asarray(im.resize((N, N), Image.BOX), np.float32) / 255 for im in (tone, tall))
    bright = tone * (1 + 0.1 * spectrum(33, 1.5, 2, 20)) * (0.8 + 0.4 * ramp(-0.12, 0.16, tall - blur(tall, 9)))
    return surface(bright, tall, 1.6, 0.03)


def soil():
    clod = np.abs(spectrum(41, 1.5, 5, 200))
    _, edge, ident = cells(42, 90, warp=0.3)
    crumb = ramp(0.0, 0.5, edge) * ident
    bright = 1 + 0.1 * spectrum(43, 1.4, 2, 90) - 0.12 * clod + 0.28 * crumb * (ident > 0.7) + 0.06 * spectrum(44, 0.2, 150)
    height = 0.9 * spectrum(45, 1.7, 3, 60) + 0.8 * crumb - 0.7 * clod + 0.2 * spectrum(46, 0.6, 60)
    straw = Image.new("L", (N, N), 0)
    pen = ImageDraw.Draw(straw)
    rng = np.random.default_rng(47)

    def one(dx, dy, item):
        x, y, _, a, length, light = item
        pen.line([(x + dx, y + dy), (x + dx + np.cos(a) * length, y + dy + np.sin(a) * length)], fill=int(light), width=2)

    wrap_draw(one, [(*(rng.random(2) * N), 80, rng.random() * 6.28, rng.uniform(12, 70), rng.uniform(90, 255)) for _ in range(900)])
    straw = np.asarray(straw, np.float32) / 255
    return surface(bright + 0.75 * straw, height + 1.4 * straw, 1.6, 0.02)


def units(columns, rows, gap, seed, metres, wobble=0.0):
    """Running bond: distance in metres to the nearest joint, and random numbers per unit."""
    warp_x, warp_y = spectrum(seed, 1.2, 10, 200) * wobble / metres, spectrum(seed + 1, 1.2, 10, 200) * wobble / metres
    y = (Y + warp_y) * rows
    row = np.floor(y).astype(int)
    x = (X + warp_x) * columns + 0.5 * (row % 2)
    column = np.floor(x).astype(int)
    fx, fy = x - column, y - row
    dx, dy = np.minimum(fx, 1 - fx) * metres / columns, np.minimum(fy, 1 - fy) * metres / rows
    table = np.random.default_rng(seed + 2).random((4, rows, columns)).astype(np.float32)
    # Rounded corners: treat the last bit near both joints as a circle.
    r = 0.004
    inside = np.where((dx < gap / 2 + r) & (dy < gap / 2 + r), r - np.hypot(gap / 2 + r - dx, gap / 2 + r - dy), np.minimum(dx, dy) - gap / 2)
    return inside, table[:, row % rows, column % columns], fx - 0.5, fy - 0.5


def brick():
    metres = 0.8128
    inside, luck, fx, fy = units(4, 12, 0.010, 51, metres, wobble=0.0006)
    face = ramp(-0.0005, 0.0022, inside)
    grain, pit = spectrum(54, 0.7, 40, 400), ramp(1.7, 2.6, spectrum(55, 0.9, 30, 200))
    drag = spectrum(56, 0.9, 12, 300, (0.12, 1))
    sand = spectrum(57, 0.3, 120)
    fired = (0.78 + 0.44 * luck[0]) * (1 - 0.3 * (luck[1] > 0.88)) * (1 + 0.1 * ramp(-0.4, 0.5, fx * (luck[2] - 0.5)))
    clay = fired * (1 + 0.05 * grain + 0.05 * drag - 0.35 * pit + 0.05 * spectrum(58, 1.6, 3, 40))
    mortar = 1.0 + 0.07 * sand + 0.06 * spectrum(59, 1.4, 4, 60)
    bright = mortar * (1 - face) + clay * face
    top = 0.8 + 0.1 * (luck[3] - 0.5) + 0.02 * grain + 0.025 * drag - 0.16 * pit + 0.12 * (fy * (luck[1] - 0.5) + fx * (luck[2] - 0.5))
    height = (0.16 + 0.03 * sand) * (1 - face) + top * face
    height[0, 0], height[0, 1] = 0, 1.02
    return surface(bright, height, metres, 0.009)


def paver():
    metres = 1.6
    inside, luck, fx, fy = units(8, 16, 0.004, 61, metres, wobble=0.0005)
    face = ramp(-0.0008, 0.005, inside)
    joint = ramp(0.0006, -0.0006, inside)
    grain, sand = spectrum(64, 0.5, 60), spectrum(65, 0.2, 160)
    worn = spectrum(66, 1.5, 2, 30)
    slab = (0.86 + 0.28 * luck[0]) * (1 + 0.045 * grain + 0.035 * sand + 0.05 * worn)
    chip = ramp(1.2, 1.9, spectrum(67, 1.1, 20, 160)) * ramp(0.016, 0.004, inside)
    bright = slab * (1 - 0.62 * joint) * (0.86 + 0.14 * face) * (1 - 0.16 * chip)
    tilt = 0.3 * (fx * (luck[1] - 0.5) + fy * (luck[2] - 0.5)) + 0.16 * (luck[3] - 0.5)
    height = face * (0.8 + tilt + 0.012 * grain + 0.008 * sand - 0.3 * chip) + 0.05 * joint * sand
    return surface(bright, height, metres, 0.009)


def stone():
    ridge = 1 - np.abs(spectrum(71, 1.7, 2, 200, (0.45, 1)))
    split = spectrum(72, 1.35, 4, 260, (0.6, 1))
    facets = np.round(unit(spectrum(73, 1.9, 2, 40)) * 9) / 9
    bright = 1 + 0.07 * split + 0.05 * spectrum(74, 1.6, 2, 14, (0.3, 1)) + 0.04 * spectrum(75, 0.3, 100)
    return surface(bright, 0.6 * ridge + 0.5 * split + 2.6 * blur(facets, 1.6), 2.0, 0.03)


def wood():
    boards = 8
    y = Y * boards
    row = np.floor(y).astype(int)
    fy = y - row
    luck = np.random.default_rng(81).random((3, boards)).astype(np.float32)[:, row]
    grain = spectrum(82, 0.8, 6, 480, (0.05, 1))
    wave = spectrum(83, 1.8, 1, 14, (0.35, 1))
    rings = np.sin((fy * (5 + 7 * luck[0]) + wave * 0.42 + luck[1] * 9) * 6.283)
    check = ramp(2.0, 3.0, spectrum(84, 0.7, 10, 480, (0.03, 1)))
    gap = ramp(0.030, 0.012, np.minimum(fy, 1 - fy))
    bright = (0.86 + 0.28 * luck[2]) * (1 + 0.075 * rings + 0.07 * grain - 0.35 * check) * (1 - 0.75 * gap)
    return surface(bright, 1 + 0.05 * rings + 0.05 * grain - 0.35 * check - 1.1 * gap, 1.0, 0.007)


def bark():
    # Long ridges that split and join again, broken across into plates.
    furrow = np.abs(spectrum(91, 1.5, 7, 60, (1, 0.2)) + 0.25 * spectrum(92, 1.2, 12, 120, (1, 0.4)))
    _, edge, ident = cells(94, 17, 6, warp=0.45)
    plate = ramp(0.03, 0.75, furrow) * (0.45 + 0.55 * ramp(0.02, 0.2, edge))
    fibre = spectrum(97, 0.9, 8, 400, (1, 0.12))
    bright = 0.4 + 0.75 * plate + 0.1 * fibre * (0.4 + plate) + 0.2 * (ident - 0.5) * plate + 0.05 * spectrum(98, 0.3, 80)
    return surface(np.clip(bright, 0.12, 2), plate * (0.8 + 0.2 * ident) + 0.06 * fibre, 1.0, 0.03)


def snow():
    drift = spectrum(101, 2.1, 2, 60, (1, 0.5))
    ripple = spectrum(102, 1.7, 7, 70, (1, 0.35))
    crust = ramp(0.2, 1.3, spectrum(103, 1.6, 4, 60)) * spectrum(104, 0.9, 40, 300)
    grain = spectrum(105, 0.1, 200)
    bright = 1 + 0.012 * drift + 0.012 * ripple + 0.05 * grain
    return surface(bright, 1.0 * drift + 0.42 * ripple + 0.06 * crust + 0.05 * grain, 2.0, 0.035)


def metal():
    scratch = Image.new("L", (N, N), 0)
    pen = ImageDraw.Draw(scratch)
    rng = np.random.default_rng(111)

    def one(dx, dy, item):
        x, y, _, a, length, light = item
        pen.line([(x + dx, y + dy), (x + dx + np.cos(a) * length, y + dy + np.sin(a) * length)], fill=int(light), width=1)

    wrap_draw(one, [(*(rng.random(2) * N), 200, rng.normal(1.57, 0.7), rng.exponential(38) + 5, rng.uniform(30, 255)) for _ in range(420)])
    scratch = np.asarray(scratch, np.float32) / 255
    smudge = spectrum(112, 1.7, 2, 60)
    run = spectrum(113, 1.3, 4, 200, (1, 0.07))
    dent = spectrum(114, 2.4, 1, 9)
    speck = ramp(2.3, 3.0, spectrum(115, 0.7, 40, 300))
    bright = 1 + 0.03 * smudge + 0.03 * run + 0.12 * scratch - 0.2 * speck
    return surface(bright, 1.0 * dent + 0.04 * smudge - 0.18 * scratch + 0.12 * speck, 1.0, 0.0045)


def fabric():
    threads = 120
    slub_x, slub_y = spectrum(121, 1.1, 2, 200, (0.06, 1)), spectrum(122, 1.1, 2, 200, (1, 0.06))
    u, v = X * threads + 0.06 * slub_y, Y * threads + 0.06 * slub_x
    over = (np.floor(u) + np.floor(v)) % 4 < 2  # twill: each thread passes over two, under two
    warp, weft = np.sin(np.pi * (u % 1)) ** 0.7, np.sin(np.pi * (v % 1)) ** 0.7
    height = np.where(over, 0.55 + 0.45 * warp, 0.25 + 0.45 * weft)
    fuzz = spectrum(123, 0.7, 40, 500)
    bright = (0.6 + 0.5 * height) * (1 + 0.06 * np.where(over, slub_y, slub_x) + 0.05 * fuzz + 0.05 * spectrum(124, 1.6, 2, 20))
    return surface(bright, height + 0.05 * fuzz, 0.25, 0.0009)


def masks():
    """Not a surface: crazed asphalt, long sealed cracks, ice fractures, long open cracks."""
    _, edge, _ = cells(131, 40, warp=0.5)
    fatigue = ramp(0.05, 0.012, edge) * ramp(0.1, 1.1, spectrum(134, 1.8, 1, 8))

    def lines(seed, count, sway, jag):
        """Distance in pixels to cracks that run nearly straight along or across, wander, and stop."""
        luck = np.random.default_rng(seed)
        best = np.full((N, N), 1e3)
        along = np.arange(N)
        for i in range(count):
            waves = np.arange(1, 90)
            strength = luck.normal(size=89) * np.where(waves < 6, sway / waves, jag / waves ** 0.7)
            path = (strength[:, None] * np.sin(2 * np.pi * (waves[:, None] * along / N + luck.random(89)[:, None]))).sum(0)
            place = (i // 2 + luck.uniform(0.2, 0.8)) * N / ((count + 1) // 2)
            off = np.abs((along[:, None] - place - path[None, :] + N / 2) % N - N / 2)
            off = off / np.hypot(1, np.gradient(path))[None, :]
            gone = np.abs((along - luck.random() * N + N / 2) % N - N / 2) / N
            off = off + 60 * np.clip(gone - luck.uniform(0.28, 0.48), 0, 1)[None, :] * N / 40
            best = np.minimum(best, off if i % 2 else off.T)
        return best

    split = ramp(1.7, 0.6, lines(136, 7, 38, 5) + 0.4 * spectrum(146, 1.0, 20, 300))
    sealed = ramp(5.4, 4.2, lines(135, 5, 46, 3.2) + 1.1 * spectrum(145, 1.0, 20, 200))
    _, f_edge, f_id = cells(138, 7, warp=0.16)
    _, f_edge2, _ = cells(139, 19, warp=0.14)
    fracture = np.maximum(ramp(0.03, 0.0, f_edge), 0.6 * ramp(0.03, 0.0, f_edge2) * (f_id > 0.5))
    bubble, _, b_id = cells(140, 90)
    fracture = np.maximum(fracture, 0.7 * ramp(0.2, 0.12, bubble) * (b_id > 0.9))
    return [fatigue, sealed, fracture, split]


def noise():
    """Not a surface: four soft patterns used for variation at every size."""
    streak = 0.75 * spectrum(153, 1.0, 5, 160, (1, 0.05)) + 0.5 * spectrum(154, 1.5, 3, 30, (1, 0.3))
    parts = spectrum(151, 1.75, 3, 200), spectrum(152, 1.55, 6, 300), streak, spectrum(155, 0.35, 60, 460)
    return [np.clip(0.5 + p / 5.2, 0, 1) for p in parts]


# Order here is the layer number used by ../textures.ts.
LAYERS = [concrete, asphalt, gravel, turf, soil, brick, paver, stone, wood, bark, snow, metal, fabric, masks, noise]


# --- Leaves: one picture with 4 x 2 kinds of sprig, stem at the bottom centre of each cell. ---

CELL = 1024  # drawn at twice the final size


class Sprig:
    """Draws one cell in four planes: brightness, leaf (bright) or twig (dark), thickness, coverage."""

    def __init__(self, seed):
        self.rng = np.random.default_rng(seed)
        self.planes = [Image.new("L", (CELL, CELL), v) for v in (110, 128, 128, 0)]
        self.pens = [ImageDraw.Draw(p) for p in self.planes]

    def shape(self, points, values):
        flat = [(float(x), float(CELL - y)) for x, y in points]
        for pen, value in zip(self.pens, (*values, 255)):
            pen.polygon(flat, fill=int(np.clip(value, 0, 255)))

    def line(self, a, b, width, values):
        for pen, value in zip(self.pens, (*values, 255)):
            pen.line([(a[0], CELL - a[1]), (b[0], CELL - b[1])], fill=int(np.clip(value, 0, 255)), width=max(1, round(width)))

    def twig(self, start, angle, length, width, curve=0.0, steps=14):
        points, a, p = [np.array(start, float)], angle, np.array(start, float)
        for i in range(steps):
            a += curve / steps + self.rng.normal() * 0.035
            p = p + np.array([np.cos(a), np.sin(a)]) * length / steps
            w = width * (1 - 0.75 * (i + 1) / steps)
            self.line(points[-1], p, w, (105 + self.rng.normal() * 12, 10, 235))
            points.append(p)
        return points, a

    def leaf(self, base, angle, length, width, outline, serrate=0.0, depth=1.0):
        """`outline(t)` is the half width, 0..1, along the leaf. Seen at a random tilt."""
        rng = self.rng
        width *= rng.uniform(0.55, 1.0)
        length *= rng.uniform(0.72, 1.0)
        t = np.linspace(0, 1, 26)
        half = np.array([outline(v) for v in t]) * width * (1 + serrate * np.where(np.arange(26) % 2, 1, -1))
        bend = rng.normal() * 0.22
        axis = angle + bend * t
        mid = np.array(base) + np.cumsum(np.c_[np.cos(axis), np.sin(axis)] * length / 25, 0)
        side = np.c_[-np.sin(axis), np.cos(axis)]
        hue, tone = rng.uniform(90, 250), (128 + rng.normal() * 14) * depth
        fold = rng.uniform(-0.16, 0.16)
        for sign in (1, -1):
            edge = mid + side * half[:, None] * sign
            self.shape(np.r_[mid, edge[::-1]], (tone * (1 + sign * fold), hue, 60))
        for i in range(3, 22, 3):  # side veins
            for sign in (1, -1):
                j = min(25, i + 4)
                self.line(mid[i], mid[j] + side[j] * half[j] * 0.86 * sign, 1.6, (tone * 1.13, hue, 95))
        for i in range(24):
            self.line(mid[i], mid[i + 1], 3.4 * (1 - i / 28), (tone * 1.24, hue, 150))

    def planes_out(self):
        return [np.asarray(p.resize((CELL // 2, CELL // 2), Image.BOX), np.float32) / 255 for p in self.planes]


def broadleaf(seed, outline, tall, size, ratio, serrate, stalk=0.1, twigs=7, gap=0.034, spread=0.9, opposite=False):
    """The end of a branch in real size. `tall` is the height of the cell, `size` a leaf and `gap` the way from leaf to leaf, in metres.
    Leaves cover about a fifth of the cell and reach its edges in places only: closed twigs look like one large leaf from 8 m on."""
    s = Sprig(seed)
    rng = s.rng
    scale = CELL / tall
    stem, _ = s.twig((CELL / 2, 0), 1.57 + rng.normal() * 0.05, CELL * 0.8, 9, rng.normal() * 0.35, 24)
    lines = [(stem, 7)]
    for k in range(twigs):
        t = 0.1 + 0.78 * (k + rng.uniform(0.2, 0.8)) / twigs
        side = 1 if k % 2 else -1
        # Longest below the middle, so the outline is an uneven oval.
        length = CELL * (0.17 + 0.25 * np.sin(np.pi * min(1, t * 0.8 + 0.3))) * rng.uniform(0.75, 1.15)
        points, _ = s.twig(stem[round(t * 24)], 1.57 + side * rng.uniform(0.7, 1.15), length, 5, -side * rng.uniform(0.1, 0.6), max(4, round(length / 40)))
        lines.append((points, 1))
    leaves = []
    for points, first in lines:
        way = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
        at = way[min(first, len(way) - 2)] * 0.6 + gap * scale * rng.random()
        side = 1
        while at < way[-1]:
            i = min(np.searchsorted(way, at), len(points) - 1)
            along = points[i] - points[i - 1]
            base = points[i - 1] + along * (at - way[i - 1]) / max(way[i] - way[i - 1], 1)
            for turn in (1, -1) if opposite else (side,):
                if rng.random() < 0.93:
                    leaves.append((base, np.arctan2(along[1], along[0]) + turn * rng.uniform(0.5, 1.2) * spread))
            side = -side
            at += gap * scale * rng.uniform(0.7, 1.35) * (1.6 if opposite else 1)
        leaves.append((points[-1], np.arctan2(*(points[-1] - points[-2])[::-1])))
    rng.shuffle(leaves)
    for n, (base, a) in enumerate(leaves):
        length = size * scale * rng.uniform(0.7, 1.15)
        a -= 0.25 * np.cos(a) * rng.random()  # leaves hang a little
        foot = np.array(base) + np.array([np.cos(a), np.sin(a)]) * length * stalk
        reach = foot + np.array([np.cos(a), np.sin(a)]) * length
        if not (0.13 * CELL < reach[0] < 0.87 * CELL and 0 < reach[1] < CELL - 14):
            length *= 0.6
        s.line(base, foot, 2.4, (150, 70, 180))
        # Some leaves face the sun and shine, others are turned away: seen from afar this is what keeps a crown from looking painted.
        s.leaf(foot, a, length, length * ratio / 2, outline, serrate, (0.62 + 0.4 * n / len(leaves)) * rng.choice([0.8, 1, 1, 1.35]))
    return s.planes_out()


def spruce(seed):
    """The end of a bough in real size: a twig 25 cm long, side twigs with gaps between them, needles 1 to 1.6 cm all round.
    Cards are narrower than the cell, so everything is drawn stretched sideways by 1.6."""
    s = Sprig(seed)
    rng = s.rng
    tall, wide = CELL / 0.274, CELL / 0.17  # pixels per metre along and across
    at = lambda p: (CELL / 2 + p[0] * wide, p[1] * tall)

    def twig(start, angle, length, curve, shake=0.03):
        points, p, a, steps = [np.array(start, float)], np.array(start, float), angle, max(4, round(length / 0.012))
        for _ in range(steps):
            a += curve / steps + rng.normal() * shake
            p = p + np.array([np.cos(a), np.sin(a)]) * length / steps
            points.append(p)
        return points

    stem = twig((0, 0), 1.57, 0.243, rng.normal() * 0.1, 0.012)
    shoots = [(stem, 0.0032)]
    for k, up in enumerate((0.03, 0.052, 0.082, 0.106, 0.138, 0.162, 0.192)):
        side = 1 if k % 2 else -1
        base = stem[round(up / 0.243 * (len(stem) - 1))]
        length = (0.074 - 0.21 * up) * rng.uniform(0.8, 1.12)
        shoots.append((twig(base, 1.57 + side * rng.uniform(0.72, 0.95), length, -side * 0.3), 0.0022))
    for points, thick in shoots:
        for a, b in zip(points, points[1:]):
            s.line(at(a), at(b), thick * tall, (105 + rng.normal() * 12, 10, 235))
    for layer in (0.72, 1.0):
        for points, _ in shoots:
            for i in range(1, len(points)):
                along = points[i] - points[i - 1]
                a0 = np.arctan2(along[1], along[0])
                # Needles stand all round the twig: some seen from the side, some pointing at the viewer and so shorter.
                for _ in range(rng.integers(9, 15)):
                    p = points[i - 1] + along * rng.random()
                    a = a0 + rng.choice([-1, 1]) * rng.uniform(0.3, 1.05)
                    q = p + np.array([np.cos(a), np.sin(a)]) * rng.uniform(0.010, 0.016) * rng.choice([1, 1, 0.65])
                    s.line(at(p), at(q), 4.2, ((96 + 66 * rng.random()) * layer + 14, 120 + 110 * rng.random(), 150))
        for points, _ in shoots:  # the bud at the end carries a tuft that points forward
            along = points[-1] - points[-2]
            a0 = np.arctan2(along[1], along[0])
            for _ in range(9):
                a = a0 + rng.normal() * 0.35
                s.line(at(points[-1]), at(points[-1] + np.array([np.cos(a), np.sin(a)]) * rng.uniform(0.008, 0.014)), 4.2, ((100 + 66 * rng.random()) * layer + 14, 120 + 110 * rng.random(), 150))
    return s.planes_out()


def pine(seed):
    s = Sprig(seed)
    rng = s.rng
    stem, _ = s.twig((CELL / 2, 0), 1.57, CELL * 0.62, 20, 0.15, 12)
    for layer in (0.7, 1.0):
        for i in range(3, len(stem)):
            along = stem[i] - stem[i - 1]
            a0 = np.arctan2(along[1], along[0])
            for _ in range(46):
                p = stem[i - 1] + along * rng.random()
                a = a0 + rng.normal() * 0.72
                length, bend = rng.uniform(190, 330), rng.normal() * 0.25
                tone, hue = (95 + 62 * rng.random()) * layer + 10, 120 + 110 * rng.random()
                for k in range(4):
                    q = p + np.array([np.cos(a), np.sin(a)]) * length / 4
                    s.line(p, q, 5.4 - 0.8 * k, (tone * (0.9 + 0.08 * k), hue, 150))
                    p, a = q, a + bend / 4
    return s.planes_out()


def bare(seed):
    s = Sprig(seed)
    rng = s.rng

    def grow(start, angle, length, width, level):
        points, _ = s.twig(start, angle, length, width, rng.normal() * 0.35, 10)
        if level == 0:
            return
        for k in range(2, 10, 1 if level > 1 else 2):
            side = 1 if k % 2 else -1
            grow(points[k], angle + side * rng.uniform(0.4, 0.85), length * rng.uniform(0.38, 0.55) * (1.1 - k / 14), width * 0.5, level - 1)

    grow((CELL / 2, 0), 1.57, CELL * 0.88, 17, 2)
    return s.planes_out()


def leaves():
    ovate = lambda t: np.sin(np.pi * t**0.75) ** 0.85
    heart = lambda t: (np.sin(np.pi * min(1, t * 0.9 + 0.1) ** 0.62)) ** 0.8 * (1 - t**6)
    delta = lambda t: max(0.0, (1 - t) ** 0.8 * min(1, t * 7) ** 0.5) * 1.15
    oval = lambda t: np.sin(np.pi * t**0.9) ** 0.8
    top = [
        broadleaf(201, ovate, 0.52, 0.078, 0.52, 0.10, twigs=8, gap=0.036),
        broadleaf(202, heart, 0.46, 0.052, 0.95, 0.04, stalk=0.75, gap=0.036, spread=1.1),
        broadleaf(203, delta, 0.46, 0.052, 0.76, 0.12, stalk=0.35, twigs=9, gap=0.030, spread=1.0),
        broadleaf(204, oval, 0.40, 0.060, 0.56, 0.05, stalk=0.25, gap=0.030),
    ]
    bottom = [spruce(205), pine(206), broadleaf(207, oval, 0.30, 0.050, 0.55, 0.0, twigs=6, gap=0.030, opposite=True), bare(208)]
    # Image rows run downwards and v runs upwards, so the first row of the file is the bottom of the atlas.
    grid = lambda plane: np.r_[np.hstack([c[plane][::-1] for c in bottom]), np.hstack([c[plane][::-1] for c in top])]
    planes = [grid(i) for i in range(4)]
    # Bleed colour into the empty area, so shrunken copies have no dark outline.
    solid = planes[3] > 0.5
    for i in range(3):
        cell = CELL // 2
        for r in range(2):
            for c in range(4):
                part = (slice(r * cell, (r + 1) * cell), slice(c * cell, (c + 1) * cell))
                planes[i][part][~solid[part]] = planes[i][part][solid[part]].mean()
    return planes


def save(name, planes):
    sheet = np.r_[np.hstack(planes[:2]), np.hstack(planes[2:])]
    image = Image.fromarray((np.clip(sheet, 0, 1) * 255 + 0.5).astype(np.uint8))
    sizes = []
    for tier, scale, quality in (("laptop", 1, QUALITY), ("phone", 2, QUALITY + 8)):
        path = HERE / tier / f"{name}.webp"
        path.parent.mkdir(exist_ok=True)
        image.resize((image.width // scale, image.height // scale), Image.BOX).save(path, quality=quality, method=6)
        sizes.append(path.stat().st_size // 1024)
    print(f"{name}: {sizes[0]} KB laptop, {sizes[1]} KB phone", flush=True)


if __name__ == "__main__":
    wanted = sys.argv[1:]
    for make in [*LAYERS, leaves]:
        if not wanted or make.__name__ in wanted:
            save(make.__name__, make())
