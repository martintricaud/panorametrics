# Panorametrics

Panorametrics computes a panorama quality Q for every point of a terrain and draws the result as a heatmap. Q is the area of terrain that is visible from the point, in km². Each visible patch counts as if it were seen face-on, so a patch seen at a grazing angle counts for less than its real area. Each patch is also attenuated by the atmosphere, with the Koschmieder transmittance over the distance between the patch and the observer. The page displays the equivalent distance d = √(Q / 4π). It is the root-mean-square distance to the visible terrain over all directions, where a direction that shows no terrain counts as distance 0. [MODEL.md](MODEL.md) gives the full definition.

The terrain is either generated or loaded from public elevation tiles. The page starts on generated terrain. It uses the network only when **Load terrain** is pressed.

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
| **Azimuths** | Sets the number of directions computed around each point: 90, 180 or 360. A higher number is more accurate and slower. |
| **Visual range** | Sets the distance at which a dark object keeps 2% of its contrast, from 5 km (haze) to 300 km (very clean air). The last position disables the atmospheric damping. |
| **Colormap** | Selects the colours: cool-warm (blue, white, red) or viridis (purple, teal, yellow). |
| **Scale** | Selects how the equivalent distance maps to the colours: linear (default) or logarithmic. |
| **Opacity** | Sets the opacity of the heatmap over the grayscale heightmap. |
| **Regenerate terrain** | Generates a new random terrain and computes Q again. |
| **Latitude**, **Longitude** | Set the location to load, in degrees. The latitude must be between -85 and 85. The default location is Mont Blanc. |
| **Zoom** | Sets the zoom level of the elevation tiles, from 8 to 12. Each level halves the distance between samples and the width of the displayed area. |
| **Load terrain** | Downloads the elevation around the location and computes Q on it. If the download fails, the status line shows the error and the previous terrain stays displayed. |

The page shows the minimum and the maximum of the equivalent distance over the displayed area above the canvas. The colours cover the range between the 1st and the 99th percentile of the equivalent distance, so that a few extreme points do not decide the colours of all the others. The two ends of the colour bar show these two values. Points below the 1st percentile take the minimum colour, and points above the 99th percentile take the maximum colour. On the logarithmic scale, equal ratios of the equivalent distance are equal lengths on the colour bar. The logarithmic scale covers at most four decades. The range changes with the terrain and with the settings, so the same colour can mean different values in two computations.

The page also shows the elevation range of the displayed area and the distance between samples.

## Elevation tiles

The page downloads a block of 4x4 tiles, which has 1024x1024 samples. It computes and displays Q only for the central 512x512 samples. The other samples are terrain that observers near the edge of the displayed area can still see.

The block starts and ends at tile boundaries. The location is therefore inside the displayed area, but usually not at its centre. A location very close to latitude 85 or -85 can be outside the displayed area.

The elevation tiles have two limitations:

- The distance between samples varies with latitude. The page uses its value at the centre of the block for the whole block. At zoom 10 near Mont Blanc, the real value at the northern and southern edges of the block differs from it by about 1%.
- Elevations below 0 m are set to 0 m, because the tiles encode the sea floor and the visible surface of the sea is at 0 m. Land below sea level is therefore treated as being at 0 m.

The elevation data comes from AWS Terrain Tiles. The [attribution page](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) lists the data sources and their attribution.

## Requirements

The page requires a browser with WebGPU support:

- Chrome or Edge 113 or later
- Safari 18 or later
- Firefox Nightly, with WebGPU enabled by a flag
