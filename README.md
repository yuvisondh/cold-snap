# Cold Snap

A realistic 3D twin of the University of Calgary main campus that runs in the browser. Use it to find your way from the C-Train to any building, or race across campus before you freeze.

**Status:** early foundation work. The site currently shows a speed test on one real campus block, with placeholder building walls. Nothing is playable yet.

This is an unofficial student project. It is not affiliated with or endorsed by the University of Calgary, the City of Calgary or Calgary Transit. Use official sources for real-world directions, closures and accessibility.

## Run it

Needs Node.js 24 or newer.

```sh
npm ci
npm run dev
```

`npm run check` runs the type check, tests and build. `node qa/bench.mjs laptop` measures speed in Google Chrome; results so far are in [qa/speed-test.md](qa/speed-test.md).

## Rebuild the campus data

Needs [uv](https://docs.astral.sh/uv/).

```sh
npm run data
npm run test:data
```

## Licences

Code is [MIT](LICENSE). Map data and other assets have their own terms, listed in [ASSETS.md](ASSETS.md).
