# Implementation Plan: Area-form panorama quality

## Overview

`MODEL.md` now defines Q(P) as the visible terrain area, weighted by incidence and by
Koschmieder atmospheric transmittance, in square metres. The demo still computes the
previous formula. This plan makes the demo compute and display the new one.

The work has three parts. A TypeScript reference implementation of `MODEL.md` §4 is
written first and tested with vitest. The bitmap compute shader is then rewritten as the
per-azimuth sweep of §4, and the mesh backend is deleted. Finally the display rescales
colours to the range of Q, and the page compares the GPU result with the reference.

All work must happen on a branch named `area-form`, created from `main`.

## Unknowns

| Unknown | Resolution |
|---|---|
| Does the new formula produce a usable map on the demo terrain? | Resolved. A CPU prototype on seed 123456 (676 sampled points, 90 azimuths, 100 m step, visual range 50 km) gave min 0.018, median 0.65, max 2.37 km². |
| Is vitest compatible with the installed toolchain? | Resolved. `pnpm view vitest` reports 5.1.2, peer `vite ^6.4.0 \|\| ^7.0.0 \|\| ^8.0.0`, engine `node ^24.0.0`. The project has vite 8.0.10 and node 24.15.0. |
| Can the uniform struct be packed without padding rules? | Resolved. Every field is a 4-byte scalar (`u32` or `f32`), as in the current struct. |
| Where is a heightmap sample located in world space? | Decision recorded here: sample `(i, j)` is at world position `(i * horizontalScale, j * horizontalScale)`. The reference and the shader must both interpolate bilinearly between samples. The tile extent is `[0, (width-1) * horizontalScale]` on each axis. |
| Does the current WebGPU pipeline run at all? | Not verified. The app was never opened in a browser during planning. This is a runtime risk for checkpoint 2. |
| How long does the GPU pass take? | Runtime risk. At 512×512 pixels, 360 azimuths and a 100 m step, the shader executes up to about 7×10¹⁰ steps, which may exceed the browser's GPU time limit. The default must be 90 azimuths. If the device is lost at the default setting, the plan must be revised to dispatch the image in row bands. |

---

### Checkpoint 1: Reference implementation and tests

**Dependencies to add**: `vitest@^5.1.2` (dev dependency).

**Files to create/modify**:
- Create `src/model/params.ts`: the type `PanoramaParams` (`heightScale`, `horizontalScale`, `seaLevelValue`, `planetRadius`, `flatEarth`, `eyeHeight`, `visualRange`, `azimuthSamples`, `radialStep`) and a constant holding the defaults of `MODEL.md` §3, with the demo values `heightScale: 200`, `horizontalScale: 100`, `azimuthSamples: 90`.
- Create `src/model/reference.ts`: `panoramaQuality(heightmap, width, height, px, py, params): number`, a direct implementation of `MODEL.md` §4 with bilinear elevation and central-difference gradient.
- Create `src/model/reference.test.ts`.
- Modify `package.json`: add the dependency and a `"test": "vitest run"` script.

**Acceptance Criteria**:
- `pnpm test` passes.
- `pnpm exec tsc --noEmit` passes.
- A test covers a flat plain with `flatEarth: true` and `visualRange: Infinity`: Q at the centre equals, within 2%, the sum over all grid cells of `eyeHeight / r × cell area`.
- A test covers occlusion: on a plain crossed by a ridge, Q equals, within 2%, the Q of the same terrain with every sample behind the ridge crest lowered far below the plain.
- A test covers damping: `visualRange: Infinity` gives the same Q as β = 0, and Q decreases strictly when `visualRange` goes from 50 km to 10 km.
- A test covers eye height: on the flat plain, Q at `eyeHeight: 3.4` is between 1.9 and 2.1 times Q at `eyeHeight: 1.7`.

### Checkpoint 2: Sweep shader, single backend

**Files to create/modify**:
- Modify `src/gpu/panorama-bitmap.wgsl`: replace the raymarch with the sweep of `MODEL.md` §4. The uniform struct carries `width`, `height`, `heightScale`, `horizontalScale`, `seaLevelValue`, `planetRadius`, `eyeHeight`, `beta`, `radialStep`, `azimuthSamples`, `flatEarth`. `beta` is computed on the CPU and is 0 when `visualRange` is `Infinity`.
- Modify `src/gpu/bitmap-pipeline.ts`: `runBitmapPipeline(device, heightmapTex, width, height, params: PanoramaParams)`. The hardcoded `DEFAULTS` object is removed.
- Modify `src/terrain/types.ts`: keep only what the bitmap path uses.
- Modify `src/main.ts` and `index.html`: remove the Backend selector and all mesh code; call `runBitmapPipeline` directly with the default parameters.
- Delete `src/gpu/panorama-mesh.wgsl`, `src/gpu/mesh-pipeline.ts`, `src/terrain/mesh.ts`, `src/terrain/virtual-extension.ts`, `src/dispatcher.ts`.

**Acceptance Criteria**:
- `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` pass.
- `grep -ri "mesh\|virtual" src index.html` returns nothing.
- Runtime (reviewer, in a WebGPU browser): the page loads without console errors and without device loss, and the status line reports a finished computation.

### Checkpoint 3: Display, controls and GPU check

**Files to create/modify**:
- Modify `src/compositor.ts`: `blendToCanvas` maps colours to the minimum and maximum of Q over the field, and returns that range.
- Modify `index.html` and `src/main.ts`:
  - replace the Samples select with an azimuth count select (90, 180, 360);
  - add a visual-range slider (5 km to 300 km, plus a "no damping" position), which triggers a recompute;
  - show the Q range in km² next to the canvas;
  - after each computation, evaluate the reference on 16 fixed pixels and show the largest relative difference with the GPU result in the status line.
- Modify `README.md`: describe the measure in one paragraph, link `MODEL.md`, update the controls table.

**Acceptance Criteria**:
- `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` pass.
- Runtime: the heatmap shows visibly different colours between high ground and enclosed low ground.
- Runtime: the displayed range at visual range 50 km has a maximum between 0.5 and 10 km².
- Runtime: the largest relative difference between GPU and reference, shown in the status line, is below 1%.
- Runtime: lowering the visual-range slider lowers the displayed maximum.

---

## Dependencies

- Add `vitest@^5.1.2` as a dev dependency (test runner for checkpoint 1).
  - Registry metadata verified with `pnpm view vitest`: version 5.1.2, peer `vite ^6.4.0 || ^7.0.0 || ^8.0.0`, engine `node ^22.12.0 || ^24.0.0 || >=26.0.0`.
  - API used: `describe`, `it`, `expect` imported from `vitest`. No configuration file is needed; vitest reads `vite.config.ts`.
- No other new dependency.

## Assumption Validation

Two assumptions are carried into implementation, both listed under Unknowns: the existing
WebGPU pipeline runs, and the GPU pass finishes within the browser's time limit at 90
azimuths. Both surface in the runtime criterion of checkpoint 2. If either fails, the plan
must be revised before checkpoint 3.
