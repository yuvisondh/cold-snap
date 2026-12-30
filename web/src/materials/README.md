# Materials

`world.material(name)` gives every surface its look. Names are `family`, `family#rrggbb` or `family#vertex` (colour from the mesh's `tint`). The same name always gives the same object.

See everything: `?only=materials&board=1`. Add `&row=0..3` or `&row=facade` for a closer look, and `&wet=0..1`, `&snow=0..1`, `&cold=1`, `&night=1`, `&summer=1` for the conditions.

## What each technique does and where to see it

| Technique | Where to look |
|---|---|
| Turbulence that hides tiling | Any long concrete wall, `view=tower`: broad faint tone changes, no repeat; pale walls (brighter than about 0.5) stay clean and even, with grain close up |
| Unit-to-unit difference | Brick and stone on `&row=facade`: every brick has its own shade |
| Clean and frayed edges | Walks, pavers and curbs end in a clean line with dark earth and a rim of longer grass; gravel and corners that feet have cut fray. Within about 90 m streets gives the exact edge (`layNode`) |
| Cracks, seal lines, patches, wheel tracks | Asphalt at `at=45,-279,1.7&look=36,0,-290` |
| Worn grass and shortcuts | Lawn corners where paths meet, `view=tower` |
| Relief (parallax) | Brick, stone, pavers and gravel within 9 to 14 m; one step only on phones |
| Edge wear, streaks, dark corners | Boxes and panels on the board, driven by vertex green, blue and red. Blue is dirt: where it grows towards the top of a piece (sill, ledge, coping) rain streaks run down from there, faint on pale walls; where it grows downwards it is splash, a plain band |
| Rooms | Vertex red of 0.2 or less means indoors: no frost, snow or rain; `paint` also loses run-off marks and most blotches and grain (`tidy`) |
| Even paint in rooms | `wallpaint`, for walls and ceilings: one colour without clouds, fine roller grain within about 1 m, a grey rim and shoe marks in the lowest 0.3 m, chips along corners. Hallways of Kinesiology B; `&row=3` |
| Floor tiles in rooms | `floortile`: squares of 0.3 m with joints of 3 mm, slight differences from tile to tile, a soft shine. Joints are averaged over exactly one pixel, in each direction by itself, so they stay thin nearby and go over to an even floor far away without a flicker. Hallways of Science Theatres; `&row=3` |
| Light inside the material | Snow (blue shadows), leaves against the sun, skin, ice: board `&row=2` |
| Fuzz | `fabric` and `carpet` brighten towards their outline |
| Puddles | `view=student-centre&weather=rain`: mostly 0.3 to 3 m wide, in dips, sunk slabs, along curbs and at drains; ripples and rings bend the shared mirror of `lighting`; phones reflect only the sky |
| Rooms behind glass | `&row=facade`, by day and with `&night=1`: lights, desks, blinds |
| Layered glass | Any glass wall from the side, `view=tower`: two panes that mirror twice, each slightly tilted and bowed as a whole, coating in the building's colour, clean panes with a little dust along the foot and in the lower corners, below about -10 °C (`&cold=1`) a hand of soft frost at the foot of each pane |
| Curtain wall frames | Right half of `&row=facade` |
| Large pavers | Areas marked `pavers`: 0.6 x 0.3 m, each its own tone, bevelled edges, old gum, a paler worn middle; charcoal bands and flush edges from streets (`layNode`) |
| Mown lawn | `view=mall` in July: bands a mower wide that turn light or dark with your direction, clover and dry spots; blades one step sharper than the chip would choose |
| Flow map | Gutters with `weather=melt` or rain: a strip of water that runs downhill along the curb |
| Planted ground | Prairie clumps (straw in autumn, `shared.straw`) and bark mulch from `data/osm/ground.json`; bark under single trees from `planting.json`, only rounds of 1 m or more, because a map cell is 1.8 m |
| Concrete walks | Slabs of 1.5 m with tooled joints and a trowelled border, broom lines, a few newer or older slabs, old gum near by; paved areas wider than about 5 m have one slab direction, along their walls (`courts()` in `maps.ts`); where two directions meet, one side keeps whole slabs and the other is cut along them |
| Terrazzo | `&row=3`: cut stone chips under a polish that shoes have dulled |
| Vehicles | Dust in summer, grey road salt while snow lies; sides mirror the street beside them, dark when wet; drops and runs on the glass in rain, except where wipers sweep |
| Snow on car windows | `vehiclesnow` drawn with the same panes as `vehicleglass` while snow lies: opaque, cut out where wipers sweep or the pane is steep. A see-through pane leaves no depth, so without this layer the small shadows of the seats show on the snow |
| Snow build-up | Any view with `weather=snowy`: tops only, ploughed tracks on roads, grey walks |
| Frost and ice | `&cold=1`: frost on lawns, frozen puddles |
| Glass roofs | From above in January: free of snow, because every one covers a heated room; only a thin rim stays above the lower frame |
| Trodden snow | `wear.g` on the snow sheet: shallow round dents of 10 to 20 cm. Tilts come from a real relief; plain noise used as a tilt turns into camouflage in low sun |
| Ploughed snow | `wear.a` = 1 on the snow sheet: blocks of 7 to 28 cm with dark cracks, smooth crust where it is 0; from about 15 m only a soft change in brightness |
| Rink ice | `at=-430,150,1.7&look=-452,1,140`: white in any weather, faint clouds, skate marks as thin arcs close up; lamps are not mirrored in it |
| Alpha mask | `leaf` keeps its fullness far away |
| See-through mesh | `fence` and `mesh`: holes close up; where they are finer than a pixel, what stands behind shows through by its share (16 % wire, 68 % mesh). Nothing sparkles. Only their shadows are dots |

## How it is built

- `textures/bake.py` draws all textures from noise. Nothing is scanned or traced. Run it again after changing it.
- `worker.ts` paints the ground maps (`maps.ts`) and unpacks the pictures (`textures.ts`), away from the page.
- `load.ts` hands them to the graphics chip, one piece per frame, leaves first. Until a picture is there, its place is one pixel of flat colour. `material.ready` resolves when the pictures of a surface are there: wait for it before you photograph anything.
- `solid.ts` holds one shader for all hard surfaces but those of rooms (`room.ts`); the table `LOOKS` in `index.ts` holds the numbers.
- `ground.ts`, `glass.ts` and `natural.ts` hold the special ones.

Vertex red of 0.2 or less means indoors or fully covered: no rain, snow or frost.

`wallpaint`, `floortile` and `ceiling` are made for rooms. They share one shader (`room.ts`), which knows no rain, snow or frost, so do not use them outdoors. They show no wear unless the mesh asks for it:

- **Foot of a wall:** blue 1 at the corners on the floor, 0 at the next ones above. The shader works out the metres from the slope, so the wall may be cut at any height.
- **Edge of a wall:** green 1 at the corner that people brush against, 0 at the next one along the wall. `u` runs along the wall in metres. A piece with such corners at both ends needs one more in between, or its green is even.
- **Floors and ceilings:** blue over 0.2 is slush or a water stain. Less is not shown.
- Blue or green that is the same all over a wall is not shown, not even 1.

## What a copy can change

`material.with({ ... })` gives a copy that reads your nodes: `uv`, `tint`, `wear`, `snow`, `leaf`, `autumn`, `dry` (grass blades turned to straw, 0 to 1). The ground also has `layNode` (x charcoal pavers, y flush concrete edge, z metres to the edge of the paving and negative in the lawn, w how far to trust z).

On `glass`, green runs from 0 to 1 across each pane and blue from 0.35 at its foot to 0.1 at its top. Where green is constant, panes are guessed to be 1.6 m wide.

## Guesses

- Paths and sidewalks are all concrete; some real ones are asphalt.
- How strong each building's glass coating is follows from its colour name, not from a measurement.
- Bow, waves and lean of the panes are typical values, a few thousandths of a radian.
- Which slabs have sunk, were poured again or carry gum is chance; no photo shows it.
