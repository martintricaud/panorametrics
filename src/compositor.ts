import { GPUBufferUsage, GPUMapMode } from "./gpu/constants.ts";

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

  readbackBuffer.unmap();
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

/**
 * Blend heightmap grayscale base layer with Q heatmap overlay onto a canvas.
 *
 * @param canvas     Target HTMLCanvasElement (must be w×h)
 * @param heightmap  Float32Array of [0,1] heightmap values, length w*h
 * @param q          Float32Array of rgba32float pixels from the compute shader, length w*h*4
 * @param w          Width in pixels
 * @param h          Height in pixels
 * @param opacity    Heatmap overlay opacity (default 0.6)
 */
export function blendToCanvas(
  canvas: HTMLCanvasElement,
  heightmap: Float32Array,
  q: Float32Array,
  w: number,
  h: number,
  opacity: number = 0.6,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not get 2D context from canvas");
  }

  // ── Base layer: grayscale heightmap ──────────────────────────────────────
  const baseData = ctx.createImageData(w, h);
  const basePx   = baseData.data;

  for (let i = 0; i < w * h; i++) {
    const gray  = Math.round(heightmap[i] * 255);
    const base4 = i * 4;
    basePx[base4]     = gray;
    basePx[base4 + 1] = gray;
    basePx[base4 + 2] = gray;
    basePx[base4 + 3] = 255;
  }

  ctx.putImageData(baseData, 0, 0);

  // ── Overlay: Q heatmap with opacity ─────────────────────────────────────
  const overlayData = ctx.createImageData(w, h);
  const overlayPx   = overlayData.data;

  for (let i = 0; i < w * h; i++) {
    const qVal  = q[i * 4];   // R channel holds Q (shader stores Q,Q,Q,1)
    const [r, g, b] = coolWarm(qVal);
    const o4    = i * 4;
    overlayPx[o4]     = r;
    overlayPx[o4 + 1] = g;
    overlayPx[o4 + 2] = b;
    overlayPx[o4 + 3] = Math.round(opacity * 255);
  }

  // Use a temporary canvas so we can draw with globalAlpha
  const tmp = new OffscreenCanvas(w, h);
  const tmpCtx = tmp.getContext("2d");
  if (!tmpCtx) {
    throw new Error("Could not get 2D context from OffscreenCanvas");
  }
  tmpCtx.putImageData(overlayData, 0, 0);

  ctx.drawImage(tmp, 0, 0);
}
