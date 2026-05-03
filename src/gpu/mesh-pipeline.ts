import shaderSource from "./panorama-mesh.wgsl?raw";
import type { VirtualExtensionUniforms } from "../terrain/virtual-extension.ts";
import type { MeshGPUBuffers } from "../terrain/mesh.ts";
import { EARTH_RADIUS } from "../terrain/types.ts";
import { GPUTextureUsage, GPUBufferUsage } from "./constants.ts";

/** Defaults matching the 512×512 synthetic terrain used in the demo. */
const DEFAULTS: VirtualExtensionUniforms = {
  width:            512,
  height:           512,
  heightScale:      200.0,
  horizontalScale:  100.0,
  seaLevelValue:    0,
  planetRadius:     EARTH_RADIUS,
  azimuthSamples:   32,
  elevationSamples: 16,
  flatEarth:        0,
};

/** Pack uniforms into a 36-byte buffer (same layout as bitmap pipeline). */
function packUniforms(u: VirtualExtensionUniforms): ArrayBuffer {
  const buf = new ArrayBuffer(36);
  const u32 = new Uint32Array(buf);
  const f32 = new Float32Array(buf);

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
 * Create and run the mesh compute pipeline.
 * Returns a `rgba32float` storage texture containing Q values.
 */
export async function runMeshPipeline(
  device:           GPUDevice,
  meshBuffers:      MeshGPUBuffers,
  w:                number,
  h:                number,
  azimuthSamples:   number = DEFAULTS.azimuthSamples,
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
    size:   { width: w, height: h },
    format: "rgba32float",
    usage:  GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
  });

  // ── Uniform buffer (main params) ───────────────────────────────────────────
  const uniformBuffer = device.createBuffer({
    size:  36,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(uniformBuffer, 0, packUniforms(uniforms));

  // ── Pipeline ───────────────────────────────────────────────────────────────
  const pipeline = device.createComputePipeline({
    layout:  "auto",
    compute: { module: shaderModule, entryPoint: "main" },
  });

  // ── Bind group ─────────────────────────────────────────────────────────────
  // Bindings:
  //   0 — Uniforms (uniform)
  //   1 — output texture (storage)
  //   2 — triangles (storage)
  //   3 — cellOffsets (storage)
  //   4 — triIndices (storage)
  //   5 — GridMeta (uniform)
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: outputTex.createView() },
      { binding: 2, resource: { buffer: meshBuffers.triangleBuffer } },
      { binding: 3, resource: { buffer: meshBuffers.cellOffsets } },
      { binding: 4, resource: { buffer: meshBuffers.triIndices } },
      { binding: 5, resource: { buffer: meshBuffers.gridMeta } },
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

  await device.queue.onSubmittedWorkDone();

  return outputTex;
}
