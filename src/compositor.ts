import { GPUBufferUsage, GPUMapMode } from "./gpu/constants.ts";
import type { Terrain } from "./terrain/terrain.ts";

/**
 * GPU readback: copy a rgba32float texture to a Float32Array on the CPU.
 */
export async function readTextureToFloat32(
  device: GPUDevice,
  texture: GPUTexture,
  w: number,
  h: number,
): Promise<Float32Array> {
  // Each pixel is 4 × f32 = 16 bytes. Rows must be aligned to 256 bytes.
  const bytesPerPixel  = 16;
  const unpaddedRowBytes = w * bytesPerPixel;
  // Align up to 256
  const paddedRowBytes   = Math.ceil(unpaddedRowBytes / 256) * 256;
  const bufferSize       = paddedRowBytes * h;

  const readbackBuffer = device.createBuffer({
    size: bufferSize,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });

  const encoder = device.createCommandEncoder();
  encoder.copyTextureToBuffer(
    { texture },
    { buffer: readbackBuffer, bytesPerRow: paddedRowBytes, rowsPerImage: h },
    { width: w, height: h },
  );
  device.queue.submit([encoder.finish()]);

  await readbackBuffer.mapAsync(GPUMapMode.READ);
  const mapped = readbackBuffer.getMappedRange();

  // De-pad: each row has paddedRowBytes bytes but we only want unpaddedRowBytes
  const result = new Float32Array(w * h * 4);
  const src    = new Float32Array(mapped);

  for (let row = 0; row < h; row++) {
    const srcOffset = (row * paddedRowBytes) / 4;       // in f32 units
    const dstOffset = row * w * 4;
    result.set(src.subarray(srcOffset, srcOffset + w * 4), dstOffset);
  }

  readbackBuffer.destroy();
  return result;
}

// ---------------------------------------------------------------------------
// Cool-warm colormap (blue → white → red)
// ---------------------------------------------------------------------------

function coolWarm(t: number): [number, number, number] {
  const tc = Math.max(0, Math.min(1, t));
  if (tc <= 0.5) {
    const s = tc / 0.5;
    // blue (0,0,255) → white (255,255,255)
    return [Math.round(s * 255), Math.round(s * 255), 255];
  } else {
    const s = (tc - 0.5) / 0.5;
    // white (255,255,255) → red (255,0,0)
    return [255, Math.round((1 - s) * 255), Math.round((1 - s) * 255)];
  }
}

// ---------------------------------------------------------------------------
// Viridis colormap — 5-stop piecewise linear approximation
// ---------------------------------------------------------------------------

export function viridis(t: number): [number, number, number] {
  const tc = Math.max(0, Math.min(1, t));

  // Stops: t=0.00 → (68,1,84), t=0.25 → (58,82,139),
  //        t=0.50 → (32,145,140), t=0.75 → (94,201,97), t=1.00 → (253,231,37)
  const stops: Array<[number, [number, number, number]]> = [
    [0.00,  [68,   1,  84]],
    [0.25,  [58,  82, 139]],
    [0.50,  [32, 145, 140]],
    [0.75,  [94, 201,  97]],
    [1.00, [253, 231,  37]],
  ];

  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (tc <= t1) {
      const s = (tc - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + s * (c1[0] - c0[0])),
        Math.round(c0[1] + s * (c1[1] - c0[1])),
        Math.round(c0[2] + s * (c1[2] - c0[2])),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

export type Colormap = "cool-warm" | "viridis";

/** Smallest and largest value of a field. */
export type ValueRange = { min: number; max: number };

export type ColorScale = "logarithmic" | "linear";

/** Values that take the minimum colour (`low` and below) and the maximum colour (`high` and above). */
export type ColorBounds = { low: number; high: number };

/** The logarithmic scale covers at most this ratio between its two bounds. */
const LOG_SCALE_MAX_RATIO = 1e4;

/**
 * Bounds of the colour scale: the 1st and the 99th percentile of the values.
 * A few extreme values therefore do not decide the colours of all the others.
 * The logarithmic scale cannot start at 0, so its lower bound is at most four decades below the upper one.
 */
export function colorBounds(values: Float32Array, scale: ColorScale): ColorBounds {
  const sorted = Float32Array.from(values).sort();
  const percentile = (fraction: number): number => sorted[Math.round(fraction * (sorted.length - 1))];
  const high = percentile(0.99);
  const low = percentile(0.01);
  return { low: scale === "logarithmic" ? Math.max(low, high / LOG_SCALE_MAX_RATIO) : low, high };
}

/** Position of a value on the colormap, from 0 (minimum colour) to 1 (maximum colour). */
export function colorPosition(q: number, bounds: ColorBounds, scale: ColorScale): number {
  const { low, high } = bounds;
  if (!(high > low)) return 0; // the bounds have no span
  const t = scale === "linear"
    ? (q - low) / (high - low)
    : Math.log(Math.max(q, low) / low) / Math.log(high / low);
  return Math.min(1, Math.max(0, t));
}

function colorAt(colormap: Colormap, t: number): [number, number, number] {
  return colormap === "viridis" ? viridis(t) : coolWarm(t);
}

/**
 * CSS gradient of a colormap, from its minimum (left) to its maximum (right).
 * Both colormaps are linear between these five stops, so the gradient is exact.
 */
export function colormapGradient(colormap: Colormap): string {
  const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => `rgb(${colorAt(colormap, t).join(" ")})`);
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

function rangeOf(values: Float32Array): ValueRange {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
}

/** Elevations of the terrain's window in metres, row-major. */
function windowElevations(terrain: Terrain): Float32Array {
  const { x, y, width, height } = terrain.window;
  const out = new Float32Array(width * height);
  for (let row = 0; row < height; row++) {
    const start = (y + row) * terrain.width + x;
    out.set(terrain.data.subarray(start, start + width), row * width);
  }
  return out;
}

/**
 * Draws the opaque colours of a field and sets the canvas to the size of the field.
 * Colours follow the given scale between the bounds that `colorBounds` returns.
 *
 * @param values     Field to draw, one value per pixel, row-major
 * @returns          The smallest and largest value of the field, and the bounds of the colour scale
 */
export function drawHeatmap(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  values: Float32Array,
  width: number,
  height: number,
  colormap: Colormap,
  scale: ColorScale,
): { range: ValueRange; bounds: ColorBounds } {
  // Assigning a canvas size clears the canvas, even when the size is the same.
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not get 2D context from the heatmap canvas");
  }

  const image  = ctx.createImageData(width, height);
  const pixels = image.data;
  const range  = rangeOf(values);
  const bounds = colorBounds(values, scale);

  for (let i = 0; i < width * height; i++) {
    const [r, g, b] = colorAt(colormap, colorPosition(values[i], bounds, scale));
    pixels[i * 4]     = r;
    pixels[i * 4 + 1] = g;
    pixels[i * 4 + 2] = b;
    pixels[i * 4 + 3] = 255;
  }

  ctx.putImageData(image, 0, 0);
  return { range, bounds };
}

/**
 * Blend the grayscale elevations of the terrain's window with a heatmap onto a canvas.
 * Grays are linear in elevation, from the minimum to the maximum of the window.
 * Colours follow the given scale between the bounds that `colorBounds` returns.
 *
 * @param canvas     Target HTMLCanvasElement (must have the size of the window)
 * @param terrain    Terrain whose window is displayed
 * @param values     Field to draw as a heatmap, one value per window sample, row-major
 * @param opacity    Heatmap overlay opacity (default 0.6)
 * @param colormap   Which colormap to use (default 'cool-warm')
 * @param scale      How Q maps to a position on the colormap (default 'linear')
 * @returns          The smallest and largest value of the field, and the bounds of the colour scale
 */
export function blendToCanvas(
  canvas: HTMLCanvasElement,
  terrain: Terrain,
  values: Float32Array,
  opacity: number = 0.6,
  colormap: Colormap = "cool-warm",
  scale: ColorScale = "linear",
): { range: ValueRange; bounds: ColorBounds } {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not get 2D context from canvas");
  }

  const { width: w, height: h } = terrain.window;

  // ── Base layer: grayscale elevations ─────────────────────────────────────
  const baseData = ctx.createImageData(w, h);
  const basePx   = baseData.data;

  const elevations = windowElevations(terrain);
  let lowest  = Infinity;
  let highest = -Infinity;
  for (const elevation of elevations) {
    if (elevation < lowest) lowest = elevation;
    if (elevation > highest) highest = elevation;
  }
  const relief = highest - lowest;

  for (let i = 0; i < w * h; i++) {
    // A window with a single elevation has no relief and is drawn black.
    const gray  = relief > 0 ? Math.round(((elevations[i] - lowest) / relief) * 255) : 0;
    const base4 = i * 4;
    basePx[base4]     = gray;
    basePx[base4 + 1] = gray;
    basePx[base4 + 2] = gray;
    basePx[base4 + 3] = 255;
  }

  ctx.putImageData(baseData, 0, 0);

  // ── Overlay: Q heatmap with opacity ─────────────────────────────────────
  const overlay = new OffscreenCanvas(w, h);
  const result  = drawHeatmap(overlay, values, w, h, colormap, scale);

  ctx.globalAlpha = opacity;
  ctx.drawImage(overlay, 0, 0);
  ctx.globalAlpha = 1; // the context keeps its state between calls

  return result;
}
