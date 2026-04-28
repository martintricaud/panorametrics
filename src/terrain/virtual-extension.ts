import { EARTH_RADIUS } from "./types.ts";

/**
 * Geometric horizon distance (horizontal, in metres) for an observer at
 * `elevationM` metres above sea level on a spherical body of `planetRadius`.
 *
 * d_h = sqrt(2 * R * h + h²)
 */
export function horizonDistanceMetres(
  elevationM: number,
  planetRadius: number = EARTH_RADIUS,
): number {
  return Math.sqrt(2 * planetRadius * elevationM + elevationM ** 2);
}

/**
 * Layout of the virtual-extension uniform data that mirrors the WGSL
 * Uniforms struct used in panorama-bitmap.wgsl.
 *
 * All fields are plain numbers so they can be packed directly into a
 * Float32Array / Uint32Array for writeBuffer.
 */
export interface VirtualExtensionUniforms {
  /** Width of the heightmap in texels. */
  width: number;
  /** Height of the heightmap in texels. */
  height: number;
  /** Metres per raw heightmap unit. */
  heightScale: number;
  /** Metres per pixel (horizontal). */
  horizontalScale: number;
  /** Raw heightmap value that corresponds to sea level (subtracted before scaling). */
  seaLevelValue: number;
  /** Mean planetary radius in metres. */
  planetRadius: number;
  /** Number of azimuth (θ) samples for the hemispherical integral. */
  azimuthSamples: number;
  /** Number of elevation (φ) samples for the hemispherical integral. */
  elevationSamples: number;
  /** 0 = spherical-Earth horizon; 1 = flat-Earth (φ_h = 0). */
  flatEarth: number;
}
