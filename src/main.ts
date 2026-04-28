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

async function run(): Promise<void> {
  const canvasEl = document.getElementById("terrain");
  if (!(canvasEl instanceof HTMLCanvasElement)) {
    console.error("Canvas element #terrain not found");
    return;
  }
  const canvas: HTMLCanvasElement = canvasEl;

  // ── Mode select ──────────────────────────────────────────────────────────
  const modeSelect = document.getElementById("mode") as HTMLSelectElement | null;

  // Status indicator
  const status = document.createElement("p");
  status.id    = "status";
  status.style.cssText =
    "font-family:sans-serif;font-size:0.9rem;color:#555;margin:0.5rem 0";
  status.textContent = "Computing panorama quality…";
  canvas.insertAdjacentElement("afterend", status);

  // ── Generate heightmap ───────────────────────────────────────────────────
  const heightmap = generateHeightmap(WIDTH, HEIGHT);

  // ── WebGPU device ────────────────────────────────────────────────────────
  const { device }   = await initWebGPU();
  const heightmapTex = uploadHeightmap(device, heightmap, WIDTH, HEIGHT);

  // ── Pre-build mesh (reused across mode switches) ─────────────────────────
  const mesh     = triangulateHeightmap(heightmap, WIDTH, HEIGHT);
  const grid     = buildGridHash(mesh);
  const meshBufs = uploadMesh(device, mesh, grid);

  // ── Terrain descriptors ──────────────────────────────────────────────────
  const bitmapTerrain: TerrainDescriptor = {
    type:             "bitmap",
    width:            WIDTH,
    height:           HEIGHT,
    data:             heightmap,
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

  async function recompute(): Promise<void> {
    const mode = modeSelect ? modeSelect.value : "bitmap";
    const terrain = mode === "mesh" ? meshTerrain : bitmapTerrain;

    status.textContent = `Computing panorama quality (${mode} mode)…`;
    status.style.color = "#555";

    const qTex = await computePanoramaQuality(device, terrain, WIDTH, HEIGHT);
    const q    = await readTextureToFloat32(device, qTex, WIDTH, HEIGHT);

    blendToCanvas(canvas, heightmap, q, WIDTH, HEIGHT, 0.6);

    status.textContent = `Done (${mode} mode).`;
    status.style.color = "#2a7";
  }

  // ── Initial render ────────────────────────────────────────────────────────
  await recompute();

  // ── Mode switch handler ───────────────────────────────────────────────────
  if (modeSelect) {
    modeSelect.addEventListener("change", () => {
      void recompute();
    });
  }
}
