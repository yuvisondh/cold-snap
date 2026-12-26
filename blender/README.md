# Making buildings

Each place has a folder `blender/buildings/<ID>/`:

- `spec.json`: the facts, collected by research. The folder name is the model name.
- `build.py`: a short script that says what the facts cannot. Optional: without it you get a plain building made from the facts alone.

```
npm run models -- ES                       build one place (only if something changed)
npm run models -- ES --pictures /tmp/es    build it and draw six quick pictures, about 30 s
npm run models                             build everything that changed
npm run models -- --copy <folder>          also copy the finished files there
```

On the shared machine put `python3 <team folder>/heavy.py` in front. Files land in `web/public/models/` (not in git), and the site picks them up by itself. Blender is only used as a library: you never open it.

## Start here

1. Read `spec.json` and look at the photos in `data/private/photos/` and `data/private/look/` (main checkout). Look only: never trace, crop or commit them.
2. Build with `--pictures` before you write anything. The facts alone already give walls, windows, roof edges and vents.
3. Write a `build.py` for what makes the place recognisable: usually one or two sides, the entrance and the roof. End it with `b.rest()`, which finishes everything you did not touch from the facts. It never draws City roofs over a building whose blocks you made; if some of its roofs slope or curve, call `b.slopes("roof#6b645c")` before it.
4. Fix every PROBLEM line. Read the notes: they name walls you split but did not fill.
5. Compare with the photo again. Look at it in the site: `node qa/shot.mjs out.jpg "at=x,z&look=x,y,z&only=buildings"`.

`blender/buildings/ES/build.py` is the worked example. The smallest useful script:

```python
WHITE, GLASS, FRAME = "metal#e8e8e4", "glass#3f6e8c", "metal#3b3d3f"

def build(b):
    main = b.city_blocks(parapet=0.8)[0]          # biggest block first
    for wall in main.side("N"):
        floors, top = wall.storeys(5.2, 3.9)      # ground floor, then as many 3.9 m floors as fit
        top.fill(WHITE)
        door, *_ = floors[0].cols(4.0, None)      # left to right; None takes the rest
        door.recess(1.0).doors(FRAME, GLASS)
        _.pop().curtain(GLASS, FRAME, cols=1.5, rows=(2.4,))
        for floor in floors[1:]:
            floor.openings(3.0, 1.8, 1.9, 0.9, GLASS, FRAME)   # one 1.8 x 1.9 m window every 3 m, sill at 0.9
    b.rest()
```

## How it thinks

**Everything is in metres.** Plan points are `(x, z)` in world coordinates: +x east, +z **south**, the same numbers as the City files and `at=`. Heights count from `b.ground`, the main floor. Set `b.ground` first if the entrance is not at the average ground level.

**Blocks** are upright solids with a flat roof. `b.city_blocks()` makes them from the City shape, biggest first; `print` them to see what you got. `b.block(outline, top)` adds your own. Make all blocks before you fill the first wall, because they hide each other: you never have to work out where a low wing meets a tower.

**Walls** come from blocks: `block.walls`, `block.side("N", "NE")`. On a wall, `u` runs left to right **seen from outside**, `v` goes up from the main floor, and `d` comes out towards you.

**Cells** are rectangles on a wall. Split a cell, or fill it. Each cell can be used **once**; using it twice stops with an error. A cell hidden behind another block draws nothing, and one that is partly hidden becomes plain wall, so the same code works on every side.

| Split a cell | |
|---|---|
| `rows(1.0, None, 0.5)` | bottom to top. `None` takes the rest, `"2x"` twice that share |
| `cols(...)` | the same, left to right |
| `bays(3.0)`, `lines(1.2)` | equal columns or rows, as close to that size as fits |
| `storeys(5.2, 3.9, count=4)` | floors from the ground up: returns `(floors, top)` |
| `hole(w, h, sill, left=)` | plain wall with an opening; returns the opening |
| `recess(depth, slope=, splay=, bevel=)` | pushes it in and draws the sides; returns the inner cell |
| `raised(depth, material, bevel=)` | pulls it out; returns the front |

| Fill a cell | |
|---|---|
| `fill(material)` | plain; without a name it uses the wall's own material |
| `openings(bay, w, h, sill, glass, frame, per_bay=, recess=, slope=, shift=)` | a row of equal windows. **Use this for repeated windows**: it is far cheaper than separate holes |
| `window(glass, frame, cols=, rows=)` | one framed window |
| `curtain(glass, frame, cols=1.5, rows=(2.4,), spandrel=, band=)` | curtain wall with real mullions |
| `panels(material, w, h, gap=, depth=, bevel=)` | cladding with open joints; `material` may be a function of `(column, row)` |
| `fins(material, spacing, width, depth, back=)`, `louvres(material)` | blades |
| `brick(material, soldiers=(2.4,), joint=8)` | brick with soldier courses and movement joints |
| `doors(frame, glass, leaves=2)` | glazed doors with a light above |

Things that stand on a wall, or on a spot from `b.place(x, z, facing)`: `box`, `column`, `tube`, `railing`, `steps`, `ladder`, `sign`, `light`, `plate`. For anything else, `run` extrudes a `(v, d)` section along the wall and `post` extrudes a `(u, d)` section upwards.

Whole-building parts: `block.roof(surface, coping=)`, `block.clutter()`, `block.soffit(material)`, `b.unit()` (rooftop machine), `b.stack()`, `b.slab()` (canopies, overhangs), `b.city_faces()` (keeps sloping City roofs as they are).

**Slots and piers that run past all floors:** split the wall into columns first, then call `storeys` on the columns between them.

**Windows near corners:** `openings` keeps its windows clear of the ends of a wall, so a deep window never pokes out of the side next to it. Do the same when you place holes by hand: at least the recess depth plus 0.2 m.

**Nothing deeper than 0.25 m through the parapet:** the top `parapet` metres of a wall are a thin upstand. End slots and recesses below it, as `slot` does in the ES script.

**Curved walls:** set `block.bend = 20` before using `walls`. Edges that turn less than that become one smooth wall.

## Materials

`family#rrggbb`, with the colour as the surface looks in even daylight. Families: `brick concrete precast metal glass curtainwall roof gravel stone wood stucco tile paint asphalt paving rubber plastic fabric fence lamp`.

- Flat roofs are `gravel`. Opaque cladding panels are `metal` or `paint`. Perforated screens are `fence`. Lights are `lamp`.
- `brick`, `tile` and `stone` draw their own joints. `concrete`, `precast` and `metal` do not: model those joints with `panels`.
- `glass` shows a room behind it. The kit lines rooms up for you when you use `window`, `openings` or `curtain`.
- Leave `curtainwall` alone: it is for plain City walls far away.
- At most 6 **families** per building. Colours are free.

## Levels of detail

`build` runs three times: near (0), middle (1) and far (2). The parts simplify themselves, so you rarely need `b.level`. Use `b.chance(...)`, `cell.chance` or `b.rng(seed)` for anything random, never `random` itself, or the levels will not match.

## Checks

Every build is checked against the City shape. All must pass:

| | Limit |
|---|---|
| Footprint covered | at least 95 %, and at most 5 % outside |
| Roof heights | within 0.5 m or 3 % |
| Triangles near | 40,000; landmarks 150,000 (`LANDMARKS` in `check.py`) |
| Download near | 400 KB; landmarks 2 MB |
| Middle level | at most 30 % of near, aim for 15 % |
| Back faces | seen from outside, almost none: a hole or a flipped face |

## When something looks wrong

- *"This cell was already filled or split"*: you kept using a cell after splitting it. Use what the split returned.
- *"Sizes do not fit"*: fixed sizes add up to more than the wall. Give one of them as `None`.
- *Too many triangles*: use `openings` instead of `hole` in a loop, drop `bevel` on small windows, fewer `cols` per window.
- *The middle level is too big*: almost always separate holes instead of `openings`.
- *A side stays plain*: it is under 1.2 m wide, or partly behind another block.
- *The place is under 95 % of the footprint*: `print(b.blocks)` and call `b.city_blocks(least=5)` to keep smaller pieces.
- *Back faces*: a recess through the parapet or around a corner (above), a sloping roof (use `b.city_faces`), or a `plate` or `run` drawn in the wrong direction. `run` goes bottom to top, `post` goes left to right.
