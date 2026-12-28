import { GPUTextureUsage } from "../gpu/constants.ts";
import type { Terrain } from "./terrain.ts";

/**
 * Upload the whole heightmap of a terrain to an r32float texture. Values are in metres.
 */
export function uploadHeightmap(device: GPUDevice, terrain: Terrain): GPUTexture {
  const { data, width, height } = terrain;
  const texture = device.createTexture({
    size: { width, height },
    format: "r32float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });

  device.queue.writeTexture(
    { texture },
    data,
    { bytesPerRow: width * 4 }, // 4 bytes per f32
    { width, height },
  );

  return texture;
}
