# Phase 0 speed test

**Question:** should the site use WebGPU or WebGL?

**Scene:** the real block around Swann Mall, the Taylor library and MacKimmie Tower. 200 branching trees, volumetric clouds, two-step sun shadows, mirror puddles, haze. Laptop quality adds ambient occlusion and temporal anti-aliasing. The same code runs on both systems.

![MacKimmie Tower in the test scene](pictures/phase-0-mackimmie.jpg)

Building walls are placeholders. This scene measures speed, not the final look.

## MacBook Air M2, 8 GB, Chrome 159, 2026-12-25

Runs alternate (A-B-B-A) at the normal 60 Hz screen rate.

| Quality | Pixels | Triangles drawn | WebGPU | WebGL |
|---|---|---|---|---|
| Laptop | 1917 x 1095 | 4.3 M | 56 and 60 fps, 18.4 and 12.2 ms | 58 and 60 fps, 20.3 and 20.2 ms |
| Phone (on the Mac) | 644 x 1396 | 2.7 M | 60 and 60 fps, 8.3 and 9.6 ms | 60 and 60 fps, 11.6 and 12.2 ms |

Milliseconds are the median graphics chip time per frame. The laptop was on battery with memory nearly full, so treat small differences as noise.

- Both systems hold about 60 fps and draw the same picture.
- WebGPU used less graphics chip time in every pairing.
- Drawing every tree in full detail cost 12 M triangles, and speed (uncapped) swung between 36 and 68 fps, mostly falling over repeated runs. Distant trees need simpler versions.

## Real phone

Not measured yet. This decides the renderer.
