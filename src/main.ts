import { generateHeightmap } from "./noise.ts";
import { initWebGPU } from "./gpu/device.ts";
import { uploadHeightmap } from "./terrain/bitmap.ts";
import type { Terrain } from "./terrain/terrain.ts";
import { loadTerrain } from "./terrain/tiles.ts";
import { createMapView } from "./map-view.ts";
import { runBitmapPipeline } from "./gpu/bitmap-pipeline.ts";
import { DEFAULT_PARAMS, type PanoramaParams } from "./model/params.ts";
import { equivalentDistance, panoramaQuality } from "./model/reference.ts";
import {
  readTextureToFloat32,
  blendToCanvas,
  drawHeatmap,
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

/** Location at the centre of the map when the page opens: Mont Blanc. */
const START_LATITUDE  = 45.8326;
const START_LONGITUDE = 6.8652;

/** Text of the status line and its CSS colour. */
type Status = { text: string; color: string };

/** Origin of the terrain: the framed area of the map, or the noise generator. */
type Source = "map" | "generated";

/** Equivalent distance of each window sample in metres, with the inputs of the computation. */
type Result = { distances: Float32Array; terrain: Terrain; params: PanoramaParams };

/** What the page holds for one source. */
type SourceState = {
  /** Terrain of the next pass. */
  terrain: Terrain | null;
  /** Last computed field. Colour and opacity changes redraw it without a pass. */
  last: Result | null;
  computeStatus: Status;
  /** Status of the last download. It is null when the download succeeded or was replaced. */
  loadStatus: Status | null;
};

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
  const mapEl             = getElement("map", HTMLDivElement);
  const sourceSelect      = getElement("source", HTMLSelectElement);
  const mapControls       = getElement("map-controls", HTMLDivElement);
  const detailSelect      = getElement("detail", HTMLSelectElement);
  const computeBtn        = getElement("compute", HTMLButtonElement);
  const regenBtn          = getElement("regen", HTMLButtonElement);
  const azimuthSelect     = getElement("azimuths", HTMLSelectElement);
  const visualRangeSlider = getElement("visual-range", HTMLInputElement);
  const visualRangeValue  = getElement("visual-range-value", HTMLOutputElement);
  const colormapSelect    = getElement("colormap", HTMLSelectElement);
  const scaleSelect       = getElement("scale", HTMLSelectElement);
  const opacitySlider     = getElement("opacity", HTMLInputElement);
  const terrainInfoEl     = getElement("terrain-info", HTMLParagraphElement);
  const qRangeEl          = getElement("q-range", HTMLParagraphElement);
  const colorBar          = getElement("color-bar", HTMLDivElement);
  const colorLowEl        = getElement("color-low", HTMLSpanElement);
  const colorHighEl       = getElement("color-high", HTMLSpanElement);
  const statusEl          = getElement("status", HTMLParagraphElement);

  const mapView = createMapView(mapEl, {
    latitude: START_LATITUDE,
    longitude: START_LONGITUDE,
    detail: Number(detailSelect.value),
  });

  // ── WebGPU device ──────────────────────────────────────────────────────────
  const { device } = await initWebGPU();

  // ── Mutable state ─────────────────────────────────────────────────────────
  const states: Record<Source, SourceState> = {
    map: {
      terrain: null,
      last: null,
      computeStatus: {
        text: "Press Compute this area to compute the framed area.",
        color: PENDING_COLOR,
      },
      loadStatus: null,
    },
    generated: {
      terrain: null,
      last: null,
      computeStatus: { text: "", color: PENDING_COLOR },
      loadStatus: null,
    },
  };
  // Sources that wait for a pass.
  const requested = new Set<Source>();
  let computing = false;
  let downloading = false;
  // Number of the last download. The result of a download with a lower number is discarded.
  let downloadRequest = 0;
  // Number of the last drawing. The image of a drawing with a lower number is discarded.
  let drawRequest = 0;

  // ── Helpers to read current control values ─────────────────────────────────
  function visibleSource(): Source {
    return sourceSelect.value === "generated" ? "generated" : "map";
  }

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

  function currentParams(terrain: Terrain): PanoramaParams {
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

  // ── Status line ────────────────────────────────────────────────────────────
  /** Show the download status of the visible source if there is one, and its computation status otherwise. */
  function showStatus(): void {
    const { loadStatus, computeStatus } = states[visibleSource()];
    const { text, color } = loadStatus ?? computeStatus;
    statusEl.textContent = text;
    statusEl.style.color = color;
  }

  function setComputeStatus(source: Source, text: string, color: string): void {
    states[source].computeStatus = { text, color };
    showStatus();
  }

  function setLoadStatus(status: Status | null): void {
    states.map.loadStatus = status;
    showStatus();
  }

  // ── Drawing of the last result (no GPU pass) ───────────────────────────────
  /** Draw a result on the canvas or on the map, depending on its source. */
  async function drawResult(
    source: Source,
    { distances, terrain }: Result,
    colormap: Colormap,
    scale: ColorScale,
  ): Promise<ReturnType<typeof drawHeatmap>> {
    const { width, height } = terrain.window;
    if (source === "generated") {
      // Assigning a canvas size clears the canvas, even when the size is the same.
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      return blendToCanvas(canvas, terrain, distances, currentOpacity(), colormap, scale);
    }
    if (!terrain.bounds) throw new Error("The terrain has no geographic position");
    const request = ++drawRequest;
    const image   = new OffscreenCanvas(width, height);
    const drawing = drawHeatmap(image, distances, width, height, colormap, scale);
    const blob    = await image.convertToBlob();
    if (request === drawRequest) mapView.showHeatmap(blob, terrain.bounds);
    return drawing;
  }

  /** Draw the last result of the visible source and the lines that describe it. */
  async function draw(): Promise<void> {
    const source   = visibleSource();
    const { last } = states[source];
    if (!last) {
      for (const element of [qRangeEl, colorLowEl, colorHighEl, terrainInfoEl]) {
        element.textContent = "";
      }
      colorBar.style.background = "";
      return;
    }
    const colormap = currentColormap();
    const scale    = currentScale();
    const { range, bounds } = await drawResult(source, last, colormap, scale);
    // The source, the result or the colours can change while the image is encoded.
    // A later call then draws the current ones.
    const current =
      source === visibleSource() && last === states[source].last &&
      colormap === currentColormap() && scale === currentScale();
    if (!current) return;
    qRangeEl.textContent =
      `Equivalent distance: ${formatDistance(range.min)} to ${formatDistance(range.max)}. ` +
      `The colours are ${scale} between the 1st and the 99th percentile.`;
    colorLowEl.textContent  = `${formatDistance(bounds.low)} or less`;
    colorHighEl.textContent = `${formatDistance(bounds.high)} or more`;
    colorBar.style.background = colormapGradient(colormap);
    terrainInfoEl.textContent = describeTerrain(last.terrain);
  }

  function applyOpacity(): void {
    mapView.setHeatmapOpacity(currentOpacity());
    if (visibleSource() === "generated") void draw();
  }

  // ── GPU passes ─────────────────────────────────────────────────────────────
  async function computeOnce(source: Source): Promise<void> {
    const state       = states[source];
    const { terrain } = state; // `state.terrain` can be replaced during the pass
    if (!terrain) return;
    const params = currentParams(terrain);
    const { width, height } = terrain.window;
    setComputeStatus(source, `Computing… (${params.azimuthSamples} azimuths)`, PENDING_COLOR);
    const t0 = performance.now();

    const heightmapTex = uploadHeightmap(device, terrain);
    let q: Float32Array;
    try {
      const qTex = await runBitmapPipeline(device, heightmapTex, terrain, params);
      try {
        q = await readTextureToFloat32(device, qTex, width, height);
      } finally {
        qTex.destroy();
      }
    } finally {
      heightmapTex.destroy();
    }
    // The red channel of each pixel holds Q.
    const distances = new Float32Array(width * height);
    for (let i = 0; i < distances.length; i++) distances[i] = equivalentDistance(q[i * 4]);
    state.last = { distances, terrain, params };
    if (source === visibleSource()) await draw();
    const elapsed = Math.round(performance.now() - t0);

    if (requested.has(source)) return; // the next pass replaces this result
    const percent = (largestDifference(q, terrain, params) * 100).toPrecision(2);
    const pixels  = CHECK_FRACTIONS.length ** 2;
    setComputeStatus(
      source,
      `Done in ${elapsed} ms. GPU vs reference: max difference ${percent}% on ${pixels} pixels`,
      DONE_COLOR,
    );
  }

  /**
   * Request a pass for the terrain of a source. Passes run one at a time.
   * Requests for the same source made during a pass share one following pass.
   */
  async function recompute(source: Source): Promise<void> {
    if (!states[source].terrain) return;
    if (source === "map" && !downloading) setLoadStatus(null); // removes the error of a failed download
    requested.add(source);
    setComputeStatus(source, "Computing…", PENDING_COLOR);
    if (computing) return;
    computing = true;
    for (const next of requested) { // the loop also visits the sources added during a pass
      requested.delete(next);
      try {
        await computeOnce(next);
      } catch (error) {
        console.error(error);
        setComputeStatus(
          next,
          "The computation failed. The browser console shows the error.",
          ERROR_COLOR,
        );
      }
    }
    computing = false;
  }

  // ── Terrain replacement ────────────────────────────────────────────────────
  function regenerate(): void {
    states.generated.terrain = generateTerrain();
    void recompute("generated");
  }

  /** Load and compute the framed area. A failed download leaves the previous result in place. */
  async function computeFramedArea(): Promise<void> {
    const request = ++downloadRequest;
    const { latitude, longitude } = mapView.centre();
    downloading = true;
    setLoadStatus({
      text: "Computing will start after the download. The page is downloading elevation tiles.",
      color: PENDING_COLOR,
    });
    try {
      const loaded = await loadTerrain(latitude, longitude, Number(detailSelect.value));
      if (request !== downloadRequest) return;
      downloading = false;
      states.map.terrain = loaded;
      void recompute("map");
    } catch (error) {
      if (request !== downloadRequest) return;
      downloading = false;
      const text = error instanceof Error ? error.message : String(error);
      setLoadStatus({ text, color: ERROR_COLOR });
    }
  }

  // ── Source selection ───────────────────────────────────────────────────────
  /** Show the view of the selected source, with its last result if there is one. */
  function showSource(): void {
    const source = visibleSource();
    const isMap  = source === "map";
    mapEl.hidden       = !isMap;
    mapControls.hidden = !isMap;
    canvas.hidden      = isMap;
    regenBtn.hidden    = isMap;
    if (isMap) mapView.invalidateSize();
    showStatus();
    void draw();

    const { terrain, last } = states[source];
    if (source === "generated" && !terrain) {
      regenerate();
    } else if (last) {
      // The azimuths and the visual range can change while the other source is visible.
      const params = currentParams(last.terrain);
      const stale =
        params.azimuthSamples !== last.params.azimuthSamples ||
        params.visualRange !== last.params.visualRange;
      if (stale) void recompute(source);
    }
  }

  // ── Event listeners ────────────────────────────────────────────────────────
  sourceSelect.addEventListener("change", () => { showSource(); });
  detailSelect.addEventListener("change", () => { mapView.setDetail(Number(detailSelect.value)); });
  computeBtn.addEventListener("click", () => { void computeFramedArea(); });
  regenBtn.addEventListener("click", () => { regenerate(); });
  colormapSelect.addEventListener("change", () => { void draw(); });
  scaleSelect.addEventListener("change", () => { void draw(); });
  opacitySlider.addEventListener("input", () => { applyOpacity(); });
  azimuthSelect.addEventListener("change", () => { void recompute(visibleSource()); });
  visualRangeSlider.addEventListener("input", () => { showVisualRange(); });
  visualRangeSlider.addEventListener("change", () => {
    showVisualRange();
    void recompute(visibleSource());
  });

  // ── Initial view ───────────────────────────────────────────────────────────
  showVisualRange();
  applyOpacity();
  showSource();
}
