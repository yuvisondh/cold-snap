# Materials

`world.material(name)` gives every surface its look. Names are `family`, `family#rrggbb` or `family#vertex` (colour from the mesh's `tint`). The same name always gives the same object.

See everything: `?only=materials&board=1`. Add `&row=0..3` or `&row=facade` for a closer look, and `&wet=0..1`, `&snow=0..1`, `&cold=1`, `&night=1`, `&summer=1` for the conditions.

## What each technique does and where to see it

| Technique | Where to look |
|---|---|
| Turbulence that hides tiling | Any long concrete wall, `view=tower`: broad faint tone changes, no repeat |
| Unit-to-unit difference | Brick and stone on `&row=facade`: every brick has its own shade |
| Texture splatting with ragged edges | Lawn against path, `view=student-centre`: tufts, soil and pebbles break the line |
| Cracks, seal lines, patches, wheel tracks | Asphalt at `at=45,-279,1.7&look=36,0,-290` |
| Worn grass and shortcuts | Lawn corners where paths meet, `view=tower` |
| Relief (parallax) | Brick, stone, pavers and gravel within 9 to 14 m; one step only on phones |
| Edge wear, streaks, dark corners | Boxes and panels on the board, driven by vertex green, blue and red |
| Light inside the material | Snow (blue shadows), leaves against the sun, skin, ice: board `&row=2` |
| Fuzz | `fabric` and `carpet` brighten towards their outline |
| Mirror puddles with moving ripples | `view=student-centre&weather=wet`; phones use the sky reflection only |
| Rooms behind glass | `&row=facade`, by day and with `&night=1`: lights, desks, blinds, crooked panes |
| Curtain wall frames | Right half of `&row=facade` |
| Snow build-up | Any view with `weather=snowy`: tops only, ploughed tracks on roads, grey walks |
| Frost and ice | `&cold=1`: frost on lawns and glass corners, frozen puddles |
| Alpha mask | `leaf` keeps its fullness far away; `fence` and `mesh` turn into an even dither |

## How it is built

- `textures/bake.py` draws all textures from noise. Nothing is scanned or traced. Run it again after changing it.
- `textures.ts` loads them: one array of 15 tileable layers and one leaf picture.
- `solid.ts` holds one shader for all hard surfaces; the table `LOOKS` in `index.ts` holds the numbers.
- `ground.ts`, `glass.ts` and `natural.ts` hold the special ones.

Vertex red of 0.2 or less means indoors or fully covered: no rain, snow or frost.

## Guesses

- The City data does not say which plazas have pavers. One in three larger concrete areas gets them.
- Paths and sidewalks are all concrete; some real ones are asphalt.
