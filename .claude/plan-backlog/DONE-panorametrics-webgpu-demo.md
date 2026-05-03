# Panorametrics — Implementation Plan

---

## Part 1 — Spec

### Goal

A browser-based demo that computes and visualises **panorama quality** Q(P) ∈ [0, 1]
for every point on a synthetic terrain, rendered as a colour overlay on top of a
grayscale heightmap.

### What it does

1. Generates a 512 × 512 heightmap via Perlin/simplex noise at page load
2. Displays the heightmap as a grayscale image on a `<canvas>`
3. Computes Q(P) for every pixel using a **WebGPU compute shader**
4. Renders Q(P) as a semi-transparent heatmap overlay on the same canvas
5. Supports two terrain backends that produce identical output contracts:
   - **Bitmap** — compute shader raymarches a `texture_2d<f32>`
   - **Mesh** — compute shader does ray-triangle intersection against a geometry storage buffer

### Mathematical model

See `MODEL.md` for the full derivation. Summary:

$$Q(P) = \frac{1}{\Omega(P)} \iint_{\mathcal{D}(P)} I(P,\mathbf{d}) \cdot \cos\alpha(P,\mathbf{d}) \cdot \cos\phi \; d\phi \; d\theta$$

- Domain $\mathcal{D}(P)$: all directions above the geometric horizon $\phi_h(P) = -\arccos(R / (R + h(P)))$
- $I(P, \mathbf{d})$: visibility indicator (raycast hit = 1, miss/horizon = 0)
- $\cos\alpha$: Lambert incidence weight at the hit surface
- Virtual terrain extension: beyond data bounds, elevation eases smoothly to 0
  via smoothstep over the remaining distance to the horizon

### Architecture

**Stack:** TypeScript · Vite · WebGPU + WGSL · `simplex-noise` (pnpm)

**No framework** for this demo (plain HTML). Svelte wrapper is future work.

**Package manager:** `pnpm` throughout. Never use `npm` or `yarn`.

**Dependency policy:** before adding any new dependency, the implementer must
**pause and ask the user for approval**, stating the package name, version, and
purpose. Only proceed once approval is given.

**Shader strategy:** both backends are **compute shaders** (not fragment/tessellation).
They share the same output contract: a `rgba32float` storage texture of Q values.
They differ only in input format and inner raycast:

| Backend | Input | Raycast |
|---------|-------|---------|
| Bitmap  | `texture_2d<f32>` heightmap | Raymarch: step along ray, compare ray height to sampled terrain height |
| Mesh    | `array<Triangle>` in storage buffer + grid spatial hash | Möller–Trumbore ray-triangle intersection |

**Dispatcher:** a thin TypeScript layer that inspects the terrain type tag and
calls the appropriate GPU pipeline, returning a unified `GPUTexture` of Q values.

### File structure

```
panorametrics/
├── MODEL.md
├── .claude/
│   └── plan-backlog/
│       └── TODO-panorametrics-webgpu-demo.md   ← this file
├── src/
│   ├── terrain/
│   │   ├── types.ts               # TerrainDescriptor union type, shared constants
│   │   ├── bitmap.ts              # BitmapTerrain: noise generation, config, upload
│   │   ├── mesh.ts                # MeshTerrain: triangulation, buffer layout, upload
│   │   └── virtual-extension.ts  # smoothstep extension params (shared by both shaders)
│   ├── gpu/
│   │   ├── device.ts              # WebGPU adapter/device init, capability check
│   │   ├── panorama-bitmap.wgsl   # compute shader — bitmap backend
│   │   ├── panorama-mesh.wgsl     # compute shader — mesh backend
│   │   ├── bitmap-pipeline.ts     # pipeline setup, bind group, dispatch
│   │   └── mesh-pipeline.ts       # pipeline setup, bind group, dispatch
│   ├── dispatcher.ts              # TerrainDescriptor → GPUTexture<Q>
│   ├── compositor.ts              # blend heightmap + Q overlay → canvas
│   └── noise.ts                   # simplex-noise wrapper → Float32Array heightmap
├── demo/
│   └── index.html                 # demo page — canvas, mode toggle, controls
├── package.json
├── tsconfig.json
└── vite.config.ts
```

### Rendering pipeline (per frame / on demand)

```
simplex-noise → Float32Array heightmap
      │
      ├─→ [Bitmap path] upload as GPUTexture → panorama-bitmap.wgsl (compute)
      │                                              ↓
      └─→ [Mesh path]  triangulate → GPUBuffer  → panorama-mesh.wgsl (compute)
                                                     ↓
                                            GPUTexture<Q> (rgba32float)
                                                     ↓
                                           compositor.ts → canvas
```

---

## Part 2 — Steps

### Execution model

Each checkpoint is a **stable, committable state** verified by a reviewer before
the next implementer is spawned. The flow per checkpoint:

```
Implementer (checkpoint N)
        ↓  done + committed
Reviewer
   ├── bugs found            → spawn Implementer (fix bugs in checkpoint N)
   ├── plan invalidated      → escalate to Planner (revise this plan file)
   └── all good              → spawn Implementer (checkpoint N+1)
```

Reviewer checks (for every checkpoint):
- `pnpm tsc --noEmit` passes with zero errors
- `pnpm vite build` succeeds (or `pnpm vite dev` serves without crash for demo checkpoints)
- Visual/behavioural criteria listed per checkpoint below

---

### Checkpoint 1 — Scaffold + noise heightmap

**Implementer task:**

1. Init project: `pnpm create vite@latest . -- --template vanilla-ts`
2. **Ask user for approval** before adding `simplex-noise` as a dependency,
   then add via `pnpm add simplex-noise`
3. Implement `src/noise.ts`:
   - `generateHeightmap(width: number, height: number, seed?: number): Float32Array`
   - Uses `createNoise2D` from `simplex-noise`
   - Normalises output to [0, 1]
   - Multiple octaves (4–6) for natural-looking terrain
4. Implement `src/terrain/types.ts`:
   - `BitmapTerrainDescriptor` and `MeshTerrainDescriptor` tagged union
   - Shared constants: `EARTH_RADIUS`, `DEFAULT_HEIGHT_SCALE`, etc.
5. Wire up `demo/index.html`:
   - Single `<canvas>` 512 × 512
   - On load: generate heightmap, draw as grayscale via `CanvasRenderingContext2D`
     (ImageData, manual R=G=B=height*255)
   - No WebGPU yet
6. `vite.config.ts`: basic Vite config, no special flags needed

**Commit:** `feat: scaffold, simplex-noise heightmap, grayscale canvas display`

**Reviewer criteria:**
- `pnpm tsc --noEmit` clean
- `pnpm vite dev` serves page, grayscale terrain visible in canvas
- Terrain looks natural (not uniform noise — octaves working)
- No console errors

---

### Checkpoint 2 — WebGPU bitmap compute pipeline

**Implementer task:**

1. `src/gpu/device.ts`:
   - `initWebGPU(): Promise<{ device: GPUDevice, format: GPUTextureFormat }>`
   - Graceful error if WebGPU not available (message in DOM)

2. `src/terrain/bitmap.ts`:
   - `uploadHeightmap(device, data: Float32Array, w, h): GPUTexture`
   - Format: `r32float`, usage: `TEXTURE_BINDING | COPY_DST`

3. `src/terrain/virtual-extension.ts`:
   - Pure TS: compute `horizonDistanceMetres(elevationM, planetRadius)` → `sqrt(2Rh + h²)`
   - Export as a uniform struct layout for WGSL

4. `src/gpu/panorama-bitmap.wgsl`:
   - `@group(0) @binding(0)` — heightmap texture
   - `@group(0) @binding(1)` — output storage texture `rgba32float`
   - `@group(0) @binding(2)` — uniform buffer: `{ width, height, heightScale,
     horizontalScale, seaLevelValue, planetRadius, azimuthSamples, elevationSamples,
     flatEarth: u32 }`
   - Workgroup size: `@workgroup_size(8, 8)`
   - Per-thread logic (one thread = one output pixel):
     ```
     px, py = global_invocation_id.xy
     h = sample heightmap at (px, py) * heightScale
     phi_h = flatEarth ? 0 : -acos(R / (R + h))
     omega = 2π * (1 - sin(phi_h))
     numerator = 0
     for theta in azimuthSamples:
       for phi in elevationSamples (from phi_h to π/2):
         dir = spherical_to_dir(theta, phi)
         hit = raymarch(px, py, dir, heightmap, uniforms)
         cosAlpha = max(0, -dot(dir, hit.normal))
         numerator += cosAlpha * cos(phi) * dTheta * dPhi
     Q = numerator / omega
     textureStore(output, px_py, vec4f(Q, Q, Q, 1))
     ```
   - `raymarch`: step outward from (px, py) in direction dir; at each step
     compare ray z to heightmap sample; handle virtual extension beyond bounds
     (smoothstep from boundary elevation to 0 over remaining horizon distance)
   - Surface normal for bitmap: approximate via central differences on the heightmap

5. `src/gpu/bitmap-pipeline.ts`:
   - Create `GPUComputePipeline` from shader
   - Create bind group (heightmap texture, output texture, uniform buffer)
   - `dispatch(device, pipeline, bindGroup, w, h)`: encode + submit compute pass

6. `src/compositor.ts`:
   - `blendToCanvas(canvas, heightmapData, qTexture, device)`:
     - Read Q texture back via `copyTextureToBuffer` + `mapAsync`
     - Draw heightmap as grayscale layer
     - Draw Q as heatmap overlay (e.g. cool-warm colormap: blue=0, red=1)
       with 60% opacity via `globalAlpha`

7. Wire into `demo/index.html`:
   - Init WebGPU, run bitmap pipeline, composite to canvas on load
   - Add a small "Computing…" status indicator

**Commit:** `feat: WebGPU bitmap compute pipeline, Q(P) heatmap overlay`

**Reviewer criteria:**
- `pnpm tsc --noEmit` clean, `pnpm vite build` succeeds
- Q heatmap visible over heightmap — high-elevation ridgelines should score
  higher than valley floors (visually verifiable)
- No WebGPU validation errors in console
- Performance: computation completes in < 5 s on a modern GPU for 512×512
  with 64×32 direction samples

---

### Checkpoint 3 — Mesh compute pipeline

**Implementer task:**

1. `src/terrain/mesh.ts`:
   - `triangulateHeightmap(data: Float32Array, w, h, cfg: MeshConfig): MeshTerrain`
   - Produces two triangles per quad cell → `Float32Array` of triangle data
   - Each triangle: 3 × `vec3f` (world-space positions, z = elevation in metres)
   - `uploadMesh(device, mesh): { vertexBuffer: GPUBuffer, triCount: number }`
   - Grid spatial hash: divide world space into cells, store per-cell triangle
     index lists → `GPUBuffer` for use in shader
     - Cell size: configurable (default: 8 × 8 pixels in world space)
     - Layout: `gridBuffer` = flat array of triangle indices per cell;
       `gridMeta` = cell offsets + counts

2. `src/gpu/panorama-mesh.wgsl`:
   - Same uniform buffer layout as bitmap shader
   - Additional bindings: vertex buffer, grid hash buffers
   - Per-thread logic (one thread = one output pixel at world pos (px, py)):
     ```
     // Step 1: find elevation at (px, py) via vertical downward ray-mesh intersection
     h = vertical_ray_mesh_intersect(px, py, triangles, grid)

     // Step 2: same hemispherical integral as bitmap shader
     for each direction (theta, phi):
       hit = ray_triangle_intersect_scene(origin, dir, triangles, grid)
       accumulate cosAlpha * dOmega
     Q = numerator / omega
     ```
   - `ray_triangle_intersect_scene`: traverse grid cells along ray path,
     test triangles per cell using Möller–Trumbore
   - Virtual extension: same smoothstep logic as bitmap shader, applied when
     ray exits grid bounds before reaching horizon

3. `src/gpu/mesh-pipeline.ts`:
   - Mirror of `bitmap-pipeline.ts` with mesh-specific bind group

4. `src/dispatcher.ts`:
   - `computePanoramaQuality(device, terrain: TerrainDescriptor): Promise<GPUTexture>`
   - Switch on `terrain.type`:
     - `'bitmap'` → bitmap pipeline
     - `'mesh'` → mesh pipeline
   - Returns unified `GPUTexture` of Q values in both cases

5. Demo update: add a `<select>` to toggle between bitmap and mesh mode;
   re-run dispatcher on change; verify outputs are visually similar

**Commit:** `feat: mesh compute pipeline, ray-triangle intersection, dispatcher`

**Reviewer criteria:**
- `pnpm tsc --noEmit` clean, `pnpm vite build` succeeds
- Mesh Q heatmap is **visually consistent** with bitmap Q heatmap on the same
  generated terrain (not pixel-identical, but same qualitative pattern)
- No GPU validation errors
- Dispatcher correctly routes both terrain types

---

### Checkpoint 4 — Polish + demo controls

**Implementer task:**

1. Demo UI (`demo/index.html` + inline script):
   - Mode toggle: Bitmap / Mesh (re-runs computation)
   - Overlay opacity slider (0–100%)
   - Sample count selector: Low (32×16) / Medium (64×32) / High (128×64)
   - Regenerate terrain button (new noise seed)
   - "Computing…" spinner with timing readout (ms)

2. Colormap options: at least two choices (cool-warm / viridis approximation)

3. `README.md` (brief): how to run (`pnpm install && pnpm dev`), what it shows,
   what the two modes are

4. Ensure `pnpm build` produces a self-contained `dist/` that can be served statically

**Commit:** `feat: demo UI controls, colormap options, README`

**Reviewer criteria:**
- All controls functional, no console errors
- `pnpm build` dist is self-contained
- README accurate
- Both terrain modes work end-to-end from a cold `pnpm install && pnpm dev`

---

## Notes for implementers

- **Package manager: `pnpm` only.** Never use `npm` or `yarn`.
- **Dependency approval required.** Before `pnpm add <anything>`, pause and ask
  the user: package name, version, purpose. Only proceed once approved.
- **Do not reimplement 2D noise** — use `simplex-noise` (pre-approved above)
- **Do not use WebGL** — WebGPU only
- **WGSL only** — no GLSL
- The `flatEarth` uniform: when set, skip horizon angle calculation and integrate
  over full upper hemisphere (φ_h = 0). Useful for small tiles.
- Virtual extension easing function (WGSL):
  ```wgsl
  fn smoothstep_ext(t: f32) -> f32 {
    let tc = clamp(t, 0.0, 1.0);
    return tc * tc * (3.0 - 2.0 * tc);
  }
  fn virtual_elevation(h_boundary: f32, d: f32, d_boundary: f32, d_horizon: f32) -> f32 {
    let t = (d - d_boundary) / max(d_horizon - d_boundary, 1e-6);
    return h_boundary * (1.0 - smoothstep_ext(t));
  }
  ```
- Surface normal from heightmap (central differences):
  ```wgsl
  fn terrain_normal(px: i32, py: i32, tex: texture_2d<f32>, hScale: f32, hxScale: f32) -> vec3f {
    let l = textureLoad(tex, vec2i(px-1, py), 0).r * hScale;
    let r = textureLoad(tex, vec2i(px+1, py), 0).r * hScale;
    let d = textureLoad(tex, vec2i(px, py-1), 0).r * hScale;
    let u = textureLoad(tex, vec2i(px, py+1), 0).r * hScale;
    return normalize(vec3f(l - r, d - u, 2.0 * hxScale));
  }
  ```
- Möller–Trumbore reference: implement as a WGSL function returning
  `struct MtHit { hit: bool, t: f32, normal: vec3f }`
