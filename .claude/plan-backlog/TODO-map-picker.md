# Implementation Plan: Location picking and result display on an OpenStreetMap map

## Overview

The page currently asks for a latitude, a longitude and a zoom as numbers, and draws the
result on a grayscale relief. This plan adds an OpenStreetMap map as the default view. The
user pans the map under a square frame that marks the area to compute, chooses a detail
level, and presses a button. The heatmap is then drawn over the map at its exact position.

OpenStreetMap tiles and the elevation tiles use the same tile grid. At detail level z, the
computed area is exactly 2×2 tiles of zoom z, so the heatmap needs no reprojection.

Martin's direction for the page is: the map is the default source, and the user can also
import their own elevation data in several formats. This plan covers the map only. The
import is a separate, later plan, because the list of formats is not decided. Until then,
the existing canvas view stays reachable through a source selector with two entries, "Map"
and "Generated terrain". The later import plan will reuse that canvas view for files that
have no geographic position. Keeping the generated terrain in the meantime is a proposal;
it can be removed when the import arrives.

All work must happen on a branch named `map-picker`, created from `main`.

## Unknowns

| Unknown | Resolution |
|---|---|
| Which map library and version? | Resolved. `leaflet@1.9.4` is the current stable release (BSD-2-Clause). Version 2 is still in beta. The types come from `@types/leaflet@1.9.23`. |
| Do the needed calls exist and type-check? | Resolved. A probe file using `L.map`, `L.tileLayer`, `L.rectangle`, `L.imageOverlay`, `setBounds`, `setUrl`, `setOpacity`, `map.on("moveend")`, `getCenter` and `fitBounds` compiles under the project's TypeScript settings. |
| Does the OpenStreetMap tile policy allow this use? | Resolved. The policy (read on 2026-12-28) requires the URL `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, a visible "© OpenStreetMap contributors" credit, and an unaltered `Referer` header. It forbids bulk downloading. It states that browsers with default settings meet the technical requirements. The service has no availability guarantee. |
| How large is the library? | Resolved. `leaflet.js` is 148 KB, 43 KB compressed. |
| Does the overlay align with the map? | Resolved by construction, verified at runtime. Leaflet stretches an image overlay linearly in Web Mercator, and the heightmap samples are Web Mercator pixels. |
| Does Leaflet's stylesheet load in the published build under `/panorametrics/`? | Runtime risk. Checked with `pnpm build` and `pnpm preview` in checkpoint 2. |

---

### Checkpoint 1: Geographic bounds and heatmap drawing

**Files to create/modify**:
- Modify `src/terrain/tiles.ts`: add `windowBounds(block): { north, south, west, east }`, the geographic bounds in degrees of the central 2×2 tiles of a block. `loadTerrain` sets them on the terrain it returns.
- Modify `src/terrain/terrain.ts`: `Terrain` gains an optional `bounds` field with those four values. A terrain without geographic position has none.
- Modify `src/terrain/tiles.test.ts`.
- Modify `src/compositor.ts`: add `drawHeatmap(canvas, values, width, height, colormap, scale)`, which draws the opaque colours of a field and returns its range and colour bounds. `blendToCanvas` uses it for its colour layer.

**Acceptance Criteria**:
- `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` pass.
- A test shows that, for the block of latitude 45.8326, longitude 6.8652, zoom 10, `windowBounds` returns the edges of tiles x 531 to 532 and y 364 to 365: west 6.680° and east 7.383° within 0.001°, and a north and south that agree with the Web Mercator tile formula within 0.001°.
- A test shows that the terrain returned by `loadTerrain` carries the same bounds.
- Runtime: the existing page behaves as before (generated terrain and "Load terrain" both compute, GPU against reference below 1%).

### Checkpoint 2: Map view

**Dependencies to add**: `leaflet@^1.9.4`, and `@types/leaflet@^1.9.23` as a dev dependency.

**Files to create/modify**:
- Create `src/map-view.ts`: creates the Leaflet map with the OpenStreetMap layer and its credit, keeps a frame rectangle at `windowBounds` of the block for the map centre and the chosen detail level, and shows or replaces the heatmap overlay for a computed terrain.
- Modify `index.html` and `src/main.ts`:
  - a source selector with "Map" (default) and "Generated terrain"; the map is shown for the first and the canvas for the second;
  - a detail select (elevation zoom 8 to 12, default 10) and a "Compute this area" button, which replace the latitude, longitude and zoom fields and the "Load terrain" button;
  - the page opens on the map centred on Mont Blanc, with the frame visible, and computes nothing and downloads no elevation tile until the button is pressed;
  - the heatmap overlay uses the opacity, colormap and scale controls;
  - the terrain line, the value range, the colour bar and the status line apply to both sources.
- Modify `README.md`: describe the map, the frame, the detail level, the source selector, and the OpenStreetMap credit and usage limits.

**Acceptance Criteria**:
- `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` pass.
- Runtime: the page opens on the map, at least one OpenStreetMap tile image is loaded, and no request to the elevation tile service was made.
- Runtime: the credit "© OpenStreetMap contributors" is visible on the map.
- Runtime: after "Compute this area" at the default position, the terrain line shows a maximum elevation between 4600 and 4810 m, the GPU against reference difference is below 1%, and an overlay image is on the map with the bounds of the computed terrain.
- Runtime: after the map is panned, the frame bounds equal `windowBounds` of the block for the new centre, and the overlay has not moved.
- Runtime: in the screenshot, the low values of the heatmap follow the valleys drawn on the map.
- Runtime: selecting "Generated terrain" shows the canvas and computes; selecting "Map" shows the map again with its overlay.
- Runtime: the page served by `pnpm preview` under `/panorametrics/` shows the map with correctly placed tiles (the stylesheet is loaded).

---

## Dependencies

- Add `leaflet@^1.9.4` (map display, panning, zooming, rectangle and image overlay).
  - Registry metadata verified with `pnpm view leaflet`: latest 1.9.4, BSD-2-Clause.
  - The stylesheet `leaflet/dist/leaflet.css` must be imported from `src/map-view.ts`.
  - No peer dependency.
- Add `@types/leaflet@^1.9.23` as a dev dependency (types for Leaflet 1.9).
  - A probe with the calls listed under Unknowns compiles with it.

The page depends at runtime on a second external service: `tile.openstreetmap.org`.

## Assumption Validation

One runtime risk is carried into implementation: the stylesheet in the published build. It
surfaces in the last criterion of checkpoint 2. The map view has no automated test; the
browser runs cover it.
