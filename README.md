# Panorametrics

Panorametrics computes a panorama quality Q for every point of a terrain and draws the result as a heatmap. Q is the area of terrain that is visible from the point, in km². Each visible patch counts as if it were seen face-on, so a patch seen at a grazing angle counts for less than its real area. Each patch is also attenuated by the atmosphere, with the Koschmieder transmittance over the distance between the patch and the observer. The page displays the equivalent distance d = √(Q / 4π). It is the root-mean-square distance to the visible terrain over all directions, where a direction that shows no terrain counts as distance 0. [MODEL.md](MODEL.md) gives the full definition.

The terrain is either loaded from public elevation tiles or generated. The page opens on an OpenStreetMap map centred on Mont Blanc, where you choose the area to compute. It downloads elevation and computes only when **Compute this area** is pressed. The page needs the network to show the map. The **Generated terrain** source works without the network once the page is loaded.

The computation runs on the GPU with WebGPU. After each computation, the page compares the GPU result with a TypeScript implementation of the model on 16 pixels and shows the largest relative difference.

The page is published at https://martintricaud.github.io/panorametrics/. A GitHub Actions workflow tests, builds and deploys it on every push to `main`.

## Commands

| Command | What it does |
|---|---|
| `pnpm install` | Installs the dependencies |
| `pnpm dev` | Starts the development server and prints its URL (usually `http://localhost:5173/panorametrics/`) |
| `pnpm test` | Runs the tests of the TypeScript implementation |
| `pnpm build` | Checks the types and builds the page into `dist` |

## Controls

| Control | What it does |
|---|---|
| **Source** | Selects the terrain: the framed area of the map (default), or a generated terrain drawn as a grayscale heightmap. Each source keeps its last result. |
| **Detail level** | Sets the zoom level of the elevation tiles, from 8 to 12. Each level halves the distance between samples and the width of the frame. The control is shown for the map only. |
| **Compute this area** | Downloads the elevation of the framed area, computes Q and draws the heatmap on the map. If the download fails, the status line shows the error and the previous result stays displayed. The button is shown for the map only. |
| **Regenerate terrain** | Generates a new random terrain and computes Q again. The button is shown for the generated terrain only. |
| **Azimuths** | Sets the number of directions computed around each point: 90, 180 or 360. A higher number is more accurate and slower. |
| **Visual range** | Sets the distance at which a dark object keeps 2% of its contrast, from 5 km (haze) to 300 km (very clean air). The last position disables the atmospheric damping. |
| **Colormap** | Selects the colours: cool-warm (blue, white, red) or viridis (purple, teal, yellow). |
| **Scale** | Selects how the equivalent distance maps to the colours: linear (default) or logarithmic. |
| **Opacity** | Sets the opacity of the heatmap over the map or over the grayscale heightmap. |

The page shows the minimum and the maximum of the equivalent distance over the displayed area above the map or the canvas. The colours cover the range between the 1st and the 99th percentile of the equivalent distance, so that a few extreme points do not decide the colours of all the others. The two ends of the colour bar show these two values. Points below the 1st percentile take the minimum colour, and points above the 99th percentile take the maximum colour. On the logarithmic scale, equal ratios of the equivalent distance are equal lengths on the colour bar. The logarithmic scale covers at most four decades. The range changes with the terrain and with the settings, so the same colour can mean different values in two computations.

The page also shows the elevation range of the displayed area and the distance between samples.

## Map

You can pan and zoom the map. A black frame marks the area to compute. The frame follows the centre of the map in steps of one elevation tile, because the computed area starts and ends at tile boundaries. The centre of the map is therefore inside the frame, but usually not at its centre. If the centre of the map is very close to latitude 85 or -85, it can be outside the frame.

The map tiles and the elevation tiles use the same grid. At detail level z, the computed area is 2x2 map tiles of zoom z. The zoom of the map does not change the computed area.

The heatmap stays at the position of the computed area when the map moves.

The map comes from the tile service of OpenStreetMap, and the map shows the credit "© OpenStreetMap contributors". The [usage policy](https://operations.osmfoundation.org/policies/tiles/) sets the limits of the service:

- The service is free for light use.
- The service has no guarantee of availability.
- Bulk downloading of tiles is forbidden.

## Elevation tiles

The page downloads a block of 4x4 tiles, which has 1024x1024 samples. It computes and displays Q only for the central 2x2 tiles, which have 512x512 samples. The margin of one tile on each side is terrain that observers near the edge of the computed area can still see.

The elevation tiles have two limitations:

- The distance between samples varies with latitude. The page uses its value at the centre of the block for the whole block. At zoom 10 near Mont Blanc, the real value at the northern and southern edges of the block differs from it by about 1%.
- Elevations below 0 m are set to 0 m, because the tiles encode the sea floor and the visible surface of the sea is at 0 m. Land below sea level is therefore treated as being at 0 m.

The elevation data comes from AWS Terrain Tiles. The [attribution page](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) lists the data sources and their attribution.

## Requirements

The page requires a browser with WebGPU support:

- Chrome or Edge 113 or later
- Safari 18 or later
- Firefox Nightly, with WebGPU enabled by a flag
