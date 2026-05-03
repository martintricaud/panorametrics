import { generateHeightmap } from "./noise.ts";
import { initWebGPU } from "./gpu/device.ts";
import { uploadHeightmap } from "./terrain/bitmap.ts";
import { triangulateHeightmap, buildGridHash, uploadMesh } from "./terrain/mesh.ts";
import { computePanoramaQuality } from "./dispatcher.ts";
import { readTextureToFloat32, blendToCanvas } from "./compositor.ts";
import type { TerrainDescriptor } from "./terrain/types.ts";

const WIDTH  = 512;
const HEIGHT = 512;

window.addEventListener("load", () => {
  void run();
});

/** Parse the sample-count select value into [azimuth, elevation] tuple. */
function parseSamples(value: string): [number, number] {
  const parts = value.split("x");
  const az  = parseInt(parts[0], 10);
  const el  = parseInt(parts[1], 10);
  if (isNaN(az) || isNaN(el)) return [32, 16];
  return [az, el];
}

async function run(): Promise<void> {
  const canvasEl = document.getElementById("terrain");
  if (!(canvasEl instanceof HTMLCanvasElement)) {
    console.error("Canvas element #terrain not found");
    return;
  }
  const canvas: HTMLCanvasElement = canvasEl;

  // ── Control elements ───────────────────────────────────────────────────────
  const modeSelect     = document.getElementById("mode")     as HTMLSelectElement | null;
  const samplesSelect  = document.getElementById("samples")  as HTMLSelectElement | null;
  const colormapSelect = document.getElementById("colormap") as HTMLSelectElement | null;
  const opacitySlider  = document.getElementById("opacity")  as HTMLInputElement  | null;
  const regenBtn       = document.getElementById("regen")    as HTMLButtonElement | null;
  const statusEl       = document.getElementById("status")   as HTMLParagraphElement | null;

  function setStatus(msg: string, done: boolean = false): void {
    if (!statusEl) return;
    statusEl.textContent  = msg;
    statusEl.style.color  = done ? "#2a7" : "#555";
  }

  // ── WebGPU device ──────────────────────────────────────────────────────────
  const { device } = await initWebGPU();

  // ── Mutable state ─────────────────────────────────────────────────────────
  // Stored so opacity changes can re-blend without recomputing
  let heightmap: Float32Array = generateHeightmap(WIDTH, HEIGHT, Math.random() * 1e6);
  let lastQ: Float32Array | null = null;

  function buildTerrains(hmap: Float32Array): {
    bitmapTerrain: TerrainDescriptor;
    meshTerrain: TerrainDescriptor;
  } {
    const heightmapTex = uploadHeightmap(device, hmap, WIDTH, HEIGHT);
    const mesh         = triangulateHeightmap(hmap, WIDTH, HEIGHT);
    const grid         = buildGridHash(mesh);
    const meshBufs     = uploadMesh(device, mesh, grid);

    const bitmapTerrain: TerrainDescriptor = {
      type:             "bitmap",
      width:            WIDTH,
      height:           HEIGHT,
      data:             hmap,
      heightScale:      200.0,
      horizontalScale:  100.0,
      seaLevelValue:    0,
      heightmapTexture: heightmapTex,
    };

    const meshTerrain: TerrainDescriptor = {
      type:            "mesh",
      vertices:        mesh.triangles,
      triangleCount:   mesh.triCount,
      bounds:          [0, 0, mesh.worldWidth, mesh.worldHeight],
      heightScale:     200.0,
      horizontalScale: 100.0,
      seaLevelValue:   0,
      meshBuffers:     meshBufs,
    };

    return { bitmapTerrain, meshTerrain };
  }

  let terrains = buildTerrains(heightmap);

  // ── Helpers to read current control values ─────────────────────────────────
  function currentMode(): string {
    return modeSelect ? modeSelect.value : "bitmap";
  }

  function currentSamples(): [number, number] {
    return parseSamples(samplesSelect ? samplesSelect.value : "32x16");
  }

  function currentColormap(): "cool-warm" | "viridis" {
    const v = colormapSelect ? colormapSelect.value : "cool-warm";
    return v === "viridis" ? "viridis" : "cool-warm";
  }

  function currentOpacity(): number {
    return opacitySlider ? parseInt(opacitySlider.value, 10) / 100 : 0.6;
  }

  // ── Full recompute (new Q texture) ─────────────────────────────────────────
  async function recompute(): Promise<void> {
    const mode    = currentMode();
    const terrain = mode === "mesh" ? terrains.meshTerrain : terrains.bitmapTerrain;
    const [az, el] = currentSamples();

    setStatus(`Computing… (${mode}, ${az}×${el} samples)`);
    const t0 = performance.now();

    const qTex = await computePanoramaQuality(device, terrain, WIDTH, HEIGHT, az, el);
    lastQ = await readTextureToFloat32(device, qTex, WIDTH, HEIGHT);

    blend();

    const elapsed = Math.round(performance.now() - t0);
    setStatus(`Done in ${elapsed}ms`, true);
  }

  // ── Cheap re-blend (opacity / colormap change, no GPU recompute) ───────────
  function blend(): void {
    if (!lastQ) return;
    blendToCanvas(canvas, heightmap, lastQ, WIDTH, HEIGHT, currentOpacity(), currentColormap());
  }

  // ── Initial render ─────────────────────────────────────────────────────────
  await recompute();

  // ── Event listeners ────────────────────────────────────────────────────────
  if (modeSelect) {
    modeSelect.addEventListener("change", () => { void recompute(); });
  }

  if (samplesSelect) {
    samplesSelect.addEventListener("change", () => { void recompute(); });
  }

  if (colormapSelect) {
    colormapSelect.addEventListener("change", () => { blend(); });
  }

  if (opacitySlider) {
    opacitySlider.addEventListener("input", () => { blend(); });
  }

  if (regenBtn) {
    regenBtn.addEventListener("click", () => {
      const seed = Math.random() * 1e6;
      heightmap  = generateHeightmap(WIDTH, HEIGHT, seed);
      terrains   = buildTerrains(heightmap);
      lastQ      = null;
      void recompute();
    });
  }
}
