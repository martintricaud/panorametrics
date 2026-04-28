import { GPUTextureUsage } from "../gpu/constants.ts";

/**
 * Upload a Float32Array heightmap to a GPUTexture (r32float).
 */
export function uploadHeightmap(
  device: GPUDevice,
  data: Float32Array,
  w: number,
  h: number,
): GPUTexture {
  const texture = device.createTexture({
    size: { width: w, height: h },
    format: "r32float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });

  device.queue.writeTexture(
    { texture },
    data,
    { bytesPerRow: w * 4 }, // 4 bytes per f32
    { width: w, height: h },
  );

  return texture;
}
