import shaderSource from "./panorama-bitmap.wgsl?raw";
import { KOSCHMIEDER, type PanoramaParams } from "../model/params.ts";
import type { Terrain } from "../terrain/terrain.ts";
import { GPUTextureUsage, GPUBufferUsage } from "./constants.ts";

/** Size of the uniform buffer: 11 fields of 4 bytes, rounded up to a multiple of 16. */
const UNIFORM_BYTES = 48;

/** Pack the parameters in the field order of the `Uniforms` struct of the shader. */
function packUniforms(terrain: Terrain, params: PanoramaParams): ArrayBuffer {
  const buf = new ArrayBuffer(UNIFORM_BYTES);
  const u32 = new Uint32Array(buf);
  const f32 = new Float32Array(buf);

  // The byte offset of each field is 4 times its index.
  u32[0]  = terrain.width;
  u32[1]  = terrain.height;
  u32[2]  = terrain.window.x;
  u32[3]  = terrain.window.y;
  f32[4]  = terrain.horizontalScale;
  f32[5]  = params.planetRadius;
  f32[6]  = params.eyeHeight;
  f32[7]  = KOSCHMIEDER / params.visualRange; // 0 when visualRange is Infinity
  f32[8]  = params.radialStep;
  u32[9]  = params.azimuthSamples;
  u32[10] = params.flatEarth ? 1 : 0;

  return buf;
}

/**
 * Create and run the bitmap compute pipeline.
 * Returns a `rgba32float` storage texture with Q in square metres in the red channel.
 * The texture has the size of the terrain's window.
 *
 * @param heightmapTex Texture that holds the whole heightmap of `terrain`
 */
export async function runBitmapPipeline(
  device: GPUDevice,
  heightmapTex: GPUTexture,
  terrain: Terrain,
  params: PanoramaParams,
): Promise<GPUTexture> {
  const { width, height } = terrain.window;

  // ── Shader module ──────────────────────────────────────────────────────────
  const shaderModule = device.createShaderModule({ code: shaderSource });

  // ── Output texture ─────────────────────────────────────────────────────────
  const outputTex = device.createTexture({
    size: { width, height },
    format: "rgba32float",
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
  });

  // ── Uniform buffer ─────────────────────────────────────────────────────────
  const uniformBuffer = device.createBuffer({
    size: UNIFORM_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(uniformBuffer, 0, packUniforms(terrain, params));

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
  pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
  pass.end();
  device.queue.submit([encoder.finish()]);

  // Wait for GPU work to complete
  await device.queue.onSubmittedWorkDone();

  return outputTex;
}
