import { generateHeightmap } from "./noise.ts";
import { initWebGPU } from "./gpu/device.ts";
import { uploadHeightmap } from "./terrain/bitmap.ts";
import { runBitmapPipeline } from "./gpu/bitmap-pipeline.ts";
import { readTextureToFloat32, blendToCanvas } from "./compositor.ts";

const WIDTH  = 512;
const HEIGHT = 512;

window.addEventListener("load", () => {
  void run();
});

async function run(): Promise<void> {
  const canvas = document.getElementById("terrain") as HTMLCanvasElement | null;
  if (!canvas) {
    console.error("Canvas element #terrain not found");
    return;
  }

  // Status indicator
  const status = document.createElement("p");
  status.id    = "status";
  status.style.cssText =
    "font-family:sans-serif;font-size:0.9rem;color:#555;margin:0.5rem 0";
  status.textContent = "Computing panorama quality…";
  canvas.insertAdjacentElement("afterend", status);

  // ── Generate heightmap ───────────────────────────────────────────────────
  const heightmap = generateHeightmap(WIDTH, HEIGHT);

  // ── WebGPU compute ───────────────────────────────────────────────────────
  const { device }     = await initWebGPU();
  const heightmapTex   = uploadHeightmap(device, heightmap, WIDTH, HEIGHT);
  const qTex           = await runBitmapPipeline(device, heightmapTex, WIDTH, HEIGHT);
  const q              = await readTextureToFloat32(device, qTex, WIDTH, HEIGHT);

  // ── Composite to canvas ──────────────────────────────────────────────────
  blendToCanvas(canvas, heightmap, q, WIDTH, HEIGHT, 0.6);

  status.textContent = "Done.";
  status.style.color = "#2a7";
}
