# Panorametrics

A WebGPU-powered demo that computes panoramic visibility quality (Q) for every point on a procedurally generated terrain and overlays the result as a coloured heatmap.

## How to run

```bash
pnpm install && pnpm dev
```

Then open the URL printed in the terminal (usually `http://localhost:5173`).

## Controls

| Control | What it does |
|---|---|
| **Backend** | Switch between Bitmap (texture-sampled) and Mesh (triangle-grid) GPU pipelines |
| **Samples** | Azimuth × elevation sample count for the hemispherical integral — higher = more accurate, slower |
| **Colormap** | Cool-warm (blue → white → red) or Viridis (purple → teal → yellow) |
| **Opacity** | Blend opacity of the Q overlay on top of the grayscale heightmap |
| **Regenerate terrain** | Generate a new random terrain with a fresh noise seed and recompute |

## Requirements

Requires a browser with WebGPU support:

- Chrome / Edge 113+
- Safari 18+
- Firefox Nightly (behind a flag)
