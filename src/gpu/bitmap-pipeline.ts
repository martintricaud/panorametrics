import shaderSource from "./panorama-bitmap.wgsl?raw";
import type { VirtualExtensionUniforms } from "../terrain/virtual-extension.ts";
import { EARTH_RADIUS } from "../terrain/types.ts";
import { GPUTextureUsage, GPUBufferUsage } from "./constants.ts";

/** Reasonable defaults matching a 512×512 synthetic terrain. */
const DEFAULTS: VirtualExtensionUniforms = {
  width: 512,
  height: 512,
  heightScale: 200.0,       // [0,1] noise → 0–200 m
  horizontalScale: 100.0,   // 512 px × 100 m/px = 51.2 km
  seaLevelValue: 0,
  planetRadius: EARTH_RADIUS,
  azimuthSamples: 32,
  elevationSamples: 16,
  flatEarth: 0,
};

/** Pack a VirtualExtensionUniforms object into a 36-byte ArrayBuffer. */
function packUniforms(u: VirtualExtensionUniforms): ArrayBuffer {
  // Struct layout (std140-compatible, all 4-byte fields):
  // offset  0: width            u32
  // offset  4: height           u32
  // offset  8: heightScale      f32
  // offset 12: horizontalScale  f32
  // offset 16: seaLevelValue    f32
  // offset 20: planetRadius     f32
  // offset 24: azimuthSamples   u32
  // offset 28: elevationSamples u32
  // offset 32: flatEarth        u32
  const buf  = new ArrayBuffer(36);
  const u32  = new Uint32Array(buf);
  const f32  = new Float32Array(buf);

  u32[0] = u.width;
  u32[1] = u.height;
  f32[2] = u.heightScale;
  f32[3] = u.horizontalScale;
  f32[4] = u.seaLevelValue;
  f32[5] = u.planetRadius;
  u32[6] = u.azimuthSamples;
  u32[7] = u.elevationSamples;
  u32[8] = u.flatEarth;

  return buf;
}

/**
 * Create and run the bitmap compute pipeline.
 * Returns a `rgba32float` storage texture containing Q values.
 */
export async function runBitmapPipeline(
  device: GPUDevice,
  heightmapTex: GPUTexture,
  w: number,
  h: number,
  azimuthSamples: number = DEFAULTS.azimuthSamples,
  elevationSamples: number = DEFAULTS.elevationSamples,
): Promise<GPUTexture> {
  const uniforms: VirtualExtensionUniforms = {
    ...DEFAULTS,
    width: w,
    height: h,
    azimuthSamples,
    elevationSamples,
  };

  // ── Shader module ──────────────────────────────────────────────────────────
  const shaderModule = device.createShaderModule({ code: shaderSource });

  // ── Output texture ─────────────────────────────────────────────────────────
  const outputTex = device.createTexture({
    size: { width: w, height: h },
    format: "rgba32float",
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
  });

  // ── Uniform buffer ─────────────────────────────────────────────────────────
  const uniformBuffer = device.createBuffer({
    size: 36,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(uniformBuffer, 0, packUniforms(uniforms));

  // ── Pipeline ───────────────────────────────────────────────────────────────
  const pipeline = device.createComputePipeline({
    layout: "auto",
    compute: { module: shaderModule, entryPoint: "main" },
  });

  // ── Bind group ─────────────────────────────────────────────────────────────
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: heightmapTex.createView() },
      { binding: 1, resource: outputTex.createView() },
      { binding: 2, resource: { buffer: uniformBuffer } },
    ],
  });

  // ── Dispatch ───────────────────────────────────────────────────────────────
  const encoder = device.createCommandEncoder();
  const pass    = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
  pass.end();
  device.queue.submit([encoder.finish()]);

  // Wait for GPU work to complete
  await device.queue.onSubmittedWorkDone();

  return outputTex;
}
