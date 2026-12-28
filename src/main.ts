import { generateHeightmap } from "./noise.ts";
import { initWebGPU } from "./gpu/device.ts";
import { uploadHeightmap } from "./terrain/bitmap.ts";
import type { Terrain } from "./terrain/terrain.ts";
import { loadTerrain } from "./terrain/tiles.ts";
import { runBitmapPipeline } from "./gpu/bitmap-pipeline.ts";
import { DEFAULT_PARAMS, type PanoramaParams } from "./model/params.ts";
import { equivalentDistance, panoramaQuality } from "./model/reference.ts";
import {
  readTextureToFloat32,
  blendToCanvas,
  colormapGradient,
  type Colormap,
  type ColorScale,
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

/** Text of the status line and its CSS colour. */
type Status = { text: string; color: string };

const PENDING_COLOR = "#999";
const DONE_COLOR    = "#2a7";
const ERROR_COLOR   = "#f77";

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

/** Format a distance given in metres with three significant digits, in m below 1 km and in km above. */
function formatDistance(metres: number): string {
  return metres < 1000
    ? `${Number(metres.toPrecision(3))} m`
    : `${Number((metres / 1000).toPrecision(3))} km`;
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

/** Describe the elevation range of the terrain's window and the horizontal scale. */
function describeTerrain({ data, width, horizontalScale, window: area }: Terrain): string {
  let lowest  = Infinity;
  let highest = -Infinity;
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const elevation = data[y * width + x];
      if (elevation < lowest) lowest = elevation;
      if (elevation > highest) highest = elevation;
    }
  }
  return (
    `Terrain: ${Math.round(lowest)} to ${Math.round(highest)} m, ` +
    `${Math.round(horizontalScale)} m per sample`
  );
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
  const scaleSelect       = getElement("scale", HTMLSelectElement);
  const opacitySlider     = getElement("opacity", HTMLInputElement);
  const regenBtn          = getElement("regen", HTMLButtonElement);
  const latitudeInput     = getElement("latitude", HTMLInputElement);
  const longitudeInput    = getElement("longitude", HTMLInputElement);
  const zoomSelect        = getElement("zoom", HTMLSelectElement);
  const loadBtn           = getElement("load", HTMLButtonElement);
  const terrainInfoEl     = getElement("terrain-info", HTMLParagraphElement);
  const qRangeEl          = getElement("q-range", HTMLParagraphElement);
  const colorBar          = getElement("color-bar", HTMLDivElement);
  const colorLowEl        = getElement("color-low", HTMLSpanElement);
  const colorHighEl       = getElement("color-high", HTMLSpanElement);
  const statusEl          = getElement("status", HTMLParagraphElement);

  let computeStatus: Status = { text: "Computing…", color: PENDING_COLOR };
  // Status of the last terrain load. It is null when the load succeeded or was replaced.
  let loadStatus: Status | null = null;

  /** Show the load status if there is one, and the computation status otherwise. */
  function showStatus(): void {
    const { text, color } = loadStatus ?? computeStatus;
    statusEl.textContent = text;
    statusEl.style.color = color;
  }

  function setComputeStatus(text: string, color: string): void {
    computeStatus = { text, color };
    showStatus();
  }

  function setLoadStatus(status: Status | null): void {
    loadStatus = status;
    showStatus();
  }

  // ── WebGPU device ──────────────────────────────────────────────────────────
  const { device } = await initWebGPU();

  // ── Mutable state ─────────────────────────────────────────────────────────
  let terrain: Terrain = generateTerrain();
  let heightmapTex: GPUTexture = uploadHeightmap(device, terrain);
  // Last computed field with its terrain, so that opacity changes need no recompute
  // Equivalent distance of each window sample in metres, and the terrain it was computed on.
  let last: { distances: Float32Array; terrain: Terrain } | null = null;
  let computing = false;
  let recomputeRequested = false;
  let downloading = false;
  // Number of the last terrain request. A download with a lower number is discarded.
  let terrainRequest = 0;

  // ── Helpers to read current control values ─────────────────────────────────
  function currentColormap(): Colormap {
    return colormapSelect.value === "viridis" ? "viridis" : "cool-warm";
  }

  function currentScale(): ColorScale {
    return scaleSelect.value === "logarithmic" ? "logarithmic" : "linear";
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
    setComputeStatus(`Computing… (${params.azimuthSamples} azimuths)`, PENDING_COLOR);
    const t0 = performance.now();

    const qTex = await runBitmapPipeline(device, heightmapTex, computed, params);
    const q    = await readTextureToFloat32(device, qTex, width, height);
    qTex.destroy();
    // The red channel of each pixel holds Q.
    const distances = new Float32Array(width * height);
    for (let i = 0; i < distances.length; i++) distances[i] = equivalentDistance(q[i * 4]);
    last = { distances, terrain: computed };
    blend();
    terrainInfoEl.textContent = describeTerrain(computed);
    const elapsed = Math.round(performance.now() - t0);

    if (recomputeRequested) return; // the next pass replaces this result
    const percent = (largestDifference(q, computed, params) * 100).toPrecision(2);
    const pixels  = CHECK_FRACTIONS.length ** 2;
    setComputeStatus(
      `Done in ${elapsed} ms. GPU vs reference: max difference ${percent}% on ${pixels} pixels`,
      DONE_COLOR,
    );
  }

  /** Run one pass at a time. Requests made during a pass share one following pass. */
  async function recompute(): Promise<void> {
    recomputeRequested = true;
    if (!downloading) setLoadStatus(null); // removes the error of a failed load
    if (computing) return;
    computing = true;
    try {
      while (recomputeRequested) {
        recomputeRequested = false;
        await computeOnce();
      }
    } catch (error) {
      console.error(error);
      setComputeStatus(
        "The computation failed. The browser console shows the error.",
        ERROR_COLOR,
      );
    } finally {
      computing = false;
    }
  }

  // ── Terrain replacement ────────────────────────────────────────────────────
  function replaceTerrain(next: Terrain): void {
    heightmapTex.destroy();
    terrain      = next;
    heightmapTex = uploadHeightmap(device, terrain);
    void recompute();
  }

  function regenerate(): void {
    terrainRequest++;
    downloading = false;
    replaceTerrain(generateTerrain());
  }

  /** Load the terrain of the location fields. An error leaves the current terrain in place. */
  async function loadLocation(): Promise<void> {
    const request = ++terrainRequest;
    downloading = true;
    setLoadStatus({
      text: "Computing will start after the download. The page is downloading elevation tiles.",
      color: PENDING_COLOR,
    });
    try {
      // An empty field gives NaN, which `loadTerrain` rejects.
      const loaded = await loadTerrain(
        latitudeInput.valueAsNumber,
        longitudeInput.valueAsNumber,
        Number(zoomSelect.value),
      );
      if (request !== terrainRequest) return;
      downloading = false;
      replaceTerrain(loaded);
    } catch (error) {
      if (request !== terrainRequest) return;
      downloading = false;
      const text = error instanceof Error ? error.message : String(error);
      setLoadStatus({ text, color: ERROR_COLOR });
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
    const scale = currentScale();
    const { range, bounds } = blendToCanvas(
      canvas, last.terrain, last.distances, currentOpacity(), colormap, scale,
    );
    qRangeEl.textContent =
      `Equivalent distance: ${formatDistance(range.min)} to ${formatDistance(range.max)}. ` +
      `The colours are ${scale} between the 1st and the 99th percentile.`;
    colorLowEl.textContent  = `${formatDistance(bounds.low)} or less`;
    colorHighEl.textContent = `${formatDistance(bounds.high)} or more`;
    colorBar.style.background = colormapGradient(colormap);
  }

  // ── Event listeners ────────────────────────────────────────────────────────
  colormapSelect.addEventListener("change", () => { blend(); });
  scaleSelect.addEventListener("change", () => { blend(); });
  opacitySlider.addEventListener("input", () => { blend(); });
  azimuthSelect.addEventListener("change", () => { void recompute(); });
  visualRangeSlider.addEventListener("input", () => { showVisualRange(); });
  visualRangeSlider.addEventListener("change", () => {
    showVisualRange();
    void recompute();
  });
  regenBtn.addEventListener("click", () => { regenerate(); });
  loadBtn.addEventListener("click", () => { void loadLocation(); });

  // ── Initial render ─────────────────────────────────────────────────────────
  showVisualRange();
  await recompute();
}
