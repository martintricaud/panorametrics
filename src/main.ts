import { generateHeightmap } from "./noise.ts";
import { initWebGPU } from "./gpu/device.ts";
import { uploadHeightmap } from "./terrain/bitmap.ts";
import { runBitmapPipeline } from "./gpu/bitmap-pipeline.ts";
import { DEFAULT_PARAMS } from "./model/params.ts";
import { readTextureToFloat32, blendToCanvas } from "./compositor.ts";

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

  // ── Control elements ───────────────────────────────────────────────────────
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
  let heightmapTex: GPUTexture = uploadHeightmap(device, heightmap, WIDTH, HEIGHT);

  // ── Helpers to read current control values ─────────────────────────────────
  function currentColormap(): "cool-warm" | "viridis" {
    const v = colormapSelect ? colormapSelect.value : "cool-warm";
    return v === "viridis" ? "viridis" : "cool-warm";
  }

  function currentOpacity(): number {
    return opacitySlider ? parseInt(opacitySlider.value, 10) / 100 : 0.6;
  }

  // ── Full recompute (new Q texture) ─────────────────────────────────────────
  async function recompute(): Promise<void> {
    setStatus(`Computing… (${DEFAULT_PARAMS.azimuthSamples} azimuths)`);
    const t0 = performance.now();

    const qTex = await runBitmapPipeline(device, heightmapTex, WIDTH, HEIGHT, DEFAULT_PARAMS);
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
  if (colormapSelect) {
    colormapSelect.addEventListener("change", () => { blend(); });
  }

  if (opacitySlider) {
    opacitySlider.addEventListener("input", () => { blend(); });
  }

  if (regenBtn) {
    regenBtn.addEventListener("click", () => {
      const seed = Math.random() * 1e6;
      heightmap    = generateHeightmap(WIDTH, HEIGHT, seed);
      heightmapTex = uploadHeightmap(device, heightmap, WIDTH, HEIGHT);
      lastQ        = null;
      void recompute();
    });
  }
}
