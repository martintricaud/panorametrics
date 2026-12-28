# Implementation Plan: Real terrain from public elevation tiles

## Overview

The demo currently computes Q only on generated noise. This plan lets the user type a
latitude, a longitude and a zoom, and computes Q on the real terrain around that point.

The elevation comes from the public AWS Terrain Tiles service, in Terrarium PNG format.
The page downloads a block of 4×4 tiles (1024×1024 samples). Q is computed and displayed
only for the central 512×512 samples. The outer 256 samples on each side are a margin:
they are visible terrain for the observers near the edge of the displayed area, so those
observers no longer score too low.

All work must happen on a branch named `real-terrain`, created from `main`.

## Unknowns

| Unknown | Resolution |
|---|---|
| Can a browser page fetch the tiles? | Resolved. `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` answers with `Access-Control-Allow-Origin: *`. No account or key is needed. |
| What is the tile format? | Resolved. Tile 10/531/365 is a 256×256 PNG, 8 bits per channel, RGB. |
| Is the elevation encoding `R × 256 + G + B / 256 − 32768` metres? | Resolved. Decoding tile 10/531/365 (south of Mont Blanc) gives 746 m to 4688 m. |
| What is the horizontal scale? | Resolved. Tiles are in Web Mercator. One sample covers `156543.03392 × cos(latitude) / 2^zoom` metres: 106.8 m at zoom 10 near Mont Blanc. |
| Does the scale vary inside the block? | Accepted limitation. The scale follows the cosine of the latitude. Across a block at zoom 10 it varies by about 1%. The code must use the scale at the centre of the block. |
| Is attribution required? | Resolved. The service requires attribution of its data sources. The page and the README must link to `https://github.com/tilezen/joerd/blob/master/docs/attribution.md`. |
| Does the browser decode the PNG without altering the bytes? | Runtime risk. Colour management could change channel values. The decoder must use `createImageBitmap` with `colorSpaceConversion: "none"`. Checkpoint 3 verifies the decoded elevation range at a known place. |
| Does the GPU pass stay within the browser's time limit? | Runtime risk. Each sweep can now be twice as long (up to 1448 steps). The estimate is 1.5 s at 90 azimuths and 6 s at 360. If the device is lost, the plan must be revised to dispatch the image in row bands. |
| Do GPU and reference still agree within 1% on steep real terrain? | Runtime risk. Verified by the existing on-page comparison in checkpoint 3. |

Two decisions are recorded here as proposals. Either can be reversed without changing the plan's structure.

- Elevations below 0 m are set to 0 m. The tiles encode the sea floor as negative elevations, and the visible surface of the sea is at 0 m. Consequence: land below sea level is treated as being at 0 m.
- The page still starts on generated terrain, so opening it needs no network.

---

### Checkpoint 1: Tile mathematics and decoding

**Files to create/modify**:
- Create `src/terrain/terrain.ts`: the type `Terrain` (`data: Float32Array` in metres, `width`, `height`, `horizontalScale` in metres per sample, and `window: { x, y, width, height }`, the part of the heightmap for which Q is computed and displayed).
- Create `src/terrain/tiles.ts`:
  - `tileBlock(latitude, longitude, zoom)`: the 4×4 block of tile coordinates whose centre is nearest to the point;
  - `metresPerSample(latitude, zoom)`;
  - `decodeTerrarium(rgba: Uint8ClampedArray): Float32Array`, with negative elevations set to 0;
  - `loadTerrain(latitude, longitude, zoom): Promise<Terrain>`, which fetches the 16 tiles in parallel, decodes them, assembles the 1024×1024 heightmap, and sets `window` to the central 512×512 samples.
- Create `src/terrain/tiles.test.ts`.

**Acceptance Criteria**:
- `pnpm test` and `pnpm exec tsc --noEmit` pass.
- A test shows that the block for latitude 45.70, longitude 6.85, zoom 10 contains tile x 531, y 365.
- A test shows that `metresPerSample(45.706, 10)` is between 106.5 and 107.1.
- A test shows that `decodeTerrarium` maps RGB (128, 0, 0) to 0 m, (146, 80, 77) to 4688.30 m within 0.01 m, and (127, 0, 0) to 0 m (a negative elevation).
- `loadTerrain` rejects with a message that names the failing tile when a fetch fails. A test covers this with a stubbed `fetch`.

### Checkpoint 2: Computation on a window of a larger heightmap

**Files to create/modify**:
- Modify `src/gpu/panorama-bitmap.wgsl` and `src/gpu/bitmap-pipeline.ts`: the output texture has the size of the window. The uniform struct gains `originX` and `originY` (`u32`). The observer of output pixel `(i, j)` is heightmap sample `(originX + i, originY + j)`. The sweep still runs over the whole heightmap.
- Modify `src/terrain/bitmap.ts`: `uploadHeightmap` takes a `Terrain`.
- Modify `src/compositor.ts`: the grayscale base layer shows the window only, scaled between the minimum and maximum elevation of the window.
- Modify `src/main.ts`: the generated terrain becomes a `Terrain` whose window is the whole 512×512 heightmap, in metres (`heightScale` 1 after conversion, `horizontalScale` 100). The on-page comparison calls the reference with heightmap coordinates.
- Modify `src/model/params.ts`: remove `heightScale`, `horizontalScale` and `seaLevelValue` from the defaults if the `Terrain` now carries them; keep the reference signature consistent with that choice.

**Acceptance Criteria**:
- `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` pass.
- Runtime: on generated terrain, the page computes without console error, and the status line reports a GPU against reference difference below 1%.
- Runtime: on generated terrain, the displayed Q range is of the same order as before this checkpoint (maximum between 0.5 and 10 km² at visual range 50 km).

### Checkpoint 3: Location controls

**Files to create/modify**:
- Modify `index.html` and `src/main.ts`:
  - latitude and longitude number fields, a zoom select (8 to 12), and a "Load terrain" button; the defaults are latitude 45.8326, longitude 6.8652 (Mont Blanc), zoom 10;
  - a line that shows the elevation range of the displayed window and the horizontal scale, for example "Terrain: 1035 to 4790 m, 107 m per sample";
  - the radial step equals the horizontal scale of the loaded terrain;
  - a failed download shows its error in the status line and leaves the previous terrain displayed;
  - an attribution line with the link listed under Unknowns.
- Modify `README.md`: describe the location controls, the margin, the Mercator scale limitation, and the attribution.

**Acceptance Criteria**:
- `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` pass.
- Runtime: loading the default location shows a maximum elevation between 4600 and 4810 m.
- Runtime: the status line reports a finished computation, with no device loss, at 90 and at 360 azimuths.
- Runtime: the GPU against reference difference is below 1%.
- Runtime: summits and ridges have visibly higher Q than valley floors in the screenshot.
- Runtime: an invalid latitude (for example 95) shows an error in the status line and does not start a download.

---

## Dependencies

No new npm dependency.

The page depends at runtime on one external service: AWS Terrain Tiles, bucket
`elevation-tiles-prod`. It is public and needs no key. The tests must not call it.

## Assumption Validation

Three runtime risks are carried into implementation and are listed under Unknowns: exact
PNG decoding, GPU duration, and GPU against reference agreement on steep terrain. All
three surface in the runtime criteria of checkpoint 3. If one fails, the plan must be
revised before the work is merged.
