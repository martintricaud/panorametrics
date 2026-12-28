import { generateHeightmap } from "./noise.ts";
import { initWebGPU } from "./gpu/device.ts";
import { uploadHeightmap } from "./terrain/bitmap.ts";
import type { Terrain } from "./terrain/terrain.ts";
import { runBitmapPipeline } from "./gpu/bitmap-pipeline.ts";
import { DEFAULT_PARAMS, type PanoramaParams } from "./model/params.ts";
import { panoramaQuality } from "./model/reference.ts";
import {
  readTextureToFloat32,
  blendToCanvas,
  colormapGradient,
  type Colormap,
} from "./compositor.ts";

/** Samples on each axis of the generated heightmap. */
const GENERATED_SIZE = 512;

/** Elevation of the highest generated sample, in metres. The lowest is at 0 m. */
const GENERATED_RELIEF = 200;

/** Metres between neighbouring samples of the generated heightmap. */
const GENERATED_SCALE = 100;

/** Ends of the visual-range slider, in kilometres. */
const MIN_VISUAL_RANGE_KM = 5;
const MAX_VISUAL_RANGE_KM = 300;

/** Position of the check pixels on each axis, as fractions of the window. */
const CHECK_FRACTIONS = [0.2, 0.4, 0.6, 0.8];

/** Smallest denominator of the relative difference, in square metres. */
const CHECK_FLOOR = 1;

window.addEventListener("load", () => {
  void run();
});

function getElement<T extends HTMLElement>(id: string, type: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`Element #${id} is missing or has the wrong type`);
  }
  return element;
}

/**
 * Visual range in kilometres for a slider position. The last position is Infinity.
 * The other positions are spaced logarithmically and rounded to two significant digits.
 */
function visualRangeKm(position: number, lastPosition: number): number {
  if (position >= lastPosition) return Infinity;
  const t = position / (lastPosition - 1);
  const km = MIN_VISUAL_RANGE_KM * (MAX_VISUAL_RANGE_KM / MIN_VISUAL_RANGE_KM) ** t;
  return Number(km.toPrecision(2));
}

/** Format an area given in square metres as a number of km² with three significant digits. */
function formatKm2(squareMetres: number): string {
  return String(Number((squareMetres / 1e6).toPrecision(3)));
}

/** Generate a random terrain. Its window is the whole heightmap. */
function generateTerrain(): Terrain {
  const size = GENERATED_SIZE;
  const noise = generateHeightmap(size, size, Math.random() * 1e6);
  return {
    data: noise.map((value) => value * GENERATED_RELIEF),
    width: size,
    height: size,
    horizontalScale: GENERATED_SCALE,
    window: { x: 0, y: 0, width: size, height: size },
  };
}

/** Largest relative difference between the GPU field and the reference on the check pixels. */
function largestDifference(
  q: Float32Array,
  terrain: Terrain,
  params: PanoramaParams,
): number {
  const { x, y, width, height } = terrain.window;
  let largest = 0;
  for (const fy of CHECK_FRACTIONS) {
    for (const fx of CHECK_FRACTIONS) {
      // Position in the window. The reference takes a position in the heightmap.
      const px  = Math.round(fx * width);
      const py  = Math.round(fy * height);
      const ref = panoramaQuality(terrain, x + px, y + py, params);
      const gpu = q[(py * width + px) * 4];
      const difference = Math.abs(gpu - ref) / Math.max(Math.abs(ref), CHECK_FLOOR);
      largest = Math.max(largest, difference);
    }
  }
  return largest;
}

async function run(): Promise<void> {
  // ── Page elements ──────────────────────────────────────────────────────────
  const canvas            = getElement("terrain", HTMLCanvasElement);
  const azimuthSelect     = getElement("azimuths", HTMLSelectElement);
  const visualRangeSlider = getElement("visual-range", HTMLInputElement);
  const visualRangeValue  = getElement("visual-range-value", HTMLOutputElement);
  const colormapSelect    = getElement("colormap", HTMLSelectElement);
  const opacitySlider     = getElement("opacity", HTMLInputElement);
  const regenBtn          = getElement("regen", HTMLButtonElement);
  const qRangeEl          = getElement("q-range", HTMLParagraphElement);
  const colorBar          = getElement("color-bar", HTMLDivElement);
  const statusEl          = getElement("status", HTMLParagraphElement);

  function setStatus(msg: string, done: boolean = false): void {
    statusEl.textContent  = msg;
    statusEl.style.color  = done ? "#2a7" : "#555";
  }

  // ── WebGPU device ──────────────────────────────────────────────────────────
  const { device } = await initWebGPU();

  // ── Mutable state ─────────────────────────────────────────────────────────
  let terrain: Terrain = generateTerrain();
  let heightmapTex: GPUTexture = uploadHeightmap(device, terrain);
  // Last computed field with its terrain, so that opacity changes need no recompute
  let last: { q: Float32Array; terrain: Terrain } | null = null;
  let computing = false;
  let recomputeRequested = false;

  // ── Helpers to read current control values ─────────────────────────────────
  function currentColormap(): Colormap {
    return colormapSelect.value === "viridis" ? "viridis" : "cool-warm";
  }

  function currentOpacity(): number {
    return parseInt(opacitySlider.value, 10) / 100;
  }

  function currentVisualRangeKm(): number {
    return visualRangeKm(Number(visualRangeSlider.value), Number(visualRangeSlider.max));
  }

  function currentParams(): PanoramaParams {
    return {
      ...DEFAULT_PARAMS,
      azimuthSamples: Number(azimuthSelect.value),
      visualRange: currentVisualRangeKm() * 1000,
      radialStep: terrain.horizontalScale,
    };
  }

  function showVisualRange(): void {
    const km   = currentVisualRangeKm();
    const text = km === Infinity ? "no damping" : `${km} km`;
    visualRangeValue.textContent = text;
    visualRangeSlider.setAttribute("aria-valuetext", text);
  }

  // ── Full recompute (new Q texture) ─────────────────────────────────────────
  async function computeOnce(): Promise<void> {
    const params   = currentParams();
    const computed = terrain; // `terrain` can be replaced during the pass
    const { width, height } = computed.window;
    setStatus(`Computing… (${params.azimuthSamples} azimuths)`);
    const t0 = performance.now();

    const qTex = await runBitmapPipeline(device, heightmapTex, computed, params);
    const q    = await readTextureToFloat32(device, qTex, width, height);
    qTex.destroy();
    last = { q, terrain: computed };
    blend();
    const elapsed = Math.round(performance.now() - t0);

    if (recomputeRequested) return; // the next pass replaces this result
    const percent = (largestDifference(q, computed, params) * 100).toPrecision(2);
    const pixels  = CHECK_FRACTIONS.length ** 2;
    setStatus(
      `Done in ${elapsed} ms. GPU vs reference: max difference ${percent}% on ${pixels} pixels`,
      true,
    );
  }

  /** Run one pass at a time. Requests made during a pass share one following pass. */
  async function recompute(): Promise<void> {
    recomputeRequested = true;
    if (computing) return;
    computing = true;
    try {
      while (recomputeRequested) {
        recomputeRequested = false;
        await computeOnce();
      }
    } catch (error) {
      console.error(error);
      setStatus("The computation failed. The browser console shows the error.");
    } finally {
      computing = false;
    }
  }

  // ── Cheap re-blend (opacity / colormap change, no GPU recompute) ───────────
  function blend(): void {
    if (!last) return;
    const colormap = currentColormap();
    const { width, height } = last.terrain.window;
    // Assigning a canvas size clears the canvas, even when the size is the same.
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const { min, max } = blendToCanvas(
      canvas, last.terrain, last.q, currentOpacity(), colormap,
    );
    qRangeEl.textContent = `Q: ${formatKm2(min)} to ${formatKm2(max)} km²`;
    colorBar.style.background = colormapGradient(colormap);
  }

  // ── Event listeners ────────────────────────────────────────────────────────
  colormapSelect.addEventListener("change", () => { blend(); });
  opacitySlider.addEventListener("input", () => { blend(); });
  azimuthSelect.addEventListener("change", () => { void recompute(); });
  visualRangeSlider.addEventListener("input", () => { showVisualRange(); });
  visualRangeSlider.addEventListener("change", () => {
    showVisualRange();
    void recompute();
  });
  regenBtn.addEventListener("click", () => {
    heightmapTex.destroy();
    terrain      = generateTerrain();
    heightmapTex = uploadHeightmap(device, terrain);
    void recompute();
  });

  // ── Initial render ─────────────────────────────────────────────────────────
  showVisualRange();
  await recompute();
}
