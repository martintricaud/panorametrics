# Panorametrics

Panorametrics computes a panorama quality Q for every point of a generated terrain and draws the result as a heatmap. Q is the area of terrain that is visible from the point, in km². Each visible patch counts as if it were seen face-on, so a patch seen at a grazing angle counts for less than its real area. Each patch is also attenuated by the atmosphere, with the Koschmieder transmittance over the distance between the patch and the observer. [MODEL.md](MODEL.md) gives the full definition.

The computation runs on the GPU with WebGPU. After each computation, the page compares the GPU result with a TypeScript implementation of the model on 16 pixels and shows the largest relative difference.

## Commands

| Command | What it does |
|---|---|
| `pnpm install` | Installs the dependencies |
| `pnpm dev` | Starts the development server and prints its URL (usually `http://localhost:5173`) |
| `pnpm test` | Runs the tests of the TypeScript implementation |
| `pnpm build` | Checks the types and builds the page into `dist` |

## Controls

| Control | What it does |
|---|---|
| **Azimuths** | Sets the number of directions computed around each point: 90, 180 or 360. A higher number is more accurate and slower. |
| **Visual range** | Sets the distance at which a dark object keeps 2% of its contrast, from 5 km (haze) to 300 km (very clean air). The last position disables the atmospheric damping. |
| **Colormap** | Selects the colours: cool-warm (blue, white, red) or viridis (purple, teal, yellow). |
| **Opacity** | Sets the opacity of the heatmap over the grayscale heightmap. |
| **Regenerate terrain** | Generates a new random terrain and computes Q again. |

The colours are linear between the minimum and the maximum of Q over the terrain. The page shows this range above the canvas. The range changes with the terrain and with the settings, so the same colour can mean different values in two computations.

## Requirements

The page requires a browser with WebGPU support:

- Chrome or Edge 113 or later
- Safari 18 or later
- Firefox Nightly, with WebGPU enabled by a flag
