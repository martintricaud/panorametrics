import type { TerrainDescriptor } from "./terrain/types.ts";
import { runBitmapPipeline } from "./gpu/bitmap-pipeline.ts";
import { runMeshPipeline } from "./gpu/mesh-pipeline.ts";

/**
 * Dispatch the appropriate GPU compute pipeline based on the terrain type.
 * Returns a `rgba32float` GPUTexture of panorama quality values Q(P) ∈ [0,1].
 */
export async function computePanoramaQuality(
  device:           GPUDevice,
  terrain:          TerrainDescriptor,
  w:                number,
  h:                number,
  azimuthSamples:   number = 32,
  elevationSamples: number = 16,
): Promise<GPUTexture> {
  switch (terrain.type) {
    case "bitmap":
      return runBitmapPipeline(device, terrain.heightmapTexture, w, h, azimuthSamples, elevationSamples);

    case "mesh":
      return runMeshPipeline(device, terrain.meshBuffers, w, h, azimuthSamples, elevationSamples);
  }
}
